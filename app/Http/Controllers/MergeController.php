<?php

namespace App\Http\Controllers;

use App\Models\MergePreviewToken;
use App\Models\Translation;
use App\Notifications\BranchMerged;
use App\Rules\ResourcesLink;
use App\Services\SsePublisher;
use App\Services\TranslationService;
use App\Support\LineEndings;
use App\Support\MergeRules;
use App\Support\TranslationFileKeys;
use App\Support\TranslationFlows;
use Illuminate\Http\Request;

class MergeController extends Controller
{
    public function __construct(
        private TranslationService $translationService
    ) {}

    /**
     * The caller's own translation in this lineage, Main or branch alike.
     *
     * Correcting one's own lines from the site has nothing to do with owning
     * the Main: a branch author edits their work exactly like anyone else.
     * What stays reserved to the Main is the MERGE view, because branches are
     * only ever visible to the Main they contribute to — a branch never sees
     * another branch. (file_uuid, user_id) is unique, so this matches one row.
     */
    private function ownTranslation(string $uuid): Translation
    {
        return Translation::where('file_uuid', $uuid)
            ->where('user_id', auth()->id())
            ->with(['game', 'user'])
            ->firstOrFail();
    }

    /**
     * Is what this page shows still what the server holds?
     *
     * 🔴 **Asked once, when the tab comes back into view — never on a timer.** A merge can sit open
     * for hours while the file is rewritten elsewhere: another tab of the same person, the mod
     * uploading captures, a contribution updated by its author. Until now the only thing that
     * noticed was the per-line guard at save time, which is late — the reading was done against a
     * file that had moved.
     *
     * ⚠ Deliberately tiny: hashes only, no content. The data endpoint next door serves the whole
     * lineage, which is exactly what must not happen every time somebody alt-tabs.
     *
     * ⚠ Same ownership rule as every other endpoint here (`ownTranslation`), and the contributions
     * are reported one by one: a merge reads several files, and any of them moving matters.
     *
     * ⚠ The shape mirrors the mod's own `sync/state` (`file_hash` per translation): the same
     * question already has an answer over there, and two vocabularies for "is my copy current"
     * would be one too many.
     */
    public function state(Request $request, string $uuid): \Illuminate\Http\JsonResponse
    {
        $main = $this->ownTranslation($uuid);

        $branches = Translation::where('file_uuid', $uuid)
            ->where('visibility', 'branch')
            ->where('id', '!=', $main->id)
            ->get(['id', 'file_hash']);

        return response()->json([
            'file_hash' => $main->file_hash,
            'branches' => $branches->pluck('file_hash', 'id'),
        ], 200, ['Cache-Control' => 'no-store, private']);
    }

    /**
     * Show the editor for the caller's own translation in this lineage.
     * Branches get the edit mode only; merge is the Main's view.
     */
    public function show(Request $request, string $uuid)
    {
        $main = $this->ownTranslation($uuid);
        // Visibility, not isMain(): that helper also requires being the oldest
        // row of the lineage, which says nothing about who owns the Main here
        // (and ties the answer to creation-timestamp ordering).
        $isMain = $main->visibility === 'public';

        // Mode: 'edit' = my own lines only, 'merge' = with branches (Main only).
        // A branch has nothing to merge, so it never leaves edit mode.
        $mode = $isMain ? $request->input('mode', 'merge') : 'edit';

        // Check if branches exist (lightweight count for switcher visibility)
        $hasBranches = $isMain && Translation::where('file_uuid', $uuid)
            ->where('visibility', 'branch')
            ->exists();

        if ($mode === 'edit') {
            // Edit mode: no branches loaded
            $branches = collect();
            $selectedBranches = collect();
        } else {
            // Merge mode: load all branches (best rated first, unreviewed before reviewed)
            $branches = Translation::where('file_uuid', $uuid)
                ->where('visibility', 'branch')
                ->with('user:id,name')
                ->orderByRaw('CASE WHEN reviewed_hash IS NULL OR file_hash != reviewed_hash THEN 0 ELSE 1 END')
                ->orderByDesc('main_rating')
                ->orderBy('updated_at', 'desc')
                ->get();

            // Default: select only unreviewed branches (never reviewed or modified since)
            $defaultIds = $branches->filter(function ($b) {
                return !$b->reviewed_hash || $b->file_hash !== $b->reviewed_hash;
            })->pluck('id')->toArray();

            // "None" has to be distinguishable from "has not chosen yet", and an absent
            // parameter says both. Unticking every box therefore submitted nothing, fell back on
            // the default, and handed back the whole selection — the one button that could not
            // do what it said. The form states that a choice was made; the choice itself may be
            // empty.
            $hasChosen = $request->boolean('branches_chosen');
            $selectedIds = $hasChosen ? $request->input('branches', []) : $request->input('branches', $defaultIds);
            if (is_string($selectedIds)) {
                $selectedIds = explode(',', $selectedIds);
            }
            $selectedIds = array_map('intval', array_filter($selectedIds));
            $selectedBranches = $branches->whereIn('id', $selectedIds);
        }

        // Content, filtering, search, sort and windowing are client-side
        // (shared translation-editor core, same as merge-preview and
        // edit-session): the page only renders the frame and the client
        // fetches the data endpoint below.
        return view('merge.show', compact(
            'main',
            'branches',
            'selectedBranches',
            'uuid',
            'mode',
            'hasBranches',
            'isMain'
        ));
    }

    /**
     * Stream the merge data for the client-side editor: Main content plus
     * the selected branches. Same access rule as show() (Main owner only).
     *
     * GET /translations/{uuid}/merge/data?mode=&branches[]=
     */
    public function data(Request $request, string $uuid)
    {
        $main = $this->ownTranslation($uuid);

        // Same rule as show(): a branch only ever gets its own content
        $mode = $main->visibility === 'public' ? $request->input('mode', 'merge') : 'edit';

        $branchesPayload = [];
        if ($mode !== 'edit') {
            $selectedIds = $request->input('branches', []);
            if (is_string($selectedIds)) {
                $selectedIds = explode(',', $selectedIds);
            }
            $selectedIds = array_map('intval', array_filter((array) $selectedIds));

            if (!empty($selectedIds)) {
                $selectedBranches = Translation::where('file_uuid', $uuid)
                    ->where('visibility', 'branch')
                    ->whereIn('id', $selectedIds)
                    ->with('user:id,name')
                    ->get();

                foreach ($selectedBranches as $branch) {
                    $branchesPayload[] = [
                        'id' => $branch->id,
                        'name' => $branch->user->name ?? '',
                        // Read/unread, so the screen can show it and offer to change it.
                        'read' => $branch->reviewed_hash === $branch->file_hash,
                        'human_count' => $branch->human_count,
                        'validated_count' => $branch->validated_count,
                        'ai_count' => $branch->ai_count,
                        // The shares as the model computes them, so a branch's bar cannot say
                        // something else than that same branch's card elsewhere on the site.
                        'shares' => $branch->qualityShares(),
                        'content' => $this->loadTranslationContent($branch),
                        'format' => (int) $branch->format_version,
                        // Settings live in the metadata keys that loadTranslationContent strips,
                        // so they travel apart. Until now a Main could see THAT a branch's fonts
                        // differed but never which one, and accepting every line accepted none
                        // of them — the merge silently kept the Main's own settings.
                        'settings' => $this->translationService->comparableSettingsOf($branch),

                        // What the contributor SAYS about their work, apart from the work.
                        //
                        // 🔴 A contribution can carry a clearer description or the link to the
                        // fonts it needs, and until now the Main had no way to see either: the
                        // merge dealt in lines and file settings only, so those two were written
                        // by their author and read by nobody.
                        //
                        // ⚠ Its OWN link, never getEffectiveResourcesUrl(): a branch with none
                        // shows its Main's, and offering the Main to take back its own link
                        // would be an entry that says nothing.
                        'notes' => $branch->notes,
                        'resources_url' => $branch->resources_url,

                        // What the Main's owner already thinks of this contribution, in stars.
                        // Used to break a tie between two contributions offering the same
                        // quality of work on one line: a reviewer who has judged a contributor
                        // once should not be asked to judge them again line by line.
                        //
                        // Null resets itself when the branch's file changes (Translation's
                        // saving hook), so a rating never speaks for work it never saw.
                        'main_rating' => $branch->main_rating,
                    ];
                }
            }
        }

        return response()->json([
            'main' => $this->loadTranslationContent($main),
            // The format each file is written in: the page reads links only in the format 2
            'main_format' => (int) $main->format_version,
            'main_owner' => $main->user->name ?? '',
            'main_settings' => $this->translationService->comparableSettingsOf($main),
            'main_notes' => $main->notes,
            'main_resources_url' => $main->resources_url,
            'branches' => $branchesPayload,
        ], 200, [
            'Cache-Control' => 'no-store, private',
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /**
     * Apply merge selections to the Main translation.
     */
    public function apply(Request $request, string $uuid)
    {
        $user = auth()->user();
        $main = $this->ownTranslation($uuid);

        // Decode JSON-encoded data (sent as JSON strings to avoid Laravel TrimStrings
        // corrupting translation keys that contain leading/trailing whitespace)
        $selections = [];
        $deletions = [];
        $tagChanges = [];

        if ($request->filled('selections_json')) {
            $selections = json_decode($request->input('selections_json'), true);
            if (!is_array($selections)) {
                return back()->withErrors(['error' => 'Invalid selections data.']);
            }
        }
        if ($request->filled('deletions_json')) {
            $deletions = json_decode($request->input('deletions_json'), true);
            if (!is_array($deletions)) {
                return back()->withErrors(['error' => 'Invalid deletions data.']);
            }
        }
        if ($request->filled('tag_changes_json')) {
            $tagChanges = json_decode($request->input('tag_changes_json'), true);
            if (!is_array($tagChanges)) {
                return back()->withErrors(['error' => 'Invalid tag changes data.']);
            }
        }

        // Validate structure
        foreach ($selections as $sel) {
            if (!isset($sel['key'], $sel['tag'], $sel['source']) || !array_key_exists('value', $sel)) {
                return back()->withErrors(['error' => 'Invalid selection entry.']);
            }
            if (!in_array($sel['tag'], ['H', 'A', 'V', 'M', 'S'], true)) {
                return back()->withErrors(['error' => 'Invalid tag value.']);
            }
            // ⚠ A tag set by hand now rides in its row's own entry (`source: tagchange`), where
            // resolveMergedTag writes it AS IS — no H forcing, no A → V promotion. The dropdown
            // offers three gestures and no more, and that restriction used to live on the separate
            // channel: it moves here rather than being lost with it.
            if ($sel['source'] === 'tagchange' && !in_array($sel['tag'], ['V', 'A', 'S'], true)) {
                return back()->withErrors(['error' => 'Invalid tag change value.']);
            }
            // The fields of a line taken from a contribution travel with it, or the line arrives
            // without its terms and links. A malformed object is refused, never dropped.
            try {
                TranslationService::takenFields($sel);
            } catch (\InvalidArgumentException $e) {
                return back()->withErrors(['error' => 'Invalid selection fields.']);
            }
        }
        // ⚠ **The old separate channel, kept for reading only.** The page stopped filling it: a tag
        // set by hand travels in its row's own entry above. What still arrives here comes from a tab
        // that was open with the previous script when this shipped, and dropping it would lose that
        // person's work in silence. Nothing new is built on it.
        foreach ($tagChanges as $change) {
            if (!isset($change['key'], $change['tag']) || !array_key_exists('value', $change)) {
                return back()->withErrors(['error' => 'Invalid tag change entry.']);
            }
            // V = validate, A = invalidate, S = skip — the three explicit
            // tag gestures offered by every editor's dropdown
            if (!in_array($change['tag'], ['V', 'A', 'S'], true)) {
                return back()->withErrors(['error' => 'Invalid tag change value.']);
            }
        }

        // Settings taken from a branch: { "<branchId>": { "fonts:Title": true, ... } }.
        // Keyed by branch because a merge can carry several at once, and two of them may hold
        // the same setting with different values — the Main has to say WHOSE it takes.
        $settingChoices = [];
        if ($request->filled('settings_json')) {
            $settingChoices = json_decode($request->input('settings_json'), true);
            if (!is_array($settingChoices)) {
                return back()->withErrors(['error' => 'Invalid settings data.']);
            }
        }

        // What the Main takes of what its contributors SAY about their work: { "notes": "…" }.
        //
        // ⚠ Values, not "take branch N's". The page pre-fills each field with the contribution's
        // wording and lets the Main adjust it before taking — a description written for a
        // contribution rarely reads right at the head of a lineage. So what arrives here is the
        // final text, exactly as for a translation line edited in the same screen.
        $publication = [];
        if ($request->filled('publication_json')) {
            $publication = json_decode($request->input('publication_json'), true);
            if (!is_array($publication)) {
                return back()->withErrors(['error' => 'Invalid publication data.']);
            }
        }

        // Must have at least one change
        if (empty($selections) && empty($deletions) && empty($tagChanges) && empty($settingChoices)
            && empty($publication)) {
            return back()->withErrors(['error' => 'No changes to apply.']);
        }

        // Load current Main content
        $path = $main->getSafeFilePath();
        if (!$path || !file_exists($path)) {
            return back()->withErrors(['error' => 'Translation file not found.']);
        }

        $rawContent = file_get_contents($path);
        // Normalize line endings in file content before parsing
        $rawContent = $this->translationService->normalizeContent($rawContent);
        $content = json_decode($rawContent, true);
        $before = $content;
        if (!is_array($content)) {
            return back()->withErrors(['error' => 'Invalid translation file format.']);
        }

        // 🔴 A line is never saved empty — the same rule as the live editor and both comparisons
        // (TranslationService::emptiesALine; decided by the user for every editor, 2026-11-22). Refused as
        // a whole, before anything is written. Skipping a captured line stays possible: it empties nothing.
        foreach ($selections as $i => $sel) {
            $emptyKey = LineEndings::toLf($sel['key']);
            if (TranslationFileKeys::writable($emptyKey, $content) && TranslationService::emptiesALine($sel, $content, $emptyKey)) {
                return back()->withErrors(["selections.$i.value" => __('editor.empty_line_refused')]);
            }
        }

        // Apply modifications
        $modifiedCount = 0;
        $modifiedKeys = [];
        $answeredKeys = [];
        $conflicts = [];
        if (!empty($selections)) {
            foreach ($selections as $sel) {
                // Normalize line endings: \r\n -> \n (forms may convert line endings)
                $key = LineEndings::toLf($sel['key']);
                $value = $this->translationService->normalizeContent($sel['value']);
                $tag = $sel['tag'];
                $source = $sel['source'];

                // Concurrent change guard.
                //
                // The file is re-read at save time, so untouched lines already
                // keep whatever arrived meanwhile — but a line edited on BOTH
                // sides used to be overwritten in silence. That is the normal
                // multi-device case: correcting on a laptop while the game
                // uploads captures from the desktop.
                //
                // The page sends the value it loaded ("base"), which is exactly
                // the common ancestor: if the file no longer holds it, someone
                // else wrote there first. Such lines are left alone and
                // reported; everything else still applies, so a conflict on one
                // line never costs the work done on the others.
                if (array_key_exists('base', $sel)) {
                    $base = $this->translationService->normalizeContent((string) $sel['base']);
                    $current = isset($content[$key])
                        ? (is_array($content[$key]) ? ($content[$key]['v'] ?? '') : $content[$key])
                        : null;

                    if ($current !== null && $current !== $base && $current !== $value) {
                        $conflicts[] = $key;
                        continue;
                    }
                }

                // Shared rule — see TranslationService::resolveMergedTag.
                //
                // ⚠ `auto` means the screen answered this row rather than the owner: it is kept as
                // it is, tag untouched. Absent on an older client, which only ever sent rows
                // somebody had picked — so the default is "claimed", and nothing changes for them.
                $tag = TranslationService::resolveMergedTag(
                    $tag, $source, claimed: !($sel['auto'] ?? false));

                // The ONE reconstructor: keeps "i" and every field the line already holds, or
                // — for a line taken from a contribution — replaces them with the ones it came with
                $content[$key] = TranslationService::rebuildEntry(
                    $content[$key] ?? null, $value, $tag, TranslationService::takenFields($sel));
                $modifiedKeys[] = $key;
                $answeredKeys[$key] = true;
            }
        }

        // Apply deletions
        $deletedCount = 0;
        if (!empty($deletions)) {
            foreach ($deletions as $key) {
                // Normalize line endings: \r\n -> \n
                $key = LineEndings::toLf($key);
                // Only delete non-metadata keys that exist
                if (isset($content[$key]) && TranslationFileKeys::isLineEntry($key, $content[$key])) {
                    unset($content[$key]);
                    $deletedCount++;
                }
            }
        }

        // Apply tag changes (skip/invalidate)
        // Tag changes are explicit tag modifications without changing the value
        $tagChangedCount = 0;
        if (!empty($tagChanges)) {
            foreach ($tagChanges as $change) {
                $key = LineEndings::toLf($change['key']);
                $newTag = $change['tag'];
                $value = $this->translationService->normalizeContent($change['value']);

                // Only process non-metadata keys that exist
                if (isset($content[$key]) && TranslationFileKeys::isLineEntry($key, $content[$key])) {
                    // Get current value
                    $currentValue = is_array($content[$key])
                        ? ($content[$key]['v'] ?? '')
                        : $content[$key];

                    // Update with new tag, keep the value (and the ordering index "i")
                    $content[$key] = TranslationService::rebuildEntry($content[$key], $currentValue, $newTag);
                    $modifiedKeys[] = $key;
                    $tagChangedCount++;
                }
            }
        }

        // 🔴 How many lines this merge CHANGED — not how many answers arrived. The page sends one entry
        // per answered row, and the contested ones arrive answered by « keep the Main », written back as
        // they were: counting the entries told 6 where the button said 3. A line counts when what it ends
        // as is not what the Main held before, by the one rule every count on the site uses (the words,
        // the tag AND the fields: MergeRules::same).
        $modifiedCount = count(array_filter(
            array_keys($answeredKeys),
            fn ($key) => array_key_exists($key, $content)
                && (!array_key_exists($key, $before) || !MergeRules::same($before[$key], $content[$key]))
        ));

        // A line of the format 2 taken into a Main of the format 1 raises the Main (TranslationService::stampedAsItHolds)
        $content = TranslationService::stampedAsItHolds($content);

        // What any writer owes the file, asked of every line this merge rebuilt — before anything is
        // written (TranslationService::refusalOfWrite). The whole merge is refused, naming the line.
        if ($refusal = $this->translationService->refusalOfWrite($content, $modifiedKeys, $before)) {
            return back()->withErrors(['error' => $refusal['words']]);
        }

        // Settings taken from branches. Each winning entry is COPIED from the branch's own file
        // — what the page showed is a readable summary that drops fields it never renders.
        // Branches are applied in the order the Main picked them; two branches offering the same
        // setting resolve by that order, which is the only one the Main expressed.
        $settingsTaken = 0;
        foreach ($settingChoices as $branchId => $keys) {
            if (!is_array($keys) || empty($keys)) {
                continue;
            }

            // Only a branch of THIS translation, and only one the Main owns the lineage of
            $branch = Translation::where('file_uuid', $uuid)
                ->where('visibility', 'branch')
                ->where('id', (int) $branchId)
                ->first();
            if (!$branch) {
                continue;
            }

            $branchPath = $branch->getSafeFilePath();
            if (!$branchPath || !file_exists($branchPath)) {
                continue;
            }

            $branchJson = json_decode(
                $this->translationService->normalizeContent(file_get_contents($branchPath)),
                true
            );
            if (!is_array($branchJson)) {
                continue;
            }

            // applySettingSelections copies from its second argument when told 'local'
            $picks = [];
            foreach (array_keys($keys) as $settingKey) {
                $picks[$settingKey] = 'local';
            }

            $content = $this->translationService->applySettingSelections($content, $branchJson, $picks);
            $settingsTaken += count($picks);
        }

        // Save the file
        $jsonFlags = JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;
        file_put_contents($path, json_encode($content, $jsonFlags));

        // Recalculate counters and hash
        // ⚠ Both hashes, always together: content_hash is what tells whether this file is
        //    somebody else's, and one left behind by a write is a check reading old content.
        // ⚠ A merge that raised the format remembers the version LEFT first (hashFor serves it to a client that reads no further)
        $main->rememberFormatLeft(Translation::formatOf($content));
        $main->file_hash = $main->computeHash();
        $main->content_hash = $main->computeContentHash();
        $main->format_version = Translation::formatOf($content);
        $tagCounts = Translation::extractTagCounts($content);
        $main->human_count = $tagCounts['human_count'];
        $main->validated_count = $tagCounts['validated_count'];
        $main->ai_count = $tagCounts['ai_count'];
        $main->capture_count = $tagCounts['capture_count'];
        $main->skipped_count = $tagCounts['skipped_count'];
        $main->broken_placeholder_count = $tagCounts['broken_placeholder_count'];
        $main->line_count = count(TranslationFileKeys::lineKeys($content));

        // ⚠ Two fields and no more. `status` is deliberately absent: whether a translation is
        // finished descends from the Main to its contributions, never the other way, and every
        // other write path in the project enforces that. A merge is not the place to reverse it.
        //
        // ⚠ Validated here rather than trusted: this text goes on the Main's public page, and it
        // arrives from a form. Same limits as everywhere else it can be written.
        if (isset($publication['notes']) && is_string($publication['notes'])) {
            $main->notes = mb_substr($publication['notes'], 0, 1000) ?: null;
        }
        if (isset($publication['resources_url']) && is_string($publication['resources_url'])) {
            $url = trim($publication['resources_url']);
            if ($url === '') {
                $main->resources_url = null;
            } elseif (ResourcesLink::pointsToProgram($url)) {
                // The same guard as every other place the link is written (App\Rules\ResourcesLink).
                return back()->withErrors(['error' => __('upload.resources_url_program')]);
            } elseif (filter_var($url, FILTER_VALIDATE_URL)
                      && in_array(parse_url($url, PHP_URL_SCHEME), ['http', 'https'], true)
                      && mb_strlen($url) <= 2048) {
                $main->resources_url = $url;
            } else {
                return back()->withErrors(['error' => 'Invalid resources URL.']);
            }
        }

        $main->save();

        // 🔴 **Read, in the mail sense — and marked by the ACTION, never by the opening.**
        //
        // `reviewed_hash` had a single writer: the 1-to-5 mark. So a Main who went through a
        // contribution and took nothing could only stop it coming back by GRADING it — the one
        // thing they should not have to do, since the mark is a private judgement about a person
        // over time while this is a fact about one state of one file. And the contributor was
        // told the Main "does not seem interested" in work the Main had read.
        //
        // ⚠ **Why saving and not opening.** Opening a contribution of two thousand lines is not
        // reading it, and the two mistakes do not cost the same: marking read by accident takes
        // somebody's work out of the queue silently, marking unread by accident costs a reminder.
        // Saving a merge with a contribution on screen IS having arbitrated with it in view. The
        // case this leaves out — read it, take nothing, save nothing — is covered by the
        // read/unread control, which is explicit and reversible.
        //
        // ⚠ Only the branches ON SCREEN. Hiding one is closing it, so an unchecked contribution
        // was not arbitrated and keeps its place in the queue.
        //
        // ⚠ It re-arms itself: new work changes file_hash, and `file_hash !== reviewed_hash` makes
        // the contribution unread again — a new message in the same thread. timestamps stay off,
        // for the reason given below on merged_at.
        //
        // 🔴 **The version that was ON SCREEN, not the one the server holds now** (2026-11-22). A
        // contributor can send a new version while the Main has the page open; marking the current
        // hash read took that new work out of the queue unseen. The page sends the hash it was
        // rendered with (`branch_hashes`); a branch that moved since stays unread and comes back.
        // A page without them (a tab open before this shipped) keeps the old behaviour.
        $onScreenIds = $request->input('branches', []);
        if (is_string($onScreenIds)) {
            $onScreenIds = explode(',', $onScreenIds);
        }
        $onScreenIds = array_map('intval', array_filter((array) $onScreenIds));
        $shownHashes = $request->input('branch_hashes');
        $shownHashes = is_array($shownHashes) ? $shownHashes : null;

        if (!empty($onScreenIds)) {
            Translation::whereIn('id', $onScreenIds)
                ->where('file_uuid', $uuid)
                ->where('visibility', 'branch')
                ->get()
                ->each(function (Translation $branch) use ($shownHashes) {
                    if ($branch->reviewed_hash === $branch->file_hash) {
                        return;
                    }
                    if ($shownHashes !== null && ($shownHashes[$branch->id] ?? null) !== $branch->file_hash) {
                        return;
                    }
                    $branch->timestamps = false;
                    $branch->reviewed_hash = $branch->file_hash;
                    $branch->reviewed_at = now();
                    $branch->save();
                });
        }

        // Tell each contributor whose lines were actually merged (per-branch counts
        // from the selections' source markers: 'branch_{id}')
        $mergedPerBranch = [];
        $takenKeys = [];
        foreach ($selections as $sel) {
            if (preg_match('/^branch_(\d+)$/', $sel['source'] ?? '', $m)) {
                $branchId = (int) $m[1];
                $mergedPerBranch[$branchId] = ($mergedPerBranch[$branchId] ?? 0) + 1;
                $takenKeys[$branchId][] = LineEndings::toLf($sel['key']);
            }
        }
        if (!empty($mergedPerBranch)) {
            $branches = Translation::whereIn('id', array_keys($mergedPerBranch))
                ->where('file_uuid', $uuid)
                ->with('user')
                ->get();
            foreach ($branches as $branch) {
                // Stamped on the BRANCH, not on the Main: the question it answers is "has this
                // contribution ever been taken in", and it is asked from the contributor's side.
                // The column was added with the lineage migration and nothing had ever written
                // it, so "the Main is ignoring you" could not be told apart from "the Main has
                // not merged anything yet" — the difference between being overlooked and being
                // early. timestamps stay off: merging is not a content change, and touching
                // updated_at here would move the branch in every list ordered by freshness.
                $branch->timestamps = false;
                $branch->merged_at = now();
                // A running total, not an inventory: a line later replaced by another branch or
                // rewritten by the Main still counts. What is measured is a contribution over
                // time, not what survives of it in today's file.
                $branch->merged_lines_total += $mergedPerBranch[$branch->id];
                $branch->save();

                if ($branch->user && $branch->user_id !== $user->id) {
                    $branch->user->notify(new BranchMerged(
                        $main,
                        $mergedPerBranch[$branch->id],
                        $this->termsAmongTaken($branch, $takenKeys[$branch->id] ?? [], $before),
                    ));
                }
            }
        }

        // The lines changed from the site's editor — the author's own corrections, and on a Main
        // the lines taken from its branches (branch id => lines taken). Only when the file actually
        // changed: a save that only edited the description is a details change, logged as such.
        if ($main->wasChanged('file_hash')) {
            TranslationFlows::log(TranslationFlows::CONTENT_SAVED, $main, [
                'how' => 'site_editor',
                'modified' => $modifiedCount,
                'deleted' => $deletedCount,
                'tags' => $tagChangedCount,
                'branches_taken' => $mergedPerBranch,
                'line_count' => $main->line_count,
            ]);
        }

        // Signal SSE via Redis pub/sub — Node.js relays to connected mods
        $activeTokens = MergePreviewToken::where('translation_id', $main->id)
            ->where('expires_at', '>', now())
            ->get();
        foreach ($activeTokens as $mergeToken) {
            SsePublisher::mergeCompleted($mergeToken->token, [
                'translation_id' => $main->id,
                'file_hash' => $main->file_hash,
                'line_count' => $main->line_count,
            ]);
        }
        SsePublisher::translationUpdated($main->id, [
            'file_hash' => $main->file_hash,
            // The relay holds it back from a stream that reads no further (App\Support\TranslationFormat).
            'format_version' => $main->format_version,
            'line_count' => $main->line_count,
            'vote_count' => $main->vote_count,
            'updated_at' => $main->updated_at->toIso8601String(),
        ]);

        // Build success message
        // The same sentence the comparison screen says for the same fact (TranslationController), one
        // number: the lines changed, the lines deleted and the tags set by hand.
        $changes = $modifiedCount + $deletedCount + $tagChangedCount;
        $successMessage = $changes > 0
            ? trans_choice('merge_preview.save_success', $changes, ['count' => $changes])
            : null;

        // Preserve query parameters (sort, search, page, filters, branches)
        //
        // ⚠ `w` is the sitting: the page keeps how it was being read (filters, search, sort,
        // pinned column) under that id, and reads it back from the URL. Dropped here, the save's
        // own redirect reset every filter the person had set.
        $queryParams = $request->only([
            'mode', 'sort', 'dir', 'search', 'scope', 'page',
            'branches', 'new_keys', 'difference',
            'human', 'validated', 'ai', 'skipped', 'mod_ui',
            'w',
        ]);

        $redirect = redirect()
            ->route('translations.merge', array_merge(['uuid' => $uuid], array_filter($queryParams, fn($v) => $v !== null)));

        if ($successMessage) {
            $redirect->with('success', $successMessage);
        }

        // Named, not just counted: knowing WHICH lines were left alone is the
        // difference between "check everything again" and "look at these three"
        if ($conflicts) {
            $redirect->with('warning', trans_choice('merge.conflicts_skipped', count($conflicts), [
                'count' => count($conflicts),
                'keys' => collect($conflicts)->take(5)->implode(', ')
                    . (count($conflicts) > 5 ? '…' : ''),
            ]));
        }

        return $redirect;
    }

    /**
     * How many of the lines taken from a contribution are terms: among the keys taken from `$branch`
     * (the same selections `merged_count` counts), those the socle lists as a term that differs between
     * the Main as it was before this merge and the contribution (`changed` or `added`). So never more
     * than the lines the notification already says. Null when the contribution's file cannot be read:
     * absent means "not told", never "none".
     *
     * @param  list<string>  $keys
     * @param  array<string, mixed>  $mainBefore
     */
    private function termsAmongTaken(Translation $branch, array $keys, array $mainBefore): ?int
    {
        $theirs = $this->loadTranslationContent($branch);
        if ($theirs === []) {
            return null;
        }

        $mine = [];
        $taken = [];
        foreach (array_unique($keys) as $key) {
            if (array_key_exists($key, $mainBefore)) {
                $mine[] = ['key' => $key, 'line' => $mainBefore[$key]];
            }
            if (array_key_exists($key, $theirs)) {
                $taken[] = ['key' => $key, 'line' => $theirs[$key]];
            }
        }

        $differing = MergeRules::termsThatDiffer($mine, Translation::formatOf($mainBefore), $taken, (int) $branch->format_version);

        return count(array_filter($differing, fn ($d) => $d['difference'] !== 'removed'));
    }

    /**
     * Load translation content from file, excluding metadata keys.
     */
    private function loadTranslationContent(Translation $translation): array
    {
        $path = $translation->getSafeFilePath();
        if (!$path || !file_exists($path)) {
            return [];
        }

        $rawContent = file_get_contents($path);
        // Normalize line endings to prevent key mismatches
        $rawContent = $this->translationService->normalizeContent($rawContent);
        $content = json_decode($rawContent, true);
        if (!is_array($content)) {
            return [];
        }

        // Filter out metadata keys (TranslationFileKeys)
        return array_filter(
            $content,
            fn($v, $k) => TranslationFileKeys::isLineEntry($k, $v),
            ARRAY_FILTER_USE_BOTH
        );
    }






    /**
     * Mark a contribution read or unread, by hand (Main owner only).
     *
     * 🔴 **The other half of "opened is read".** A mail client marks on opening AND lets you put a
     * message back — because reading is not always deciding: the Main may open a contribution,
     * be interrupted, and want it back in the queue. Without the way back, the automatic mark
     * would be a trap rather than a convenience.
     *
     * ⚠ Nothing here is a judgement. Read means read; taking nothing from a contribution says the
     * Main already had those lines or preferred another wording, and neither this endpoint nor
     * anything it writes records which.
     */
    public function readBranch(Request $request, Translation $translation)
    {
        $user = auth()->user();
        $main = $translation->getMain();

        if (!$main || $main->user_id !== $user->id || $translation->id === $main->id) {
            return response()->json(['success' => false, 'error' => __('rating.not_main_owner')], 403);
        }

        $read = $request->boolean('read');

        // ⚠ Same as on opening: reading is not a content change, so it must not move the branch in
        // any list ordered by freshness.
        $translation->timestamps = false;
        $translation->reviewed_hash = $read ? $translation->file_hash : null;
        // ⚠ The date is only ever moved FORWARD, never cleared: putting a contribution back in the
        // queue does not undo having read it on the 12th, and "read on the 12th, new work since"
        // is exactly what the list needs to say.
        if ($read) {
            $translation->reviewed_at = now();
        }
        $translation->save();

        return response()->json([
            'success' => true,
            'read' => $read,
            'reviewed_at' => $translation->reviewed_at?->toIso8601String(),
        ]);
    }

    /**
     * Rate a branch translation (Main owner only).
     * Stores the rating and the hash of the branch at the time of review.
     */
    public function rateBranch(Request $request, Translation $translation)
    {
        $user = auth()->user();

        // Get the Main translation for this branch
        $main = $translation->getMain();

        // Verify the current user is the Main owner
        if (!$main || $main->user_id !== $user->id) {
            return response()->json([
                'success' => false,
                'error' => __('rating.not_main_owner'),
            ], 403);
        }

        // Verify this is actually a branch (not the Main itself)
        if ($translation->id === $main->id) {
            return response()->json([
                'success' => false,
                'error' => __('rating.cannot_rate_main'),
            ], 400);
        }

        // Validate rating (1-5 or null to clear)
        $validated = $request->validate([
            'rating' => 'nullable|integer|min:1|max:5',
        ]);

        $rating = $validated['rating'] ?? null;

        // 🔴 **A mark and a review are two different facts, and clearing one is not clearing the
        // other.** The mark says whether this person contributes well OVER TIME; only the Main
        // ever sees it. `reviewed_hash` says a given state of a given file has been looked at.
        // Written as `$rating !== null ? … : null`, taking a mark back also un-read the
        // contribution — it came straight back into the queue, and the contributor was told the
        // Main did not seem interested in work the Main had read and graded.
        //
        // Marking still implies having looked, so it stamps the review. Removing the mark leaves
        // it alone: what was seen stays seen.
        $translation->main_rating = $rating;
        if ($rating !== null) {
            $translation->reviewed_hash = $translation->file_hash;
            $translation->reviewed_at = now();
        }
        $translation->save();

        return response()->json([
            'success' => true,
            'rating' => $translation->main_rating,
            'reviewed_hash' => $translation->reviewed_hash,
        ]);
    }
}

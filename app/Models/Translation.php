<?php

namespace App\Models;

use App\Services\TranslationService;
use App\Support\Placeholders;
use App\Support\TranslationFileKeys;
use App\Support\TranslationFormat;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

class Translation extends Model
{
    protected $fillable = [
        'game_id',
        // How the game was identified: what the publishing machine read, what the person chose —
        // see the migration that added them.
        'game_read',
        'game_pick',
        // A branch held until its author confirms the game its Main moved to — see the migration.
        'game_switch_pending',
        'user_id',
        'parent_id',
        // Written once, at the fork, and never touched again — see the migration
        'origin_translation_id',
        'origin_user_id',
        'origin_resolved_lines',
        'origin_file_hash',
        'merged_at',
        'merged_lines_total',
        'source_language',
        'target_language',
        'line_count',
        'capture_count',
        'skipped_count',
        'broken_placeholder_count',
        'human_count',
        'validated_count',
        'ai_count',
        'main_rating',
        'reviewed_hash',
        'reviewed_at',
        'status',
        'visibility',
        'accepts_branches',
        // 'type' is now a computed attribute from HVASM stats
        'notes',
        'resources_url',
        'file_path',
        'file_uuid',
        'file_hash',
        // The same content without the lineage identifier — see computeContentHash().
        'content_hash',
        'merged_main_hash',
        // The file's format (its _engine_version) — see the migration that added it.
        'format_version',
        'older_format_hashes',
        'font_config',
        'settings_summary',
    ];

    protected $casts = [
        'id' => 'integer',
        'game_id' => 'integer',
        'user_id' => 'integer',
        'parent_id' => 'integer',
        'origin_translation_id' => 'integer',
        'origin_user_id' => 'integer',
        'origin_resolved_lines' => 'integer',
        'merged_at' => 'datetime',
        'reviewed_at' => 'datetime',
        'accepts_branches' => 'boolean',
        'merged_lines_total' => 'integer',
        'line_count' => 'integer',
        'capture_count' => 'integer',
        'skipped_count' => 'integer',
        'broken_placeholder_count' => 'integer',
        'human_count' => 'integer',
        'validated_count' => 'integer',
        'ai_count' => 'integer',
        'main_rating' => 'integer',
        'download_count' => 'integer',
        'vote_count' => 'integer',
        'font_config' => 'array',
        'settings_summary' => 'array',
        'game_read' => 'array',
        'game_pick' => 'array',
        'game_switch_pending' => 'boolean',
        'content_updated_at' => 'datetime',
        'format_version' => 'integer',
        'older_format_hashes' => 'array',
    ];

    /**
     * Boot the model and register event listeners.
     */
    protected static function booted(): void
    {
        // Stamp when the translation itself changed. Deliberately keyed on
        // file_hash and not on updated_at: increment('vote_count') and
        // increment('download_count') touch updated_at, and a vote is not a
        // change to the translation.
        static::saving(function (Translation $translation) {
            if ($translation->isDirty('file_hash')) {
                $translation->content_updated_at = now();
            }
        });

        // Reset main_rating when a branch's file_hash changes (content was modified)
        static::updating(function (Translation $translation) {
            if ($translation->isDirty('file_hash') && $translation->main_rating !== null) {
                $translation->main_rating = null;
                $translation->reviewed_hash = null;
            }
        });

        // When public content changes, refresh games.updated_at (sitemap <lastmod>)
        // and ping IndexNow search engines. Covers every path: web upload, API
        // upload, merge apply, edit/delete, admin delete.
        $syncSearchEngines = function (Translation $translation) {
            $game = $translation->game;
            if ($game) {
                $game->touch();
                \App\Jobs\SubmitGameToIndexNow::dispatch($game->id);
            }
        };
        static::created(function (Translation $translation) use ($syncSearchEngines) {
            if ($translation->visibility === 'public') {
                $syncSearchEngines($translation);
            }
        });
        static::deleted(function (Translation $translation) use ($syncSearchEngines) {
            if ($translation->visibility === 'public') {
                $syncSearchEngines($translation);
                $translation->notifyBranchesOfOrphanhood();
            }
        });
        // What an author says about their translation, traced from here so that no path writing it
        // (the edit forms, the API, an upload, a saved merge) can forget — the Flows screen.
        static::updated(fn (Translation $translation) => \App\Support\TranslationFlows::detailsChanged($translation));

        static::updated(function (Translation $translation) use ($syncSearchEngines) {
            // Only content-level changes matter to search engines - not vote or
            // download counter increments, which fire 'updated' constantly.
            // getOriginal() still holds pre-save values inside this event, so a
            // public -> branch unpublish (page content changed too) is caught.
            if (!$translation->wasChanged(['file_hash', 'notes', 'status', 'visibility'])) {
                return;
            }
            if ($translation->visibility === 'public' || $translation->getOriginal('visibility') === 'public') {
                $syncSearchEngines($translation);
            }
        });
    }

    /**
     * Get the safe, validated file path.
     * Prevents path traversal attacks by ensuring the path stays within storage.
     */
    public function getSafeFilePath(): ?string
    {
        if (empty($this->file_path)) {
            return null;
        }

        // Files are stored in the private disk (storage/app/private/)
        $basePath = storage_path('app/private');
        $requestedPath = $basePath . '/' . $this->file_path;
        $fullPath = realpath($requestedPath);

        // Validate that the resolved path is within the storage/app/public directory
        // realpath() returns false for non-existent files, so also check the parent directory
        if (!$fullPath) {
            // File doesn't exist yet, validate the directory
            $dirPath = realpath(dirname($requestedPath));
            $realBasePath = realpath($basePath);
            if (!$dirPath || !$realBasePath || !Str::startsWith($dirPath, $realBasePath)) {
                return null;
            }
            return $requestedPath;
        }

        $realBasePath = realpath($basePath);
        if (!$realBasePath || !Str::startsWith($fullPath, $realBasePath)) {
            // Path traversal detected
            return null;
        }

        return $fullPath;
    }

    /**
     * Compute SHA256 hash of the translation content (normalized with sorted keys).
     * This ensures the hash is deterministic regardless of JSON key order.
     *
     * IMPORTANT: Must match C# ComputeContentHash() exactly:
     * - Include only translations (non-underscore keys) + _uuid
     * - Exclude other metadata (_game, _local_changes, etc.)
     */
    public function computeHash(): ?string
    {
        return $this->hashFile(withUuid: true);
    }

    /**
     * The stored file, fingerprinted the way TranslationService::computeContentHash does — read
     * that one for the whole reasoning. Here so that a row can be repaired from its file.
     *
     * ⚠ **Delegates rather than repeating the rule.** This class carried its own copy of the
     * file_hash rule and the two had already drifted once (underscore keys). One more copy, of a
     * rule that decides whether somebody may publish, is not a copy worth having.
     */
    public function computeContentHash(): ?string
    {
        $data = $this->readJson();

        return $data === null ? null : app(TranslationService::class)->computeContentHash($data);
    }

    private function readJson(): ?array
    {
        $safePath = $this->getSafeFilePath();
        if (!$safePath || !file_exists($safePath)) {
            return null;
        }

        $content = file_get_contents($safePath);
        if ($content === false) {
            return null;
        }

        $data = json_decode($content, true);

        return is_array($data) ? $data : null;
    }

    /**
     * The fingerprint of the stored file, which is what file_hash holds.
     *
     * 🔴 Its lines come from TranslationService::hashedLines, the same as the upload's: there used
     * to be a copy here, on the grounds that file_hash is a contract, and the copy had drifted on
     * line endings (see hashedLines). The flags are shared too (HASH_JSON_FLAGS).
     */
    private function hashFile(bool $withUuid): ?string
    {
        $data = $this->readJson();
        if ($data === null) {
            return null;
        }

        $hashData = TranslationService::hashedLines($data);

        $hashData['_uuid'] = $withUuid ? (string) ($data['_uuid'] ?? '') : '';

        return TranslationService::digest($hashData);
    }

    /**
     * Update the file hash from current file content.
     *
     * 🔴 **A REPAIR, never a change.** Every caller recomputes a value derived from a file nobody
     * touched: the two API endpoints fill it in when it was never stored, and the recalculate
     * command rebuilds it over the whole table. A plain save() made all three lie in three ways at
     * once — `updated_at` moved to the day of the repair, which the ranking still reads as
     * freshness and which a translation with no content date of its own shows as its last change;
     * the `updated` event fired, pinging IndexNow for a page that did not change; and that event
     * touches the GAME, moving its date too.
     *
     * ⚠ This has already cost real production data once: a maintenance script overwrote the true
     * update date of translations last worked on in April, and they have read as August since.
     * `saveQuietly()` alone does NOT prevent it — it silences the events and still writes the
     * timestamps. Both guards, or neither works.
     *
     * ⚠ Nothing that changes CONTENT comes through here. Uploading and writing a merge set
     * file_hash themselves, as part of a save that carries new lines and must be dated.
     *
     * @param string|null $hash A hash already computed by the caller, to avoid reading the file
     *                          twice. Recomputed here when absent.
     * @param string|null $contentHash Same, for the uuid-free fingerprint.
     */
    public function updateHash(?string $hash = null, ?string $contentHash = null): void
    {
        $this->file_hash = $hash ?? $this->computeHash();

        // ⚠ Filled by the same repair, because a row whose file_hash is right and whose
        // content_hash is empty is a row the duplicate check silently skips — and a check with a
        // hole in it reads exactly like a check that passed.
        $this->content_hash = $contentHash ?? $this->computeContentHash();

        $this->timestamps = false;
        $this->saveQuietly();
        $this->timestamps = true;
    }

    public const TYPES = [
        'ai' => 'Full AI Translation',
        'human' => 'Human Translation',
        'ai_corrected' => 'AI + Human Correction',
    ];

    public const VISIBILITY = [
        'public' => 'Public',
        'branch' => 'Branch (Private)',
    ];

    public const STATUSES = [
        'in_progress' => 'In Progress',
        'complete' => 'Complete',
    ];

    /**
     * Compute type from HVASM stats.
     * This replaces the stored 'type' column with a derived value.
     *
     * @return string 'human', 'ai_corrected', or 'ai'
     */
    public function getTypeAttribute(): string
    {
        $total = $this->human_count + $this->validated_count + $this->ai_count;

        if ($total === 0) {
            return 'ai'; // Default for empty/capture-only files
        }

        // If more than 50% is human-translated, it's a human translation
        if ($this->human_count > $total * 0.5) {
            return 'human';
        }

        // If there are validated or human entries, it's been human-reviewed
        if ($this->validated_count > 0 || $this->human_count > 0) {
            return 'ai_corrected';
        }

        // Otherwise it's pure AI
        return 'ai';
    }

    public function getTypeLabel(): string
    {
        return self::TYPES[$this->type] ?? $this->type;
    }

    public function getVisibilityLabel(): string
    {
        return self::VISIBILITY[$this->visibility] ?? $this->visibility;
    }

    public function game()
    {
        return $this->belongsTo(Game::class);
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public function parent()
    {
        return $this->belongsTo(Translation::class, 'parent_id');
    }

    public function forks()
    {
        return $this->hasMany(Translation::class, 'parent_id');
    }

    public function votes()
    {
        return $this->hasMany(Vote::class);
    }

    /**
     * Reports raised against this translation.
     *
     * Read to suspend a claim while it is in doubt — a translation declared finished stops being
     * COUNTED as finished while a report waits for a moderator. Nothing is hidden or removed by
     * a report on its own: an accusation is not a verdict.
     */
    public function reports()
    {
        return $this->hasMany(Report::class);
    }

    /**
     * Get the effective resources URL: own URL if set, otherwise parent's URL.
     * Forks inherit the parent's resources URL.
     */
    public function getEffectiveResourcesUrl(): ?string
    {
        if (!empty($this->resources_url)) {
            return $this->resources_url;
        }
        if ($this->parent_id && $this->parent) {
            return $this->parent->resources_url;
        }
        return null;
    }

    /**
     * When the translation itself last changed. Falls back to updated_at for
     * rows written before the column existed.
     */
    public function contentChangedAt(): \Illuminate\Support\Carbon
    {
        return $this->content_updated_at ?? $this->updated_at;
    }

    /**
     * Has this translation been worked on since it was first published?
     * A minute of slack absorbs the gap between the row's creation and the
     * stamp written in the same request.
     */
    public function hasBeenUpdatedSincePublication(): bool
    {
        if (!$this->created_at) {
            return false;
        }

        // Raw timestamps, not diffInSeconds(): Carbon 3 returns a SIGNED
        // difference, so the intuitive reading of a->diffInSeconds(b) is
        // negative here and the check silently never fired.
        return $this->contentChangedAt()->getTimestamp() - $this->created_at->getTimestamp() > 60;
    }

    /**
     * Decode this translation's stored file, or null when it is missing or
     * unreadable. Deliberately separate from computeHash(), which keeps its
     * own reading path: its output is compared against hashes already stored
     * in the wild and must not shift.
     */
    public function decodeFileContent(): ?array
    {
        $safePath = $this->getSafeFilePath();
        if (!$safePath || !file_exists($safePath)) {
            return null;
        }

        $content = file_get_contents($safePath);
        if ($content === false) {
            return null;
        }

        $data = json_decode($content, true);

        return is_array($data) ? $data : null;
    }

    /**
     * Host of the effective resources URL, for showing where a link leads
     * without making the reader parse a long URL. Null when there is no link.
     */
    public function getResourcesHost(): ?string
    {
        $url = $this->getEffectiveResourcesUrl();
        if (!$url) {
            return null;
        }

        return parse_url($url, PHP_URL_HOST) ?: null;
    }

    /**
     * Number of entries in one settings section of the summary, 0 when absent.
     * Reads the stored count, which is exact even when the preview is bounded.
     */
    public function settingsCount(string $section): int
    {
        return (int) ($this->settings_summary[$section]['count'] ?? 0);
    }

    /**
     * The settings sections, in display order. Shared by every screen that
     * lists or compares them so they never drift apart.
     */
    public const SETTINGS_SECTIONS = [
        'fonts',
        'font_rules',
        'images',
        'exclusions',
        'variables',
        'game_settings',
    ];

    /**
     * How many entries this translation carries in each settings section.
     * Reads the stored columns only — never the file.
     *
     * @return array<string,int> section => count (0 when absent)
     */
    /**
     * Is this font entry a deliberate setting, or just a font the mod happened
     * to meet in-game?
     *
     * FontManager records EVERY font it encounters, with default values. So
     * font_config is part settings, part discovery inventory — and the
     * inventory depends only on which screens the player walked through.
     * Counting it whole overstates what the author actually configured, and
     * makes two copies of the same translation look different for no reason.
     */
    public static function isDeliberateFontSetting(array $settings): bool
    {
        // Turned off, or given a fallback: unambiguously someone's decision
        if (($settings['enabled'] ?? true) === false || !empty($settings['fallback'])) {
            return true;
        }

        // The mod writes it only when somebody moved it off the default (mirror), so its
        // presence alone is a decision — same answer as the mod's TranslationSettings.IsDeliberate.
        if (!empty($settings['rtl_alignment']) && is_string($settings['rtl_alignment'])) {
            return true;
        }

        // Size is the subtle one. "scale" is the MATERIALIZED product — the automatic
        // design-scale times the deliberate percent — so a font the mod rescaled on its own
        // carries a scale != 1 that nobody chose. Only "size_percent" records the human choice.
        if (array_key_exists('size_percent', $settings)) {
            return abs(((float) $settings['size_percent']) - 1.0) > 0.001;
        }

        // Older files predate that split. Back then "scale" DID hold the deliberate percent —
        // but only when the automatic scaling was off, otherwise it is polluted by it and says
        // nothing about intent.
        if (!empty($settings['scale_auto'])) {
            return false;
        }

        return abs(((float) ($settings['scale'] ?? 1.0)) - 1.0) > 0.001;
    }

    /** Fonts the author actually configured (see isDeliberateFontSetting). */
    public function configuredFonts(): array
    {
        return array_filter(
            $this->font_config ?? [],
            fn ($settings) => is_array($settings) && self::isDeliberateFontSetting($settings)
        );
    }

    /** Fonts merely met in-game, carrying no setting of their own. */
    public function detectedFontCount(): int
    {
        return count($this->font_config ?? []) - count($this->configuredFonts());
    }

    public function settingsSectionCounts(): array
    {
        return [
            'fonts' => count($this->configuredFonts()),
            'font_rules' => $this->settingsCount('font_overrides'),
            'images' => $this->settingsCount('image_replacements'),
            'exclusions' => $this->settingsCount('exclusions'),
            'variables' => $this->settingsCount('variables'),
            'game_settings' => count($this->settings_summary['game_settings'] ?? []),
        ];
    }

    /**
     * Does this translation carry anything beyond its lines? Fonts live in
     * their own column, the rest in the summary.
     */
    public function hasSettings(): bool
    {
        return !empty($this->font_config) || !empty($this->settings_summary);
    }

    /**
     * Do the two translations carry different settings? Section counts alone
     * would miss a swap (one font replaced by another keeps the count), so
     * fonts are compared on their configured entries, not just their number.
     */
    public function settingsDifferFrom(self $other): bool
    {
        if ($this->configuredFonts() != $other->configuredFonts()) {
            return true;
        }

        return $this->settingsSectionCounts() !== $other->settingsSectionCounts();
    }

    /**
     * Image replacements point at PNG files that do NOT travel in the JSON:
     * the mod reads them from <mod folder>/images/. So a file declaring
     * replacements without a resources link is incomplete for whoever
     * downloads it — worth saying plainly rather than letting them find out
     * in-game.
     */
    public function hasUnreachableImageAssets(): bool
    {
        return $this->settingsCount('image_replacements') > 0
            && empty($this->getEffectiveResourcesUrl());
    }

    /**
     * Get the current user's vote for this translation
     */
    /**
     * Get the current user's vote for this translation.
     * Works with both web (auth()) and API (explicit user) contexts.
     */
    public function userVote()
    {
        if (!auth()->check()) {
            return null;
        }
        return $this->votes()->where('user_id', auth()->id())->first();
    }

    /**
     * Get a specific user's vote for this translation.
     * Used by API controllers where auth() may not be set.
     */
    public function userVoteFor(\App\Models\User $user)
    {
        return $this->votes()->where('user_id', $user->id)->first();
    }

    /**
     * May this user vote on this translation?
     *
     * Two refusals, and the second was missing entirely: nothing stopped an author from
     * upvoting their own work. It costs one request, it is invisible, and it feeds
     * ranking_score directly — in a catalogue whose highest score is a single vote, one
     * self-vote outranks every translation nobody thought to vote for.
     *
     * Branches are refused because they are private contributions, not published work.
     *
     * Lives here rather than in the two controllers that had a copy each: the mod and the
     * site must refuse the same things, and one of the two copies would drift.
     */
    public function canBeVotedBy(?\App\Models\User $user): bool
    {
        if (!$user || $this->visibility !== 'public') {
            return false;
        }

        return $this->user_id !== $user->id;
    }

    /**
     * Everything the mod needs to show a vote on this translation, and nothing it should have
     * to work out for itself.
     *
     * Two endpoints answer "what does the site know about this uuid" — sync/state, which feeds
     * the mod's current-translation card, and check-uuid, which the upload flow asks. They must
     * not describe a vote differently, so the block is built here once.
     */
    public function voteStateFor(?\App\Models\User $user): array
    {
        return [
            'target_id' => $this->id,
            'count' => $this->vote_count,
            // Their own vote, so the arrow is already coloured when the panel opens rather
            // than only after they vote a second time
            'user_vote' => $user ? $this->userVoteFor($user)?->value : null,
            'can_vote' => $this->canBeVotedBy($user),
        ];
    }

    /**
     * Vote on this translation.
     * Accepts an optional user parameter for API context where auth() is not available.
     */
    public function vote(int $value, ?\App\Models\User $user = null): void
    {
        $userId = $user ? $user->id : auth()->id();

        \DB::transaction(function () use ($value, $userId) {
            $existingVote = $this->votes()
                ->where('user_id', $userId)
                ->lockForUpdate()
                ->first();

            if ($existingVote) {
                if ($existingVote->value === $value) {
                    // Same vote = remove it
                    $existingVote->delete();
                    $this->decrement('vote_count', $value);
                } else {
                    // Different vote = change it
                    $existingVote->update(['value' => $value]);
                    $this->increment('vote_count', $value * 2); // -1 to 1 = +2, 1 to -1 = -2
                }
            } else {
                // New vote
                $this->votes()->create([
                    'user_id' => $userId,
                    'value' => $value,
                ]);
                $this->increment('vote_count', $value);
            }
        });
    }

    public function isComplete(): bool
    {
        return $this->status === 'complete';
    }

    /**
     * A Fork is a Main translation that was derived from another Main.
     * (Not a branch - branches are contributions to someone else's Main)
     *
     * 🔴 **Read from the origin, never from `parent_id`.** `parent_id` is the BRANCH link — the
     * Main a contribution hangs from — and both paths that make a fork set it to null (a branch
     * promoted on the site, an upload declaring `forked_from_id`). Reading it here labelled every
     * real fork "Main" on the list of one's own translations while the dashboard, the game page,
     * the API and the two clients credited "Forked from @x" from `origin_*` (2026-09-17). One
     * fact, one rule: {@see hasOrigin}, which also excludes a fork of one's own work — nobody is
     * credited for their own lines.
     */
    public function isFork(): bool
    {
        return $this->hasOrigin() && $this->isMain();
    }

    public function incrementDownloads()
    {
        $this->increment('download_count');
    }

    /**
     * Get the root translation of this lineage (first upload with this UUID)
     */
    public function getLineageRoot(): ?Translation
    {
        if (!$this->file_uuid) {
            return null;
        }

        return static::where('file_uuid', $this->file_uuid)
            ->orderBy('created_at', 'asc')
            ->first();
    }

    /**
     * Get all translations in the same lineage
     */
    public function lineage()
    {
        if (!$this->file_uuid) {
            return collect([$this]);
        }

        return static::where('file_uuid', $this->file_uuid)
            ->orderBy('created_at', 'asc')
            ->get();
    }

    /**
     * Check if this is the root translation of its lineage
     */
    public function isLineageRoot(): bool
    {
        $root = $this->getLineageRoot();
        return $root && $root->id === $this->id;
    }

    // =========================================
    // Main/Branch/Fork System
    // =========================================

    /**
     * Check if this translation is a branch (private contributor)
     */
    public function isBranch(): bool
    {
        return $this->visibility === 'branch';
    }

    /**
     * Check if this translation is a Main (public + lineage root)
     */
    public function isMain(): bool
    {
        return $this->visibility === 'public' && $this->isLineageRoot();
    }

    /**
     * Where this file stands in its lineage, in the one word the mod and the installer read.
     *
     * Published is 'main', anything else is 'branch'. Deliberately NOT isMain(): that one also
     * requires being the lineage ROOT, which a fork never is — and a fork is a main. Judging the
     * role on the root would demote every fork owner to contributor of a lineage they lead.
     *
     * Two endpoints answer this question — check-uuid before an upload, /me/translations for a
     * whole library at once — and a second copy of the rule is a second place to forget it. The
     * download endpoint kept its own copy of isReadableBy for exactly one release too long, and it
     * locked contributors out of their own work.
     */
    public function lineageRole(): string
    {
        return $this->visibility === 'public' ? 'main' : 'branch';
    }

    /**
     * The file's own bookkeeping — the underscore-prefixed keys (_uuid, _game, _source…).
     *
     * Only the metadata: the lines themselves are never loaded server-side any more. They are
     * sent whole to the shared editor core, which filters, searches, sorts and windows them in
     * the browser, exactly as it does for the three editing screens.
     *
     * A missing or corrupted file yields an empty array, never an exception: a translation whose
     * file has gone is a page that shows nothing, not a 500.
     */
    public function fileMetadata(): array
    {
        if (!$this->file_path) {
            return [];
        }

        try {
            $decoded = json_decode(\Illuminate\Support\Facades\Storage::disk('local')->get($this->file_path), true);
        } catch (\Exception $e) {
            return [];
        }

        if (!is_array($decoded)) {
            return [];
        }

        return array_filter(
            $decoded,
            fn ($value, $key) => !TranslationFileKeys::isLineEntry($key, $value),
            ARRAY_FILTER_USE_BOTH
        );
    }

    /**
     * The translated lines, without the file's own bookkeeping. Null when the file cannot be
     * read at all — which a caller must not confuse with an empty translation.
     *
     * Access is NOT checked here: this is the reader, and who may call it differs by route (the
     * public viewer asks isReadableBy, the admin screens rely on their middleware). Keeping the
     * two apart is what stopped the report screen from reading branches off the disk while the
     * download button beside it refused.
     */
    public function fileLines(): ?array
    {
        if (!$this->file_path) {
            return null;
        }

        try {
            $decoded = json_decode(\Illuminate\Support\Facades\Storage::disk('local')->get($this->file_path), true);
        } catch (\Exception $e) {
            return null;
        }

        if (!is_array($decoded)) {
            return null;
        }

        return array_filter(
            $decoded,
            fn ($value, $key) => TranslationFileKeys::isLineEntry($key, $value),
            ARRAY_FILTER_USE_BOTH
        );
    }

    /**
     * May this user read the file at all?
     *
     * Public translations are readable by anyone — that is what the download endpoint already
     * grants without an account. A branch is private: readable by the Main owner it was
     * submitted to, and by the person who wrote it.
     *
     * That second half was missing, and it locked contributors out of their own work: the
     * download button and the eye on "my translations" answered 403 on their own branches, and
     * once a Main was deleted its branches became unreadable to everyone alive — author
     * included. "Private" was being read as "belongs to the Main" when it means "not published".
     *
     * One definition, because the rule was written out at every point that needed it and a
     * further copy would be one more place to forget when it changes. It decides both what the
     * server allows AND what a page offers: a control that answers 403 is worse than no control.
     *
     * Moved here from between isDeliberateFontSetting and its own docblock, where it had been
     * inserted — the comment above that method described a font rule and sat over this one.
     */
    public function isReadableBy(?User $user): bool
    {
        if ($this->visibility !== 'branch') {
            return true;
        }

        if ($user === null) {
            return false;
        }

        // Its author, always — including when the Main it was contributed to is gone.
        if ((int) $this->user_id === (int) $user->id) {
            return true;
        }

        // Deliberately no admin exception here. Moderation does need to read branches — a report
        // an admin cannot open is a decision taken blind — but that access belongs to the /admin
        // screens and their middleware, not to the rule the public routes apply. Keeping it out
        // of here means a public URL cannot become an admin back door by accident.
        $main = $this->getMain();

        return $user !== null && $main !== null && (int) $main->user_id === (int) $user->id;
    }

    /**
     * Get the Main translation of this lineage
     */
    public function getMain(): ?Translation
    {
        if (!$this->file_uuid) {
            return null;
        }

        return static::where('file_uuid', $this->file_uuid)
            ->where('visibility', 'public')
            ->orderBy('created_at', 'asc')
            ->first();
    }

    /**
     * Get all branches of this Main translation
     */
    public function getBranches()
    {
        if (!$this->file_uuid || !$this->isMain()) {
            return collect();
        }

        return static::where('file_uuid', $this->file_uuid)
            ->where('visibility', 'branch')
            ->get();
    }

    // =========================================
    // Scopes
    // =========================================

    /**
     * Scope to filter only public translations (Main/Fork)
     */
    public function scopePublic($query)
    {
        return $query->where('visibility', 'public');
    }

    /**
     * Scope to filter only branch translations
     */
    /**
     * Translations that actually hold a translated line.
     *
     * The SQL twin of effective_lines > 0 — a kept-as-is line (S) is a decision, not a
     * translation, and a file made only of them hands the game's own text back. Anything the
     * site puts FORWARD has to pass through here: a file of captured-but-untranslated text is
     * legitimate work in progress, and the thirty-day grace protects its author from being
     * delisted while they get on with it, but that is not the same as being shown on the front
     * page as a translation, or lending its language to a flag that promises one.
     */
    public function scopeWithTranslatedLines($query)
    {
        return $query->whereRaw('(human_count + validated_count + ai_count) > 0');
    }

    /** The SQL twin of isCaptureOnly(): lines in the file, and not one of them translated. */
    public function scopeCaptureOnly($query)
    {
        return $query->whereRaw('(human_count + validated_count + ai_count) = 0')
            ->whereRaw('(capture_count + skipped_count) > 0');
    }

    /**
     * Public, and still entitled to a place in the listings.
     *
     * The SQL twin of isEmptyPastGrace, and the reason it exists: the banner on "my translations"
     * tells authors, in as many words, that a file published without a single translated line
     * leaves the public catalogue after EMPTY_GRACE_DAYS. Nothing applied it. A file published in
     * March was still counted as a game's one translation five months later, and a player
     * downloading it got the game's own text back.
     *
     * Nothing is deleted, nothing is hidden from its author: the file stays in their screens,
     * their dashboard and their own API calls, and it walks straight back into the catalogue the
     * moment one line is written — no flag to clear, no delay to wait out a second time.
     *
     * Use it wherever the site LISTS translations. Never where it resolves one: a Main is still
     * the Main of its lineage while delisted, and a mod syncing against it must find it.
     */
    /**
     * The format a translation file is written in, from its own `_engine_version`
     * (App\Support\TranslationFormat::ofFile). What every write of a file stores in `format_version`.
     */
    public static function formatOf(array $json): int
    {
        $version = $json['_engine_version'] ?? null;

        return TranslationFormat::ofFile(is_int($version) ? $version : null);
    }

    /**
     * What a client reading up to `$format` can use — everything at or below it
     * (App\Support\TranslationFormat). Applied wherever the site lists, announces or serves a
     * translation to a client, so one beyond what it reads never reaches it.
     */
    /**
     * The hash a client reading up to `$format` is told about this translation: its own when it
     * reads this file, else the last version written in a format it reads (`older_format_hashes`),
     * else null — a translation born beyond it, which does not exist for that client.
     *
     * 🔴 Used wherever the site tells a client the hash of what it HOLDS (check, sync state, the
     * lineage it runs), so an older mod is told of no update it could never take.
     */
    public function hashFor(int $format): ?string
    {
        if ($this->format_version <= $format) {
            return $this->file_hash;
        }
        $best = null;
        foreach ((array) $this->older_format_hashes as $older => $hash) {
            if ((int) $older <= $format && ($best === null || (int) $older > $best[0])) {
                $best = [(int) $older, $hash];
            }
        }

        return $best[1] ?? null;
    }

    /**
     * Before a new file replaces this one: when it raises the format, the hash of the version being
     * left is kept for the clients that read no further (hashFor).
     */
    public function rememberFormatLeft(int $newFormat): void
    {
        if ($newFormat > $this->format_version && $this->file_hash) {
            $kept = (array) $this->older_format_hashes;
            $kept[(string) $this->format_version] = $this->file_hash;
            $this->older_format_hashes = $kept;
        }
    }

    public function scopeReadableIn($query, int $format)
    {
        return $query->where('format_version', '<=', $format);
    }

    public function scopePubliclyListed($query)
    {
        return $query->where('visibility', 'public')
            ->where(function ($q) {
                $q->whereNot(fn ($empty) => $empty->captureOnly())
                    ->orWhere('created_at', '>', now()->subDays(self::EMPTY_GRACE_DAYS));
            });
    }

    /**
     * Below this net vote count, a translation stops being counted as finished.
     *
     * Strictly below zero, not "few votes": silence is not disagreement, and a translation nobody
     * has voted on keeps the benefit of the doubt. It takes people actively saying no — more of
     * them than say yes — for the claim to be set aside.
     */
    public const COMPLETE_VOTE_FLOOR = -1;

    /**
     * Translations that count as finished.
     *
     * "Finished" is DECLARED by the author, so the claim needs a way of being taken back without
     * a moderator having to act on every case. Two things take it back: the community disagreeing
     * loudly enough, and a report waiting to be looked at. Neither deletes or hides anything —
     * the translation stays exactly where it is, it simply stops being counted and shown AS
     * finished while it is in doubt. An accusation is not a verdict.
     *
     * One definition, because it is asked in at least two places — the front page counts them and
     * leads with them, the catalogue filters on them — and two copies would part ways the day the
     * floor moves.
     */
    public function scopeFinished($query)
    {
        return $query->where('status', 'complete')
            ->where('vote_count', '>', self::COMPLETE_VOTE_FLOOR)
            ->whereDoesntHave('reports', fn ($reports) => $reports->where('status', 'pending'));
    }

    /**
     * How far each language has got, for a set of games at once.
     *
     * A flag on a card says a language EXISTS, which is a promise: it reads as "this game can be
     * played in that language". Three states behind it keep the promise honest —
     *
     *   finished : somebody has declared a translation in that language complete
     *   progress : lines are translated, work is under way
     *   capture  : the text has been collected in that language and none of it translated yet
     *
     * The last one is why the states exist at all. Such a file was first shown like any other
     * (a Persian flag on a game with nothing Persian to read), then hidden entirely — and hiding
     * it lost something true: someone HAS started, and the next person could pick it up. Said in
     * grey, it stops promising and starts inviting.
     *
     * Three queries for a whole page rather than three per card. Returned as
     * [game_id => [language => state]].
     */
    public static function languageStatesForGames($gameIds): array
    {
        $gameIds = collect($gameIds)->all();
        if (empty($gameIds)) {
            return [];
        }

        $pairs = function ($query) {
            return $query->select('game_id', 'target_language')->distinct()->get()
                ->map(fn ($row) => $row->game_id . "\0" . $row->target_language)
                ->flip();
        };

        // publiclyListed: these pills sit on catalogue cards, and a language must not be
        // promised by a file that has left the listings.
        $base = fn () => static::whereIn('game_id', $gameIds)->publiclyListed();

        $finished = $pairs($base()->withTranslatedLines()->finished());
        $translated = $pairs($base()->withTranslatedLines());

        $states = [];
        foreach ($base()->select('game_id', 'target_language')->distinct()->get() as $row) {
            $key = $row->game_id . "\0" . $row->target_language;
            $states[$row->game_id][$row->target_language] = match (true) {
                $finished->has($key) => 'finished',
                $translated->has($key) => 'progress',
                default => 'capture',
            };
        }

        return $states;
    }

    public function scopeBranches($query)
    {
        return $query->where('visibility', 'branch');
    }

    /**
     * Scope to filter translations visible to a specific user.
     * A user can see: public translations, their own translations,
     * or branches of translations they own as Main.
     */
    public function scopeVisibleToUser($query, $userId)
    {
        return $query->where(function ($q) use ($userId) {
            $q->where('visibility', 'public')
                ->orWhere('user_id', $userId)
                ->orWhereIn('file_uuid', function ($sub) use ($userId) {
                    $sub->select('file_uuid')
                        ->from('translations')
                        ->where('user_id', $userId)
                        ->where('visibility', 'public');
                });
        });
    }

    // =========================================
    // Tag Extraction (HVA System: Human/Validated/AI)
    // =========================================

    /**
     * Extract HVA tag counts from JSON content.
     * Supports both old format (string values) and new format (object with v/t).
     *
     * H entries with empty/null value are "capture only" and counted separately.
     * They are excluded from quality scoring as they represent untranslated captures.
     *
     * S entries (marked as not to translate) are counted on their own: they belong to
     * neither the composition bar nor the score, but they say something about the care
     * put into the file. M entries (mod UI) are technical noise and counted nowhere.
     *
     * Measured in the same pass, because it is the same question — what the file is made of —
     * asked by every writer at once: lines whose placeholders no longer match their source key
     * (`broken_placeholder_count`). Counted and shown, never refused (2026-09-11): the editors
     * refuse the edit while it is typed, and what still arrives broken comes from a mod released
     * before that gate, a file edited by hand or a replace-all — people a refusal here could not
     * tell which line. The judge is the shared corpus's (App\Support\Placeholders::acceptsEdit):
     * an empty value is a capture and holds nothing to keep, a kept line (S) is judged like any
     * other, the mod's own interface (M) is counted nowhere, as everywhere in this method.
     *
     * @param array $json Parsed translation JSON
     * @return array ['human_count' => int, 'validated_count' => int, 'ai_count' => int, 'capture_count' => int, 'skipped_count' => int, 'broken_placeholder_count' => int]
     */
    public static function extractTagCounts(array $json): array
    {
        $human = 0;
        $validated = 0;
        $ai = 0;
        $capture = 0;
        $skipped = 0;
        $broken = 0;

        foreach ($json as $key => $value) {
            // Skip what is not a line (TranslationFileKeys)
            if (!TranslationFileKeys::isLineEntry($key, $value)) {
                continue;
            }

            // New format: {"v": "translation", "t": "A"}
            if (is_array($value) && isset($value['t'])) {
                $tag = $value['t'];
                $val = $value['v'] ?? '';

                // H with empty value = capture only (excluded from scoring)
                if ($tag === 'H' && ($val === '' || $val === null)) {
                    $capture++;
                } else {
                    match ($tag) {
                        'H' => $human++,
                        'V' => $validated++,
                        'A' => $ai++,
                        'S' => $skipped++,  // reported on its own, never in the bar or the score
                        'M' => null,        // mod UI: technical noise, counted nowhere
                        default => $ai++,   // Fallback to AI
                    };
                }

                if ($tag !== 'M' && is_string($val) && !Placeholders::acceptsEdit((string) $key, $val)['accepted']) {
                    $broken++;
                }
            } else {
                // Old format (string value) = AI by default
                $ai++;

                if (is_string($value) && !Placeholders::acceptsEdit((string) $key, $value)['accepted']) {
                    $broken++;
                }
            }
        }

        return [
            'human_count' => $human,
            'validated_count' => $validated,
            'ai_count' => $ai,
            'capture_count' => $capture,
            'skipped_count' => $skipped,
            'broken_placeholder_count' => $broken,
        ];
    }

    // =========================================
    // Computed Attributes for Scoring
    // =========================================

    /**
     * Lines whose final state a human settled: written (H), accepted (V), or deliberately kept
     * as they were (S).
     *
     * S belongs here. In a Star Trek game translated to Japanese, the Klingon has to stay
     * Klingon, and the author who took the trouble to rule on those lines did better work than
     * the one who let the machine run over everything. Nothing else in the file records that
     * effort — and since the mod stopped writing S for texts it simply could not handle, the
     * tag has no non-human origin left in a default install.
     */
    public function getReviewedLinesAttribute(): int
    {
        return $this->human_count + $this->validated_count + $this->skipped_count;
    }

    /**
     * Every line that has a settled state, human or machine. The denominator of both rates
     * below. Captured-but-untouched lines stay out: the bar already shows them in grey, and
     * folding them in here would turn a quality measure into a progress measure.
     */
    public function getResolvedLinesAttribute(): int
    {
        return $this->reviewed_lines + $this->ai_count;
    }

    /**
     * Get effective lines count (excludes capture, S, M).
     * These are the lines that actually have translations.
     */
    public function getEffectiveLinesAttribute(): int
    {
        return $this->human_count + $this->validated_count + $this->ai_count;
    }

    /** Lines the file holds without a translation: captured and waiting, or kept as they are. */
    public function getUntranslatedLinesAttribute(): int
    {
        return $this->capture_count + $this->skipped_count;
    }

    /**
     * Get quality score based on translation source quality.
     * Formula: (H*3 + V*2 + A*1) / effective_lines
     * Returns 0-3 scale where 3 = all human translations.
     *
     * @deprecated Superseded by reviewRate(). Kept only until the API stops reporting it —
     *             see the docs section on how the three algorithms work.
     */
    public function getQualityScoreAttribute(): float
    {
        $effective = $this->effective_lines;
        if ($effective === 0) {
            return 0.0;
        }

        $weighted = ($this->human_count * 3) + ($this->validated_count * 2) + ($this->ai_count * 1);
        return $weighted / $effective;
    }

    /**
     * How much of what this file has ENCOUNTERED is actually translated: resolved / (resolved +
     * captured). Captured lines are texts the mod met in game and nobody has translated yet, so
     * they are known, counted, pending work — unlike the rest of the game, whose size nobody
     * knows.
     *
     * This is the only completeness measure that stands on its own: game coverage needs rival
     * translations to compare against, this one does not. Null when the file holds nothing at
     * all, which is an absence of translation rather than a translation at zero.
     */
    public function completeness(): ?float
    {
        $encountered = $this->resolved_lines + $this->capture_count;
        if ($encountered === 0) {
            return null;
        }

        return $this->resolved_lines / $encountered;
    }

    /**
     * The five shares of the quality bar, in percent, keyed the way <x-quality-bar> expects.
     *
     * Here rather than in a view because three screens were computing it, and two of them got a
     * different answer: the admin list divided by H+V+A alone, so a file of two translated lines
     * and eleven captures showed a full green bar and "100% human" while the same file's card
     * said 15%. The denominator is everything the file has MET — translated, settled, or still
     * waiting — which is the only total anyone can actually count. A game's real line count is
     * unknowable, since text is captured as it is encountered.
     *
     * Empty array when nothing has been met at all: a bar of zeroes says "nothing yet" better
     * than five bands of zero width.
     */
    public function qualityShares(): array
    {
        $captured = $this->capture_count ?? 0;
        $skipped = $this->skipped_count ?? 0;
        $total = $this->effective_lines + $captured + $skipped;

        if ($total <= 0) {
            return [];
        }

        return [
            'H' => ($this->human_count / $total) * 100,
            'V' => ($this->validated_count / $total) * 100,
            'A' => ($this->ai_count / $total) * 100,
            'S' => ($skipped / $total) * 100,
            'C' => ($captured / $total) * 100,
        ];
    }

    /** The account this translation was forked from, when it still exists. */
    public function originAuthor()
    {
        return $this->belongsTo(User::class, 'origin_user_id');
    }

    /**
     * Public translations started from this one — real forks, not branches.
     *
     * A fork leaves the lineage (new file_uuid), so grouping by uuid loses it entirely: the game
     * page's "Community Forks" section was in fact listing BRANCHES, which are private to the
     * Main owner and had no business being shown publicly. This is the real list.
     */
    public function publicForks()
    {
        return $this->hasMany(self::class, 'origin_translation_id')
            ->where('visibility', 'public')
            ->takenUpByOthers();
    }

    /**
     * Forks made by somebody other than the author of what they started from — the SQL twin of
     * {@see hasOrigin}, seen from the original's side.
     *
     * 🔴 **One rule, both sides.** hasOrigin already refused to credit an author for their own
     * lines on the FORK ("forked from @themselves"), while the ORIGINAL still listed them under
     * "Taken up independently by @themselves" — an author who restarted their own work in a new
     * lineage read, on the old one, as if somebody else had picked it up. A fork of one's own work
     * is a restart, not a take-up: it is left out wherever forks are credited or counted.
     *
     * ⚠ An origin whose author's account is gone (origin_user_id null) is somebody else's by
     * definition, and stays in.
     */
    public function scopeTakenUpByOthers($query)
    {
        return $query->where(fn ($q) => $q->whereNull('origin_user_id')
            ->orWhereColumn('user_id', '<>', 'origin_user_id'));
    }

    /** Was this one started from somebody else's work? */
    public function hasOrigin(): bool
    {
        return $this->origin_user_id !== null
            && (int) $this->origin_user_id !== (int) $this->user_id;
    }

    /**
     * Where a fork came from, as every API answer describes it (`Origin` in the contract): the
     * author's name read live so a rename follows, null when the account is gone — the credit
     * stands without a name — and the line count as the SNAPSHOT taken at the fork, never
     * recomputed. Null when this translation started from nobody's work.
     *
     * One mapper: the listing, the caller's own row (`check-uuid`, `sync/state`) and the upload
     * answer all say it through here, so the same file cannot name its source in one answer and
     * look home-grown in the next.
     *
     * @return array{author: string|null, lines: int|null}|null
     */
    public function originBlock(): ?array
    {
        return $this->hasOrigin() ? [
            'author' => $this->originAuthor?->name,
            'lines' => $this->origin_resolved_lines,
        ] : null;
    }

    /**
     * Nothing translated at all — only texts the mod met in game, waiting (H, empty) or kept as
     * they are (S). Both hand the game's own text back, so both are the same file to a player.
     *
     * Deliberately the strictest possible test rather than a threshold: zero is unambiguous and
     * cannot catch a work in progress by accident. A file at 15% is told so by completeness();
     * this one has nothing to tell a player who downloads it, because their game will not
     * change by a single word.
     */
    public function isCaptureOnly(): bool
    {
        return $this->effective_lines === 0 && $this->untranslated_lines > 0;
    }

    /**
     * How long silence is allowed to last before it means abandonment — measured against the
     * rhythm of the person who wrote the file, not against a number picked for everyone.
     *
     * "Finished" and "abandoned" look identical from the outside: in both cases nothing moves.
     * A translation somebody kept up for seven months and left alone for six weeks is on holiday.
     * One that was worked on for ten days and has said nothing since is over — most games are
     * played once, and the only engine that moves a translation forward is somebody playing.
     *
     * So the tolerance IS the span they were active for: created_at to the last content change,
     * clamped between MIN and MAX. It needs no new measure, adapts to the game and to the person,
     * and answers the question actually being asked — is this a pause in a habit, or the end of
     * one?
     *
     * A previous version scaled with the share already settled. That measured PROGRESS where the
     * question is about COMMITMENT, and it got the answer backwards: a file worked on for seven
     * months with everything still to review was declared abandoned after three weeks, while one
     * finished in twelve days was given six.
     *
     * MIN is two weeks: on a game nobody replays, a fortnight of silence is already the end. A
     * structured team has a chat channel and knows who is away; the lone contributor has nothing,
     * and the cost of being wrong here is one needless offer to go independent — nothing is taken
     * from the Main. The opposite mistake leaves somebody waiting in front of a dead file.
     *
     * MAX is three months rather than half a year: with finished translations exempt from the
     * clock entirely (see isDormant), no living case needs more.
     */
    public const DORMANT_MIN_DAYS = 14;
    public const DORMANT_MAX_DAYS = 90;

    /**
     * The first level, where a contributor is merely told the Main has gone quiet — no mention of
     * forking, the point being to inform rather than to push anyone into leaving.
     *
     * A third of the tolerance, with a floor of its own: on the shortest tolerance a plain third
     * would fire after five days and warn about somebody's weekend.
     */
    public const DORMANT_HINT_MIN_DAYS = 7;

    /**
     * Of everything this file has met in game, how much a human has settled. Null when it has
     * met nothing at all.
     */
    public function settledShare(): ?float
    {
        $encountered = $this->resolved_lines + $this->capture_count;
        if ($encountered === 0) {
            return null;
        }

        return $this->reviewed_lines / $encountered;
    }

    /**
     * How many days of silence this particular translation is allowed before it counts as gone:
     * as many as it was actively worked on, within bounds.
     *
     * The span is measured to the last CONTENT change, never to updated_at — a vote or a download
     * touches the latter, and being downloaded is not a sign that its author is still there.
     *
     * A file uploaded once and never touched has a span of zero and falls to MIN, which is the
     * right answer: nothing about it suggests a habit to be patient with.
     */
    public function dormantAfterDays(): int
    {
        $activeSpan = (int) $this->created_at->diffInDays($this->contentChangedAt());

        return max(self::DORMANT_MIN_DAYS, min(self::DORMANT_MAX_DAYS, $activeSpan));
    }

    /** Days of silence before a contributor is told the Main has gone quiet — level one. */
    public function dormantHintAfterDays(): int
    {
        return max(self::DORMANT_HINT_MIN_DAYS, (int) round($this->dormantAfterDays() / 3));
    }

    /** Has this translation been silent past its own tolerance? */
    public function isDormant(): bool
    {
        // A file holding no translation at all is not waiting, whatever its dates say.
        if ($this->isCaptureOnly()) {
            return true;
        }

        // A finished translation is never dormant by the clock. It will not change again, and
        // that is the point of finishing: silence is the normal state of a completed piece of
        // work, not a symptom. What can push it aside is a rival covering more of the game —
        // competition, which the ranking already measures — never the calendar. The ranking's
        // freshness decay has exempted finished work for the same reason; this aligns the two.
        if ($this->isComplete()) {
            return false;
        }

        return $this->contentChangedAt()->diffInDays(now()) >= $this->dormantAfterDays();
    }

    /** Days since the Main's content last changed, or null when there is no Main above us. */
    public function daysSinceMainMoved(): ?int
    {
        $main = $this->getMain();
        if (!$main || $main->id === $this->id) {
            return null;
        }

        return (int) $main->contentChangedAt()->diffInDays(now());
    }

    /**
     * Palier 1 — the contributor is TOLD, and nothing more. A third of the way to abandonment:
     * seven days for a Main with everything left to read, two months for one that is all but
     * finished. Never a word about forking at this stage.
     */
    /**
     * Tell the contributors, at the moment their work stops being mergeable.
     *
     * Called from the deleted event on a PUBLIC translation, and it checks that no other public
     * translation of the lineage is left: a Main with a fork beside it leaves the lineage a head,
     * and there is nothing to announce.
     *
     * From the contributor's side nothing changes visibly — the file still opens, still
     * translates, still saves — so this has to be pushed rather than waited for. Deleting an
     * account does NOT come through here: accounts are anonymised and their translations kept,
     * which is why the wording talks about a deleted translation and not a departed author.
     */
    /**
     * Tells every contributor that this Main has stopped taking contributions.
     *
     * 🔴 **Because nothing on their side changes visibly.** Their file still opens, still saves.
     * What has gone is the road it was on — and without a word they would find out at the moment
     * they tried to publish, after the work rather than before.
     *
     * ⚠ Only on the transition, and only downwards. Called from wherever accepts_branches is
     * written; sending it again on each save would turn one decision into a stream of notices, and
     * sending it when a Main OPENS would be announcing good news as a warning.
     */
    public function notifyBranchesOfClosure(): void
    {
        if (!$this->file_uuid || !$this->isMain()) {
            return;
        }

        static::where('file_uuid', $this->file_uuid)
            ->where('visibility', 'branch')
            ->with('user', 'game')
            ->get()
            ->each(function (self $branch) {
                $branch->user?->notify(new \App\Notifications\BranchesClosed($branch));
            });
    }

    public function notifyBranchesOfOrphanhood(): void
    {
        if (!$this->file_uuid) {
            return;
        }

        $lineageStillHasAHead = static::where('file_uuid', $this->file_uuid)
            ->where('visibility', 'public')
            ->exists();

        if ($lineageStillHasAHead) {
            return;
        }

        static::where('file_uuid', $this->file_uuid)
            ->where('visibility', 'branch')
            ->with('user', 'game')
            ->get()
            ->each(function (self $branch) {
                // Whose translation it was: the one word that tells this lineage from another of
                // the same game in the contributor's list, and the Main is gone by the time it is read.
                $branch->user?->notify(new \App\Notifications\BranchOrphaned($branch, $this->user?->name));
            });
    }

    /**
     * Once the Main has been told and has worked since, this many days without taking anything
     * in is enough to say so.
     *
     * Short on purpose, and it does not need to scale with anyone's rhythm: the point is not how
     * long they have been away — that is dormancy — but that they came back, did something, and
     * left the contributions where they were. Three days leaves room for a merge put off to the
     * next evening, and no more.
     */
    public const IGNORED_AFTER_DAYS = 3;

    /**
     * A branch whose Main has been told about it, has worked on their own file since, and has
     * still taken nothing in.
     *
     * NOT an accusation and not a measure of silence: an active Main and an absent one are
     * indistinguishable to dormancy, which only counts days. This counts missed occasions —
     * every time they came back and left the contributions aside.
     *
     * Nothing new is collected to answer it. The three signals are already in the database, and
     * none of them observes anybody: the notification the site SENT (with its date), the Main's
     * own content date, and the merge stamp. Somebody who never returns triggers nothing here —
     * that case belongs to dormancy.
     */
    /**
     * Whether this lineage takes contributions — asked of the MAIN, whoever is asking.
     *
     * 🔴 The decision belongs to the Main and to nobody else, so a branch or a fork asking about
     * itself would answer about the wrong row. Reading it here, from the Main, is what stops a
     * caller from checking the convenient object.
     *
     * ⚠ Not the same question as mainIgnoresContributions(), which measures a SILENCE — a Main
     * told long ago who did nothing. This one is a decision. An open Main can be silent; a closed
     * Main is ignoring nobody.
     */
    public function lineageAcceptsBranches(): bool
    {
        $main = $this->isMain() ? $this : $this->getMain();

        return (bool) ($main?->accepts_branches ?? false);
    }

    /**
     * The Main of this lineage, when there still is one.
     *
     * ⚠ Told apart from "closed" everywhere it matters: a lineage with no head is ORPHANED, which
     * is somebody's translation being deleted, not somebody refusing contributions. The two states
     * already have separate notices and separate wording, and folding them here would have frozen
     * every orphan on a decision nobody took.
     */
    public function lineageHasAMain(): bool
    {
        return $this->isMain() || $this->getMain() !== null;
    }

    /**
     * A branch on a Main that has since closed: nothing may be done with it as a branch any more.
     *
     * ⚠ Frozen, not deleted. The work is its author's and stays theirs — what is gone is the road
     * it was on. The one move left is turning it into a fork, which takes it out of this lineage
     * and gives it back a future.
     */
    public function isFrozenBranch(): bool
    {
        // ⚠ A Main that EXISTS and has closed. An orphaned branch — its Main deleted — is not
        // frozen: nobody refused it anything, and it keeps the ways out it always had.
        return $this->isBranch()
               && $this->lineageHasAMain()
               && !$this->lineageAcceptsBranches();
    }

    /**
     * A branch whose Main was deleted outright: there is nothing left to contribute to.
     *
     * ⚠ Sibling of isFrozenBranch, and deliberately separate. Frozen means somebody closed the
     * door; this means the house is gone — and a reader needs to know which, because in one case
     * the translation they were building on is still published and in the other it is not.
     */
    public function isOrphanedBranch(): bool
    {
        return $this->isBranch() && !$this->lineageHasAMain();
    }

    /**
     * A branch on a Main whose owner erased their account.
     *
     * 🔴 **The hardest of the three to notice, which is why it is said.** Erasing an account keeps
     * its translations, so the Main is still listed, still downloadable, and still declares that it
     * accepts contributions. Nobody will ever read one. Nothing about this is visible from a
     * branch's own screen, and nothing ever failed — the work simply waits for a reader who does
     * not exist.
     */
    public function isAbandonedBranch(): bool
    {
        if (!$this->isBranch()) return false;

        return (bool) $this->getMain()?->user?->isDeletedAccount();
    }

    public function mainIgnoresContributions(): bool
    {
        if (!$this->isBranch()) {
            return false;
        }

        $main = $this->getMain();
        if (!$main || $main->id === $this->id) {
            return false;
        }

        // When we told them. No notification means they were never warned, and silence is not
        // indifference.
        $told = \Illuminate\Notifications\DatabaseNotification::query()
            ->where('notifiable_id', $main->user_id)
            ->where('type', \App\Notifications\BranchSubmitted::class)
            ->where('data->uuid', $this->file_uuid)
            ->latest('created_at')
            ->value('created_at');

        if (!$told) {
            return false;
        }

        // Did they come back and work on it since?
        $workedSince = $main->contentChangedAt();
        if ($workedSince <= $told) {
            return false;
        }

        // Did they take anything in since being told?
        if ($this->merged_at && $this->merged_at >= $told) {
            return false;
        }

        // 🔴 **Or simply read it.** Being read and not drawn from is not indifference: the Main
        // may have had those lines already, or preferred another contribution's wording. This
        // banner is for the Main who came back, worked, and never opened the contribution at all —
        // and it was accusing one who had, because only `merged_at` cleared it.
        //
        // ⚠ Compared against the CURRENT hash: work sent since it was read has not been seen, so
        // the count of missed occasions starts again on its own.
        if ($this->reviewed_hash && $this->reviewed_hash === $this->file_hash) {
            return false;
        }

        return $workedSince->diffInDays(now()) >= self::IGNORED_AFTER_DAYS;
    }

    /**
     * A branch whose Main no longer exists at all.
     *
     * NOT the same thing as a Main gone quiet, and not the same thing as a Main that left the
     * listings: those are still there, still reachable, and can still take this work in. This one
     * has been deleted — with the account it belonged to, most of the time — and the branch is
     * left pointing at nothing.
     *
     * Until this was named, such a branch was a dead end nobody was told about: it appeared
     * nowhere, could be merged by nobody, and re-uploading it kept it a branch of a lineage that
     * had no head. The answer is not to promote it behind its author's back — an uuid is an
     * identity, and the site never rewrites one silently — but to say so and offer the way out.
     */
    public function isOrphanBranch(): bool
    {
        return $this->isBranch() && $this->getMain() === null;
    }

    /**
     * A branch whose Main is still there and whose owner's account is not. Nobody will ever
     * review it — the same dead end as an orphan, reached by a different road: the Main stays
     * published and stays good to play. The API has said it (`main_abandoned`) and the mod and
     * the Manager show it; the contributor's own pages here said nothing (2026-09-18).
     */
    /**
     * The Main has published since this branch last merged from it.
     *
     * 🔴 **The game's rule, to the letter** (`TranslatorUIManager.HasMainUpdate`): the hash the
     * branch last merged against the Main's current one, and NEVER this file's content against
     * the Main's — a branch differs from its Main permanently, that is what being one means, so
     * comparing content would say "behind" for ever.
     *
     * ⚠ Unknown on either side answers false: a branch uploaded before the column existed, or one
     * that never merged, is not "behind" — it is unmeasured, and a guess printed as a fact is
     * worse than a silence. Said on the card; the act itself is Merge with Main, in the game.
     */
    public function mainHasMovedSinceMerge(): bool
    {
        if (!$this->isBranch() || !$this->merged_main_hash) {
            return false;
        }

        $main = $this->getMain();

        return $main !== null
            && $main->file_hash !== null
            && !hash_equals($main->file_hash, $this->merged_main_hash);
    }

    public function mainIsAbandoned(): bool
    {
        if (!$this->isBranch()) {
            return false;
        }

        $main = $this->getMain();

        return $main !== null && (bool) $main->user?->isDeletedAccount();
    }

    /**
     * A branch whose Main is still there but has left the public listings — the thirty-day rule
     * on a file that translates nothing.
     *
     * Deliberately distinct from the orphan case. Nothing is broken here: the Main exists, it can
     * still merge this work, and one translated line puts it back in the catalogue. What its
     * contributors need to know is that their work currently hangs from something no player can
     * find — which is a reason to talk to the Main, or to go independent, not an emergency.
     */
    public function mainIsDelisted(): bool
    {
        $main = $this->getMain();

        return $this->isBranch() && $main !== null && $main->isEmptyPastGrace();
    }

    public function mainIsDormant(): bool
    {
        $main = $this->getMain();
        if (!$main || $main->id === $this->id) {
            return false;
        }

        if ($main->isCaptureOnly()) {
            return true;
        }

        return $main->contentChangedAt()->diffInDays(now()) >= $main->dormantHintAfterDays();
    }

    /** Palier 2 — silence has lasted long enough that going independent is fair to offer. */
    public function shouldOfferFork(): bool
    {
        $main = $this->getMain();

        return $this->isBranch()
            && $main !== null
            && $main->id !== $this->id
            && $main->isDormant();
    }

    /**
     * How long a published translation may hold nothing translated before it leaves the public
     * listings. Its owner keeps it, sees it, and it comes back the moment one line is written.
     *
     * The delay is not a courtesy: it is the time it takes to notice the warning and act. Long
     * enough that nobody is caught out, short enough that the catalogue does not promise
     * players a file that will change nothing in their game.
     */
    public const EMPTY_GRACE_DAYS = 30;

    /** Has this published-but-empty translation used up its grace period? */
    public function isEmptyPastGrace(): bool
    {
        return $this->isCaptureOnly()
            && $this->created_at->diffInDays(now()) >= self::EMPTY_GRACE_DAYS;
    }

    /**
     * Below this, a file is not translated enough for "how well was it reviewed" to mean
     * anything, and the review stage stays hidden.
     *
     * Two lines translated out of thirteen encountered were shown as "Fully reviewed" — the
     * loudest badge on the site, on the emptiest file in the catalogue. Reviewing and translating
     * are two different jobs; the second has to exist before the first can be judged. The floor
     * is high on purpose: a file at 98% is honestly reviewed, a file at 15% is simply not written
     * yet.
     */
    public const TRANSLATION_FLOOR = 0.9;

    /**
     * How much of the file a human settled, plainly: reviewed / resolved.
     *
     * No weighting here on purpose — this is the number the STAGE is read from, and the stage is
     * shown to everyone. It answers one question and states a fact.
     *
     * Null when nothing is translated: a capture-only file has no coverage, not a coverage of
     * zero. A file made ENTIRELY of kept-as-is lines is the same case — every line was settled,
     * but there is no translation to have an opinion about.
     */
    public function reviewCoverage(): ?float
    {
        if ($this->effective_lines === 0) {
            return null;
        }

        return $this->reviewed_lines / $this->resolved_lines;
    }

    /**
     * Largest resolved-line count among this game's translations, when the caller already knows
     * it. Set it before reading ranking_score on a page that lists several translations — the
     * accessor takes no arguments, and without this each card asks the database its own MAX.
     */
    public ?int $gameMaxHint = null;

    /** A validation counts at least this much, even with nothing to corroborate it. */
    private const VALIDATION_FLOOR = 0.8;

    /** One intervention in ten is enough to credit validations in full. */
    private const INTERVENTION_TARGET = 0.10;

    /**
     * The same coverage, weighted by how well evidenced the validations are.
     *
     * Accepting the machine's output IS review, and a small game where the AI got everything
     * right is a real case — nobody should have to retype correct text to score well. But
     * bulk-validating a file without reading it produces exactly the same tags as reading it
     * carefully, and something has to separate them.
     *
     * What separates them is the rest of the file: someone who genuinely read two thousand AI
     * lines changed some of them. So validations count in full as soon as the file shows one
     * intervention in ten, and never fall below VALIDATION_FLOOR otherwise. The floor is
     * deliberately high: the formula is public and stays generous, and deliberate gaming — one
     * token edit per ten lines buys full credit — is a matter for the admin anomaly detector,
     * not for a number shown to people.
     *
     * Owner-facing and feeds the ranking; the public sees the stage, not this.
     */
    public function reviewRate(): ?float
    {
        if ($this->effective_lines === 0) {
            return null;
        }

        $reviewed = $this->reviewed_lines;
        $interventions = $this->human_count + $this->skipped_count;

        $factor = self::VALIDATION_FLOOR;
        if ($reviewed > 0) {
            $rate = $interventions / $reviewed;
            $factor += (1 - self::VALIDATION_FLOOR)
                * min(1.0, $rate / self::INTERVENTION_TARGET);
        }

        $credited = $interventions + ($factor * $this->validated_count);

        return $credited / $this->resolved_lines;
    }

    /**
     * How much of the game this translation actually reaches, from 0 to 1.
     *
     * A game's real line count is unknowable — text is captured as it is met, and nobody walks
     * every branch. But the OTHER translations of the same game know something about it: whatever
     * the target language, the same keys turn up as players get further in. The largest of them
     * is therefore an honest lower bound on the game's size, and it corrects itself upwards as
     * people play further.
     *
     * Counts resolved lines, not the file's line count: five thousand captured-but-untranslated
     * lines would otherwise claim to cover the whole game while translating none of it. A file
     * of kept-as-is lines alone covers nothing either, and never sets the yardstick.
     *
     * Pass $gameMax when several translations are being measured at once — the caller has them
     * all in hand, and asking the database once per card is how a game page ends up with fifty
     * queries. Null when nothing anywhere is translated yet.
     */
    public function gameCoverage(?int $gameMax = null): ?float
    {
        $mine = $this->effective_lines > 0 ? $this->resolved_lines : 0;
        $max = $gameMax ?? $this->gameMaxHint ?? static::maxResolvedLinesForGame($this->game_id);

        if ($max <= 0) {
            return null;
        }

        return min(1.0, $mine / $max);
    }

    /**
     * The largest resolved-line count among a game's PUBLISHED translations.
     *
     * Public only: a branch is someone's unfinished contribution, and letting it set the bar
     * would measure everyone against work nobody has offered.
     */
    public static function maxResolvedLinesForGame(int $gameId): int
    {
        return (int) static::where('game_id', $gameId)
            ->where('visibility', 'public')
            ->withTranslatedLines()
            ->selectRaw('MAX(human_count + validated_count + skipped_count + ai_count) as m')
            ->value('m');
    }

    /**
     * Same thing for a whole page of translations, in one query: game id => largest count.
     */
    public static function maxResolvedLinesByGame(iterable $gameIds): array
    {
        $ids = collect($gameIds)->filter()->unique()->values();
        if ($ids->isEmpty()) {
            return [];
        }

        return static::whereIn('game_id', $ids)
            ->where('visibility', 'public')
            ->withTranslatedLines()
            ->groupBy('game_id')
            ->selectRaw('game_id, MAX(human_count + validated_count + skipped_count + ai_count) as m')
            ->pluck('m', 'game_id')
            ->map(fn ($m) => (int) $m)
            ->toArray();
    }

    /**
     * Where the file stands, as a STEP rather than a mark.
     *
     * Replaces the 0-3 score for display, and the reason is arithmetic rather than taste. That
     * score answers "where does each line come from", when what a downloader asks is "has anyone
     * read this". It also cannot be read: 100% of unreviewed AI scores 1.0 — a third of a scale
     * shown out of 3 — while a file reviewed line by line stops at 2.0 unless its author retyped
     * by hand what the AI had already got right. In practice everything lands between 1.0 and
     * 2.5, and three quarters of the real catalogue sit in a single band.
     *
     * Steps also carry no verdict. Every translation starts as raw machine output, since that is
     * how the mod works; naming that "Raw AI" on a scale ending at "Excellent" tells every
     * newcomer their starting point is worthless.
     *
     * Thresholds: nothing / started / well under way / finished. Deliberately coarse — the real
     * catalogue is far too small to justify finer ones, and 75-99% was empty.
     */
    public function reviewStage(): ?string
    {
        // Nothing to say about the reading of a text that is not written yet — see
        // TRANSLATION_FLOOR. The completeness figure takes the badge's place on those files.
        $completeness = $this->completeness();
        if ($completeness !== null && $completeness < self::TRANSLATION_FLOOR) {
            return null;
        }

        $coverage = $this->reviewCoverage();
        if ($coverage === null) {
            return null;
        }

        if ($coverage >= 1.0) {
            return 'reviewed';
        }
        if ($coverage >= 0.4) {
            return 'advanced';
        }
        if ($coverage > 0) {
            return 'started';
        }

        return 'machine';
    }

    /**
     * Get fork bonus multiplier.
     * Active forks of abandoned translations get a +20% boost.
     *
     * Conditions for bonus:
     * - This translation has a parent (is a fork)
     * - The parent has been silent past its own tolerance (see dormantAfterDays)
     * - This translation was updated within 30 days (active)
     *
     * The flat 180 days this used to require said "abandoned" while the contributor screens said
     * it after three weeks — the same word meaning two things depending on the page. It also
     * asked the same patience of a file with everything left to read as of one already finished.
     */
    public function getForkBonusAttribute(): float
    {
        if (!$this->parent_id) {
            return 1.0;
        }

        $parent = $this->parent;
        if (!$parent) {
            return 1.0;
        }

        // contentChangedAt, not updated_at: a download or a vote touches updated_at, so the
        // parent looked ALIVE simply because people were still downloading it — and the bonus
        // was refused to the fork that had picked up an abandoned translation, which is the
        // one case it exists for.
        $parentInactive = $parent->isDormant();
        $selfActive = $this->contentChangedAt()->diffInDays(now()) < 30;

        if ($parentInactive && $selfActive) {
            return 1.2; // +20% bonus
        }

        return 1.0;
    }

    /**
     * What "just being there" is worth against "having been reviewed", from 0 to 1.
     *
     * An editorial choice, not a technical one, which is why it is named and published rather
     * than buried in an expression. At 0.5, a complete but unreviewed translation is worth half
     * of a complete and reviewed one — and still ranks above a beautifully reviewed file that
     * only covers a fifth of the game. Someone about to play the whole thing needs the text to
     * exist first.
     */
    public const COVERAGE_BASE = 0.5;

    /**
     * How useful this translation is to someone about to play THIS game, from 0 to 1.
     *
     * Coverage sets the ceiling, review lifts within it. Deliberately not a product of the two:
     * that would send a complete but unreviewed translation to zero, when raw machine output
     * over a whole game is precisely what the mod exists to produce and is genuinely usable.
     *
     * This is the answer to "which one do I take", and it is the only place the rates are
     * combined. The stage answers "has anyone read it", the review rate answers "how well" —
     * neither of them knows how much of the game is in the file.
     *
     * Completeness multiplies the result rather than joining the ceiling: leaving lines the mod
     * already met untranslated is not a smaller translation, it is an unfinished one, and the
     * file with two lines out of thirteen ranked third of the whole catalogue before this.
     * It is 1.0 for every file with nothing pending, which is most of them.
     */
    public function usefulness(?int $gameMax = null): float
    {
        $coverage = $this->gameCoverage($gameMax) ?? 0.0;
        $rate = $this->reviewRate() ?? 0.0;
        $completeness = $this->completeness() ?? 1.0;

        return $completeness * $coverage * (self::COVERAGE_BASE + (1 - self::COVERAGE_BASE) * $rate);
    }

    /**
     * Get full ranking score for sorting translations.
     *
     * Formula: (usefulness * 30 + engagement) * freshness * fork_bonus
     *
     * Components:
     * - usefulness: how much of the game is covered, lifted by how much of it was reviewed
     * - engagement: vote_count + log(download_count + 1)
     * - freshness: 1.0 for recent, decays over time (90 day half-life)
     * - fork_bonus: 1.2 for active forks of abandoned translations
     *
     * The quality term used to be quality_score * 10, a 0-3 average of where each line came
     * from. It could not see how much of the game a file reached: two hundred lines reviewed to
     * the last comma outranked four thousand lines at sixty per cent, though the second is what
     * someone playing the game actually needs.
     */
    public function getRankingScoreAttribute(): float
    {
        // Usefulness on the same 0-30 range the old quality term occupied, so the engagement
        // and freshness terms keep the weight they were tuned against.
        $quality = $this->usefulness() * 30;

        // Engagement: votes + logarithmic downloads
        $engagement = $this->vote_count + log10($this->download_count + 1);

        // Freshness decay (90-day half-life), on the date the TRANSLATION changed, and ONLY for
        // work still declared in progress.
        //
        // "Finished" and "abandoned" have the same signature in time — nothing moves in either —
        // so a decay applied to both drove a finished translation to 6% of its score within a
        // year and out of sight, however good it was. The author's own declared status is what
        // separates them, and it is the only thing that can.
        //
        // A finished translation is not left unranked for it: its rank follows its coverage, and
        // that falls when another translation of the same game goes further. Which is a better
        // measure of going stale than the calendar, because it is driven by text somebody
        // actually met rather than by time passing over a game that may never have changed.
        //
        // The date read is contentChangedAt, never updated_at: increment('vote_count') and
        // incrementDownloads() both move updated_at, so a downvote used to reset the decay to
        // 1.0 for the price of one engagement point — on a year-old abandoned file that raised
        // the score roughly sevenfold. Downvoting an abandoned upload promoted it.
        $freshness = 1.0;
        if (!$this->isComplete()) {
            $daysSinceUpdate = $this->contentChangedAt()->diffInDays(now());
            $freshness = pow(0.5, $daysSinceUpdate / 90);
        }

        // Fork bonus
        $bonus = $this->fork_bonus;

        return ($quality + $engagement) * $freshness * $bonus;
    }

    /**
     * Check if this branch was modified since the Main owner reviewed it.
     */
    public function wasModifiedSinceReview(): bool
    {
        if (!$this->reviewed_hash || !$this->file_hash) {
            return false;
        }

        return $this->file_hash !== $this->reviewed_hash;
    }
}

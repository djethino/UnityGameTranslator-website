<?php

namespace App\Http\Controllers;

use App\Models\AnalyticsDaily;
use App\Models\AnalyticsEvent;
use App\Models\AnalyticsGame;
use App\Models\Announcement;
use App\Models\AuditLog;
use App\Models\Game;
use App\Models\GameProposal;
use App\Models\Report;
use App\Models\Translation;
use App\Services\TranslationService;
use App\Models\User;
use App\Services\CatalogStore;
use App\Services\KnownReleases;
use App\Services\Lineages;
use App\Services\ModUsageReport;
use App\Services\LiveEditCapacity;
use App\Services\StoreProposals;
use App\Services\TranslationFlowReport;
use App\Services\VersionInventory;
use App\Support\AnalyticsPeriods;
use App\Support\OwnerTranslations;
use App\Support\Span;
use App\Support\TranslationFlows;
use Carbon\Carbon;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AdminController extends Controller
{
    public function dashboard()
    {
        // 🔴 **Each card answers "do I need to open this?"** (user, 2026-10-20: "une vue rapide pour
        // voir si on doit aller voir le détail"). A total that only ever climbs answers nothing; what
        // moved this week, and what waits, does. The totals of translations and users stay large —
        // still worth a glance (user, 2026-10-20) — with the week's new ones beside them.
        $pendingReports = Report::where('status', 'pending')->count();
        $totalTranslations = Translation::count();
        $totalUsers = User::count();
        $weekAgo = now()->subDays(7);

        // Translations published or updated in 7 days — created OR content changed, the reading of
        // the Analytics uploads card (a Main maintained every week is alive, not "uploaded once").
        $translationsWeek = [
            'changed' => Translation::where(fn ($q) => $q->where('created_at', '>=', $weekAgo)
                ->orWhere('content_updated_at', '>=', $weekAgo))->count(),
            'new' => Translation::where('created_at', '>=', $weekAgo)->count(),
            // Published but out of the listings for holding no translated line past the grace
            // (Translation::scopePubliclyListed) — the one state of a translation worth a look.
            'hidden' => self::hiddenFromListings(Translation::query())->count(),
        ];

        $newUsersWeek = User::where('created_at', '>=', $weekAgo)->whereNull('account_deleted_at')->count();

        // Counted whole, unlike the analytics figure below: this card leads to the screen where a
        // game is REPAIRED, and a game with no translation yet is exactly one that may be waiting
        // on a name nobody could correct.
        $totalGames = Game::count();
        // ⚠ Bans only. Deleting an account bans it — that is how its API tokens are cut — so this
        // counted everybody who had ever left as somebody moderation had punished, and the figure
        // grew with departures rather than with abuse.
        $bannedUsers = User::whereNotNull('banned_at')->whereNull('account_deleted_at')->count();
        $recentReports = Report::with(['translation.game', 'translation.user', 'game', 'reporter'])
            ->where('status', 'pending')
            ->orderBy('created_at', 'desc')
            ->limit(5)
            ->get();

        // The two sections that used to be buttons in the header, now cards like the others — each
        // with the one figure worth reading before opening it. Today's visitors are counted live in
        // SQL, as the analytics screen counts them (the day is not aggregated yet).
        $today = now()->toDateString();
        $visitorsToday = AnalyticsEvent::uniqueVisitorsOn($today);
        $pageViewsToday = AnalyticsEvent::whereDate('created_at', $today)->count();
        $banner = Announcement::currentBanner();

        // Visitors over the last 7 WHOLE days against the 7 before — "today" alone is small every
        // morning by construction (it starts at midnight UTC) and said nothing about a trend. Read
        // from the nightly days, summed as the Analytics screen sums them (a visitor per day).
        $sumVisitors = fn (int $fromDaysAgo, int $toDaysAgo) => (int) AnalyticsDaily::whereBetween('date', [
            now()->subDays($fromDaysAgo)->toDateString(), now()->subDays($toDaysAgo)->toDateString(),
        ])->sum('unique_visitors');
        $visitorsWeek = $sumVisitors(7, 1);
        $visitorsTrend = self::change($visitorsWeek, $sumVisitors(14, 8));

        // What waits on the games screen: the store proposals nobody has decided yet — the same
        // count its own header shows.
        $pendingProposals = GameProposal::pending()->count();

        // What happened to translations over 7 days — on a site this size, 24 h read 0 most days —
        // and, apart, the two kinds worth a look as soon as they happen: refused and deleted in the
        // last 24 h. Each figure's link opens Flows on its own span, so the screen says the same.
        $flowsOver = fn ($since) => AuditLog::whereIn('action', TranslationFlows::actions())
            ->where('created_at', '>=', $since)
            ->selectRaw('action, COUNT(*) as n')->groupBy('action')->pluck('n', 'action');
        $lastDay = $flowsOver(now()->subDays(1));
        $flowsWeek = (int) $flowsOver($weekAgo)->sum();
        // The 7 days before, for the change beside the figure — as the visitors' card.
        $flowsWeekBefore = (int) AuditLog::whereIn('action', TranslationFlows::actions())
            ->where('created_at', '>=', now()->subDays(14))->where('created_at', '<', $weekAgo)->count();
        $flowsSummary = [
            'week' => $flowsWeek,
            'trend' => self::change($flowsWeek, $flowsWeekBefore),
            'refused' => (int) ($lastDay[TranslationFlows::REFUSED] ?? 0),
            'deleted' => (int) ($lastDay[TranslationFlows::DELETED] ?? 0),
        ];

        // Game cards created this week: a new card is a game whose first translation just arrived.
        $newGamesWeek = Game::where('created_at', '>=', $weekAgo)->count();

        // Copies of the mod that called today — the first tile of the Mod usage screen.
        $modSessionsToday = (int) DB::table('client_usage_daily')
            ->where('product', \App\Support\ClientAgent::MOD)
            ->where('date', $today)
            ->sum('installs');

        // 🔴 The figure worth opening Mod usage for (user, 2026-10-20): the games most looked for or
        // played over the week — the top of its Games table, read by the same report and on the
        // same sort the card's link opens, so the card and the screen say the same thing. The
        // report counts today as the screen does (ModUsage::countDay, idempotent).
        $topGames = (new ModUsageReport(Span::lastDays(7)))
            ->games('interest', 'desc', 'gpage', self::DASHBOARD_TOP_GAMES)->items();

        return view('admin.dashboard', compact(
            'pendingReports', 'totalTranslations', 'totalUsers', 'totalGames', 'bannedUsers', 'recentReports',
            'visitorsToday', 'pageViewsToday', 'banner', 'pendingProposals', 'flowsSummary', 'modSessionsToday',
            'topGames', 'translationsWeek', 'newUsersWeek', 'visitorsWeek', 'visitorsTrend', 'newGamesWeek'
        ));
    }

    /**
     * The change from one week to the next, in whole percent — the figure beside a card's number.
     * Null when the week before holds nothing: a percentage of zero is not one.
     */
    private static function change(int $now, int $before): ?int
    {
        return $before > 0 ? (int) round(($now - $before) * 100 / $before) : null;
    }

    /**
     * Published translations kept out of the listings for holding no translated line past the grace
     * (Translation::scopePubliclyListed) — the dashboard's count and the translations screen's
     * filter, so the two can never disagree.
     */
    private static function hiddenFromListings($query)
    {
        return $query->where('visibility', 'public')->whereNot(fn ($q) => $q->publiclyListed());
    }

    public function announcements()
    {
        return $this->announcementsScreen(null);
    }

    public function editAnnouncement(Announcement $announcement)
    {
        return $this->announcementsScreen($announcement);
    }

    private function announcementsScreen(?Announcement $editing)
    {
        return view('admin.announcements', [
            'announcements' => Announcement::latest('id')->paginate(15)->withPath(route('admin.announcements')),
            'editing' => $editing,
            'showing' => Announcement::currentBanner(),
        ]);
    }

    public function storeAnnouncement(Request $request)
    {
        $announcement = Announcement::create(
            $this->announcementFields($request, null) + ['created_by' => $request->user()->id]
        );

        return $this->afterSavingAnnouncement($request, $announcement, 'Draft saved. Nobody sees it yet.');
    }

    public function updateAnnouncement(Request $request, Announcement $announcement)
    {
        $announcement->update($this->announcementFields($request, $announcement));
        // An active one can be saved with the box ticked for the first time
        $announcement->notifyIfDue();

        return $this->afterSavingAnnouncement($request, $announcement, 'Announcement saved.');
    }

    private function afterSavingAnnouncement(Request $request, Announcement $announcement, string $message)
    {
        return $request->input('then') === 'preview' && $announcement->show_banner
            ? redirect()->route('admin.announcements.preview', $announcement)
            : redirect()->route('admin.announcements')->with('success', $message);
    }

    /** The dates arrive with their time zone: the screen converts them from the admin's own. */
    private function announcementFields(Request $request, ?Announcement $announcement): array
    {
        $validated = $request->validate([
            'title' => 'required|string|max:150',
            'body' => 'required|string|max:2000',
            'link' => 'nullable|url|max:500',
            'show_banner' => 'nullable|boolean',
            'decor' => ['nullable', Rule::in(array_keys(Announcement::DECORS)), 'exclude_unless:show_banner,1'],
            'notify' => 'nullable|boolean',
            // One that is active or scheduled has a start by definition
            'starts_at' => [$announcement?->enabled ? 'required' : 'nullable', 'date'],
            'ends_at' => array_filter(['nullable', 'date', $request->filled('starts_at') ? 'after:starts_at' : null]),
        ], [
            'starts_at.required' => 'Deactivate the announcement to remove its start date.',
        ]);

        $utc = fn (string $key) => isset($validated[$key]) ? Carbon::parse($validated[$key])->utc() : null;

        return [
            'title' => $validated['title'],
            'body' => $validated['body'],
            'link' => $validated['link'] ?? null,
            'show_banner' => (bool) ($validated['show_banner'] ?? false),
            'decor' => $validated['decor'] ?? null,
            // Already sent: the box is gone from the screen, and what happened stays written
            'notify' => $announcement?->notified_at !== null || (bool) ($validated['notify'] ?? false),
            'published_at' => $utc('starts_at'),
            'expires_at' => $utc('ends_at'),
        ];
    }

    /** The home page as a visitor would get it with this announcement active. */
    public function previewAnnouncement(Announcement $announcement)
    {
        abort_unless($announcement->show_banner, 404);

        return app(HomeController::class)->index()->with('previewedAnnouncement', $announcement);
    }

    public function activateAnnouncement(Announcement $announcement)
    {
        if ($announcement->hasEnded()) {
            return redirect()->route('admin.announcements.edit', $announcement)
                ->with('error', 'The end date has passed. Change it before you activate the announcement.');
        }

        $announcement->activate();

        return redirect()->route('admin.announcements')->with('success', 'Announcement active.');
    }

    public function scheduleAnnouncement(Announcement $announcement)
    {
        if (! $announcement->startsLater()) {
            return redirect()->route('admin.announcements.edit', $announcement)
                ->with('error', 'Set a start date in the future to schedule the announcement.');
        }

        $announcement->schedule();

        return redirect()->route('admin.announcements')->with('success', 'Announcement scheduled.');
    }

    public function deactivateAnnouncement(Announcement $announcement)
    {
        $announcement->deactivate();

        return redirect()->route('admin.announcements')->with('success', 'Announcement deactivated. It is a draft again.');
    }

    public function deleteAnnouncement(Announcement $announcement)
    {
        abort_unless($announcement->state() === Announcement::DRAFT, 409);
        $announcement->delete();

        return redirect()->route('admin.announcements')->with('success', 'Draft deleted.');
    }

    public function reports(Request $request)
    {
        $query = Report::with(['translation.game', 'translation.user', 'game', 'reporter', 'reviewer']);

        if ($request->filled('status')) {
            $query->where('status', $request->status);
        } else {
            $query->where('status', 'pending'); // Default to pending
        }

        $reports = $query->orderBy('created_at', 'desc')->paginate(20);

        return view('admin.reports', compact('reports'));
    }

    public function showReport(Report $report)
    {
        // No file read here any more. This screen used to inline a hundred lines of the
        // translation, which was the one place a branch could be read — by a path that asked
        // nobody's permission — while the download button beside it answered 403. The lines now
        // open in the inspection screen, on the same grid as every other translation.
        $report->load(['translation.game', 'translation.user', 'translation.parent.user', 'game', 'reporter', 'reviewer']);

        return view('admin.report-show', compact('report'));
    }

    public function handleReport(Request $request, Report $report)
    {
        $request->validate([
            // `resolve`: a game report acted on (the card corrected on the games screen).
            'action' => 'required|in:dismiss,delete_translation,resolve',
            'admin_notes' => 'nullable|string|max:1000',
        ]);

        // Only a translation report can delete a translation; only a game report is "resolved".
        abort_if($request->action === 'delete_translation' && $report->isAboutGame(), 422);
        abort_if($request->action === 'resolve' && !$report->isAboutGame(), 422);

        if ($request->action === 'resolve') {
            $report->markAsReviewed(auth()->user(), 'reviewed', $request->admin_notes);

            return redirect()->route('admin.reports')->with('success', 'Report resolved.');
        }

        if ($request->action === 'delete_translation') {
            // Delete the translation (this also deletes the report via cascade)
            //
            // ⚠ Through the service, which removes the file too. This deleted the row alone until
            // 2026-08-27, so every translation taken down on a report left its content on disk —
            // on the one path where the content is the reason for the removal.
            $translation = $report->translation;
            app(TranslationService::class)->deleteTranslation($translation, TranslationService::DELETED_BY_REPORT);

            return redirect()->route('admin.reports')
                ->with('success', 'Translation deleted.');
        }

        // Dismiss the report
        $report->markAsReviewed(auth()->user(), 'dismissed', $request->admin_notes);

        return redirect()->route('admin.reports')
            ->with('success', 'Report dismissed.');
    }

    public function users(Request $request)
    {
        $query = User::withCount('translations')
            ->withSum('translations as downloads_sum', 'download_count')
            ->withMax('apiTokens as last_mod_activity', 'last_used_at');

        if ($request->filled('search')) {
            $search = $this->escapeLike($request->search);
            $query->where(function ($q) use ($search) {
                $q->where('name', 'like', "%{$search}%")
                  ->orWhere('email', 'like', "%{$search}%");
            });
        }

        // ⚠ Three states, not two. An erased account carries banned_at, so it used to answer to
        // "banned" — putting somebody who chose to leave in the same list as somebody who was
        // thrown out. It is not "active" either.
        if ($request->filled('status')) {
            if ($request->status === 'banned') {
                $query->whereNotNull('banned_at')->whereNull('account_deleted_at');
            } elseif ($request->status === 'active') {
                $query->whereNull('banned_at')->whereNull('account_deleted_at');
            } elseif ($request->status === 'deleted') {
                $query->whereNotNull('account_deleted_at');
            }
        }

        // Filter by OAuth provider
        if ($request->filled('provider')) {
            $query->where('provider', $request->provider);
        }

        // Sorting (whitelisted columns, including aggregates)
        $sortable = ['created_at', 'translations_count', 'downloads_sum', 'last_mod_activity', 'name', 'provider'];
        $sort = in_array($request->input('sort'), $sortable, true) ? $request->input('sort') : 'created_at';
        $dir = $request->input('dir') === 'asc' ? 'asc' : 'desc';
        // Tie-break, as on the games screen: equal counts must not swap between pages.
        $query->orderBy($sort, $dir)->orderBy('users.id', $dir);

        $users = $query->paginate(20)->appends($request->query());

        // Providers actually present in DB (dynamic filter options)
        $providers = User::whereNotNull('provider')->distinct()->orderBy('provider')->pluck('provider');

        return view('admin.users', compact('users', 'providers'));
    }

    /**
     * One account and every translation it holds — the admin's reading of its "My translations".
     *
     * 🔴 **The same list, not a lookalike** (OwnerTranslations, translations.partials.owner-card):
     * same order, same cards, same counts, so what an admin reads here is what that author reads
     * at home. Only the links and the actions differ — they are the admin translation screens'
     * own (inspect, edit, delete), never a second way in.
     *
     * Branches included, as on every admin translation screen: that reach is this route's
     * middleware, and Translation::isReadableBy stays untouched.
     */
    public function showUser(Request $request, User $user)
    {
        $user->loadMax('apiTokens as last_mod_activity', 'last_used_at');

        $sort = OwnerTranslations::sortOf($request->input('sort'));
        $translations = OwnerTranslations::of($user, $sort);
        $branchCounts = OwnerTranslations::waitingBranches($translations);
        $gameMaxes = OwnerTranslations::gameMaxes($translations);

        // The three roles, read exactly as the chip on each card reads them (x-translation-role:
        // branch, else fork, else main), so the totals add up to the chips below.
        $role = fn ($t) => $t->isBranch() ? 'Branch' : ($t->isFork() ? 'Fork' : 'Main');
        $roles = array_merge(['Main' => 0, 'Fork' => 0, 'Branch' => 0], $translations->countBy($role)->all());

        return view('admin.user-show', compact('user', 'sort', 'translations', 'branchCounts', 'gameMaxes', 'roles'));
    }

    /**
     * The games, with the names machines resolve them by.
     *
     * 🔴 **Written because nothing could repair a declared name.** `unity_name` is sent by whoever
     * publishes and decides which game other machines land on; every guard around it refuses a bad
     * value at the door, and none could correct one already stored. A key taken by mistake — or on
     * purpose — was final short of raw SQL, and "never overwrite" made it so by design.
     *
     * ⚠ Ordered by what moved last (user, 2026-09-23), like the translations screen. It used to put
     * games with no name on disk first — which made sense while an admin could type one; since that
     * was removed (the value comes from the game's files, never from a person), the order no longer
     * pointed at anything to do.
     */
    public function games(Request $request)
    {
        // When a game last changed is when one of its translations last changed — the same date
        // the translations screen calls "Updated" (content_updated_at, never updated_at, which a
        // vote or a download writes). COALESCE for rows written before that column existed, as
        // there. A game with no translation has no such date and sorts last.
        $query = Game::withCount('translations')
            ->addSelect(['last_update' => \App\Models\Translation::selectRaw('MAX(COALESCE(content_updated_at, updated_at))')
                ->whereColumn('translations.game_id', 'games.id')])
            ->withCasts(['last_update' => 'datetime']);

        // `search`, like the users and translations screens — the three are read one after the
        // other and a parameter named differently on one of them is a needless thing to remember.
        if ($request->filled('search')) {
            $search = $this->escapeLike($request->search);

            // The title the way every search box reads it — its own script or latin letters, so
            // "longyin" finds 龙胤立志传 here as it does on the public catalogue — plus what only
            // this screen searches: the name on disk and the Steam id.
            $query->where(function ($q) use ($request, $search) {
                $q->titleMatches($request->search)
                    ->orWhere('unity_name', 'like', '%' . $search . '%')
                    ->orWhere('steam_id', 'like', '%' . $search . '%');
            });
        }

        // Marked for adults only, or not. Reads the derived column, like every other listing.
        if ($request->filled('adult')) {
            $query->where('adult', $request->adult === 'yes');
        }

        // The pair this screen exists to repair: a game nothing resolves by name, against one
        // that carries a key somebody declared.
        if ($request->input('naming') === 'missing') {
            $query->whereNull('unity_name');
        } elseif ($request->input('naming') === 'set') {
            $query->whereNotNull('unity_name');
        }

        // Only the cards a store has something to propose for — what `Apply (N)` would change.
        if ($request->input('proposals') === 'pending') {
            $query->whereHas('proposals', fn ($q) => $q->pending());
        }

        // Every row shows its own proposals, so they come with the page rather than one query a row.
        $query->with(['proposals' => fn ($q) => $q->pending()->with('conflictGame:id,name,slug')]);

        // Sorting (whitelisted columns to prevent SQL injection), same shape as the two screens
        // beside this one. Default: last updated first — the view's headers name the same default.
        $sortable = ['name', 'translations_count', 'created_at', 'adult_checked_at', 'last_update'];
        $sort = in_array($request->input('sort'), $sortable, true) ? $request->input('sort') : 'last_update';
        $dir = $request->input('dir') === 'asc' ? 'asc' : 'desc';

        if ($sort === 'last_update') {
            // A game with no translation has no date: last whichever way the column is sorted,
            // rather than first in ascending order where it would read as the oldest activity.
            $query->orderByRaw('last_update IS NULL')->orderBy('last_update', $dir);
        } elseif ($sort === 'adult_checked_at') {
            // 🔴 Sorted on what the column SHOWS — yes or no — before anything else. It used to sort
            // on the date of the last check alone, which the column never displays, so every
            // direction read as shuffled rows of "no · nothing found". Descending puts the marked
            // games first. Inside each half, never asked about comes first whichever way the
            // column is sorted: it is the state that can make a listing wrong right now, where an
            // old check is merely stale.
            $query->orderBy('adult', $dir)
                ->orderByRaw('adult_checked_at IS NULL DESC')
                ->orderBy('adult_checked_at', $dir);
        } else {
            $query->orderBy($sort, $dir);
        }

        // ⚠ A tie-break on every column: many games share a count (one translation) or a day, and
        // without one the database orders equal rows as it likes — a game could appear on two
        // pages, or on none.
        $query->orderBy('name')->orderBy('games.id');

        $games = $query->paginate(30)->withQueryString();

        // Said on the buttons themselves: how many cards have a new question for the stores (never
        // asked, or renamed or changed since — StoreProposals::checkDue), and how many proposals
        // wait across the whole catalogue — not just this page.
        $storesDue = Game::whereNull('stores_checked_at')->count();
        $pendingProposals = GameProposal::pending()->count();
        $pendingGames = GameProposal::pending()->distinct()->count('game_id');

        // The adult check's queue (games:rate-adult, hourly): games new, changed in a store, or asked
        // about again — and whether Steam's store is refusing us, which pauses it.
        $adultDue = Game::whereNull('adult_checked_at')->count();
        $steamRefusal = \App\Support\SteamStore::refusal();

        return view('admin.games', compact('games', 'storesDue', 'pendingProposals', 'pendingGames', 'adultDue', 'steamRefusal'));
    }

    /**
     * Ask the stores what the game cards lack, and file what they say as proposals.
     *
     * Nothing is written into a card here — see App\Services\StoreProposals for why a title match
     * is never trusted without an admin.
     */
    public function checkGameStores(StoreProposals $proposals)
    {
        $result = $proposals->checkDue();

        // ⚠ Two counts, both said. `proposed` is what THIS click wrote: a proposal still waiting
        // from an earlier check is found again and not counted, a rejected value is never proposed
        // again. "0 new proposal(s)" alone therefore read as "the stores found nothing" while eight
        // were waiting on screen (asked 2026-09-30).
        $waiting = GameProposal::pending()->count();
        $waitingGames = GameProposal::pending()->distinct()->count('game_id');

        // Nothing due is its own answer: a card is only asked again once it changes (checkDue), and
        // "Asked the stores about 0 games" would read as a click that did not work.
        $message = $result['checked'] === 0
            ? 'No game has a new question for the stores. Use Check again on a game to ask about it anyway.'
            : 'Asked the stores about ' . $result['checked'] . ' ' . Str::plural('game', $result['checked']) . ': '
                . ($result['proposed'] > 0
                    ? $result['proposed'] . ' new ' . Str::plural('proposal', $result['proposed']) . '.'
                    : 'nothing new.');

        if ($waiting > 0) {
            $message .= ' ' . $waiting . ' ' . Str::plural('proposal', $waiting) . ' waiting on '
                . $waitingGames . ' ' . Str::plural('game', $waitingGames) . '.';
        }

        if ($result['stopped']) {
            $message .= ' Steam is not answering right now: try again in a few minutes.';
        } elseif ($result['left'] > 0) {
            $message .= " {$result['left']} not reached yet — check again to go on.";
        }

        // Back on the cards that have something to decide, not on the page the admin was on:
        // with thirty games a page, what the stores just proposed was often on a page nobody was
        // looking at. The admin's other filters and order are kept; only the page is dropped,
        // since it counted rows of the unfiltered list.
        if ($waiting > 0) {
            parse_str((string) parse_url(url()->previous(), PHP_URL_QUERY), $query);
            unset($query['page']);
            $query['proposals'] = 'pending';

            return redirect()->route('admin.games', $query)->with('success', $message);
        }

        return back()->with('success', $message);
    }

    /**
     * Accept the proposals that were ticked.
     *
     * ⚠ **All checked before any is written.** Two ticked for the same field of the same card
     * would have the second silently overwrite the first; one decided or taken elsewhere since the
     * page was drawn would half-apply the batch. So the whole selection is judged first, and it is
     * refused whole with the reason when any of it cannot go through.
     */
    public function applyGameProposals(Request $request, StoreProposals $service)
    {
        $request->validate([
            'proposals' => 'required|array|min:1',
            'proposals.*' => 'integer',
        ]);

        $proposals = GameProposal::with('game')->whereIn('id', $request->proposals)->get();

        $twice = $proposals->groupBy(fn ($p) => $p->game_id . '|' . $p->field)->filter(fn ($g) => $g->count() > 1);
        if ($twice->isNotEmpty()) {
            $names = $twice->map(fn ($g) => $g->first()->game->name . ' (' . $g->first()->field . ')')->implode(', ');

            return back()->with('error', "Two values ticked for the same field: {$names}. Keep one.");
        }

        $blocked = $proposals->reject(fn ($p) => $p->isApplicable());
        if ($blocked->isNotEmpty()) {
            return back()->with('error', 'Some of these can no longer be applied: '
                . $blocked->map(fn ($p) => $p->game->name . ' (' . $p->field . ')')->implode(', ') . '. Nothing was written.');
        }

        foreach ($proposals as $proposal) {
            $service->apply($proposal, auth()->user());
        }

        return back()->with('success', "Applied {$proposals->count()} proposal(s).");
    }

    /**
     * Refuse one proposal for good — the same value is never proposed again for that card.
     */
    /**
     * Ask the stores about one card now — "Check again" on its row. A card is only due on its own
     * when something about it changed (StoreProposals::checkDue); a store that has since added the
     * game sends no signal, so this is how somebody asks. It also lays out every picture the card's
     * ids give, to choose another one (StoreProposals::checkOne, `$variants`).
     */
    public function checkGameStoresAgain(Game $game, StoreProposals $proposals)
    {
        try {
            $new = $proposals->checkOne($game, variants: true);
        } catch (\App\Exceptions\StoreUnavailable) {
            return back()->with('error', 'Steam is not answering right now: try again in a few minutes.');
        }

        return back()->with('success', "Asked the stores about {$game->name}: "
            . ($new > 0 ? $new . ' new ' . Str::plural('proposal', $new) . '.' : 'nothing new.'));
    }

    /**
     * Ask the stores again whether this game is for adults only — now. The hourly pass only asks
     * about games a store says changed; this is for a doubt, or a report.
     */
    public function checkGameAdultAgain(Game $game, \App\Services\AdultRating $rating)
    {
        $before = $game->adult;
        if ($rating->rate($game, quiet: true) === null) {
            return back()->with('error', 'Steam is not answering right now: try again in a few minutes.');
        }

        return back()->with('success', "Asked the stores about {$game->name}: "
            . ($game->adultSource() ? 'for adults only (' . $game->adultSource() . ').' : 'nothing found.')
            . ($before !== $game->adult ? ' The mark changed.' : ''));
    }

    public function rejectGameProposal(GameProposal $proposal, StoreProposals $service)
    {
        $service->reject($proposal, auth()->user());

        return back()->with('success', "Rejected — {$proposal->value} will not be proposed again for {$proposal->game->name}.");
    }

    /**
     * Forget the name a game carries on disk, so the next upload records it again.
     *
     * 🔴 **Clearing is the only act, and that is a decision** (user, 2026-09-22: "ce ne sera jamais
     * rempli par un humain"). The value comes from the game's own files (`<Game>_Data/app.info`),
     * which an admin does not have: typing it would be guessing, and a wrong key files other
     * people's uploads under the wrong card. What an admin CAN know is that a stored key is wrong —
     * taken by mistake, or squatted — and since nothing ever overwrites a value that is there,
     * emptying it is what lets the next honest upload record the right one. The screen used to
     * offer free text; it was never used to write a value (no trace of it in the audit log).
     */
    public function clearGameNames(Game $game)
    {
        if ($game->unity_name === null && $game->unity_company === null) {
            return back();
        }

        $before = ['unity_name' => $game->unity_name, 'unity_company' => $game->unity_company];

        // ⚠ Not a change to the game as players see it, so no date moves: saveQuietly() alone
        // still writes updated_at, and listings sorted by freshness would reshuffle.
        $game->timestamps = false;
        $game->unity_name = null;
        $game->unity_company = null;
        $game->saveQuietly();

        // What a machine resolves by is worth a trace: it decides where other people's uploads are
        // filed, and a change here is invisible everywhere else.
        AuditLog::log('game.names_cleared', auth()->id(), 'game', $game->id, ['before' => $before]);

        return back()->with('success', "Cleared the name on disk of {$game->name}. The next upload from a copy without a Steam id will record it again.");
    }

    /**
     * Remove a game card no translation is filed under.
     *
     * Decided 2026-10-02 ("je devrais avoir le droit dans l'admin de supprimer un jeu s'il est vide
     * de trad"). A card without translations is never listed, but it is not inert: the publish list
     * still offers it first and the resolution still files uploads under it — which is how a wrong
     * card emptied by its author kept catching the same translation, publication after publication.
     *
     * 🔴 **Refused while ANY translation is filed under it**, branches and unlisted rows included:
     * the foreign key cascades, so deleting a card deletes everything filed under it. Its store
     * proposals, its extra ids and its visit counts go with it — that is what removing it means.
     */
    public function destroyGame(Game $game)
    {
        if ($game->translations()->exists()) {
            return back()->with('error', "{$game->name} still has translations filed under it. Move them to their game first.");
        }

        $before = $game->only(['name', 'slug', 'steam_id', 'igdb_id', 'rawg_id', 'unity_name', 'unity_company']);
        $game->delete();

        AuditLog::log('game.deleted', auth()->id(), 'game', $game->id, ['before' => $before]);

        return back()->with('success', "Removed {$before['name']}.");
    }

    /**
     * The only word that can say a game is NOT for adults only.
     *
     * Detection and a contributor's declaration can only raise the flag (App\Models\Game derives
     * the answer); this is the one place it comes down. Three values, and "nothing" is one of
     * them: clearing the override hands the game back to whatever the stores and the contributors
     * say, which is what to do once a wrong declaration has been dealt with rather than pinning
     * the answer here for ever.
     */
    public function setGameAdult(Request $request, Game $game)
    {
        $request->validate([
            'adult' => 'required|in:yes,no,clear',
        ]);

        $before = ['adult' => $game->adult, 'override' => $game->adult_override];

        $game->adult_override = match ($request->adult) {
            'yes' => true,
            'no' => false,
            'clear' => null,
        };

        // ⚠ save(), not saveQuietly(): the derived answer comes from the model's saving hook, and
        // a quiet save silences it (see Game::refreshAdult). Timestamps stand — an admin deciding
        // what a game is IS a change to that game, unlike a backfill.
        $game->save();

        AuditLog::log('game.adult_override', auth()->id(), 'game', $game->id, [
            'before' => $before,
            'after' => ['adult' => $game->adult, 'override' => $game->adult_override],
        ]);

        return back()->with('success', $game->adult
            ? "{$game->name} is marked for adults only."
            : "{$game->name} is not marked for adults only.");
    }

    public function banUser(Request $request, User $user)
    {
        if ($user->isAdmin()) {
            return back()->with('error', 'Cannot ban an admin.');
        }

        $request->validate([
            'reason' => 'nullable|string|max:500',
        ]);

        $user->ban($request->reason);

        // Log ban action
        AuditLog::logUserBanned($user->id, auth()->id(), $request->reason);

        return back()->with('success', "User {$user->name} has been banned.");
    }

    public function unbanUser(Request $request, User $user)
    {
        $user->unban();

        // Log unban action
        AuditLog::logUserUnbanned($user->id, auth()->id(), $request);

        return back()->with('success', "User {$user->name} has been unbanned.");
    }

    public function translations(Request $request)
    {
        $query = Translation::with(['game', 'user']);

        // Search by game title (its own script or latin letters, like every search box —
        // Game::scopeTitleMatches) or by the name of whoever published it.
        if ($request->filled('search')) {
            $search = $this->escapeLike($request->search);
            $query->where(function ($q) use ($request, $search) {
                $q->whereHas('game', fn ($g) => $g->titleMatches($request->search))
                  ->orWhereHas('user', fn ($u) => $u->where('name', 'like', "%{$search}%"));
            });
        }

        // Filter by game
        if ($request->filled('game_id')) {
            $query->where('game_id', $request->game_id);
        }

        // Filter by user
        if ($request->filled('user_id')) {
            $query->where('user_id', $request->user_id);
        }

        // Filter by language
        if ($request->filled('language')) {
            $query->where('target_language', $request->language);
        }

        // Filter by status (in_progress / complete)
        if ($request->filled('status')) {
            $query->where('status', $request->status);
        }

        // Filter by visibility (public / branch)
        if ($request->filled('visibility')) {
            $query->where('visibility', $request->visibility);
        }

        // Out of the listings for holding nothing translated — where the dashboard's count leads.
        if ($request->get('listing') === 'hidden') {
            self::hiddenFromListings($query);
        }

        // Sorting (whitelisted columns to prevent SQL injection)
        // Default: last updated first (user, 2026-09-23) — what an admin comes to look at is what
        // moved lately, not what was first published long ago. The view's headers name the same
        // default, so the arrow shown is the order applied.
        $sortable = ['created_at', 'content_updated_at', 'download_count', 'vote_count', 'line_count',
            'game', 'target_language', 'uploader', 'human_share'];
        $sort = in_array($request->input('sort'), $sortable, true) ? $request->input('sort') : 'content_updated_at';
        $dir = $request->input('dir') === 'asc' ? 'asc' : 'desc';

        // ⚠ content_updated_at, never updated_at: increment('vote_count') and
        // increment('download_count') write updated_at, so sorting on it ranked a translation
        // nobody had touched above one rewritten that morning — the column said "Updated" and
        // answered "last voted on".
        //
        // COALESCE because the column is null on rows written before it existed, and those would
        // otherwise all pile up at one end of the list. $dir is already restricted to two literals
        // above, so it is safe to interpolate here.
        if ($sort === 'content_updated_at') {
            $query->orderByRaw("COALESCE(content_updated_at, updated_at) $dir");
        } elseif ($sort === 'game') {
            $query->orderBy(Game::select('name')->whereColumn('games.id', 'translations.game_id'), $dir);
        } elseif ($sort === 'uploader') {
            // A translation whose account row is gone ("[Deleted]") has no name: last either way.
            $uploader = User::select('name')->whereColumn('users.id', 'translations.user_id');
            $query->orderByRaw('(' . $uploader->toSql() . ') IS NULL')
                ->orderBy($uploader, $dir);
        } elseif ($sort === 'human_share') {
            // The "X% human" the Composition column shows: H + V over every line the bar draws
            // (Translation::qualityShares). A file with no line at all shows "—" and sorts last.
            $share = '(human_count + validated_count) / NULLIF(human_count + validated_count + ai_count'
                . ' + COALESCE(capture_count, 0) + COALESCE(skipped_count, 0), 0)';
            $query->orderByRaw("$share IS NULL")->orderByRaw("$share $dir");
        } else {
            $query->orderBy($sort, $dir);
        }

        // Tie-break, as on the games screen: equal counts must not swap between pages.
        $query->orderBy('translations.id', $dir);

        $translations = $query->paginate(20)->appends($request->query());
        $games = Game::orderBy('name')->get();
        $languages = CatalogStore::languageNames();
        $statuses = Translation::STATUSES;
        $visibilities = Translation::VISIBILITY;

        return view('admin.translations', compact('translations', 'games', 'languages', 'statuses', 'visibilities'));
    }

    public function showTranslation(Request $request, Translation $translation)
    {
        $translation->load(['game', 'user', 'parent.user', 'forks.user']);

        // Only the metadata is read here. The lines go to the shared editor core through the
        // admin endpoint below — this screen inspects a file, it does not need its own
        // filtering, searching and paging, and having them made looking at a translation
        // behave differently from editing one.
        return view('admin.translation-show', [
            'translation' => $translation,
            'metadata' => $translation->fileMetadata(),
        ]);
    }

    /**
     * The lines, for the admin inspection screen.
     *
     * Same payload as the public viewer's endpoint, but reachable for branches too: moderation
     * has to see what it is asked to judge. The permission is this route's middleware and
     * nothing else — Translation::isReadableBy stays untouched, so an admin browsing the public
     * side, or their own translations, is an ordinary user there.
     */
    public function translationData(Translation $translation)
    {
        $lines = $translation->fileLines();

        return response()->json([
            'ok' => $lines !== null,
            'content' => (object) ($lines ?? []),
        ]);
    }

    /** The file itself, for the same reason and under the same rule. */
    public function downloadTranslation(Translation $translation)
    {
        if (!$translation->file_path || !Storage::disk('local')->exists($translation->file_path)) {
            abort(404);
        }

        // Same name the mod expects, and no download counter: an admin opening a file to
        // moderate it is not a player taking it, and counting it would flatter the figure.
        return Storage::disk('local')->download($translation->file_path, 'translations.json');
    }

    public function destroyTranslation(Request $request, Translation $translation)
    {
        $gameName = $translation->game->name;
        $ownerId = $translation->user_id;

        app(TranslationService::class)->deleteTranslation($translation, TranslationService::DELETED_BY_ADMIN);

        // Deleted from an account's page, the admin stays on that page — it is where they were
        // working through that person's translations. Anywhere else, the list.
        $toOwner = $request->input('return') === 'user' && $ownerId !== null;

        return redirect()->route($toOwner ? 'admin.users.show' : 'admin.translations.index', $toOwner ? $ownerId : [])
            ->with('success', "Translation for {$gameName} deleted.");
    }

    /**
     * How many rows the two side-by-side cards of the analytics page hold, and how many show before
     * the reader asks for the rest.
     *
     * ⚠ One pair of constants because the cards sit next to each other: they held 10 and 5 for no
     * reason anybody could name, which reads as one of them being cut short.
     *
     * ⚠ Everything is fetched and sent; "Show more" only reveals. Ten rows either way is nothing to
     * carry, and fetching the rest on demand would mean a second round trip for a card whose whole
     * point is to be glanced at.
     */
    private const TOP_ROWS = 10;
    private const TOP_ROWS_VISIBLE = 5;

    /** Games named on the dashboard's Mod usage card — a card is glanced at, the table is below. */
    private const DASHBOARD_TOP_GAMES = 3;

    /**
     * Fetch the shared catalogues now rather than waiting for the nightly run.
     *
     * 🔴 **This failure has no symptom, which is the whole reason the button exists.** When the
     * catalogue cannot be fetched the site keeps serving the copy committed in the repository and
     * stays entirely correct — so a source unreachable for months looks exactly like one that is
     * simply stable. The card says how stale it is; until now the only way to act on that was to
     * wait for 04:30.
     *
     * ⚠ **Run here and now, not queued.** A job would need a worker to be running, and if none is,
     * the button would silently do nothing — worse than a slow answer. This one is allowed to take
     * several seconds: it goes out to the network, and the person clicking it asked for that.
     *
     * ⚠ **The rule this does NOT break**: no network call is ever made while RENDERING a page or
     * answering an API call (CatalogStore, KnownReleases). This is a deliberate admin action with
     * its own route, not a page load.
     *
     * ⚠ **The release list deliberately has no equivalent** (2026-08-29): it refreshes hourly on
     * its own, and a control that only shaves off that hour was not worth a button on a screen this
     * dense. `php artisan releases:refresh` remains, for the rare case of having just published.
     */
    public function refreshCatalogues()
    {
        try {
            $code = Artisan::call('catalog:refresh');
        } catch (\Throwable $e) {
            report($e);

            return back()->with('error', "Could not refresh the catalogues: {$e->getMessage()}");
        }

        // ⚠ Reports what the command printed, not "it worked". Which of the four documents moved
        // is the answer somebody came for; a bare confirmation sends them to the server logs.
        $said = trim(Artisan::output());

        return $code === 0
            ? back()->with('success', $said ?: 'Catalogues refreshed.')
            : back()->with('error', $said ?: 'catalog:refresh failed.');
    }

    /**
     * What happens to translations: published, edited, moved, deleted, refused — over a span, by
     * game, account, language or program (App\Services\TranslationFlowReport). The same span bar as
     * the analytics page (AnalyticsPeriods), so the two read the same way.
     */
    public function flows(Request $request)
    {
        $daysStored = TranslationFlowReport::daysStored();
        $span = Span::fromRequest($request, $daysStored);

        $filters = [
            'type' => TranslationFlows::SLUGS[$request->get('type')] ?? null,
            'game' => $request->integer('game') ?: null,
            'user' => $request->integer('user') ?: null,
            'language' => $request->filled('language') ? (string) $request->get('language') : null,
            'translation' => $request->integer('translation') ?: null,
            'via' => array_key_exists($request->get('via'), TranslationFlows::VIA) ? $request->get('via') : null,
            // The list's search box narrows the whole screen, like every other filter: tiles that
            // kept counting what the list no longer shows would contradict it.
            'search' => $request->filled('search') ? mb_substr(trim((string) $request->get('search')), 0, 100) : null,
        ];

        $sort = in_array($request->get('sort'), TranslationFlowReport::SORTS, true) ? $request->get('sort') : 'when';
        $dir = $request->get('dir') === 'asc' ? 'asc' : 'desc';

        $report = new TranslationFlowReport($span, $filters);
        $list = $report->eventRuns(50, $request->integer('page', 1), $sort, $dir);
        $lines = $list['lines'];

        // Which translations named by the list still exist, to link them — a deleted one is named
        // by its number only.
        $translations = Translation::whereIn('id', collect($lines->items())
            ->flatMap(fn ($run) => $run['events'])
            ->where('entity_type', 'Translation')->pluck('entity_id')->filter()->unique())
            ->get(['id'])->keyBy('id');

        return view('admin.flows', [
            'span' => $span,
            'daysStored' => $daysStored,
            'filters' => $filters,
            'counts' => $report->counts(),
            'daily' => $report->daily(),
            'breakdowns' => $report->breakdowns(),
            'lines' => $lines,
            'eventCount' => $list['events'],
            'translations' => $translations,
            'filterGame' => $filters['game'] ? Game::find($filters['game']) : null,
            'filterUser' => $filters['user'] ? User::find($filters['user']) : null,
            'topRows' => ['visible' => self::TOP_ROWS_VISIBLE, 'max' => self::TOP_ROWS],
        ]);
    }

    /**
     * How the mod is used — from the calls it already makes, never a call made for this
     * (ModUsage, ModUsageReport; user, 2026-10-19). Same span, cards and chart as Flows.
     */
    public function usage(Request $request)
    {
        $daysStored = ModUsageReport::daysStored();
        $span = Span::fromRequest($request, $daysStored);
        $report = new ModUsageReport($span);

        // Two sortable tables on one screen: each sorts and pages on its own parameters
        // (x-admin.sortable-th), the most recent first by default.
        $sortOf = fn (string $param, array $allowed) => in_array($request->get($param), $allowed, true) ? $request->get($param) : 'last';
        $dirOf = fn (string $param) => $request->get($param) === 'asc' ? 'asc' : 'desc';

        return view('admin.usage', [
            'span' => $span,
            'daysStored' => $daysStored,
            'copies' => $report->copies(),
            'sessions' => $report->sessions(),
            'takes' => $report->takes(),
            'daily' => $report->daily(),
            'wanted' => $report->wanted($sortOf('wsort', ModUsageReport::WANTED_SORTS), $dirOf('wdir'), 'wpage'),
            'inUse' => $report->inUse($sortOf('usort', ModUsageReport::IN_USE_SORTS), $dirOf('udir'), 'upage'),
            'held' => $report->held($sortOf('hsort', ModUsageReport::HELD_SORTS), $dirOf('hdir'), 'hpage'),
            'gamesTable' => $report->games($sortOf('gsort', ModUsageReport::GAMES_SORTS), $dirOf('gdir'), 'gpage'),
            'languages' => $report->languages(),
            'topRows' => ['visible' => self::TOP_ROWS_VISIBLE, 'max' => self::TOP_ROWS],
        ]);
    }

    /**
     * Analytics dashboard
     */
    public function analytics(Request $request)
    {
        // 🔴 **The ceiling used to be a silent 365.** Daily aggregates are kept indefinitely — 167
        // days of them already — so anything asked beyond a year was quietly answered with a year,
        // and from December there would have been data this screen could no longer reach without
        // saying so. The span now follows what is actually stored.
        //
        // ⚠ 1 is a real choice, not a floor: "yesterday and today" is the window for watching
        // something happening now, and the smallest offer used to be a week.
        $oldestDay = AnalyticsDaily::min('date');
        $daysStored = $oldestDay
            ? max(1, (int) Carbon::parse($oldestDay)->diffInDays(now()) + 1)
            : 1;

        // ⚠ The span is no longer only a display filter: the version inventory uses it to decide
        // what reads as extinct, and invites breaking the API those builds use. That makes it a
        // rule, and a rule cannot live in a `@php` block inside the view — see AnalyticsPeriods.
        $maxPeriod = AnalyticsPeriods::ceiling($daysStored);

        // The last N days, or two dates (Span) — every figure below reads `from` and `to` from it.
        $span = Span::fromRequest($request, $daysStored);
        // What the version inventory reads: it answers "what is installed NOW", so a past range
        // leaves it on the default span, and the screen says so where it is shown.
        $period = $span->days ?? AnalyticsPeriods::DEFAULT_DAYS;

        // Get aggregated daily stats for the period
        $dailyStats = AnalyticsDaily::where('date', '>=', $span->from)
            ->where('date', '<=', $span->to->toDateString())
            ->orderBy('date')
            ->get();

        // Today is not aggregated yet, so it is counted live from the events.
        //
        // Counted in SQL, never loaded into PHP: this page used to hydrate every
        // event of the day into models on each visit, which costs more the more
        // the site succeeds — the one kind of slowdown that arrives exactly when
        // it hurts most. The breakdowns below follow the same rule.
        //
        // ⚠ Only when the span reaches today: a range that ends in the past has no live part.
        $today = now()->toDateString();
        $live = $span->includesToday();
        $todayEventsQuery = fn() => AnalyticsEvent::whereDate('created_at', $today);

        $todayStats = $live ? [
            'page_views' => $todayEventsQuery()->count(),
            'unique_visitors' => AnalyticsEvent::uniqueVisitorsOn($today),
            'downloads' => $todayEventsQuery()->where('route', 'like', '%translations.download')->count(),
            'uploads' => Translation::whereDate('created_at', $today)->count(),
            'registrations' => User::whereDate('created_at', $today)->count(),
        ] : array_fill_keys(['page_views', 'unique_visitors', 'downloads', 'uploads', 'registrations'], 0);

        $todayBreakdown = fn(string $column, ?int $limit = null) => $live ? AnalyticsEvent::breakdownFor($today, $column, $limit) : [];

        // Calculate totals (aggregated days + today's live stats)
        $totals = [
            'page_views' => $dailyStats->sum('page_views') + $todayStats['page_views'],
            'unique_visitors' => $dailyStats->sum('unique_visitors') + $todayStats['unique_visitors'],
            'downloads' => $dailyStats->sum('downloads') + $todayStats['downloads'],
            'uploads' => $dailyStats->sum('uploads') + $todayStats['uploads'],
            'registrations' => $dailyStats->sum('registrations') + $todayStats['registrations'],
        ];

        // Prepare chart data
        $chartLabels = $dailyStats->pluck('date')->map(fn($d) => $d->format('d/m'))->toArray();
        $chartPageViews = $dailyStats->pluck('page_views')->toArray();
        $chartVisitors = $dailyStats->pluck('unique_visitors')->toArray();
        $chartDownloads = $dailyStats->pluck('downloads')->toArray();

        // Every breakdown kept per day — countries, referrers, devices, browsers, and since 2026-10-05
        // the pages, the site's languages and the languages translations are taken into — summed
        // over the period the same way, today counted live, biggest first. One sum for all of them:
        // they were five copies of the same loop. Days aggregated before a breakdown existed carry
        // none of it — the cards say so rather than reading as "nobody".
        //
        // ⚠ An empty key is no answer (a visit whose country is unknown), never a row of its own.
        // `$start` names the keys a chart reads even at zero.
        $sumOver = function (string $column, array $today, array $start = []) use ($dailyStats): array {
            $sum = $start;
            foreach ($dailyStats as $day) {
                foreach ($day->{$column} ?? [] as $key => $count) {
                    $sum[$key] = ($sum[$key] ?? 0) + $count;
                }
            }
            foreach ($today as $key => $count) {
                $sum[$key] = ($sum[$key] ?? 0) + $count;
            }
            unset($sum['']);
            arsort($sum);
            return $sum;
        };
        $topCountries = array_slice($sumOver('countries', $todayBreakdown('country', 50)), 0, 10, true);
        $topReferrers = array_slice($sumOver('referrers', $todayBreakdown('referrer_domain', 20)), 0, 10, true);
        $allDevices = $sumOver('devices', $todayBreakdown('device'), ['desktop' => 0, 'mobile' => 0, 'tablet' => 0]);
        $allBrowsers = $sumOver('browsers', $todayBreakdown('browser', 10));
        $pages = $sumOver('routes', $todayBreakdown('route'));
        $siteLocales = $sumOver('locales', $todayBreakdown('locale'));
        $downloadLanguages = $sumOver('download_languages', $live ? AnalyticsEvent::downloadBreakdownFor($today, 'target_language') : []);

        // Distinct visitors and copies per month — the figures the days cannot add up to. The month
        // in progress is counted up to yesterday by the nightly job. Every month, newest first.
        $months = \App\Models\AnalyticsMonthly::orderByDesc('month')->get();

        // Top games. The two figures are pulled apart in the model — `page_views` counts downloads
        // too, so showing them raw side by side double-counts. See AnalyticsGame.
        $topGames = AnalyticsGame::topBetween($span->from, $span->to, self::TOP_ROWS);

        // Global stats
        $globalStats = [
            'total_users' => User::count(),
            'total_translations' => Translation::count(),
            'total_games' => Game::has('translations')->count(),
            'total_downloads' => Translation::sum('download_count'),
        ];

        // What was uploaded during the period.
        //
        // 🔴 **It used to ignore the span entirely** — `limit(5)` and nothing else — while sitting
        // in the section the span drives. On a page where everything else follows the filter, a card
        // that does not is a trap: you compare two spans, this one does not move, and you conclude
        // nothing happened.
        //
        // ⚠ No visibility filter, on purpose: an admin screen showing only the public half would
        // hide contributions, which are precisely what wants looking at. What the list owes the
        // reader instead is to SAY which is which — a branch is a proposal attached to somebody
        // else's Main, not something published.
        // ⚠ **Filtered by the server, not in the browser.** Hiding rows client-side would only ever
        // filter the ten already fetched, so "Branch" could show three while the period holds
        // twelve — a count that lies, which is the defect this card was just repaired for.
        $uploadRole = in_array($request->get('uploads'), ['main', 'branch'], true)
            ? $request->get('uploads')
            : 'all';

        // 🔴 **Created OR changed, not created alone.** An upload is a birth; a translation then
        // lives — it is maintained, it takes contributions, it is forked. Counting only creations
        // made a Main updated every week look exactly like one uploaded once and abandoned.
        //
        // ⚠ `content_updated_at`, never `updated_at`: a vote or a download counter bumps the latter
        // (the reason it was added in the first place — see the ordering in translations()), so
        // "changed" would have meant "somebody voted".
        $uploadsQuery = Translation::where(fn ($q) => $q
            ->whereBetween('created_at', [$span->from, $span->to])
            ->orWhereBetween('content_updated_at', [$span->from, $span->to]));

        // 'public' is a Main; anything else in a lineage is a branch — the same reading as
        // Translation::lineageRole(), asked of the database rather than of each row.
        if ($uploadRole === 'main') {
            $uploadsQuery->where('visibility', 'public');
        } elseif ($uploadRole === 'branch') {
            $uploadsQuery->where('visibility', '!=', 'public');
        }

        $recentUploadsTotal = (clone $uploadsQuery)->count();
        $recentUploads = $uploadsQuery->with(['user', 'game'])
            // ⚠ Ordered on whichever of the two happened last, so a Main updated today sits above a
            // branch created yesterday. Ordering on creation alone would bury the very rows this
            // card was widened to show.
            ->orderByRaw('GREATEST(created_at, COALESCE(content_updated_at, created_at)) DESC')
            ->limit(self::TOP_ROWS)
            ->get();

        // Where each lineage stands. Deliberately outside the period: a branch left waiting for six
        // months is the one that matters most, and a span is what would hide it. See Lineages.
        $lineages = Lineages::standing(self::TOP_ROWS);

        $liveCapacity = LiveEditCapacity::current();

        // How long since the shared catalogues were last confirmed against the published ones.
        //
        // ⚠ This is here because the failure it reports has NO other symptom. When the catalogue
        // cannot be fetched, the site keeps serving the copy committed in resources/catalog/ and
        // stays entirely correct — so a source that went unreachable months ago looks exactly like
        // one that is simply stable. Nothing about it belongs on a visitor's screen; it is an
        // operational fact for us, next to the other operational facts.
        $catalogue = [];
        foreach (CatalogStore::FILES as $document) {
            $confirmed = CatalogStore::lastConfirmedAt($document);
            $catalogue[$document] = [
                'at' => $confirmed,
                'days' => $confirmed === null ? null : (int) $confirmed->diff(new \DateTimeImmutable())->days,
            ];
        }

        // Concurrency peaks over the period. Free: $dailyStats is already
        // loaded, and this is the history the instant gauge above cannot give —
        // nobody watches a dashboard at the moment it saturates.
        $peaks = [
            'sessions' => (int) $dailyStats->max('peak_edit_sessions'),
            'streams' => (int) $dailyStats->max('peak_edit_streams'),
            'started' => (int) $dailyStats->sum('edit_sessions_started'),
            'refused' => (int) $dailyStats->sum('edit_sessions_refused'),
        ];
        $peakSessionsDay = $dailyStats->sortByDesc('peak_edit_sessions')->first();
        $peakStreamsDay = $dailyStats->sortByDesc('peak_edit_streams')->first();
        $peaks['sessions_at'] = $peaks['sessions'] > 0 ? $peakSessionsDay?->peak_edit_sessions_at : null;
        $peaks['streams_at'] = $peaks['streams'] > 0 ? $peakStreamsDay?->peak_edit_streams_at : null;

        $chartPeakSessions = $dailyStats->pluck('peak_edit_sessions')->toArray();
        $chartPeakStreams = $dailyStats->pluck('peak_edit_streams')->toArray();

        // What versions of our own software are calling, and since when.
        //
        // ⚠ Its own tables rather than the events, because the question is different: events answer
        // "what happened", this answers "what is installed, and can I break it yet". Aggregated at
        // write time, so nothing here holds a row about anybody — see VersionInventory.
        $clients = VersionInventory::forSpan($period);
        $spanLabel = AnalyticsPeriods::label($period);
        $spanName = $span->label();

        // How many rows the side-by-side cards show before "Show more", and how many in all.
        $topRows = ['visible' => self::TOP_ROWS_VISIBLE, 'max' => self::TOP_ROWS];

        // ⚠ Without the published list, every caller is filed as unrecognised — the screen says so
        // rather than showing a table that looks like a measurement.
        $releasesKnown = KnownReleases::known();

        return view('admin.analytics', compact(
            'pages',
            'siteLocales',
            'downloadLanguages',
            'months',
            'clients',
            'spanLabel',
            'span',
            'spanName',
            'recentUploadsTotal',
            'uploadRole',
            'lineages',
            'topRows',
            'releasesKnown',
            'daysStored',
            'maxPeriod',
            'liveCapacity',
            'catalogue',
            'peaks',
            'chartPeakSessions',
            'chartPeakStreams',
            'period',
            'dailyStats',
            'todayStats',
            'totals',
            'chartLabels',
            'chartPageViews',
            'chartVisitors',
            'chartDownloads',
            'topCountries',
            'topReferrers',
            'allDevices',
            'allBrowsers',
            'topGames',
            'globalStats',
            'recentUploads'
        ));
    }

}

<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// Aggregate analytics daily at 2 AM
Schedule::command('analytics:aggregate')->dailyAt('02:00');

// Forget who, keep what: the audit log's IP addresses go at twelve months.
//
// The event stays — an account uploaded a translation on this date is the memory of moderation, and
// it does not expire with the obligation to be able to identify a contributor. Its own job rather
// than a step of analytics:aggregate, so that erasing personal data is visible in this file and
// cannot be removed along with a statistics change.
Schedule::command('audit:purge-ips')->dailyAt('02:30');

// Failed queue jobs, at thirty days (user, 2026-10-05). A failed job keeps its whole payload — an
// announcement to send, a notification to deliver, with the people it names — and nothing reads
// one back after the failure has been looked at.
Schedule::command('queue:prune-failed', ['--hours' => 24 * 30])->dailyAt('02:35');

// Cut the accesses nobody uses any more, six months after their last exchange.
//
// ⚠ Not a security measure: an access being used stays alive, because being used is what keeps it
// here. It keeps the list SHORT, and a short list is what makes an access somebody does not
// recognise stand out — the security gain is second-hand, and real for that reason.
//
// ⚠ A grace date inside the command stops the first run from revoking, silently and all at once,
// every access dormant since before this rule existed.
Schedule::command('tokens:purge-idle')->dailyAt('02:40');

// The in-app messages, at twelve months — the same figure the sign-in record carries, because
// nothing here argues for a different one and two numbers is two things to explain.
//
// ⚠ The row goes, not a column: unlike the audit log, where the event stays and only the identifier
// leaves, the message IS the personal data — it names a game, a language, and on a contribution the
// person who sent it. Nothing about it is worth keeping once the message is gone.
//
// ⚠ What stops this from losing something that still matters is not the delay. It is that every
// state still TRUE is said where the state lives, recomputed rather than remembered: a chip on the
// row in My translations, a banner above it, a count on the merge button.
Schedule::command('notifications:purge')->dailyAt('02:50');

// Expired cache entries, when the cache is the database.
//
// 🔴 **The database store never removes an expired entry it is not asked for again** (found
// 2026-10-05, analyse/retention-et-mesures.md). The site's texts are cached under a key that changes
// with every version of the language files (`lang-bank:<locale>:<mtime>`), so each deployment left
// the previous copies behind for good — 210 of them, 2.8 MB, in a local copy of a few weeks. A store
// that expires entries by itself (Redis) needs none of this, hence the test.
Schedule::call(function () {
    if (config('cache.default') !== 'database') {
        return;
    }

    $store = config('cache.stores.database');
    $now = now()->getTimestamp();

    \Illuminate\Support\Facades\DB::connection($store['connection'] ?? null)
        ->table($store['table'] ?? 'cache')->where('expiration', '<', $now)->delete();
    \Illuminate\Support\Facades\DB::connection($store['lock_connection'] ?? $store['connection'] ?? null)
        ->table($store['lock_table'] ?? 'cache_locks')->where('expiration', '<', $now)->delete();
})->dailyAt('03:15')->name('prune-expired-cache');

// Password reset links past their hour. Laravel removes them only when one is used or replaced;
// the rest stayed for ever — an email address and a date, kept for nothing.
Schedule::command('auth:clear-resets')->dailyAt('03:20');

// Pick up changes to the shared catalogues (languages, mod loaders, AI models).
//
// These hold facts we do not decide — a provider adds a language, a loader ships a release — so
// they are fetched rather than deployed. Daily is deliberate: they move a few times a month, and
// the copy committed in resources/catalog/ means a fetch that never happens costs a novelty, not
// a failure. The command refuses anything malformed or truncated rather than overwrite with it.
Schedule::command('catalog:refresh')->dailyAt('04:30');

// Which versions of the mod and the Manager have actually been published.
//
// It is what tells a real release from a number somebody made up: a User-Agent is written by
// whoever is calling, and without this list anyone could invent versions and both fill the usage
// table and shape what it says. Anything unrecognised is folded into a single line instead.
//
// ⚠ Hourly, not daily like the catalogues: a release published at 10 a.m. would otherwise spend
// the whole day filed as unrecognised, and those first hours are exactly the ones worth watching
// when a version starts to spread. One request an hour to a public endpoint costs nothing.
Schedule::command('releases:refresh')->hourly();

// Which games are for adults only, asked of Steam and then IGDB.
//
// A new game is rated by the upload that creates it, so nothing here is what keeps the catalogue
// right on the day something is published. This is for what changes afterwards and tells nobody:
// a descriptor added to a store page, an 18+ DLC published months after the game, a game delisted.
//
// ⚠ Hourly, and only the games DUE: new ones, those a store says changed (Steam's change list, its
// DLC included, and IGDB's — App\Services\StoreChanges) and those an admin asked about again. A
// small budget of store requests, and the first refusal stops the pass (App\Support\SteamStore):
// the store's limit is per address and players publishing come first. A pass with nothing due
// costs two calls to Steam's Web API, not to its store.
Schedule::command('games:rate-adult')->hourly()->withoutOverlapping();

// Being delisted is computed on every query, so nothing here decides anything: the state is
// already true the moment the thirtieth day passes. What no code can do on its own is say so —
// there is no event when a date is crossed — and the banners only reach somebody who came back
// by themselves. This is the one job that exists purely to create a moment.
Schedule::command('translations:notify-delisted')->dailyAt('03:00');

// Notifications of an announcement prepared in advance, the minute its start date comes.
Schedule::command('announcements:notify-started')->everyMinute()->withoutOverlapping();

// Purge expired temporary sessions and their content files. Both models also
// clean up opportunistically on creation, but that depends on traffic — the
// scheduler guarantees expired multi-MB files never linger on the disk.
Schedule::call(function () {
    \App\Models\EditSessionToken::cleanupExpired();
    \App\Models\MergePreviewToken::cleanupExpired();
})->everyFifteenMinutes()->name('cleanup-temp-sessions');

// Sample live-edit concurrency and keep the day's peak.
//
// Concurrency is the one thing that cannot be reconstructed after the fact: a
// page view leaves a row, a simultaneous connection leaves nothing once it
// closes. Sampling is what makes a history possible without writing on every
// visitor request — and a history is what tells you whether the ceiling was
// ever approached, which no live gauge can, since nobody is watching at 3am.
//
// Five minutes: fine enough that any edit session — they last tens of minutes —
// is seen several times, cheap enough to be noise. A single active editor polls
// 360 times an hour; this adds 12. Nothing finer would buy accuracy, since the
// exact figure that matters (refusals) is counted as it happens.
//
// It cannot be finer than the cron driving `schedule:run` either: a task
// scheduled more often than its cron simply never fires.
// The SSE server now reports its OWN high-water mark and its refusals, so a
// spike between two samples is no longer lost — sampling only has to read them
// often enough to survive a Passenger restart, which resets those counters.
Schedule::call(function () {
    $capacity = \App\Services\LiveEditCapacity::current();
    \App\Models\AnalyticsDaily::recordCapacitySample(
        $capacity['sessions'],
        // Prefer the server's own peak; fall back to the instant count when an
        // older SSE server does not report one
        $capacity['streams_peak'] ?? $capacity['streams'],
        $capacity['refused_at_capacity'],
        $capacity['refused_per_ip']
    );
})->everyFiveMinutes()->name('sample-live-edit-capacity');

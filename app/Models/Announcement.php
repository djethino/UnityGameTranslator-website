<?php

namespace App\Models;

use App\Jobs\SendAnnouncementNotifications;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * A message from the project: a banner on the site, a notification to every user, or both.
 *
 * Two things decide whether it is shown: `enabled`, the switch an admin moves, and the dates
 * (`published_at` is the start, `expires_at` the end). Both have to agree, so a scheduled one starts
 * and stops with nobody there, and switching off wins over any date.
 */
class Announcement extends Model
{
    public const DRAFT = 'Draft';
    public const SCHEDULED = 'Scheduled';
    public const ACTIVE = 'Active';
    public const ENDED = 'Ended';

    /** What a banner can bring with it: the value stored, and its name on the admin screen. */
    public const DECORS = ['christmas' => 'Christmas and anniversary'];

    /** The day the mod was first released, which the anniversary counts from. */
    private const FIRST_RELEASE = '2025-12-24';

    protected $fillable = [
        'title',
        'body',
        'link',
        'show_banner',
        'enabled',
        'decor',
        'notify',
        'created_by',
        'published_at',
        'expires_at',
    ];

    protected function casts(): array
    {
        return [
            'show_banner' => 'boolean',
            'enabled' => 'boolean',
            'notify' => 'boolean',
            'published_at' => 'datetime',
            'expires_at' => 'datetime',
            'notified_at' => 'datetime',
        ];
    }

    protected static function booted(): void
    {
        static::saved(fn () => self::clearBannerCache());
        static::deleted(fn () => self::clearBannerCache());
    }

    public function author()
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function state(): string
    {
        return match (true) {
            ! $this->enabled => self::DRAFT,
            $this->hasEnded() => self::ENDED,
            $this->startsLater() => self::SCHEDULED,
            default => self::ACTIVE,
        };
    }

    public function isActive(): bool
    {
        return $this->state() === self::ACTIVE;
    }

    public function startsLater(): bool
    {
        return $this->published_at !== null && $this->published_at->isFuture();
    }

    public function hasEnded(): bool
    {
        return $this->expires_at !== null && ! $this->expires_at->isFuture();
    }

    /** Shown now — the same answer as isActive(), asked of the table. */
    public function scopeActive(Builder $query): void
    {
        $query->where('enabled', true)
            ->where('published_at', '<=', now())
            ->where(fn ($q) => $q->whereNull('expires_at')->orWhere('expires_at', '>', now()));
    }

    /** Show it from now on, whatever start had been planned. */
    public function activate(): void
    {
        $this->update(['enabled' => true, 'published_at' => now()]);
        $this->notifyIfDue();
    }

    /** Let its start date show it. */
    public function schedule(): void
    {
        $this->update(['enabled' => true]);
    }

    /** Take it off the site. It goes back to being a draft, with no start left over from this time. */
    public function deactivate(): void
    {
        $this->update([
            'enabled' => false,
            'published_at' => $this->startsLater() ? $this->published_at : null,
        ]);
    }

    /**
     * Tell every user, once in the announcement's life, the first time it is shown.
     *
     * The row is claimed in the same query that checks it: activating by hand and the scheduler can
     * arrive together, and a message sent twice cannot be taken back.
     */
    public function notifyIfDue(): bool
    {
        $claimed = self::query()->whereKey($this->getKey())->active()
            ->where('notify', true)->whereNull('notified_at')
            ->update(['notified_at' => now()]);

        if ($claimed === 0) {
            return false;
        }

        SendAnnouncementNotifications::dispatch($this->refresh());

        return true;
    }

    /** Which birthday the candle shows, for the banner's own dates. */
    public function anniversary(): int
    {
        $days = Carbon::parse(self::FIRST_RELEASE)->diffInDays($this->published_at ?? now());

        return max(1, (int) round($days / 365.25));
    }

    /**
     * The most recent active banner announcement, cached briefly
     * (rendered in the layout on every page, guests included).
     */
    public static function currentBanner(): ?self
    {
        $banner = Cache::remember('announcement.banner', 60, fn () => self::active()
            ->where('show_banner', true)
            ->latest('published_at')
            ->first());

        // Its end can pass while it sits in the cache
        return $banner?->isActive() ? $banner : null;
    }

    public static function clearBannerCache(): void
    {
        Cache::forget('announcement.banner');
    }
}

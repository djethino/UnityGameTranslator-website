<?php

namespace App\Console\Commands;

use App\Models\Announcement;
use Illuminate\Console\Command;

/**
 * Send the notifications of the announcements whose start date has come.
 *
 * The banner needs nobody: every page asks which one is active. A notification is a row written for
 * each user, and a date passing is an event no code hears about, so somebody has to look.
 */
class NotifyStartedAnnouncements extends Command
{
    protected $signature = 'announcements:notify-started';

    protected $description = 'Notify users of the announcements that have just started';

    public function handle(): int
    {
        $sent = Announcement::active()->where('notify', true)->whereNull('notified_at')->get()
            ->filter(fn (Announcement $announcement) => $announcement->notifyIfDue())
            ->count();

        $this->info("{$sent} announcement(s) sent.");

        return self::SUCCESS;
    }
}

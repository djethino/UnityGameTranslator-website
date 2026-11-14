<?php

namespace App\Notifications;

use App\Models\Translation;
use Illuminate\Notifications\Notification;

/**
 * Sent to a Branch contributor when the Main owner merges lines
 * coming from their branch. One notification per merge, never grouped: its counts are those of
 * that merge alone.
 */
class BranchMerged extends Notification
{
    public function __construct(
        private readonly Translation $main,
        private readonly int $mergedCount,
        private readonly ?int $termsCount = null,
    ) {
    }

    public function via(object $notifiable): array
    {
        return ['database'];
    }

    public function toArray(object $notifiable): array
    {
        $data = [
            'type' => 'branch_merged',
            'uuid' => $this->main->file_uuid,
            'game_name' => $this->main->game?->name,
            'game_slug' => $this->main->game?->slug,
            'target_language' => $this->main->target_language,
            'owner_username' => $this->main->user?->name,
            'merged_count' => $this->mergedCount,
        ];

        // How many of those lines are terms. Absent on a notification sent before it existed, and
        // when it could not be told: absent is "not asked", never "none" (a 0 is stored as 0).
        if ($this->termsCount !== null) {
            $data['merged_terms'] = $this->termsCount;
        }

        return $data;
    }
}

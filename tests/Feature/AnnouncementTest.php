<?php

namespace Tests\Feature;

use App\Models\Announcement;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AnnouncementTest extends TestCase
{
    use RefreshDatabase;

    private function admin(): User
    {
        $user = User::factory()->create();
        $user->forceFill(['is_admin' => true])->save();

        return $user;
    }

    private function announcement(array $fields = []): Announcement
    {
        return Announcement::create($fields + [
            'title' => 'Big news',
            'body' => 'The mod has a new release.',
            'show_banner' => true,
        ]);
    }

    public function test_a_draft_is_shown_to_nobody_until_it_is_activated(): void
    {
        $admin = $this->admin();
        $alice = User::factory()->create();
        $banned = User::factory()->create();
        $banned->forceFill(['banned_at' => now()])->save();

        $this->actingAs($admin)->post('/admin/announcements', [
            'title' => 'Big news',
            'body' => 'The mod has a new release.',
            'link' => 'https://example.com/release',
            'show_banner' => 1,
            'notify' => 1,
        ])->assertRedirect(route('admin.announcements'));

        $announcement = Announcement::sole();
        $this->assertSame(Announcement::DRAFT, $announcement->state());
        $this->assertSame(0, $alice->unreadNotifications()->count());
        $this->get('/')->assertOk()->assertDontSee('Big news');

        $this->post("/admin/announcements/{$announcement->id}/activate")->assertRedirect();

        $this->get('/')->assertOk()->assertSee('Big news');
        // Every non-banned user got the in-app notification (admin included)
        $this->assertSame(1, $alice->unreadNotifications()->count());
        $this->assertSame(1, $admin->unreadNotifications()->count());
        $this->assertSame(0, $banned->unreadNotifications()->count());
        $data = $alice->unreadNotifications()->first()->data;
        $this->assertSame('announcement', $data['type']);
        $this->assertSame('Big news', $data['title']);
    }

    public function test_users_are_notified_once_however_often_it_is_switched(): void
    {
        $admin = $this->admin();
        $announcement = $this->announcement(['notify' => true]);
        $this->actingAs($admin);

        $this->post("/admin/announcements/{$announcement->id}/activate");
        $this->post("/admin/announcements/{$announcement->id}/deactivate");
        $this->get('/')->assertDontSee('Big news');
        $this->assertSame(Announcement::DRAFT, $announcement->refresh()->state());

        $this->post("/admin/announcements/{$announcement->id}/activate");
        $this->get('/')->assertSee('Big news');
        $this->assertSame(1, $admin->notifications()->count());
    }

    public function test_without_the_box_nobody_is_notified(): void
    {
        $admin = $this->admin();
        $announcement = $this->announcement();

        $this->actingAs($admin)->post("/admin/announcements/{$announcement->id}/activate");
        $this->artisan('announcements:notify-started')->assertOk();

        $this->assertSame(0, $admin->notifications()->count());
    }

    public function test_a_scheduled_one_follows_its_dates_alone(): void
    {
        $admin = $this->admin();
        $announcement = $this->announcement([
            'notify' => true,
            'published_at' => now()->addDay(),
            'expires_at' => now()->addDays(8),
        ]);

        $this->actingAs($admin)->post("/admin/announcements/{$announcement->id}/schedule")->assertRedirect();
        $this->assertSame(Announcement::SCHEDULED, $announcement->refresh()->state());
        $this->artisan('announcements:notify-started');
        $this->get('/')->assertDontSee('Big news');
        $this->assertSame(0, $admin->notifications()->count());

        $this->travel(25)->hours();
        $this->artisan('announcements:notify-started');
        $this->artisan('announcements:notify-started');
        $this->get('/')->assertSee('Big news');
        $this->assertSame(1, $admin->notifications()->count());

        $this->travel(8)->days();
        $this->get('/')->assertDontSee('Big news');
        $this->assertSame(Announcement::ENDED, $announcement->refresh()->state());
    }

    /** A banner read from the cache is still held to its end. */
    public function test_the_end_is_not_delayed_by_the_cache(): void
    {
        $this->announcement(['enabled' => true, 'published_at' => now()->subDay(), 'expires_at' => now()->addSeconds(30)]);
        $this->assertNotNull(Announcement::currentBanner());

        $this->travel(31)->seconds();
        $this->assertNull(Announcement::currentBanner());
    }

    public function test_dates_typed_in_another_time_zone_are_kept_in_utc(): void
    {
        $this->actingAs($this->admin())->post('/admin/announcements', [
            'title' => 'Big news',
            'body' => 'Text',
            'starts_at' => '2026-12-24T00:00:00+01:00',
            'ends_at' => '2026-12-31T23:59:00+01:00',
        ])->assertSessionHasNoErrors();

        $announcement = Announcement::sole();
        $this->assertSame('2026-12-23 23:00', $announcement->published_at->format('Y-m-d H:i'));
        $this->assertSame('2026-12-31 22:59', $announcement->expires_at->format('Y-m-d H:i'));
    }

    public function test_what_cannot_work_is_refused(): void
    {
        $this->actingAs($this->admin());
        $this->post('/admin/announcements', [
            'title' => 'Big news', 'body' => 'Text',
            'starts_at' => '2026-12-31T00:00:00Z', 'ends_at' => '2026-12-24T00:00:00Z',
        ])->assertSessionHasErrors('ends_at');

        // Past its end: activating it would show nothing
        $ended = $this->announcement(['expires_at' => now()->subHour()]);
        $this->post("/admin/announcements/{$ended->id}/activate")->assertSessionHas('error');
        $this->assertFalse($ended->refresh()->enabled);

        // No start: nothing would ever start it
        $draft = $this->announcement();
        $this->post("/admin/announcements/{$draft->id}/schedule")->assertSessionHas('error');
        $this->assertFalse($draft->refresh()->enabled);

        // An active one is deactivated before it can be deleted
        $active = $this->announcement(['enabled' => true, 'published_at' => now()->subHour()]);
        $this->delete("/admin/announcements/{$active->id}")->assertStatus(409);
        $this->delete("/admin/announcements/{$draft->id}")->assertRedirect();
        $this->assertModelExists($active);
        $this->assertModelMissing($draft);
    }

    public function test_the_decor_comes_and_goes_with_the_banner(): void
    {
        $admin = $this->admin();
        $this->get('/')->assertDontSee('data-decor=', false)->assertDontSee('santa-hat', false);

        $announcement = $this->announcement(['decor' => 'christmas']);
        $this->actingAs($admin)->post("/admin/announcements/{$announcement->id}/activate");
        $this->get('/')->assertSee('data-decor="christmas"', false)
            ->assertSee('santa-hat', false)->assertSee('banner-gold', false)->assertSee('candle-flame', false);

        // A quiet screen keeps the banner and gets nothing that moves
        $this->get('/admin/announcements')->assertSee('banner-gold', false)
            ->assertSee('data-no-glitch >', false)->assertDontSee('data-decor=', false);

        $this->post("/admin/announcements/{$announcement->id}/deactivate");
        $this->get('/')->assertDontSee('data-decor=', false);
    }

    public function test_a_decor_without_a_banner_is_not_kept(): void
    {
        $this->actingAs($this->admin())->post('/admin/announcements', [
            'title' => 'Big news', 'body' => 'Text', 'decor' => 'christmas',
        ])->assertSessionHasNoErrors();

        $this->assertNull(Announcement::sole()->decor);
    }

    public function test_the_preview_shows_a_draft_to_admins_only(): void
    {
        $announcement = $this->announcement(['decor' => 'christmas']);

        $this->actingAs($this->admin())->get("/admin/announcements/{$announcement->id}/preview")
            ->assertOk()->assertSee('Big news')->assertSee('data-decor="christmas"', false)
            ->assertDontSee('data-no-glitch >', false);
        $this->get('/')->assertDontSee('Big news');

        $this->actingAs(User::factory()->create())
            ->get("/admin/announcements/{$announcement->id}/preview")->assertForbidden();
    }

    public function test_the_candle_counts_the_years(): void
    {
        $on = fn (string $date) => $this->announcement(['published_at' => $date])->anniversary();

        $this->assertSame(1, $on('2026-12-22 18:00'));
        $this->assertSame(1, $on('2026-12-31 10:00'));
        $this->assertSame(2, $on('2027-12-24 00:00'));
    }

    public function test_non_admin_cannot_publish(): void
    {
        $user = User::factory()->create();
        $announcement = $this->announcement();

        $this->actingAs($user)->post('/admin/announcements', ['title' => 'Nope', 'body' => 'Nope'])->assertForbidden();
        $this->post("/admin/announcements/{$announcement->id}/activate")->assertForbidden();
    }
}

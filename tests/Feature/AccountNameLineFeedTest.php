<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * An account name is ASCII by its two rules, and a final line feed is no part of it: whatever PCRE's
 * `$` would let through, the name the site stores never ends with one (the mod and the Manager compare
 * it with what /me returns).
 */
class AccountNameLineFeedTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_name_sent_with_a_final_line_feed_is_stored_without_it_on_rename(): void
    {
        $user = User::factory()->create(['name' => 'Before']);

        $this->actingAs($user)->put('/profile', ['name' => "Renamed\n"]);

        $this->assertSame('Renamed', $user->fresh()->name);
    }

    public function test_a_username_sent_with_a_final_line_feed_is_stored_without_it_on_registration(): void
    {
        $this->post('/register', ['username' => "newplayer\n", 'password' => 'a-long-enough-pass', 'password_confirmation' => 'a-long-enough-pass']);

        $this->assertSame('newplayer', User::where('username', 'newplayer')->value('name'));
        $this->assertSame(0, User::where('name', 'like', "%\n")->count());
    }
}

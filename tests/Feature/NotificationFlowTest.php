<?php

namespace Tests\Feature;

use App\Models\Game;
use App\Models\Translation;
use App\Models\User;
use App\Notifications\BranchMerged;
use App\Notifications\BranchSubmitted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * In-app notifications: grouping of branch submissions, merge notifications
 * to contributors, and the bell endpoints/page.
 */
class NotificationFlowTest extends TestCase
{
    use RefreshDatabase;

    private array $createdFiles = [];

    protected function tearDown(): void
    {
        foreach ($this->createdFiles as $file) {
            @unlink($file);
        }
        parent::tearDown();
    }

    private function makeTranslation(User $user, array $content, array $overrides = []): Translation
    {
        $game = Game::forceCreate(['name' => 'Test Game', 'slug' => 'test-game-' . uniqid()]);

        $dir = storage_path('app/private/translations');
        if (!is_dir($dir)) {
            mkdir($dir, 0777, true);
        }
        $relativePath = 'translations/test_' . uniqid('', true) . '.json';
        $fullPath = storage_path('app/private/' . $relativePath);
        file_put_contents($fullPath, json_encode($content, JSON_UNESCAPED_UNICODE));
        $this->createdFiles[] = $fullPath;

        $translation = new Translation();
        $translation->forceFill(array_merge([
            'game_id' => $game->id,
            'user_id' => $user->id,
            'source_language' => 'English',
            'target_language' => 'French',
            'file_path' => $relativePath,
            'file_uuid' => (string) Str::uuid(),
            'visibility' => 'public',
            'line_count' => count($content),
        ], $overrides))->save();

        return $translation;
    }

    public function test_branch_submissions_are_grouped_per_lineage(): void
    {
        $owner = User::factory()->create();
        $main = $this->makeTranslation($owner, ['Hello' => ['v' => 'Bonjour', 't' => 'H']]);

        BranchSubmitted::sendGrouped($owner, $main, 'alice');
        BranchSubmitted::sendGrouped($owner, $main, 'bob');

        $this->assertSame(1, $owner->unreadNotifications()->count());
        $data = $owner->unreadNotifications()->first()->data;
        $this->assertSame(2, $data['count']);
        $this->assertSame('bob', $data['last_contributor']);

        // Once read, the next submission creates a fresh notification
        $owner->unreadNotifications->markAsRead();
        BranchSubmitted::sendGrouped($owner, $main, 'carol');
        $this->assertSame(1, $owner->unreadNotifications()->count());
        $this->assertSame(1, $owner->unreadNotifications()->first()->data['count']);
    }

    public function test_merge_apply_notifies_branch_contributors(): void
    {
        $owner = User::factory()->create();
        $contributor = User::factory()->create();

        $main = $this->makeTranslation($owner, [
            'Hello' => ['v' => 'Bonjour', 't' => 'A'],
            'World' => ['v' => 'Monde', 't' => 'A'],
        ]);
        $branch = $this->makeTranslation($contributor, [
            'Hello' => ['v' => 'Salut', 't' => 'H'],
        ], [
            'file_uuid' => $main->file_uuid,
            'visibility' => 'branch',
            'parent_id' => $main->id,
        ]);

        $selections = [
            ['key' => 'Hello', 'value' => 'Salut', 'tag' => 'H', 'source' => 'branch_' . $branch->id],
        ];

        $response = $this->actingAs($owner)->post('/translations/' . $main->file_uuid . '/merge', [
            'selections_json' => json_encode($selections),
        ]);
        $response->assertRedirect();

        $this->assertSame(1, $contributor->unreadNotifications()->count());
        $data = $contributor->unreadNotifications()->first()->data;
        $this->assertSame('branch_merged', $data['type']);
        $this->assertSame(1, $data['merged_count']);
        $this->assertNotNull($owner->name);
        $this->assertSame($owner->name, $data['owner_username']);

        // The owner merging their own view does not notify themselves
        $this->assertSame(0, $owner->unreadNotifications()->count());
    }

    /** A Main and one contribution of the format 2, the Main holding two terms and a sentence-free line. */
    private function termsLineage(): array
    {
        $owner = User::factory()->create();
        $contributor = User::factory()->create();
        $main = $this->makeTranslation($owner, [
            '_engine_version' => 2,
            'Star' => ['v' => 'Star Coin', 't' => 'A', 'term' => true],
            'Old' => ['v' => 'Old Coin', 't' => 'A', 'term' => true],
            'Play' => ['v' => 'Jouer', 't' => 'A'],
        ], ['format_version' => 2]);
        $branch = $this->makeTranslation($contributor, [
            '_engine_version' => 2,
            'Star' => ['v' => 'Gold Coin', 't' => 'H', 'term' => true],
            'Coin' => ['v' => 'Piece', 't' => 'H', 'term' => true],
            'Play' => ['v' => 'Lancer', 't' => 'H'],
        ], ['file_uuid' => $main->file_uuid, 'visibility' => 'branch', 'parent_id' => $main->id, 'format_version' => 2]);

        return [$owner, $contributor, $main, $branch];
    }

    private function takeLines(User $owner, Translation $main, Translation $branch, array $keys): void
    {
        $lines = json_decode(file_get_contents($branch->getSafeFilePath()), true);
        $selections = [];
        foreach ($keys as $key) {
            $line = $lines[$key];
            $selections[] = [
                'key' => $key, 'value' => $line['v'], 'tag' => 'H', 'source' => 'branch_' . $branch->id,
                'fields' => isset($line['term']) ? ['term' => true] : null,
            ];
        }
        $this->actingAs($owner)->post('/translations/' . $main->file_uuid . '/merge', [
            'selections_json' => json_encode($selections),
        ])->assertRedirect();
    }

    public function test_a_merge_says_how_many_of_the_lines_taken_are_terms(): void
    {
        [$owner, $contributor, $main, $branch] = $this->termsLineage();

        // Three lines taken: a term that changed, a term that is new, an ordinary line. `Old` is a
        // term only the Main holds and was not taken: it is not among them.
        $this->takeLines($owner, $main, $branch, ['Star', 'Coin', 'Play']);

        $data = $contributor->unreadNotifications()->first()->data;
        $this->assertSame(3, $data['merged_count']);
        $this->assertSame(2, $data['merged_terms']);

        $this->actingAs($contributor)->get('/notifications')->assertSee('Terms: 2');

        $token = \App\Models\ApiToken::createForUser($contributor);
        $summary = $this->getJson('/api/v1/me/notifications', ['Authorization' => 'Bearer ' . $token->plain_token])
            ->json('items.0.text');
        $this->assertStringEndsWith('translation. Terms: 2', $summary);
    }

    public function test_a_merge_of_ordinary_lines_adds_no_second_line(): void
    {
        [$owner, $contributor, $main, $branch] = $this->termsLineage();

        $this->takeLines($owner, $main, $branch, ['Play']);

        $data = $contributor->unreadNotifications()->first()->data;
        $this->assertSame(1, $data['merged_count']);
        $this->assertSame(0, $data['merged_terms']);
        $this->actingAs($contributor)->get('/notifications')->assertDontSee('Terms:');
    }

    public function test_a_notification_from_before_the_count_shows_no_terms(): void
    {
        $owner = User::factory()->create();
        $contributor = User::factory()->create();
        $main = $this->makeTranslation($owner, ['Hello' => ['v' => 'Bonjour', 't' => 'H']]);
        $contributor->notify(new BranchMerged($main, 3));

        $this->assertArrayNotHasKey('merged_terms', $contributor->unreadNotifications()->first()->data);
        $this->actingAs($contributor)->get('/notifications')->assertDontSee('Terms:');
    }

    public function test_two_merges_are_two_notifications_each_with_its_own_count(): void
    {
        [$owner, $contributor, $main, $branch] = $this->termsLineage();

        $this->takeLines($owner, $main, $branch, ['Star']);
        $this->takeLines($owner, $main, $branch, ['Coin', 'Play']);

        $all = $contributor->unreadNotifications()->orderBy('created_at')->get()->map->data;
        $this->assertCount(2, $all);
        $this->assertEqualsCanonicalizing([[1, 1], [2, 1]], $all->map(fn ($d) => [$d['merged_count'], $d['merged_terms']])->all());
    }

    public function test_bell_endpoints_and_page(): void
    {
        $owner = User::factory()->create();
        $main = $this->makeTranslation($owner, ['Hello' => ['v' => 'Bonjour', 't' => 'H']]);
        BranchSubmitted::sendGrouped($owner, $main, 'alice');

        $this->actingAs($owner)->getJson('/notifications-count')
            ->assertOk()
            ->assertJson(['unread' => 1]);

        $page = $this->actingAs($owner)->get('/notifications');
        $page->assertOk();
        $page->assertSee('alice');

        // Localized variant must work too (language switcher target)
        $this->actingAs($owner)->get('/fr/notifications')->assertOk();

        $id = $owner->notifications()->first()->id;
        $this->actingAs($owner)->post("/notifications/{$id}/read")->assertRedirect();
        $this->assertSame(0, $owner->unreadNotifications()->count());

        // Mark-all
        $contributorNotif = new BranchMerged($main, 3);
        $owner->notify($contributorNotif);
        BranchSubmitted::sendGrouped($owner, $main, 'dave');
        $this->assertSame(2, $owner->unreadNotifications()->count());
        $this->actingAs($owner)->post('/notifications-read-all')->assertRedirect();
        $this->assertSame(0, $owner->unreadNotifications()->count());
    }

    public function test_a_notification_can_be_deleted_but_only_by_its_owner(): void
    {
        $owner = User::factory()->create();
        $stranger = User::factory()->create();
        $main = $this->makeTranslation($owner, ['Hello' => ['v' => 'Bonjour', 't' => 'H']]);
        BranchSubmitted::sendGrouped($owner, $main, 'alice');

        $id = $owner->notifications()->first()->id;

        // Somebody else holding the id changes nothing: the lookup is scoped to the relation.
        $this->actingAs($stranger)->delete("/notifications/{$id}")->assertRedirect();
        $this->assertSame(1, $owner->notifications()->count());

        $this->actingAs($owner)->delete("/notifications/{$id}")->assertRedirect();
        $this->assertSame(0, $owner->notifications()->count());
    }

    public function test_notifications_purge_forgets_messages_past_the_deadline(): void
    {
        $owner = User::factory()->create();
        $main = $this->makeTranslation($owner, ['Hello' => ['v' => 'Bonjour', 't' => 'H']]);

        BranchSubmitted::sendGrouped($owner, $main, 'alice');
        $old = $owner->notifications()->first();
        \Illuminate\Support\Facades\DB::table('notifications')
            ->where('id', $old->id)
            ->update(['created_at' => now()->subMonths(13)]);

        $owner->notify(new BranchMerged($main, 3));
        $this->assertSame(2, $owner->notifications()->count());

        // Read or unread makes no difference — deliberately. Only the date decides.
        $this->artisan('notifications:purge --dry-run')->assertExitCode(0);
        $this->assertSame(2, $owner->notifications()->count());

        $this->artisan('notifications:purge')->assertExitCode(0);
        $this->assertSame(1, $owner->notifications()->count());
        $this->assertSame('branch_merged', $owner->notifications()->first()->data['type']);
    }

    public function test_guests_cannot_access_notifications(): void
    {
        $this->get('/notifications')->assertRedirect();
        $this->getJson('/notifications-count')->assertUnauthorized();
    }

    public function test_mod_api_returns_summary_and_marks_read(): void
    {
        $owner = User::factory()->create();
        $main = $this->makeTranslation($owner, ['Hello' => ['v' => 'Bonjour', 't' => 'H']]);
        BranchSubmitted::sendGrouped($owner, $main, 'alice');
        BranchSubmitted::sendGrouped($owner, $main, 'bob');

        $apiToken = \App\Models\ApiToken::createForUser($owner);
        $headers = ['Authorization' => 'Bearer ' . $apiToken->plain_token];

        $response = $this->getJson('/api/v1/me/notifications', $headers);
        $response->assertOk()
            ->assertJson(['unread' => 1])
            ->assertJsonPath('items.0.type', 'branch_submitted');
        $this->assertStringContainsString('2 contribution(s)', $response->json('items.0.text'));
        $this->assertStringContainsString('/merge', $response->json('items.0.url'));

        $this->postJson('/api/v1/me/notifications/read', [], $headers)->assertOk();
        $this->assertSame(0, $owner->unreadNotifications()->count());

        // Unauthenticated mod calls are rejected
        $this->getJson('/api/v1/me/notifications')->assertUnauthorized();
    }
}

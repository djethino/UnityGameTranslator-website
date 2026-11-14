<?php

namespace Tests\Feature;

use App\Models\ApiToken;
use App\Models\Game;
use App\Models\Translation;
use App\Models\User;
use App\Services\GameSearchService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * What an upload takes is the CONTENT of the translation, and nothing that travels beside it.
 *
 * The mod keeps files next to a translation — the failures of its AI (`translations.json.failures`), the ancestor of
 * its last merge (`.ancestor`) — that the site must never receive: they are the machine's own bookkeeping, not
 * a publication. `POST /api/v1/translations` and the form of `/upload` read a fixed list of fields; a companion sent
 * with the upload is IGNORED, not refused, and nothing of it is stored or served back. A file of its own shape sent
 * as a LINE of the content is refused as a malformed line.
 *
 * Written 2026-11-14 to hold the fact as it is; it changes no behaviour. (What an unknown `_` name inside the content
 * does — a newer writer's metadata, kept — is a question for the file's keys, not held here.)
 */
class UploadTakesOnlyTheTranslationTest extends TestCase
{
    use RefreshDatabase;

    private const COMPANION = 'COMPANION-THAT-MUST-NOT-ARRIVE-7f3a9';

    protected function setUp(): void
    {
        parent::setUp();
        $this->mock(GameSearchService::class, function ($mock) {
            $this->storesSayNothingAboutAdultContent($mock);
            $mock->shouldReceive('findGame')->andReturn(['name' => 'A Game', 'steam_id' => '880001', 'source' => 'steam']);
            $mock->shouldReceive('getGame')->andReturn(['id' => 4242, 'name' => 'A Game', 'source' => 'igdb']);
        });
    }

    protected function tearDown(): void
    {
        // The download reads the real private disk, not a faked one: what this test stored is taken away
        foreach (Translation::query()->pluck('file_path') as $path) {
            @unlink(storage_path('app/private/' . $path));
        }
        parent::tearDown();
    }

    private function translation(): array
    {
        return ['_uuid' => (string) Str::uuid(), 'Hello' => ['v' => 'Bonjour', 't' => 'H']];
    }

    /** What the site holds of the translation just published, as bytes. */
    private function stored(): string
    {
        $row = Translation::query()->latest('id')->firstOrFail();

        return file_get_contents(storage_path('app/private/' . $row->file_path));
    }

    public function test_the_api_ignores_a_companion_file_sent_with_the_upload(): void
    {
        $user = User::factory()->create();
        $token = ApiToken::createForUser($user, 'test')->plain_token;

        $this->withHeaders(['Authorization' => 'Bearer ' . $token])
            ->postJson('/api/v1/translations', [
                'game_name' => 'A Game',
                'steam_id' => '880001',
                'source_language' => 'English',
                'target_language' => 'French',
                'content' => json_encode($this->translation()),
                // What the mod keeps beside the translation, named as it names them
                'failures' => ['lines' => [['key' => 'Play', 'source' => self::COMPANION]]],
                'ancestor' => json_encode(['Hello' => ['v' => self::COMPANION, 't' => 'H']]),
                '.failures' => self::COMPANION,
            ])
            ->assertSuccessful();

        $stored = $this->stored();
        $this->assertStringNotContainsString(self::COMPANION, $stored, 'nothing of a companion is stored');
        $this->assertSame(['_uuid', 'Hello'], array_keys(json_decode($stored, true)), 'what is stored is the content that was sent');

        $row = Translation::query()->latest('id')->firstOrFail();
        $served = $this->withHeaders(['Authorization' => 'Bearer ' . $token])->get("/api/v1/translations/{$row->id}/download");
        $served->assertSuccessful();
        $this->assertStringNotContainsString(self::COMPANION, $served->getContent(), 'and nothing of it is served back');
    }

    public function test_the_upload_form_takes_the_one_file_and_ignores_another_sent_with_it(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)->post(route('translations.store'), [
            'game_name' => 'A Game',
            'game_pick' => ['source' => 'igdb', 'id' => 4242],
            'source_language' => 'English',
            'target_language' => 'French',
            'status' => 'in_progress',
            'file' => UploadedFile::fake()->createWithContent('translations.json', json_encode($this->translation())),
            'failures' => UploadedFile::fake()->createWithContent('translations.json.failures', json_encode(['lines' => [['key' => 'Play', 'source' => self::COMPANION]]])),
            'ancestor' => UploadedFile::fake()->createWithContent('translations.json.ancestor', json_encode(['Hello' => ['v' => self::COMPANION, 't' => 'H']])),
        ])->assertSessionHasNoErrors();

        $this->assertDatabaseCount('translations', 1);
        $this->assertStringNotContainsString(self::COMPANION, $this->stored());
    }

    public function test_a_companion_sent_as_a_line_of_the_content_is_refused_as_a_malformed_line(): void
    {
        $user = User::factory()->create();
        $token = ApiToken::createForUser($user, 'test')->plain_token;

        foreach (['failures' => ['lines' => [['key' => 'Play']]], 'ancestor' => [['key' => 'Play']]] as $name => $companion) {
            $response = $this->withHeaders(['Authorization' => 'Bearer ' . $token])
                ->postJson('/api/v1/translations', [
                    'game_name' => 'A Game',
                    'steam_id' => '880001',
                    'source_language' => 'English',
                    'target_language' => 'French',
                    'content' => json_encode($this->translation() + [$name => $companion]),
                ]);

            $response->assertStatus(422);
            $this->assertStringContainsString("missing 'v'", $response->getContent(), "a key `$name` that is no line is refused, not kept");
        }
        $this->assertDatabaseCount('translations', 0);
    }
}

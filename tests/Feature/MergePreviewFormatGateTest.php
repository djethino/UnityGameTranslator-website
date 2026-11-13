<?php

namespace Tests\Feature;

use App\Models\ApiToken;
use App\Models\Game;
use App\Models\MergePreviewToken;
use App\Models\Translation;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * 🔴 A comparison hands lines of the translation back to the mod (`apply-local`), or publishes the
 * player's own over it (`apply`): either way a client that does not read the translation's format
 * must be refused at the door, before a token exists — the same wall as the download
 * (api-v1/download/past-the-format-is-refused), which this route used to go around.
 */
class MergePreviewFormatGateTest extends TestCase
{
    use RefreshDatabase;

    private array $createdFiles = [];

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
    }

    protected function tearDown(): void
    {
        foreach ($this->createdFiles as $file) {
            @unlink($file);
        }
        parent::tearDown();
    }

    private function translation(User $owner, int $format): Translation
    {
        $game = Game::firstOrCreate(['slug' => 'gate-game'], ['name' => 'Gate Game']);
        $content = ['_uuid' => 'gate-uuid', 'Hello' => ['v' => 'Bonjour', 't' => 'H']];
        if ($format > 1) {
            $content['_engine_version'] = $format;
        }
        @mkdir(storage_path('app/private/translations'), 0777, true);
        $relative = 'translations/test_' . uniqid('', true) . '.json';
        file_put_contents(storage_path('app/private/' . $relative), json_encode($content));
        $this->createdFiles[] = storage_path('app/private/' . $relative);

        $translation = new Translation();
        $translation->forceFill([
            'game_id' => $game->id, 'user_id' => $owner->id, 'source_language' => 'English',
            'target_language' => 'French', 'file_path' => $relative, 'file_uuid' => (string) \Illuminate\Support\Str::uuid(),
            'visibility' => 'public', 'line_count' => 1, 'format_version' => $format,
        ])->save();

        return $translation;
    }

    private function init(User $caller, Translation $translation, string $destination, ?int $announces)
    {
        $headers = ['Authorization' => 'Bearer ' . ApiToken::createForUser($caller)->plain_token];
        if ($announces !== null) {
            $headers['X-UGT-Format'] = (string) $announces;
        }

        return $this->postJson('/api/v1/merge-preview/init', [
            'translation_id' => $translation->id,
            'local_content' => ['_uuid' => 'gate-uuid', 'Hello' => ['v' => 'Salut', 't' => 'H']],
            'destination' => $destination,
        ], $headers);
    }

    public function test_a_client_that_does_not_read_the_format_is_refused_before_a_token_exists(): void
    {
        $owner = User::factory()->create()->refresh();
        $main = $this->translation($owner, 2);

        foreach (['local' => User::factory()->create()->refresh(), 'server' => $owner] as $destination => $caller) {
            // Says nothing = reads the format 1, as every mod released before the rule
            $this->init($caller, $main, $destination, null)
                ->assertStatus(409)->assertJson(['error' => 'FormatTooNew', 'format_version' => 2]);
            $this->init($caller, $main, $destination, 1)->assertStatus(409);
        }

        $this->assertSame(0, MergePreviewToken::count(), 'refused before anything was made');
    }

    public function test_a_client_that_reads_the_format_is_served_as_before(): void
    {
        $owner = User::factory()->create()->refresh();
        $main = $this->translation($owner, 2);

        $this->init(User::factory()->create()->refresh(), $main, 'local', 2)->assertOk()->assertJsonStructure(['token']);
        $this->init($owner, $main, 'server', 2)->assertOk();
    }

    public function test_a_translation_of_the_format_1_is_never_refused(): void
    {
        $owner = User::factory()->create()->refresh();
        $main = $this->translation($owner, 1);

        $this->init($owner, $main, 'server', null)->assertOk();
        $this->init(User::factory()->create()->refresh(), $main, 'local', null)->assertOk();
    }
}

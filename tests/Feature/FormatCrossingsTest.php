<?php

namespace Tests\Feature;

use App\Models\ApiToken;
use App\Models\Game;
use App\Models\Translation;
use App\Models\User;
use App\Support\TranslationFormat;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

/**
 * Who sees what when a client of one format meets a translation of another (decided 2026-10-22 for
 * the rule, 2026-11-15 for the mod reading the format 2): a client says what it reads, in the
 * `X-UGT-Format` header or `?format=` (the relay does that on a stream's behalf), and says nothing =
 * reads the format 1. A translation beyond it does not exist for that client: not listed, not
 * announced, not served. The four doors with an API contract case (search, check, download,
 * merge-preview/init) are held there and in MergePreviewFormatGateTest; this holds the others, and
 * the upload that stamps a format.
 *
 * The same lineage, two files: `one` is of the format 1, `two` of the format 2.
 */
class FormatCrossingsTest extends TestCase
{
    use RefreshDatabase;

    private const V1 = ['_uuid' => 'crossing-uuid-one', 'Hello' => ['v' => 'Bonjour', 't' => 'H'], 'Play' => ['v' => 'Jouer', 't' => 'H']];

    private function game(): Game
    {
        return Game::firstOrCreate(['slug' => 'crossing-game'], ['name' => 'Crossing Game']);
    }

    private function token(User $user): string
    {
        return ApiToken::createForUser($user, 'test')->plain_token;
    }

    /** @return array<string, string> */
    private function as(User $user, ?int $reads = null): array
    {
        $headers = ['Authorization' => 'Bearer ' . $this->token($user)];
        if ($reads !== null) {
            $headers['X-UGT-Format'] = (string) $reads;
        }

        return $headers;
    }

    private function publish(User $user, array $content, ?int $announces = null)
    {
        return $this->postJson('/api/v1/translations', [
            'game_name' => $this->game()->name,
            'source_language' => 'English',
            'target_language' => 'French',
            'accepts_branches' => true,
            'content' => json_encode($content),
        ], $this->as($user, $announces));
    }

    private function twoOf(string $uuid): array
    {
        return [
            '_uuid' => $uuid, '_engine_version' => 2,
            'Star' => ['v' => 'Etoile', 't' => 'H', 'term' => true, 'forms' => ['f1' => 'Etoiles']],
            'Hello' => ['v' => 'Bonjour', 't' => 'H'],
        ];
    }

    /** A format 1 translation and a format 2 one, each by its own author. @return array{0: User, 1: Translation, 2: User, 3: Translation} */
    private function both(): array
    {
        $a = User::factory()->create();
        $b = User::factory()->create();
        $this->publish($a, self::V1)->assertSuccessful();
        $this->publish($b, $this->twoOf('crossing-uuid-two'))->assertSuccessful();
        // A game's page lists the finished ones
        Translation::query()->update(['status' => 'complete']);

        return [$a, Translation::where('user_id', $a->id)->firstOrFail(), $b, Translation::where('user_id', $b->id)->firstOrFail()];
    }

    // ── what the upload stamps ─────────────────────────────────────────────────────────────────

    public function test_the_format_of_a_file_is_the_one_it_holds_whatever_the_client_announces(): void
    {
        [, $one, , $two] = $this->both();
        $this->assertSame(1, $one->format_version, 'a file with nothing of the format 2 stays a format 1 file');
        $this->assertSame(2, $two->format_version);

        // A client that reads the format 2 sending a file with nothing of it: still the format 1
        $c = User::factory()->create();
        $this->publish($c, ['_uuid' => 'crossing-uuid-three', 'Hello' => ['v' => 'Salut', 't' => 'H']], 2)->assertSuccessful();
        $this->assertSame(1, Translation::where('user_id', $c->id)->firstOrFail()->format_version);
    }

    public function test_a_file_of_the_format_1_sent_over_a_main_of_the_format_2_keeps_the_last_hash_a_reader_of_the_format_2_held(): void
    {
        [, , $b, $two] = $this->both();
        $before = $two->file_hash;

        // The owner's local file is of the format 1 (nothing of the format 2 left in it)
        $this->publish($b, ['_uuid' => 'crossing-uuid-two', 'Hello' => ['v' => 'Bonjour', 't' => 'H']])->assertSuccessful();

        $two->refresh();
        $this->assertSame(1, $two->format_version, 'the Main follows what the owner sent: nothing of the format 2 is written back');
        $this->assertNotSame($before, $two->file_hash);
    }

    // ── what the door refuses (decided 2026-11-15): past what it keeps, and under what it holds ──

    public function test_a_file_past_the_format_the_site_keeps_is_refused_with_its_code(): void
    {
        $keeps = TranslationFormat::KEEPS;
        $file = ['_uuid' => 'crossing-uuid-future', '_engine_version' => $keeps + 1, 'Hello' => ['v' => 'Bonjour', 't' => 'H']];

        $this->publish(User::factory()->create(), $file, 2)->assertStatus(422)
            ->assertJson(['refused_code' => 'format_not_kept'])
            ->assertJsonPath('error', "This server keeps format $keeps at most. This file is marked format " . ($keeps + 1) . '.');
        $this->assertSame(0, Translation::count());
    }

    public function test_a_file_that_holds_the_format_2_under_a_stamp_of_the_format_1_is_refused_with_its_code(): void
    {
        // The game's lists are the format 2 even where no line carries a field (the stamp says 1, or says nothing)
        foreach ([null, 1] as $stamp) {
            $file = ['_uuid' => 'crossing-uuid-lists', 'Hello' => ['v' => 'Bonjour', 't' => 'H'], '_lists' => ['lists' => ['tokens' => ['a']]]];
            if ($stamp !== null) {
                $file['_engine_version'] = $stamp;
            }

            $this->publish(User::factory()->create(), $file)->assertStatus(422)
                ->assertJson(['refused_code' => 'format_stamp'])
                ->assertJsonPath('error', 'This file holds format 2 content but is marked format 1. Save it again with a current UGT Mod.');
        }
        $this->assertSame(0, Translation::count());
    }

    public function test_the_web_form_refuses_them_with_the_same_sentences(): void
    {
        $user = User::factory()->create();
        $file = ['_uuid' => 'crossing-uuid-form', 'Hello' => ['v' => 'Bonjour', 't' => 'H'], '_lists' => ['lists' => ['tokens' => ['a']]]];

        $this->actingAs($user)->post('/upload', [
            'game_pick' => ['source' => 'local', 'id' => $this->game()->id],
            'source_language' => 'English', 'target_language' => 'French',
            'file' => UploadedFile::fake()->createWithContent('translations.json', json_encode($file)),
        ])->assertSessionHasErrors(['file' => 'This file holds format 2 content but is marked format 1. Save it again with a current UGT Mod.']);
        $this->assertSame(0, Translation::count());
    }

    public function test_a_client_that_announces_nothing_still_sends_what_it_holds(): void
    {
        // Not a refusal (decided 2026-11-15): the announcement does not decide the format of a sending, the content does
        $user = User::factory()->create();
        $this->publish($user, $this->twoOf('crossing-uuid-silent'))->assertSuccessful();
        $this->assertSame(2, Translation::where('user_id', $user->id)->firstOrFail()->format_version);
    }

    // ── a client that reads the format 1 (says nothing) ─────────────────────────────────────────

    public function test_my_translations_does_not_list_a_row_born_past_the_format_a_client_reads(): void
    {
        [, , $b] = $this->both();

        $silent = $this->getJson('/api/v1/me/translations', $this->as($b))->assertOk();
        $this->assertSame([], $silent->json('translations'), 'born in the format 2, it does not exist for a client that reads the 1');
        $this->getJson('/api/v1/me/translations', $this->as($b, 1))->assertOk()->assertJsonCount(0, 'translations');

        $reads = $this->getJson('/api/v1/me/translations', $this->as($b, 2))->assertOk();
        $this->assertCount(1, $reads->json('translations'));
        $this->assertSame(2, $reads->json('translations.0.format_version'));
    }

    public function test_a_game_lists_only_what_the_client_reads(): void
    {
        $this->both();

        $silent = $this->getJson('/api/v1/games/' . $this->game()->slug)->assertOk();
        $reads = $this->getJson('/api/v1/games/' . $this->game()->slug, ['X-UGT-Format' => '2'])->assertOk();

        $this->assertSame([1], array_values(array_unique(array_column($silent->json('translations') ?? [], 'format_version'))));
        $this->assertEqualsCanonicalizing([1, 2], array_column($reads->json('translations') ?? [], 'format_version'));
    }

    public function test_the_games_a_client_asks_about_are_answered_with_what_it_reads(): void
    {
        $this->both();
        $user = User::factory()->create();
        $ask = ['games' => [['name' => $this->game()->name]]];

        $silent = $this->postJson('/api/v1/translations/for-games', $ask, $this->as($user))->assertOk();
        $reads = $this->postJson('/api/v1/translations/for-games', $ask, $this->as($user, 2))->assertOk();

        $count = fn ($response) => count($response->json('results.0.games.0.translations') ?? []);
        $this->assertSame(1, $count($silent), 'the format 2 translation is not offered to a client that reads the 1');
        $this->assertSame(2, $count($reads));
    }

    public function test_the_sync_state_of_a_lineage_born_past_the_format_names_no_update_for_a_client_that_cannot_take_it(): void
    {
        [, , $b, $two] = $this->both();

        // The relay asks on a stream's behalf, with the format as a query
        $silent = $this->getJson('/api/v1/sync/state?uuid=crossing-uuid-two&format=1', $this->as($b))->assertOk();
        $this->assertFalse($silent->json('has_update') ?? false);
        $this->assertNull($silent->json('translation.file_hash'), 'the row is told, its owner leads it, but never the hash of a file the client cannot read');
        $this->assertSame(2, $silent->json('translation.format_version'), 'and its format is said, so the client can tell why');

        $reads = $this->getJson('/api/v1/sync/state?uuid=crossing-uuid-two&format=2', $this->as($b))->assertOk();
        $this->assertSame($two->file_hash, $reads->json('translation.file_hash'));
    }

    public function test_the_check_of_a_uuid_tells_the_hash_the_client_reads(): void
    {
        [, , $b, $two] = $this->both();

        $silent = $this->getJson('/api/v1/translations/check-uuid?uuid=crossing-uuid-two', $this->as($b))->assertOk();
        $reads = $this->getJson('/api/v1/translations/check-uuid?uuid=crossing-uuid-two', $this->as($b, 2))->assertOk();

        $this->assertNull($silent->json('translation.file_hash'));
        $this->assertSame($two->file_hash, $reads->json('translation.file_hash'));
    }
}

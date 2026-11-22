<?php

namespace Tests\Feature;

use App\Models\ApiToken;
use App\Models\EditSessionToken;
use App\Models\Game;
use App\Models\MergePreviewToken;
use App\Models\Translation;
use App\Models\User;
use App\Services\TranslationService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * 🔴 No path of the site may damage a file that carries the format 2.
 *
 * Every place that rewrites a line used to rebuild it as `{v, t, i}` and nothing else, so an edit
 * in the browser, a merge or a comparison erased terms, forms and links in silence. The proof is
 * one per path (the inventory is in analyse/smart-suivi-site.md): the file comes out of the write
 * holding every field it held, except on the line the person changed, which holds what they chose
 * — and a file of the format 1 comes out byte for byte as it always did.
 */
class FormatTwoSurvivesWritesTest extends TestCase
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

    /** A file of the format 2: a term with a form, a sentence linked to it, a plain line, a template. */
    private static function document(): array
    {
        return [
            '_uuid' => 'format-two-uuid',
            '_engine_version' => 2,
            'Star Coin' => ['v' => 'Pièce d\'étoile', 't' => 'V', 'i' => 1, 'term' => true,
                'forms' => ['f1' => 'pièces d\'étoile', 'f2' => 'de la pièce d\'étoile']],
            'Not enough Star Coins!' => ['v' => 'Pas assez de [!g*0] !', 't' => 'A', 'i' => 2,
                'links' => [['to' => 'Star Coin', 'form' => 'f1', 'case' => 'upper-first', 'by' => 'A', 'was' => 'pièces d\'étoile']]],
            'The key is stuck.' => ['v' => 'La touche est coincée.', 't' => 'H', 'i' => 3, 'unlinked' => [['to' => 'Key']]],
            'Play' => ['v' => 'Jouer', 't' => 'A', 'i' => 4],
            'Quit' => ['v' => 'Quitter', 't' => 'A', 'i' => 5],
        ];
    }

    private function makeTranslation(User $user, array $content, string $visibility = 'public', ?string $uuid = null): Translation
    {
        $game = Game::firstOrCreate(['slug' => 'format-two-game'], ['name' => 'Format Two Game']);

        $dir = storage_path('app/private/translations');
        if (!is_dir($dir)) {
            mkdir($dir, 0777, true);
        }
        $relativePath = 'translations/test_' . uniqid('', true) . '.json';
        $fullPath = storage_path('app/private/' . $relativePath);
        file_put_contents($fullPath, json_encode($content, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        $this->createdFiles[] = $fullPath;

        $translation = new Translation();
        $translation->forceFill([
            'game_id' => $game->id,
            'user_id' => $user->id,
            'source_language' => 'English',
            'target_language' => 'French',
            'file_path' => $relativePath,
            'file_uuid' => $uuid ?? (string) \Illuminate\Support\Str::uuid(),
            'visibility' => $visibility,
            'line_count' => count($content),
        ])->save();

        return $translation;
    }

    private function stored(Translation $translation): array
    {
        $real = storage_path('app/private/' . $translation->file_path);

        // A file the code under test stored went to the fake disk; one the test wrote is on the real one
        return json_decode(is_file($real) ? file_get_contents($real) : Storage::disk('local')->get($translation->file_path), true);
    }

    // ── the one reconstructor ────────────────────────────────────────────

    public function test_rebuilding_a_line_keeps_what_it_does_not_understand(): void
    {
        $previous = ['v' => 'a', 't' => 'A', 'i' => 7, 'term' => true, 'forms' => ['f1' => 'x'], 'from_a_newer_writer' => ['k' => 1]];

        $this->assertSame(
            ['v' => 'b', 't' => 'H', 'i' => 7, 'term' => true, 'forms' => ['f1' => 'x'], 'from_a_newer_writer' => ['k' => 1]],
            TranslationService::rebuildEntry($previous, 'b', 'H')
        );
    }

    public function test_a_line_taken_from_another_side_brings_its_own_fields_and_keeps_the_target_order_index(): void
    {
        $previous = ['v' => 'a', 't' => 'A', 'i' => 7, 'term' => true, 'forms' => ['f1' => 'x']];

        $this->assertSame(
            ['v' => 'b', 't' => 'V', 'i' => 7, 'links' => [['to' => 'K', 'was' => 'k']]],
            TranslationService::rebuildEntry($previous, 'b', 'V', ['links' => [['to' => 'K', 'was' => 'k']], 'i' => 99, 'v' => 'no', 't' => 'no'])
        );
        $this->assertSame(
            ['v' => 'b', 't' => 'V', 'i' => 7],
            TranslationService::rebuildEntry($previous, 'b', 'V', []),
            'a taken line that holds no field takes the fields away: it is the whole line that is taken'
        );
    }

    public function test_a_line_of_the_format_1_is_rebuilt_exactly_as_before(): void
    {
        foreach ([
            [['v' => 'a', 't' => 'A', 'i' => 3], '{"v":"b","t":"H","i":3}'],
            [['i' => 3, 't' => 'A', 'v' => 'a'], '{"v":"b","t":"H","i":3}'],
            [['v' => 'a', 't' => 'A'], '{"v":"b","t":"H"}'],
            ['a bare string', '{"v":"b","t":"H"}'],
            [null, '{"v":"b","t":"H"}'],
        ] as [$previous, $expected]) {
            $this->assertSame($expected, json_encode(TranslationService::rebuildEntry($previous, 'b', 'H')));
        }
    }

    // ── the browser, live (EditSessionController::save) ──────────────────

    public function test_a_live_edit_leaves_every_field_of_the_file_alone(): void
    {
        $this->postJson('/api/v1/edit-session/init', ['content' => self::document(), 'game_name' => 'G',
            'source_language' => 'English', 'target_language' => 'French'])->assertOk();
        $session = EditSessionToken::first();

        // A file of the format 2 comes out of the session's own copy untouched
        $this->assertSame(self::document(), json_decode(file_get_contents($session->getContentFilePath()), true));

        $this->get('/edit-session/' . $session->token);
        $this->withCookie('ugt_edit_session', $session->token);
        $this->withCredentials();

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Play', 'value' => 'Lancer', 'tag' => 'A', 'source' => 'manual'],
            ['key' => 'Not enough Star Coins!', 'value' => 'Pas assez de [!g*0], vraiment !', 'tag' => 'A', 'source' => 'manual'],
            ['key' => 'Star Coin', 'value' => 'Pièce d\'étoile', 'tag' => 'A', 'source' => 'local'],
        ]])->assertOk()->assertJson(['saved' => 3]);

        $expected = self::document();
        $expected['Play'] = ['v' => 'Lancer', 't' => 'H', 'i' => 4];
        $expected['Not enough Star Coins!']['v'] = 'Pas assez de [!g*0], vraiment !';
        $expected['Not enough Star Coins!']['t'] = 'H';
        $expected['Star Coin']['t'] = 'A';

        $this->assertSame($expected, json_decode(file_get_contents($session->getContentFilePath()), true));
    }

    // ── the Main's merge (MergeController::apply) ────────────────────────

    public function test_a_merge_keeps_the_fields_of_the_main_and_takes_the_whole_line_of_a_contribution(): void
    {
        $owner = User::factory()->create()->refresh();
        $document = self::document();
        $main = $this->makeTranslation($owner, $document);

        $taken = ['links' => [['to' => 'Star Coin', 'form' => 'f2', 'by' => 'H', 'was' => 'de la pièce']]];

        $this->actingAs($owner)->post(route('translations.merge.apply', $main->file_uuid), [
            'mode' => 'merge',
            'selections_json' => json_encode([
                // taken from a contribution: its own line, fields included
                ['key' => 'Not enough Star Coins!', 'value' => 'Pas assez de [!g*0] !', 'tag' => 'H', 'source' => 'branch_9', 'auto' => false,
                    'base' => 'Pas assez de [!g*0] !', 'fields' => $taken],
                // reworded by hand: the Main's own fields stay
                ['key' => 'Star Coin', 'value' => 'Pièce stellaire', 'tag' => 'H', 'source' => 'manual', 'auto' => false, 'base' => 'Pièce d\'étoile'],
                // a plain line taken from a contribution that holds no field
                ['key' => 'Play', 'value' => 'Lancer', 'tag' => 'H', 'source' => 'branch_9', 'auto' => false, 'base' => 'Jouer', 'fields' => (object) []],
            ]),
            'deletions_json' => '[]',
        ])->assertSessionHasNoErrors();

        $expected = $document;
        $expected['Not enough Star Coins!'] = ['v' => 'Pas assez de [!g*0] !', 't' => 'H', 'i' => 2] + $taken;
        $expected['Star Coin']['v'] = 'Pièce stellaire';
        $expected['Star Coin']['t'] = 'H';
        $expected['Play'] = ['v' => 'Lancer', 't' => 'H', 'i' => 4];

        $this->assertSame($expected, $this->stored($main));
    }

    public function test_a_merge_of_a_file_of_the_format_1_changes_nothing_but_the_line(): void
    {
        $owner = User::factory()->create()->refresh();
        $v1 = ['_uuid' => 'u1', 'Hello' => ['v' => 'Bonjour', 't' => 'A', 'i' => 1], 'Play' => ['v' => 'Jouer', 't' => 'A', 'i' => 2]];
        $main = $this->makeTranslation($owner, $v1);

        $this->actingAs($owner)->post(route('translations.merge.apply', $main->file_uuid), [
            'mode' => 'merge',
            'selections_json' => json_encode([['key' => 'Hello', 'value' => 'Salut', 'tag' => 'H', 'source' => 'manual', 'auto' => false, 'base' => 'Bonjour']]),
            'deletions_json' => '[]',
        ])->assertSessionHasNoErrors();

        $expected = $v1;
        $expected['Hello'] = ['v' => 'Salut', 't' => 'H', 'i' => 1];
        $this->assertSame(json_encode($expected), json_encode($this->stored($main)), 'same bytes, same order');
    }

    // ── the comparison, published and into the game ──────────────────────

    private function openComparison(User $user, Translation $translation, array $local, string $destination): string
    {
        $apiToken = ApiToken::createForUser($user);
        $token = $this->postJson('/api/v1/merge-preview/init', [
            'translation_id' => $translation->id,
            'local_content' => $local,
            'destination' => $destination,
        ], ['Authorization' => 'Bearer ' . $apiToken->plain_token])->assertOk()->json('token');
        $this->get("/translations/{$translation->id}/merge-preview?token={$token}")->assertStatus(303);

        return $token;
    }

    public function test_publishing_a_comparison_keeps_the_fields_and_takes_the_whole_line_of_the_player(): void
    {
        $user = User::factory()->create()->refresh();
        $document = self::document();
        $translation = $this->makeTranslation($user, $document);

        $local = $document;
        $local['Not enough Star Coins!']['links'][0]['form'] = 'f2';
        $this->openComparison($user, $translation, $local, 'server');

        $this->post(route('translations.merge-preview.apply', $translation), ['selections' => [
            // the player's line, fields included, travels as JSON: types matter (`term` is a boolean)
            ['key' => 'Not enough Star Coins!', 'value' => 'Pas assez de [!g*0] !', 'tag' => 'A', 'source' => 'local', 'auto' => '0',
                'fields_json' => json_encode(['links' => $local['Not enough Star Coins!']['links']])],
            ['key' => 'Play', 'value' => 'Lancer', 'tag' => 'A', 'source' => 'manual', 'auto' => '0'],
        ]])->assertRedirect();

        $expected = $document;
        $expected['Not enough Star Coins!']['links'][0]['form'] = 'f2';
        $expected['Not enough Star Coins!']['t'] = 'V';
        $expected['Play'] = ['v' => 'Lancer', 't' => 'H', 'i' => 4];

        $this->assertSame($expected, $this->stored($translation));
    }

    public function test_a_comparison_into_the_game_keeps_the_players_file_and_brings_the_taken_line_whole(): void
    {
        $owner = User::factory()->create()->refresh();
        $player = User::factory()->create()->refresh();
        $main = $this->makeTranslation($owner, self::document());

        $local = self::document();
        $local['Play'] = ['v' => 'Lance', 't' => 'H', 'i' => 4];
        $local['Star Coin']['forms']['f1'] = 'mes pièces';
        $token = $this->openComparison($player, $main, $local, 'local');

        $this->post(route('translations.merge-preview.apply-local', $main), ['selections' => [
            ['key' => 'Star Coin', 'value' => 'Pièce d\'étoile', 'tag' => 'V', 'source' => 'online', 'auto' => '0',
                'fields_json' => json_encode(['term' => true, 'forms' => self::document()['Star Coin']['forms']])],
        ]])->assertRedirect();

        $result = json_decode(Storage::disk('local')->get(MergePreviewToken::CONTENT_DIR . '/' . $token . '.json'), true);
        $expected = $local;
        $expected['Star Coin'] = self::document()['Star Coin'];

        $this->assertSame($expected, $result);
        $this->assertSame(self::document(), $this->stored($main), 'and the published file did not move');
    }

    // ── what is only read and written back ───────────────────────────────

    public function test_a_comparison_session_hands_the_file_back_as_it_was_sent(): void
    {
        $user = User::factory()->create()->refresh();
        $translation = $this->makeTranslation($user, self::document());

        $token = $this->openComparison($user, $translation, self::document(), 'server');

        $this->assertSame(
            self::document(),
            json_decode(Storage::disk('local')->get(MergePreviewToken::CONTENT_DIR . '/' . $token . '.json'), true)
        );
    }

    public function test_leaving_a_lineage_copies_the_file_with_every_field(): void
    {
        $owner = User::factory()->create()->refresh();
        $contributor = User::factory()->create()->refresh();
        $uuid = 'lineage-' . uniqid();
        $this->makeTranslation($owner, ['_uuid' => $uuid, 'Play' => ['v' => 'Jouer', 't' => 'A']], 'public', $uuid);
        $branch = $this->makeTranslation($contributor, ['_uuid' => $uuid] + array_slice(self::document(), 2), 'branch', $uuid);
        $branch->forceFill(['parent_id' => Translation::where('file_uuid', $uuid)->where('visibility', 'public')->value('id')])->save();

        $this->actingAs($contributor)->post(route('translations.convert-to-fork', $branch))->assertSessionHasNoErrors();

        $fork = Translation::where('user_id', $contributor->id)->where('visibility', 'public')->latest('id')->first();
        $this->assertNotNull($fork, 'the branch left its lineage');
        $expected = json_decode(json_encode($this->stored($branch)), true);
        $expected['_uuid'] = $fork->file_uuid;
        $this->assertSame($expected, $this->stored($fork));
    }

    // ── the way in: an empty string must stay an empty string ────────────

    /** A capture line holds `v: ""`, and a text of the format 2 may be empty too: neither is `null`. */
    private static function documentWithEmptyStrings(): array
    {
        return self::document() + [
            'Captured only' => ['v' => '', 't' => 'H', 'i' => 6],
            'Empty form' => ['v' => 'Mot', 't' => 'A', 'i' => 7, 'forms' => ['f1' => ''], 'oracle' => ''],
        ];
    }

    public function test_an_empty_string_sent_to_open_a_live_session_stays_empty(): void
    {
        $this->postJson('/api/v1/edit-session/init', ['content' => self::documentWithEmptyStrings(), 'game_name' => 'G',
            'source_language' => 'English', 'target_language' => 'French'])->assertOk();

        $this->assertSame(
            self::documentWithEmptyStrings(),
            json_decode(file_get_contents(EditSessionToken::first()->getContentFilePath()), true)
        );
    }

    public function test_an_empty_string_sent_to_open_a_comparison_stays_empty(): void
    {
        $user = User::factory()->create()->refresh();
        $translation = $this->makeTranslation($user, self::document());

        $token = $this->openComparison($user, $translation, self::documentWithEmptyStrings(), 'server');

        $this->assertSame(
            self::documentWithEmptyStrings(),
            json_decode(Storage::disk('local')->get(MergePreviewToken::CONTENT_DIR . '/' . $token . '.json'), true)
        );
    }

    /**
     * 🔴 Emptying a line is REFUSED, by a rule that says so (it used to be refused by accident, the
     * empty string turning into null before `string` saw it). Whether an empty translation should
     * be allowed is the user's call; this holds the behaviour until they make it. The whole save is
     * refused, and the file has not moved.
     */
    public function test_a_line_emptied_in_the_browser_is_refused_and_the_file_does_not_move(): void
    {
        $this->postJson('/api/v1/edit-session/init', ['content' => self::document(), 'game_name' => 'G',
            'source_language' => 'English', 'target_language' => 'French'])->assertOk();
        $session = EditSessionToken::first();
        $this->get('/edit-session/' . $session->token);
        $this->withCookie('ugt_edit_session', $session->token);
        $this->withCredentials();
        $before = file_get_contents($session->getContentFilePath());

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Quit', 'value' => 'Sortir', 'tag' => 'H', 'source' => 'manual'],
            ['key' => 'Play', 'value' => '', 'tag' => 'H', 'source' => 'manual'],
        ]])->assertStatus(422)->assertJsonValidationErrors(['selections.1.value']);

        $this->assertSame($before, file_get_contents($session->getContentFilePath()));
    }

    public function test_a_comparison_refuses_an_empty_value_too(): void
    {
        $user = User::factory()->create()->refresh();
        $translation = $this->makeTranslation($user, self::document());
        $this->openComparison($user, $translation, self::document(), 'server');

        $this->post(route('translations.merge-preview.apply', $translation), ['selections' => [
            ['key' => 'Play', 'value' => '', 'tag' => 'H', 'source' => 'manual', 'auto' => '0'],
        ]])->assertSessionHasErrors('selections.0.value');

        $this->assertSame(self::document(), $this->stored($translation));
    }

    // ── marking a CAPTURED line (its value is empty) is not writing an empty value ──

    private static function withACapture(): array
    {
        return self::document() + ['Captured' => ['v' => '', 't' => 'H', 'i' => 6]];
    }

    private function openLiveSession(array $content): EditSessionToken
    {
        $this->postJson('/api/v1/edit-session/init', ['content' => $content, 'game_name' => 'G',
            'source_language' => 'English', 'target_language' => 'French'])->assertOk();
        $session = EditSessionToken::first();
        $this->get('/edit-session/' . $session->token);
        $this->withCookie('ugt_edit_session', $session->token);
        $this->withCredentials();

        return $session;
    }

    public function test_a_captured_line_can_be_marked_skipped_in_the_live_editor(): void
    {
        $session = $this->openLiveSession(self::withACapture());

        // What the page sends for a tag set by hand on a line holding nothing: its own value
        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Captured', 'value' => '', 'tag' => 'S', 'source' => 'local'],
        ]])->assertOk();

        $this->assertSame(['v' => '', 't' => 'S', 'i' => 6], json_decode(file_get_contents($session->getContentFilePath()), true)['Captured']);
    }

    public function test_a_tag_gesture_cannot_empty_a_line_that_holds_text(): void
    {
        $session = $this->openLiveSession(self::withACapture());
        $before = file_get_contents($session->getContentFilePath());

        // A value emptied by hand AND a tag set, which the page sends as `local`: still an emptied line
        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Play', 'value' => '', 'tag' => 'S', 'source' => 'local'],
        ]])->assertStatus(422);

        $this->assertSame($before, file_get_contents($session->getContentFilePath()));
    }

    public function test_a_captured_line_can_be_marked_in_a_published_comparison(): void
    {
        $user = User::factory()->create()->refresh();
        $translation = $this->makeTranslation($user, self::withACapture());
        $this->openComparison($user, $translation, self::withACapture(), 'server');

        $this->post(route('translations.merge-preview.apply', $translation), ['selections' => [
            ['key' => 'Captured', 'value' => '', 'tag' => 'S', 'source' => 'tagchange', 'auto' => '0'],
        ]])->assertSessionHasNoErrors();

        $this->assertSame(['v' => '', 't' => 'S', 'i' => 6], $this->stored($translation)['Captured']);
    }

    public function test_a_captured_line_can_be_marked_in_a_comparison_into_the_game(): void
    {
        $owner = User::factory()->create()->refresh();
        $player = User::factory()->create()->refresh();
        $main = $this->makeTranslation($owner, self::withACapture());
        $token = $this->openComparison($player, $main, self::withACapture(), 'local');

        $this->post(route('translations.merge-preview.apply-local', $main), ['selections' => [
            ['key' => 'Captured', 'value' => '', 'tag' => 'S', 'source' => 'tagchange', 'auto' => '0'],
        ]])->assertSessionHasNoErrors();

        $result = json_decode(Storage::disk('local')->get(MergePreviewToken::CONTENT_DIR . '/' . $token . '.json'), true);
        $this->assertSame('S', $result['Captured']['t']);
    }

    public function test_a_captured_line_can_be_marked_in_the_mains_merge(): void
    {
        $owner = User::factory()->create()->refresh();
        $main = $this->makeTranslation($owner, self::withACapture());

        $this->actingAs($owner)->post(route('translations.merge.apply', $main->file_uuid), [
            'mode' => 'merge',
            'selections_json' => json_encode([['key' => 'Captured', 'value' => '', 'tag' => 'S', 'source' => 'tagchange', 'auto' => false, 'base' => '']]),
            'deletions_json' => '[]',
        ])->assertSessionHasNoErrors();

        $this->assertSame('S', $this->stored($main)['Captured']['t']);
    }

    /** The Main's merge refuses to empty a line, like the live editor and both comparisons (decided 2026-11-22). */
    public function test_the_mains_merge_refuses_a_line_emptied_by_hand_and_writes_nothing(): void
    {
        $owner = User::factory()->create()->refresh();
        $main = $this->makeTranslation($owner, self::withACapture());
        $before = $this->stored($main);
        $held = array_key_first(array_filter($before, fn ($line, $key) => is_array($line) && ($line['v'] ?? '') !== '' && $key[0] !== '_', ARRAY_FILTER_USE_BOTH));

        $this->actingAs($owner)->post(route('translations.merge.apply', $main->file_uuid), [
            'mode' => 'merge',
            'selections_json' => json_encode([['key' => $held, 'value' => '', 'tag' => 'H', 'source' => 'manual', 'auto' => false, 'base' => $before[$held]['v']]]),
            'deletions_json' => '[]',
        ])->assertSessionHasErrors(['selections.0.value' => __('editor.empty_line_refused')]);

        $this->assertSame($before, $this->stored($main));
    }

    // ── what any writer owes the file, asked before the site writes ──────

    public function test_an_edit_that_loses_the_marker_of_a_link_is_refused_and_the_file_does_not_move(): void
    {
        $session = $this->openLiveSession(self::document());
        $before = file_get_contents($session->getContentFilePath());

        // The sentence keeps its link and loses the [!g*0] that shows it
        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Not enough Star Coins!', 'value' => 'Pas assez !', 'tag' => 'H', 'source' => 'manual'],
        ]])->assertStatus(422)->assertJsonPath('message', fn ($m) => str_contains($m, 'link number 0'));

        $this->assertSame($before, file_get_contents($session->getContentFilePath()));
    }

    /**
     * A line of the format 2 taken into a Main of the format 1 RAISES the Main (decided by the user, 2026-11-22: « le main
     * peut monter de version »): the file is stamped 2, the row says 2, and the version left keeps its hash for a client that
     * reads only the format 1 (hashFor), which is told of no update it could not take.
     */
    public function test_a_line_of_the_format_2_taken_into_a_main_of_the_format_1_raises_the_main(): void
    {
        $owner = User::factory()->create()->refresh();
        $v1 = ['_uuid' => 'u1', 'Hello' => ['v' => 'Bonjour', 't' => 'A', 'i' => 1]];
        $main = $this->makeTranslation($owner, $v1);
        $hashBefore = $main->fresh()->file_hash;

        $this->actingAs($owner)->post(route('translations.merge.apply', $main->file_uuid), [
            'mode' => 'merge',
            'selections_json' => json_encode([['key' => 'Hello', 'value' => 'Bonjour', 'tag' => 'V', 'source' => 'branch_9', 'auto' => false,
                'base' => 'Bonjour', 'fields' => ['term' => true, 'forms' => ['f1' => 'Bonjours']]]]),
            'deletions_json' => '[]',
        ])->assertSessionHasNoErrors();

        $stored = $this->stored($main);
        $this->assertSame(2, $stored['_engine_version'], 'the file says what it holds');
        $this->assertTrue($stored['Hello']['term']);
        $fresh = $main->fresh();
        $this->assertSame(2, (int) $fresh->format_version);
        $this->assertSame($hashBefore, ((array) $fresh->older_format_hashes)['1'] ?? null, 'the version left, for a mod that reads only the format 1');
        $this->assertSame($hashBefore, $fresh->hashFor(1));
    }

    public function test_a_text_with_a_carriage_return_in_a_form_is_taken_and_hashes_as_its_line_feed_twin(): void
    {
        $service = new TranslationService();
        $with = fn (string $eol) => ['_engine_version' => 2, '_uuid' => 'u',
            'Star Coin' => ['v' => 'P', 't' => 'V', 'term' => true, 'forms' => ['f1' => "a{$eol}b"]],
            'Sent' => ['v' => '[!g*0]', 't' => 'A', 'links' => [['to' => 'Star Coin', 'by' => 'A', 'was' => "x{$eol}y", 'own' => "o{$eol}p"]]],
            'Key' => ['v' => 'k', 't' => 'H', 'unlinked' => [['to' => "q{$eol}r"]]]];

        $parsed = $service->parseAndValidate(json_encode($with("
")));

        $this->assertSame($service->computeHash($with("
")), $parsed['file_hash']);
        $this->assertSame($service->computeContentHash($with("
")), $parsed['content_hash']);
        $this->assertSame(2, $parsed['format_version'] ?? 2);
    }

    // ── the window that opens a sentence's STORED text (until the editing is recoded) cannot damage it ──

    private const SENTENCE = 'Not enough Star Coins!';

    public function test_a_stored_sentence_saved_without_its_marker_is_refused_on_every_screen(): void
    {
        $withoutMarker = 'Pas assez !';

        // live editing
        $session = $this->openLiveSession(self::document());
        $before = file_get_contents($session->getContentFilePath());
        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => self::SENTENCE, 'value' => $withoutMarker, 'tag' => 'H', 'source' => 'manual'],
        ]])->assertStatus(422)->assertJsonPath('message', fn ($m) => str_contains($m, 'link number 0'));
        $this->assertSame($before, file_get_contents($session->getContentFilePath()));

        // the Main's merge
        $owner = User::factory()->create()->refresh();
        $main = $this->makeTranslation($owner, self::document());
        $this->actingAs($owner)->post(route('translations.merge.apply', $main->file_uuid), [
            'mode' => 'merge',
            'selections_json' => json_encode([['key' => self::SENTENCE, 'value' => $withoutMarker, 'tag' => 'H', 'source' => 'manual', 'auto' => false, 'base' => 'Pas assez de [!g*0] !']]),
            'deletions_json' => '[]',
        ])->assertSessionHasErrors('error');
        $this->assertSame(self::document(), $this->stored($main));

        // a published comparison
        $user = User::factory()->create()->refresh();
        $translation = $this->makeTranslation($user, self::document());
        $this->openComparison($user, $translation, self::document(), 'server');
        $this->post(route('translations.merge-preview.apply', $translation), ['selections' => [
            ['key' => self::SENTENCE, 'value' => $withoutMarker, 'tag' => 'H', 'source' => 'manual', 'auto' => '0'],
        ]])->assertSessionHasErrors('error');
        $this->assertSame(self::document(), $this->stored($translation));

        // and a comparison into the game: the player's file comes back whole, never with a marker alone
        $owner2 = User::factory()->create()->refresh();
        $player = User::factory()->create()->refresh();
        $shared = $this->makeTranslation($owner2, self::document());
        $token = $this->openComparison($player, $shared, self::document(), 'local');
        $this->post(route('translations.merge-preview.apply-local', $shared), ['selections' => [
            ['key' => self::SENTENCE, 'value' => $withoutMarker, 'tag' => 'H', 'source' => 'manual', 'auto' => '0'],
        ]])->assertSessionHasErrors('error');
        $this->assertSame(self::document(), json_decode(Storage::disk('local')->get(MergePreviewToken::CONTENT_DIR . '/' . $token . '.json'), true));
    }

    public function test_a_marker_for_a_link_the_sentence_does_not_hold_is_refused(): void
    {
        $session = $this->openLiveSession(self::document());
        $before = file_get_contents($session->getContentFilePath());

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => self::SENTENCE, 'value' => 'Pas assez de [!g*0] et de [!g*1] !', 'tag' => 'H', 'source' => 'manual'],
        ]])->assertStatus(422)->assertJsonPath('message', fn ($m) => str_contains($m, 'link marker [!g*1]'));
        $this->assertSame($before, file_get_contents($session->getContentFilePath()));
    }

    public function test_a_marker_moved_inside_the_sentence_is_a_reordering_and_is_taken_with_its_link(): void
    {
        $session = $this->openLiveSession(self::document());

        // The words of the term move with their marker: the link follows it, nothing is damaged
        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => self::SENTENCE, 'value' => '[!g*0] : pas assez !', 'tag' => 'H', 'source' => 'manual'],
        ]])->assertOk();

        $line = json_decode(file_get_contents($session->getContentFilePath()), true)[self::SENTENCE];
        $this->assertSame('[!g*0] : pas assez !', $line['v']);
        $this->assertSame(self::document()[self::SENTENCE]['links'], $line['links']);
    }

    // ── the merge page is told the format of each file it shows ──

    public function test_the_merge_page_is_told_the_format_of_the_main_and_of_each_contribution(): void
    {
        $owner = User::factory()->create()->refresh();
        $contributor = User::factory()->create()->refresh();
        $uuid = 'format-data-' . uniqid();
        $main = $this->makeTranslation($owner, ['_uuid' => $uuid] + array_slice(self::document(), 2), 'public', $uuid);
        $main->forceFill(['format_version' => 2])->save();
        $branch = $this->makeTranslation($contributor, ['_uuid' => $uuid, 'Play' => ['v' => 'Jouer', 't' => 'A']], 'branch', $uuid);
        $branch->forceFill(['parent_id' => $main->id, 'format_version' => 1])->save();

        $this->actingAs($owner)->getJson(route('translations.merge.data', $main->file_uuid) . '?mode=merge&branches[]=' . $branch->id)
            ->assertOk()
            ->assertJsonPath('main_format', 2)
            ->assertJsonPath('branches.0.format', 1);
    }

    // ── the edit window's hand-over: the sentence and the term it changed, in ONE request ──

    public function test_an_edited_sentence_and_the_term_that_gained_a_form_are_written_together(): void
    {
        $session = $this->openLiveSession(self::document());

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => self::SENTENCE, 'value' => 'Pas assez de [!g*0] !', 'tag' => 'H', 'source' => 'manual',
                'fields' => ['links' => [['to' => 'Star Coin', 'form' => 'f3', 'by' => 'H', 'was' => 'pièces rares']]]],
            ['key' => 'Star Coin', 'value' => "Pièce d'étoile", 'tag' => 'V', 'source' => 'tagchange',
                'fields' => ['term' => true, 'forms' => ['f1' => "pièces d'étoile", 'f2' => "de la pièce d'étoile", 'f3' => 'pièces rares']]],
        ]])->assertOk()->assertJson(['saved' => 2]);

        $stored = json_decode(file_get_contents($session->getContentFilePath()), true);
        $this->assertSame('f3', $stored[self::SENTENCE]['links'][0]['form']);
        $this->assertSame('H', $stored[self::SENTENCE]['t']);
        $this->assertSame('pièces rares', $stored['Star Coin']['forms']['f3']);
        $this->assertSame('V', $stored['Star Coin']['t'], 'adding a form does not move the tag of the term');
        $this->assertSame(1, $stored['Star Coin']['i'], 'nor its order index');
    }

    // ── the term window: one line is written, the sentences read it through their link ──

    public function test_a_term_word_changed_writes_its_line_alone_and_leaves_every_sentence_as_it_was(): void
    {
        $document = self::document();
        $session = $this->openLiveSession($document);

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Star Coin', 'value' => 'Pièce stellaire', 'tag' => 'H', 'source' => 'manual',
                'fields' => ['term' => true, 'forms' => $document['Star Coin']['forms']]],
        ]])->assertOk()->assertJson(['saved' => 1]);

        $stored = json_decode(file_get_contents($session->getContentFilePath()), true);
        $this->assertSame('Pièce stellaire', $stored['Star Coin']['v']);
        $this->assertSame('H', $stored['Star Coin']['t'], 'a word a person wrote');
        $this->assertSame($document['Star Coin']['forms'], $stored['Star Coin']['forms']);

        // The sentences are the file's own, byte for byte: their text, their link, their `was`
        foreach ($document as $key => $line) {
            if ($key !== 'Star Coin') {
                $this->assertSame($line, $stored[$key], "the line \"$key\" was not touched");
            }
        }
    }

    public function test_a_form_removed_from_the_term_window_is_written_when_no_sentence_needs_it(): void
    {
        $document = self::document();
        $session = $this->openLiveSession($document);

        // f2 is cited by nobody in this file: the term loses it, nothing else moves
        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Star Coin', 'value' => "Pièce d'étoile", 'tag' => 'V', 'source' => 'tagchange',
                'fields' => ['term' => true, 'forms' => ['f1' => "pièces d'étoile"]]],
        ]])->assertOk();

        $stored = json_decode(file_get_contents($session->getContentFilePath()), true);
        $this->assertSame(['f1' => "pièces d'étoile"], $stored['Star Coin']['forms']);
        $this->assertSame($document[self::SENTENCE], $stored[self::SENTENCE]);
    }

    // ── a term made from a selection: its line is born in the same hand-over as the sentence that links to it ──

    public function test_a_new_term_and_the_sentence_that_links_to_it_are_written_together_in_the_live_editor(): void
    {
        $session = $this->openLiveSession(self::document());

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Star Gate', 'value' => "Porte d'étoile", 'tag' => 'H', 'source' => 'manual', 'fields' => ['term' => true]],
            ['key' => 'Quit', 'value' => 'Passez la [!g*0].', 'tag' => 'H', 'source' => 'manual',
                'fields' => ['links' => [['to' => 'Star Gate', 'by' => 'H', 'was' => "Porte d'étoile"]]]],
        ]])->assertOk()->assertJson(['saved' => 2]);

        $stored = json_decode(file_get_contents($session->getContentFilePath()), true);
        $this->assertSame(['v' => "Porte d'étoile", 't' => 'H', 'term' => true], $stored['Star Gate']);
        $this->assertSame('Star Gate', $stored['Quit']['links'][0]['to']);
    }

    public function test_a_link_to_a_term_that_is_not_in_the_hand_over_is_still_refused(): void
    {
        $session = $this->openLiveSession(self::document());
        $before = file_get_contents($session->getContentFilePath());

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Quit', 'value' => 'Passez la [!g*0].', 'tag' => 'H', 'source' => 'manual',
                'fields' => ['links' => [['to' => 'Star Gate', 'by' => 'H', 'was' => 'x']]]],
        ]])->assertStatus(422);

        $this->assertSame($before, file_get_contents($session->getContentFilePath()));
    }

    public function test_a_new_term_is_born_in_the_mains_merge_and_in_both_comparisons(): void
    {
        $owner = User::factory()->create()->refresh();
        $main = $this->makeTranslation($owner, self::document());

        $this->actingAs($owner)->post(route('translations.merge.apply', $main->file_uuid), [
            'mode' => 'merge',
            'selections_json' => json_encode([
                ['key' => 'Star Gate', 'value' => "Porte d'étoile", 'tag' => 'H', 'source' => 'manual', 'auto' => false, 'base' => '', 'fields' => ['term' => true]],
                ['key' => 'Quit', 'value' => 'Passez la [!g*0].', 'tag' => 'H', 'source' => 'manual', 'auto' => false, 'base' => 'Quitter',
                    'fields' => ['links' => [['to' => 'Star Gate', 'by' => 'H', 'was' => "Porte d'étoile"]]]],
            ]),
            'deletions_json' => '[]',
        ])->assertSessionHasNoErrors();

        $stored = $this->stored($main);
        $this->assertTrue($stored['Star Gate']['term']);
        $this->assertSame('Star Gate', $stored['Quit']['links'][0]['to']);
    }

    public function test_a_comparison_publishes_a_new_term_with_the_sentence_that_links_to_it(): void
    {
        $user = User::factory()->create()->refresh();
        $translation = $this->makeTranslation($user, self::document());
        $this->openComparison($user, $translation, self::document(), 'server');

        $this->post(route('translations.merge-preview.apply', $translation), ['selections' => [
            ['key' => 'Star Gate', 'value' => "Porte d'étoile", 'tag' => 'H', 'source' => 'manual', 'fields_json' => json_encode(['term' => true])],
            ['key' => 'Quit', 'value' => 'Passez la [!g*0].', 'tag' => 'H', 'source' => 'manual',
                'fields_json' => json_encode(['links' => [['to' => 'Star Gate', 'by' => 'H', 'was' => "Porte d'étoile"]]])],
        ]])->assertSessionHasNoErrors();

        $stored = $this->stored($translation);
        $this->assertTrue($stored['Star Gate']['term']);
        $this->assertSame('Star Gate', $stored['Quit']['links'][0]['to']);
    }

    // ── a text of the game that BECOMES a term: the line is marked, not made twice ──

    private static function becomingTerm(): array
    {
        return ['v' => 'Jouer', 't' => 'A', 'i' => 4, 'term' => true, 'forms' => ['f1' => 'jouez']];
    }

    public function test_an_existing_line_becomes_a_term_in_the_live_editor_and_keeps_its_place(): void
    {
        $session = $this->openLiveSession(self::document());

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Play', 'value' => 'Jouer', 'tag' => 'A', 'source' => 'tagchange', 'fields' => ['term' => true, 'forms' => ['f1' => 'jouez']]],
        ]])->assertOk();

        $this->assertSame(self::becomingTerm(), json_decode(file_get_contents($session->getContentFilePath()), true)['Play']);
    }

    public function test_an_existing_line_becomes_a_term_in_the_mains_merge_and_in_both_comparisons(): void
    {
        $owner = User::factory()->create()->refresh();

        $main = $this->makeTranslation($owner, self::document());
        $this->actingAs($owner)->post(route('translations.merge.apply', $main->file_uuid), [
            'mode' => 'merge',
            'selections_json' => json_encode([['key' => 'Play', 'value' => 'Jouer', 'tag' => 'A', 'source' => 'tagchange', 'auto' => false, 'base' => 'Jouer',
                'fields' => ['term' => true, 'forms' => ['f1' => 'jouez']]]]),
            'deletions_json' => '[]',
        ])->assertSessionHasNoErrors();
        $this->assertSame(self::becomingTerm(), $this->stored($main)['Play']);

        $published = $this->makeTranslation($owner, self::document());
        $this->openComparison($owner, $published, self::document(), 'server');
        $this->post(route('translations.merge-preview.apply', $published), ['selections' => [
            ['key' => 'Play', 'value' => 'Jouer', 'tag' => 'A', 'source' => 'tagchange', 'fields_json' => json_encode(['term' => true, 'forms' => ['f1' => 'jouez']])],
        ]])->assertSessionHasNoErrors();
        $this->assertSame(self::becomingTerm(), $this->stored($published)['Play']);

        $toGame = $this->makeTranslation($owner, self::document());
        $token = $this->openComparison($owner, $toGame, self::document(), 'local');
        $this->post(route('translations.merge-preview.apply-local', $toGame), ['selections' => [
            ['key' => 'Play', 'value' => 'Jouer', 'tag' => 'A', 'source' => 'tagchange', 'fields_json' => json_encode(['term' => true, 'forms' => ['f1' => 'jouez']])],
        ]])->assertRedirect();
        $result = json_decode(Storage::disk('local')->get(MergePreviewToken::CONTENT_DIR . '/' . $token . '.json'), true);
        $this->assertSame(self::becomingTerm(), $result['Play']);
    }

    public function test_a_text_that_cites_a_term_cannot_become_one_on_any_path(): void
    {
        $document = self::document();
        $owner = User::factory()->create()->refresh();
        $fields = ['term' => true, 'links' => $document[self::SENTENCE]['links']];

        $session = $this->openLiveSession($document);
        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => self::SENTENCE, 'value' => $document[self::SENTENCE]['v'], 'tag' => 'A', 'source' => 'tagchange', 'fields' => $fields],
        ]])->assertStatus(422);

        $main = $this->makeTranslation($owner, $document);
        $this->actingAs($owner)->post(route('translations.merge.apply', $main->file_uuid), [
            'mode' => 'merge',
            'selections_json' => json_encode([['key' => self::SENTENCE, 'value' => $document[self::SENTENCE]['v'], 'tag' => 'A', 'source' => 'tagchange', 'auto' => false,
                'base' => $document[self::SENTENCE]['v'], 'fields' => $fields]]),
            'deletions_json' => '[]',
        ])->assertSessionHasErrors();
        $this->assertSame($document, $this->stored($main));

        $toGame = $this->makeTranslation($owner, $document);
        $this->openComparison($owner, $toGame, $document, 'local');
        $this->post(route('translations.merge-preview.apply-local', $toGame), ['selections' => [
            ['key' => self::SENTENCE, 'value' => $document[self::SENTENCE]['v'], 'tag' => 'A', 'source' => 'tagchange', 'fields_json' => json_encode($fields)],
        ]])->assertSessionHasErrors();
    }

    public function test_when_one_of_the_two_lines_is_refused_neither_is_written(): void
    {
        $session = $this->openLiveSession(self::document());
        $before = file_get_contents($session->getContentFilePath());

        // The sentence points at a form the term was never given: the whole hand-over is refused
        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => self::SENTENCE, 'value' => 'Pas assez de [!g*0] !', 'tag' => 'H', 'source' => 'manual',
                'fields' => ['links' => [['to' => 'Star Coin', 'form' => 'f9', 'by' => 'H', 'was' => 'x']]]],
            ['key' => 'Play', 'value' => 'Lancer', 'tag' => 'H', 'source' => 'manual'],
        ]])->assertStatus(422)->assertJsonPath('message', fn ($m) => str_contains($m, 'form f9'));

        $this->assertSame($before, file_get_contents($session->getContentFilePath()), 'the innocent line was not written either');
    }

    public function test_an_edit_that_drops_every_link_writes_a_sentence_without_fields(): void
    {
        $session = $this->openLiveSession(self::document());

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => self::SENTENCE, 'value' => 'Il manque des sous !', 'tag' => 'H', 'source' => 'manual', 'fields' => (object) []],
        ]])->assertOk();

        $line = json_decode(file_get_contents($session->getContentFilePath()), true)[self::SENTENCE];
        $this->assertSame(['v' => 'Il manque des sous !', 't' => 'H', 'i' => 2], $line);
    }

    // ── a write may break ANOTHER line: the batch is judged whole ──

    public function test_taking_a_form_away_from_a_term_that_a_sentence_cites_is_refused_naming_the_sentence(): void
    {
        $session = $this->openLiveSession(self::document());
        $before = file_get_contents($session->getContentFilePath());

        // The sentence's link says form f1 of Star Coin; the term line is rewritten without f1
        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Star Coin', 'value' => "Pièce d'étoile", 'tag' => 'V', 'source' => 'tagchange',
                'fields' => ['term' => true, 'forms' => ['f2' => "de la pièce d'étoile"]]],
        ]])->assertStatus(422)->assertJsonPath('message', fn ($m) => str_contains($m, 'form f1') && str_contains($m, 'would break it'));

        $this->assertSame($before, file_get_contents($session->getContentFilePath()));
    }

    public function test_a_sentence_already_broken_the_same_way_does_not_stop_an_unrelated_change_to_its_term(): void
    {
        $document = self::document();
        $document[self::SENTENCE]['links'][0]['form'] = 'f9'; // cites a form the term never had: broken BEFORE
        $session = $this->openLiveSession($document);

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Star Coin', 'value' => 'Pièce rare', 'tag' => 'H', 'source' => 'manual'],
        ]])->assertOk();

        $this->assertSame('Pièce rare', json_decode(file_get_contents($session->getContentFilePath()), true)['Star Coin']['v']);
    }

    public function test_marking_a_sentence_that_shows_a_link_as_a_term_is_refused(): void
    {
        $session = $this->openLiveSession(self::document());
        $before = file_get_contents($session->getContentFilePath());

        // A term does not cite another term: a sentence turned into one may not hold a marker
        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => self::SENTENCE, 'value' => 'Pas assez de [!g*0] !', 'tag' => 'A', 'source' => 'tagchange',
                'fields' => ['term' => true, 'links' => self::document()[self::SENTENCE]['links']]],
        ]])->assertStatus(422)->assertJsonPath('message', fn ($m) => str_contains($m, 'a term does not cite another term'));

        $this->assertSame($before, file_get_contents($session->getContentFilePath()));
    }

    public function test_putting_a_marker_in_a_cited_term_is_refused_at_the_sentence_that_cites_it(): void
    {
        $session = $this->openLiveSession(self::document());
        $before = file_get_contents($session->getContentFilePath());

        // The term now shows a link marker of its own: the sentence that cites it would show a marker
        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'Star Coin', 'value' => "Pièce [!g*0] d'étoile", 'tag' => 'V', 'source' => 'tagchange',
                'fields' => ['term' => true, 'forms' => ['f1' => "pièces d'étoile"]]],
        ]])->assertStatus(422);

        $this->assertSame($before, file_get_contents($session->getContentFilePath()));
    }
}

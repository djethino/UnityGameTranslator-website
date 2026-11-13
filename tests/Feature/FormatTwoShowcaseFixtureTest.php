<?php

namespace Tests\Feature;

use App\Models\ApiToken;
use App\Models\EditSessionToken;
use App\Models\Game;
use App\Models\Translation;
use App\Models\User;
use App\Services\TranslationService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

/**
 * The files made to LOOK at the editors (tests/Fixtures/format-two): invented texts, no game's.
 * They stay usable only while the door takes them, so the door is asked here — end to end: the
 * upload API with no `X-UGT-Format`, the web form, the branch it makes in the same lineage, and
 * the live session that takes what no door would.
 */
class FormatTwoShowcaseFixtureTest extends TestCase
{
    use RefreshDatabase;

    private static function fixture(string $name): array
    {
        return json_decode(file_get_contents(base_path("tests/Fixtures/format-two/$name")), true, 512, JSON_THROW_ON_ERROR);
    }

    private function game(): Game
    {
        return Game::firstOrCreate(['slug' => 'showcase-game'], ['name' => 'Showcase Game']);
    }

    private function publish(User $user, string $name): \Illuminate\Testing\TestResponse
    {
        $token = ApiToken::createForUser($user, 'test')->plain_token;

        return $this->withHeaders(['Authorization' => 'Bearer ' . $token])->postJson('/api/v1/translations', [
            'game_name' => $this->game()->name,
            'source_language' => 'English',
            'target_language' => 'French',
            // The Main says it takes contributions: without it a second account is turned away
            'accepts_branches' => true,
            'content' => file_get_contents(base_path("tests/Fixtures/format-two/$name")),
        ]);
    }

    public function test_the_door_takes_the_showcase_and_its_contribution(): void
    {
        $service = app(TranslationService::class);

        foreach (['showcase.json', 'showcase-branch.json'] as $name) {
            $parsed = $service->parseAndValidate(file_get_contents(base_path("tests/Fixtures/format-two/$name")));
            $this->assertSame(2, \App\Support\TranslationFormat::ofFile($parsed['json']['_engine_version'] ?? null), $name);
        }
    }

    public function test_the_showcase_is_published_with_no_format_header_and_the_branch_lands_beside_it(): void
    {
        $owner = User::factory()->create();
        $other = User::factory()->create();

        $this->publish($owner, 'showcase.json')->assertSuccessful();
        $this->publish($other, 'showcase-branch.json')->assertSuccessful();

        $main = Translation::where('user_id', $owner->id)->firstOrFail();
        $branch = Translation::where('user_id', $other->id)->firstOrFail();
        $this->assertSame('public', $main->visibility);
        $this->assertSame('branch', $branch->visibility);
        $this->assertSame($main->id, $branch->parent_id);
        $this->assertSame(2, $main->format_version);
        $this->assertSame(2, $branch->format_version);
    }

    public function test_the_web_form_takes_the_showcase_too(): void
    {
        $user = User::factory()->create();
        $game = $this->game();

        $this->actingAs($user)->post('/upload', [
            'game_pick' => ['source' => 'local', 'id' => $game->id],
            'source_language' => 'English',
            'target_language' => 'French',
            'accepts_branches' => true,
            'file' => UploadedFile::fake()->createWithContent('translations.json', file_get_contents(base_path('tests/Fixtures/format-two/showcase.json'))),
        ])->assertSessionHasNoErrors();

        $this->assertSame(1, Translation::where('user_id', $user->id)->count());
    }

    public function test_every_damaged_line_is_refused_by_the_door_and_taken_by_a_live_session(): void
    {
        $damaged = self::fixture('damaged-lines.json');

        // One at a time, each with the term it may cite: every one is refused by itself
        $service = app(TranslationService::class);
        foreach (['Marker with no link', 'A game text that shows a marker', 'Link to a term this file lacks', 'Link to a form the term lacks'] as $key) {
            $alone = ['_uuid' => $damaged['_uuid'], '_engine_version' => 2, 'Gem' => $damaged['Gem'], $key => $damaged[$key]];
            try {
                $service->parseAndValidate(json_encode($alone));
                $this->fail("the door took the line \"$key\"");
            } catch (\InvalidArgumentException $e) {
                $this->assertNotSame('', $e->getMessage(), $key);
            }
        }
        $service->parseAndValidate(json_encode(['_uuid' => $damaged['_uuid'], '_engine_version' => 2, 'Gem' => $damaged['Gem'], 'Healthy line' => $damaged['Healthy line']]));

        $this->assertNotNull($this->publish(User::factory()->create(), 'damaged-lines.json')->json('error'));

        $this->postJson('/api/v1/edit-session/init', [
            'content' => $damaged,
            'game_name' => 'Showcase Game',
            'source_language' => 'English',
            'target_language' => 'French',
        ])->assertOk();

        $this->assertSame($damaged, json_decode(file_get_contents(EditSessionToken::first()->getContentFilePath()), true));
    }
}

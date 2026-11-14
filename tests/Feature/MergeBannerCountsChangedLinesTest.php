<?php

namespace Tests\Feature;

use App\Models\Game;
use App\Models\Translation;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * The sentence a Main owner reads after saving a merge says how many lines CHANGED: the same number as
 * the button on the page, not the number of answers the page sent (it sends one per answered row,
 * the contested ones included, answered « keep the Main »).
 */
class MergeBannerCountsChangedLinesTest extends TestCase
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
        $game = Game::firstOrCreate(['slug' => 'banner-game'], ['name' => 'Banner Game']);
        $dir = storage_path('app/private/translations');
        if (!is_dir($dir)) {
            mkdir($dir, 0777, true);
        }
        $relative = 'translations/banner_' . uniqid('', true) . '.json';
        file_put_contents(storage_path('app/private/' . $relative), json_encode($content, JSON_UNESCAPED_UNICODE));
        $this->createdFiles[] = storage_path('app/private/' . $relative);

        $translation = new Translation();
        $translation->forceFill(array_merge([
            'game_id' => $game->id, 'user_id' => $user->id, 'source_language' => 'English', 'target_language' => 'French',
            'file_path' => $relative, 'file_uuid' => (string) Str::uuid(), 'visibility' => 'public',
            'line_count' => count($content), 'format_version' => 2,
        ], $overrides))->save();

        return $translation;
    }

    /** @return array{0: User, 1: Translation, 2: Translation} */
    private function lineage(): array
    {
        $owner = User::factory()->create();
        $main = $this->makeTranslation($owner, [
            '_engine_version' => 2,
            'A' => ['v' => 'a', 't' => 'V'], 'B' => ['v' => 'b', 't' => 'V'], 'C' => ['v' => 'c', 't' => 'V'],
            'D' => ['v' => 'd', 't' => 'V'], 'E' => ['v' => 'e', 't' => 'V'], 'F' => ['v' => 'f', 't' => 'V', 'term' => true],
        ]);
        $branch = $this->makeTranslation(User::factory()->create(), [
            '_engine_version' => 2,
            'A' => ['v' => 'a2', 't' => 'V'], 'B' => ['v' => 'b2', 't' => 'V'],
            'F' => ['v' => 'f', 't' => 'V', 'term' => true, 'forms' => ['f1' => 'fs']],
        ], ['file_uuid' => $main->file_uuid, 'visibility' => 'branch', 'parent_id' => $main->id]);

        return [$owner, $main, $branch];
    }

    /** One answer, as the page sends it: the Main's own line held, or a contribution's taken. */
    private function answer(string $key, string $value, string $source, bool $auto, ?array $fields = null): array
    {
        return array_filter([
            'key' => $key, 'value' => $value, 'tag' => 'V', 'source' => $source, 'auto' => $auto,
            'fields' => $fields, 'base' => strtolower($key),
        ], fn ($v) => $v !== null);
    }

    private function apply(User $owner, Translation $main, array $selections)
    {
        return $this->actingAs($owner)->post('/translations/' . $main->file_uuid . '/merge', [
            'selections_json' => json_encode($selections),
        ]);
    }

    public function test_the_banner_counts_the_lines_changed_not_the_answers_sent(): void
    {
        [$owner, $main, $branch] = $this->lineage();
        $from = 'branch_' . $branch->id;

        // Three lines taken (two other words, one that only gains a form) and three held as they were
        $response = $this->apply($owner, $main, [
            $this->answer('A', 'a2', $from, false),
            $this->answer('B', 'b2', $from, false),
            $this->answer('F', 'f', $from, false, ['term' => true, 'forms' => ['f1' => 'fs']]),
            $this->answer('C', 'c', 'main', true),
            $this->answer('D', 'd', 'main', true),
            $this->answer('E', 'e', 'main', true),
        ]);

        $response->assertSessionHas('success', trans_choice('merge_preview.save_success', 3, ['count' => 3]));
    }

    public function test_nothing_changed_says_nothing_rather_than_a_number_of_answers(): void
    {
        [$owner, $main] = $this->lineage();

        $response = $this->apply($owner, $main, [
            $this->answer('C', 'c', 'main', true),
            $this->answer('D', 'd', 'main', true),
        ]);

        $response->assertSessionMissing('success');
    }
}

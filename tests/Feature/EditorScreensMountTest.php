<?php

namespace Tests\Feature;

use App\Models\ApiToken;
use App\Models\EditSessionToken;
use App\Models\Game;
use App\Models\Translation;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * The three editing screens, MOUNTED: the page as the server renders it, its script, the shared core, and the
 * file of tests/Fixtures/format-two — then every expression the page's HTML binds, evaluated for every row.
 *
 * 🔴 **Written after the live editor shipped threw 160 exceptions on its first page.** Every key cell called
 * `lineAnswerLeft(key)`, which read a table of answers that only the arbitrating screens hold; nothing a test of
 * the core, of the markup or of a source text can see, and a binding that throws is a mute column in a browser.
 * The harness is tests/Support/mount-screen.mjs: it runs OUR code on stand-ins for the browser's objects and
 * evaluates the template's expressions as plain JavaScript over the component. It does not run Alpine itself.
 */
class EditorScreensMountTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
    }

    private function fixture(string $name): array
    {
        return json_decode(file_get_contents(base_path("tests/Fixtures/format-two/$name")), true, 512, JSON_THROW_ON_ERROR);
    }

    /** Runs the harness on a page and what it was given; returns its verdict. */
    private function mount(string $screen, string $html, array $data, string $dataMarker, int $format = 2): array
    {
        $node = trim((string) @shell_exec(PHP_OS_FAMILY === 'Windows' ? 'where node 2>NUL' : 'command -v node'));
        if ($node === '') {
            $this->markTestSkipped('node is not available');
        }
        $node = strtok($node, "\r\n");

        $file = tempnam(sys_get_temp_dir(), 'ugt-mount-');
        file_put_contents($file, json_encode(['screen' => $screen, 'html' => $html, 'data' => $data, 'dataMarker' => $dataMarker, 'format' => $format], JSON_UNESCAPED_UNICODE));

        // Kept on request, to look at what the harness was given: UGT_MOUNT_KEEP=<folder>
        if (($keep = getenv('UGT_MOUNT_KEEP')) !== false && $keep !== '') {
            copy($file, rtrim($keep, '/\\') . DIRECTORY_SEPARATOR . $screen . '.json');
        }

        $command = escapeshellarg($node) . ' ' . escapeshellarg(base_path('tests/Support/mount-screen.mjs')) . ' ' . escapeshellarg($file) . ' 2>&1';
        $output = (string) shell_exec($command);
        @unlink($file);

        $lines = array_values(array_filter(array_map('trim', explode("\n", $output))));
        $verdict = json_decode((string) end($lines), true);
        $this->assertIsArray($verdict, "the harness did not answer:\n" . $output);

        return $verdict;
    }

    private function assertMounted(array $verdict, int $minimumRows): void
    {
        $said = json_encode(array_diff_key($verdict, ['errors' => 1]));
        $this->assertTrue($verdict['loaded'], "the screen loaded: $said");
        $this->assertGreaterThanOrEqual($minimumRows, $verdict['rows'], "the screen lists the rows of the file: $said");
        $this->assertGreaterThan(100, $verdict['evaluated'], "expressions were evaluated: $said");
        $this->assertGreaterThanOrEqual(1, $verdict['termWindows'], "the term window was opened and its bindings evaluated: $said");
        $this->assertGreaterThanOrEqual(1, $verdict['termLines'], "the window listed lines, each drawn with every binding evaluated: $said");
        $this->assertGreaterThanOrEqual(3, $verdict['maxDepth'], "a line, a term from it, a line of that term: three levels, every binding evaluated at each: $said");
        $this->assertSame(0, $verdict['depthAtEnd'], "one Escape per level leaves them all, and then the grid: $said");
        $this->assertSame([], $verdict['errors'], 'every binding of the page evaluates for every row:' . "\n"
            . implode("\n", array_map(fn ($e) => "  {$e['expr']}  [{$e['scope']}]  → {$e['message']}", $verdict['errors'])));
    }

    public function test_the_live_editor_mounts_with_the_showcase_and_every_binding_evaluates(): void
    {
        $content = $this->fixture('showcase.json');
        $this->postJson('/api/v1/edit-session/init', ['content' => $content, 'game_name' => 'G', 'source_language' => 'English', 'target_language' => 'French'])->assertOk();
        $session = EditSessionToken::first();
        $this->get('/edit-session/' . $session->token);
        $this->withCookie('ugt_edit_session', $session->token);
        $this->withCredentials();

        $page = $this->get('/edit-session');
        $page->assertOk();

        $this->assertMounted($this->mount('live', $page->getContent(), ['content' => $content], '/edit-session-data'), 70);
    }

    private array $createdFiles = [];

    protected function tearDown(): void
    {
        foreach ($this->createdFiles as $file) {
            @unlink($file);
        }
        parent::tearDown();
    }

    /** A translation with its file where the pages read it (the private disk, not the faked one). */
    private function translationOf(User $user, Game $game, array $content, string $visibility, ?Translation $parent = null): Translation
    {
        $dir = storage_path('app/private/translations');
        if (!is_dir($dir)) {
            mkdir($dir, 0777, true);
        }
        $relative = 'translations/mount_' . uniqid('', true) . '.json';
        file_put_contents(storage_path('app/private/' . $relative), json_encode($content, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        $this->createdFiles[] = storage_path('app/private/' . $relative);

        $translation = new Translation();
        $translation->forceFill([
            'game_id' => $game->id, 'user_id' => $user->id, 'source_language' => 'English', 'target_language' => 'French',
            'file_path' => $relative, 'file_uuid' => $content['_uuid'], 'visibility' => $visibility,
            'parent_id' => $parent?->id, 'line_count' => count($content), 'accepts_branches' => true,
            // What the screens read the format from: without it the merge screen is mounted as a file of the format 1
            'format_version' => Translation::formatOf($content),
        ])->save();
        $translation->updateHash();

        return $translation->refresh();
    }

    /** @return array{0: User, 1: Translation, 2: Translation} the Main's owner, the Main, a contribution */
    private function lineage(): array
    {
        $owner = User::factory()->create()->refresh();
        $other = User::factory()->create()->refresh();
        $game = Game::firstOrCreate(['slug' => 'mount-game'], ['name' => 'Mount Game']);

        $main = $this->translationOf($owner, $game, $this->fixture('showcase.json'), 'public');
        $branch = $this->translationOf($other, $game, $this->fixture('showcase-branch.json'), 'branch', $main);

        return [$owner, $main, $branch];
    }

    public function test_the_main_merge_mounts_with_a_contribution_and_every_binding_evaluates(): void
    {
        [$owner, $main, $branch] = $this->lineage();

        $page = $this->actingAs($owner)->get(route('translations.merge', ['uuid' => $main->file_uuid]));
        $page->assertOk();
        $data = $this->actingAs($owner)->getJson(route('translations.merge.data', ['uuid' => $main->file_uuid]) . '?mode=merge&branches[]=' . $branch->id);
        $data->assertOk();

        $verdict = $this->mount('merge', $page->getContent(), $data->json(), '/merge/data');
        $this->assertMounted($verdict, 70);

        // The dead end: the one answer a row that differs only by its forms or links can be given is
        // taking the contribution's column — and that has to count, or Save stays disabled
        $counted = $verdict['fieldsOnlyCounted'] ?? null;
        $this->assertNotNull($counted, 'the fixture holds a row that differs only by its fields: ' . json_encode($verdict['errors'] ?? []));
        $this->assertTrue($counted['modified'], 'a line taken for its forms or links is a change: ' . json_encode($counted));
        $this->assertSame($counted['before'] + 1, $counted['after'], 'and the counter that enables Save moves by one: ' . json_encode($counted));
    }

    public function test_the_comparison_mounts_with_the_showcase_and_every_binding_evaluates(): void
    {
        [$owner, $main] = $this->lineage();

        $apiToken = ApiToken::createForUser($owner, 'mount')->plain_token;
        $token = $this->postJson('/api/v1/merge-preview/init', [
            'translation_id' => $main->id,
            'local_content' => $this->fixture('showcase-branch.json'),
            'destination' => 'server',
        ], ['Authorization' => 'Bearer ' . $apiToken, 'X-UGT-Format' => '2'])->assertOk()->json('token');

        $this->get("/translations/{$main->id}/merge-preview?token={$token}")->assertStatus(303);
        $page = $this->get(route('translations.merge-preview', $main));
        $page->assertOk();
        $data = $this->get(route('translations.merge-preview.data', $main));
        $data->assertOk();

        $this->assertMounted($this->mount('preview', $page->getContent(), json_decode($data->streamedContent(), true), '/merge-preview/data'), 70);
    }
}

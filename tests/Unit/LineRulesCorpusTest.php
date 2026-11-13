<?php

namespace Tests\Unit;

use App\Support\LineMarkers;
use App\Support\LineWrites;
use PHPUnit\Framework\TestCase;

/**
 * The site's ports of the format 2 line rules, replayed against the shared cases:
 * resources/corpus/rules/line_markers.json (what the markers look like) and line_writes.json
 * (what a writer owes a file before a line is written).
 *
 * ⚠ Replayed here and not by CorpusTest, because the corpus manifest does not list them under
 * `sides.site` yet: CorpusTest refuses an operation the manifest does not name. The day the socle
 * lists them, they move to its dispatch table and this file goes. Until then, nothing holds the
 * ports to the cases but this.
 */
class LineRulesCorpusTest extends TestCase
{
    private static function cases(string $rule): array
    {
        $path = dirname(__DIR__, 2) . "/resources/corpus/rules/$rule.json";
        self::assertFileExists($path, "$rule.json is missing — run ./sync-common.ps1");

        return json_decode(file_get_contents($path), true, 32, JSON_THROW_ON_ERROR)['cases'];
    }

    public function test_the_markers_read_as_the_corpus_says(): void
    {
        $ran = 0;
        foreach (self::cases('line_markers') as $case) {
            $in = $case['in'];
            $actual = match ($case['op']) {
                'link_numbers' => LineMarkers::linkNumbers($in['text'] ?? null),
                'closed_slots' => LineMarkers::closedSlots($in['text'] ?? null),
                'open_slots' => LineMarkers::openSlots($in['text'] ?? null),
                'open_slot_ref' => LineMarkers::openSlotRef($in['agrees'] ?? null),
                default => self::fail("{$case['id']}: an operation this port does not hold"),
            };
            self::assertEquals($case['out'], $actual, "{$case['id']} — {$case['why']}");
            $ran++;
        }
        self::assertGreaterThanOrEqual(20, $ran);
    }

    public function test_a_line_is_refused_for_the_first_reason_the_corpus_says(): void
    {
        $ran = 0;
        foreach (self::cases('line_writes') as $case) {
            $in = $case['in'];
            $entries = $in['entries'] ?? [];
            $lists = $in['lists'] ?? [];
            $refusal = LineWrites::refusal(
                (string) $in['key'],
                $in['line'],
                (int) $in['file_format'],
                fn (string $key) => $entries[$key] ?? null,
                fn (string $name) => in_array($name, $lists, true),
                (bool) ($in['by_machine'] ?? false),
                $in['previous'] ?? null
            );
            self::assertSame($case['out'], $refusal['code'] ?? null, "{$case['id']} — {$case['why']}");
            $ran++;
        }
        self::assertGreaterThanOrEqual(40, $ran);
    }
}

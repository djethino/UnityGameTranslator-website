<?php

namespace Tests\Unit;

use App\Services\TranslationService;
use App\Support\MergeRules;
use PHPUnit\Framework\TestCase;

/**
 * The site's answers to the `same`, `same_formats` and `contribution_wins` cases of
 * resources/corpus/rules/merge.json.
 *
 * ⚠ Replayed HERE and not by CorpusTest, because the corpus manifest lists only `priority_of` of that
 * rule for the site: CorpusTest refuses an operation the manifest does not name. The day the socle
 * lists them, they move to its dispatch table and this file goes.
 */
class MergeRulesCorpusTest extends TestCase
{
    public function test_the_cases_of_the_merge_rule_the_columns_follow(): void
    {
        $path = dirname(__DIR__, 2) . '/resources/corpus/rules/merge.json';
        $cases = json_decode(file_get_contents($path), true, 32, JSON_THROW_ON_ERROR)['cases'];

        $ran = 0;
        foreach ($cases as $case) {
            $in = $case['in'];
            $actual = match ($case['op']) {
                'same' => MergeRules::same($in['a'], $in['b']),
                'same_formats' => MergeRules::sameFormats($in['a'], $in['a_format'], $in['b'], $in['b_format']),
                'contribution_wins' => TranslationService::contributionWins($in['main'], $in['contribution']),
                default => null,
            };
            if ($actual === null) {
                continue;
            }
            self::assertSame($case['out'], $actual, "{$case['id']} — {$case['why']}");
            $ran++;
        }

        self::assertGreaterThanOrEqual(30, $ran);
    }

    public function test_a_contribution_that_only_changes_a_link_is_a_differing_line(): void
    {
        $main = ['v' => 'Pas assez de [!g*0] !', 't' => 'A', 'links' => [['to' => 'Star Coin', 'form' => 'f1', 'by' => 'A', 'was' => 'x']]];
        $other = $main;
        $other['links'][0]['form'] = 'f2';

        self::assertNull(TranslationService::lineKind($main, $main));
        self::assertSame('differing', TranslationService::lineKind($main, $other), 'the same words in clear, another link: something to review');
        self::assertNull(TranslationService::lineKind(['v' => 'a', 't' => 'H'], ['v' => 'a', 't' => 'H', 'i' => 9]), 'the order index is not content');
    }
}

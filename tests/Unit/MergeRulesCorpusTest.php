<?php

namespace Tests\Unit;

use App\Services\TranslationService;
use PHPUnit\Framework\TestCase;

/** What a link changes in a line the contribution already holds (the corpus cases themselves run in CorpusTest). */
class MergeRulesCorpusTest extends TestCase
{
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

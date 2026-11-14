<?php

namespace Tests\Unit;

use Illuminate\Support\Facades\File;
use Tests\TestCase;

/**
 * A text of a game, or of a translation, carries ITS OWN direction, never the page's: in a page that reads right to
 * left, « Where is the portal? » drawn with the direction of the page puts its question mark on the wrong side
 * (the user, 2026-11-14, on the list of texts of a term). Two forms, each for its kind of text:
 *  - a BLOCK of text (a source, a translation, a row) takes `dir="auto"`: its letters and its alignment follow the text;
 *  - a SHORT text laid beside or under a word of the interface (the key under the title of a term, the way back, a form
 *    in a sentence) is wrapped in `<bdi>`: the order of its letters is its own, its place stays the page's (a
 *    `dir="auto"` on its block moved the key to the other side of the title).
 * Every other binding is the interface's own words, which follow the page. A binding that is in no list is a new one:
 * it has to be put in one, which is deciding.
 */
class WorkspaceDirectionTest extends TestCase
{
    /** Blocks of text taken from a file. */
    private const BLOCK_TEXTS = ['termWindowData.translation', 'use.key', 'use.text', 'row.key'];

    /** Short texts of a file laid beside or under the interface's words. */
    private const ISOLATED_TEXTS = [
        'workspaceBackLabel', 'termWindow.key', "termSimilar.join(', ')", 'form.text', 'choice.text', 'choice.context',
        'row.question.words', 'section.title',
    ];

    /** Bindings that write the interface's own words, a number, an id or a code of the rules: they follow the page. */
    private const INTERFACE_TEXTS = [
        'termLabels.translateAiNoLine', 'text', 'form.id', 'termFormCitedLine(form)', 'termTextsLine', 'termReviewLine',
        'termUsesToRead', 'termLinesTotal', 'termApplyCount', 'termLinesNoticeText', 'row.label', 'row.citedLine', 'row.help',
        'termMatchText(row.question)', 'section.total', 'termWindowData.uses.length', 'placeholderProblemText(problem)',
        'termLinesApplyProblem',
    ];

    /** @return list<array{binding: string, tag: string}> */
    private function bindings(): array
    {
        $source = File::get(resource_path('views/components/editor/workspace.blade.php'));
        preg_match_all('/<[a-z][^<>]*?\sx-text="([^"]+)"[^<>]*>/s', $source, $found, PREG_SET_ORDER);

        return array_map(fn (array $match) => ['binding' => $match[1], 'tag' => $match[0]], $found);
    }

    public function test_a_block_of_text_has_its_own_direction(): void
    {
        $seen = [];
        foreach ($this->bindings() as $item) {
            if (in_array($item['binding'], self::BLOCK_TEXTS, true)) {
                $seen[$item['binding']] = true;
                $this->assertStringContainsString('dir="auto"', $item['tag'], "{$item['binding']} is a block of text of a file: dir=\"auto\"");
            }
        }
        foreach (self::BLOCK_TEXTS as $binding) {
            $this->assertArrayHasKey($binding, $seen, "$binding is listed but the workspace does not write it");
        }
    }

    public function test_a_short_text_beside_the_interface_is_isolated(): void
    {
        $seen = [];
        foreach ($this->bindings() as $item) {
            if (in_array($item['binding'], self::ISOLATED_TEXTS, true)) {
                $seen[$item['binding']] = true;
                $this->assertStringStartsWith('<bdi', $item['tag'], "{$item['binding']} is a short text of a file next to the interface's words: wrap it in <bdi>, its alignment is the page's");
            }
        }
        foreach (self::ISOLATED_TEXTS as $binding) {
            $this->assertArrayHasKey($binding, $seen, "$binding is listed but the workspace does not write it");
        }
    }

    public function test_every_binding_of_the_workspace_has_been_decided(): void
    {
        $known = array_merge(self::BLOCK_TEXTS, self::ISOLATED_TEXTS, self::INTERFACE_TEXTS);
        foreach ($this->bindings() as $item) {
            $this->assertContains($item['binding'], $known, "{$item['binding']} is a new text of the workspace: a block of a file (dir=auto), a short text of a file (bdi) or the interface's own words?");
        }
    }
}

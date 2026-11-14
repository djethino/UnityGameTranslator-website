<?php

namespace Tests\Unit;

use Illuminate\Support\Facades\File;
use Tests\TestCase;

/**
 * A text of a game, or of a translation, carries ITS OWN direction, never the page's: in a page that reads right to
 * left, « Where is the portal? » drawn with the direction of the page puts its question mark on the wrong side
 * (the user, 2026-11-14, on the list of texts of a term). Every binding of the editing workspace that writes such a text
 * has a `dir`; every other binding is the interface's own words, which follow the page. A binding that is in neither
 * list is a new one: it has to be put in one, which is deciding.
 */
class WorkspaceDirectionTest extends TestCase
{
    /** Bindings that write text taken from a file: a key, a translation, a form, the words of a selection. */
    private const FILE_TEXTS = [
        'workspaceBackLabel', 'termWindow.key', 'termWindowData.translation', "termSimilar.join(', ')", 'form.text',
        'use.key', 'use.text', 'row.key', 'choice.text', 'choice.context', 'row.question.words', 'section.title',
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

    public function test_a_text_of_a_file_has_its_own_direction(): void
    {
        $seen = [];
        foreach ($this->bindings() as $item) {
            if (in_array($item['binding'], self::FILE_TEXTS, true)) {
                $seen[$item['binding']] = true;
                $this->assertStringContainsString('dir=', $item['tag'], "{$item['binding']} writes a text of a file without a direction of its own");
            }
        }

        foreach (self::FILE_TEXTS as $binding) {
            $this->assertArrayHasKey($binding, $seen, "$binding is listed as a text of a file but the workspace does not write it");
        }
    }

    public function test_every_binding_of_the_workspace_has_been_decided(): void
    {
        foreach ($this->bindings() as $item) {
            $this->assertTrue(
                in_array($item['binding'], self::FILE_TEXTS, true) || in_array($item['binding'], self::INTERFACE_TEXTS, true),
                "{$item['binding']} is a new text of the workspace: is it a text of a file (it carries its own dir) or the interface's own words?"
            );
        }
    }
}

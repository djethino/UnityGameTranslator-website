<?php

namespace Tests\Unit;

use Illuminate\Support\Facades\File;
use Tests\TestCase;

/**
 * The movement of what opens and closes is written in ONE place (App\Support\Pop and resources/css/ui-motion.css).
 * A template that writes its own — an `x-transition` by hand, a duration or an easing on an element that is shown
 * and hidden — is a movement that ignores what the system asks for and means something of its own: this reads every
 * view and refuses it, as the Manager's test refuses a ComboBox.
 */
class UiMotionSourceTest extends TestCase
{
    /** @return array<string, string> the views, by their path under resources/views */
    private function views(): array
    {
        $root = resource_path('views');
        $views = [];
        foreach (File::allFiles($root) as $file) {
            if (str_ends_with($file->getFilename(), '.blade.php')) {
                $views[str_replace(DIRECTORY_SEPARATOR, '/', $file->getRelativePathname())] = File::get($file->getPathname());
            }
        }

        return $views;
    }

    public function test_no_view_writes_a_transition_of_its_own(): void
    {
        foreach ($this->views() as $path => $source) {
            $this->assertStringNotContainsString('x-transition', $source, $path . ' writes an x-transition by hand: use @pop with a family of movement');
        }
    }

    public function test_nothing_that_is_shown_and_hidden_carries_a_duration_or_an_easing_of_its_own(): void
    {
        foreach ($this->views() as $path => $source) {
            foreach (preg_split('/\R/', $source) as $number => $line) {
                if (!str_contains($line, 'x-show')) {
                    continue;
                }
                $this->assertDoesNotMatchRegularExpression('/\b(duration-\d+|ease-(in|out|in-out|linear))\b/', $line, "$path:" . ($number + 1) . ' gives a shown-and-hidden element a movement of its own');
            }
        }
    }

    public function test_the_workspace_and_its_two_panels_take_their_movement_from_the_shared_piece(): void
    {
        $workspace = File::get(resource_path('views/components/editor/workspace.blade.php'));

        $this->assertStringContainsString("data-workspace @pop('fade')", $workspace, 'the veil');
        $this->assertSame(2, substr_count($workspace, "@pop('pane')"), 'the term panel and the edit panel');
    }

    public function test_the_workspace_field_has_no_transition_of_height(): void
    {
        $workspace = File::get(resource_path('views/components/editor/workspace.blade.php'));
        preg_match('/<textarea[\s\S]*?<\/textarea>/', $workspace, $field);

        $this->assertNotEmpty($field, 'the field of the translation');
        $this->assertStringNotContainsString('transition', $field[0], 'the height of the field follows the text at once: a transition would lag behind the caret');
    }
}

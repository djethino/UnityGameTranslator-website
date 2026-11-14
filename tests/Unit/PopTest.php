<?php

namespace Tests\Unit;

use App\Support\Pop;
use Illuminate\Support\Facades\Blade;
use InvalidArgumentException;
use Tests\TestCase;

/**
 * How what opens and closes moves is written in ONE place: the attributes of a family, and the directive that
 * hands them to a template. The classes they name are held by resources/js/rules/ui-motion.test.js.
 */
class PopTest extends TestCase
{
    public function test_a_family_names_its_own_start_and_end_states_and_the_shared_phases(): void
    {
        foreach (Pop::FAMILIES as $family) {
            $attributes = Pop::attributes($family);

            $this->assertStringContainsString('x-transition:enter="ui-enter"', $attributes);
            $this->assertStringContainsString('x-transition:enter-start="ui-from-' . $family . '"', $attributes);
            $this->assertStringContainsString('x-transition:enter-end="ui-rest"', $attributes);
            $this->assertStringContainsString('x-transition:leave="ui-leave"', $attributes);
            $this->assertStringContainsString('x-transition:leave-start="ui-rest"', $attributes);
            $this->assertStringContainsString('x-transition:leave-end="ui-from-' . $family . '"', $attributes);
        }
    }

    public function test_a_family_that_does_not_exist_is_refused_loudly(): void
    {
        $this->expectException(InvalidArgumentException::class);
        Pop::attributes('bounce');
    }

    public function test_the_directive_writes_the_attributes_into_a_template(): void
    {
        $html = Blade::render("<div x-show=\"open\" @pop('menu')></div>");

        $this->assertStringContainsString(Pop::attributes('menu'), $html);
        $this->assertStringContainsString('x-show="open"', $html);
    }
}

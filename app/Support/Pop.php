<?php

namespace App\Support;

use InvalidArgumentException;

/**
 * How a thing that opens or closes moves: the Alpine transition attributes of ONE family, written in one place
 * (`@pop('menu')`, registered by AppServiceProvider). The classes they name are resources/css/ui-motion.css's;
 * nothing else on the site writes a `x-transition` — tests/Unit/UiMotionSourceTest.php reads every view for one.
 *
 * Families: `menu` (hangs from what opened it: opacity and a little scale), `slide` (a sheet that comes down),
 * `fade` (a veil), `pane` (a panel of the editing workspace: from below, or from the side it was opened from).
 */
final class Pop
{
    public const FAMILIES = ['menu', 'slide', 'fade', 'pane'];

    public static function attributes(string $family): string
    {
        if (!in_array($family, self::FAMILIES, true)) {
            throw new InvalidArgumentException("No such family of movement: $family");
        }

        return 'x-transition:enter="ui-enter" x-transition:enter-start="ui-from-' . $family . '" x-transition:enter-end="ui-rest"'
            . ' x-transition:leave="ui-leave" x-transition:leave-start="ui-rest" x-transition:leave-end="ui-from-' . $family . '"';
    }
}

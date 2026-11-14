/**
 * How the interface answers a request for less motion: it writes `data-motion="calm"` or `"full"` on the root,
 * and resources/css/ui-motion.css does the rest (no travel, a short fade).
 *
 * 🔴 It asks ambient/motion.js, never the media query: that module is the single place that knows what the
 * system asks for, and it is live (somebody toggles the setting while the page is open and the next menu
 * already obeys). This is the only file that writes the attribute.
 *
 * ⚠ What opens and closes is FUNCTIONAL movement — it says where a panel comes from. So it follows the
 * system's request and nothing else: the three settings of the profile (background, glitches, tunnel) do not
 * touch it. Somebody who switched the glitches off because they annoy them did not ask for menus that appear
 * at once.
 */
import { systemAsksReduced, onMotionChange } from './motion.js';

const apply = () => {
    document.documentElement.dataset.motion = systemAsksReduced() ? 'calm' : 'full';
};

/** Write the attribute now, and again whenever the answer changes. Returns the unsubscribe. */
export function startUiMotion() {
    apply();
    return onMotionChange(apply);
}

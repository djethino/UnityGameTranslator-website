/**
 * The one movement that is not a class of ui-motion.css: a panel that STAYS while another comes or goes changes
 * place, and glides there. Its start is a position measured, which a stylesheet cannot name. It reads the
 * attribute `data-motion` that ui-motion.js writes (and the durations of the stylesheet), never the media query.
 */

/** A duration written in the stylesheet (`160ms`, `.16s`) as milliseconds: the numbers live in ONE place, ui-motion.css. */
const milliseconds = (text) => {
    const value = parseFloat(text);
    return /ms\s*$/.test(text) ? value : value * 1000;
};

/**
 * A panel that STAYS while another comes or goes changes place: it glides there instead of jumping. The movement
 * says that it is the same panel. Only `transform` is animated, from where it was (`before`, a rectangle measured
 * before the change) to where it is: a position measured cannot be written as a class, which is why this is the one
 * movement that is not in ui-motion.css. Calm mode: it does not glide, the panel is simply where it is.
 *
 * @returns the animation, or null when there is nothing to do
 */
export function glide(el, before) {
    if (!el || !before) return null;
    if (document.documentElement.dataset.motion === 'calm') return null;

    const shift = before.left - el.getBoundingClientRect().left;
    if (Math.abs(shift) < 1) return null;

    const style = getComputedStyle(document.documentElement);
    return el.animate([{ transform: `translateX(${shift}px)` }, { transform: 'none' }], {
        duration: milliseconds(style.getPropertyValue('--ui-duration')),
        easing: style.getPropertyValue('--ui-ease').trim(),
    });
}

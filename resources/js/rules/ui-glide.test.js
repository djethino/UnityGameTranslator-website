/** The panel that stays glides to its new place: transform only, from where it was, never in calm mode. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { glide } from '../ambient/ui-glide.js';

function page(motion) {
    globalThis.document = { documentElement: { dataset: { motion } } };
    globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => ({ '--ui-duration': ' 160ms', '--ui-ease': ' cubic-bezier(0.215, 0.61, 0.355, 1)' }[name] ?? '') });
}

const panel = (left) => {
    const played = [];
    return { played, getBoundingClientRect: () => ({ left }), animate: (frames, options) => { played.push({ frames, options }); return { frames }; } };
};

test('a panel that moved from 400 to 120 glides back from where it was, in the stylesheet\'s own time', () => {
    page('full');
    const el = panel(120);

    glide(el, { left: 400 });

    assert.equal(el.played.length, 1);
    assert.deepEqual(el.played[0].frames, [{ transform: 'translateX(280px)' }, { transform: 'none' }], 'only transform');
    assert.equal(el.played[0].options.duration, 160, 'read from --ui-duration: the number lives in ui-motion.css');
    assert.equal(el.played[0].options.easing, 'cubic-bezier(0.215, 0.61, 0.355, 1)');
});

test('a panel that did not move, or that was not there before, does not glide', () => {
    page('full');
    const still = panel(120);
    assert.equal(glide(still, { left: 120.4 }), null);
    assert.equal(glide(still, undefined), null);
    assert.equal(glide(null, { left: 0 }), null);
    assert.equal(still.played.length, 0);
});

test('in calm mode nothing glides: the panel is where it is', () => {
    page('calm');
    const el = panel(120);
    assert.equal(glide(el, { left: 400 }), null);
    assert.equal(el.played.length, 0);
});

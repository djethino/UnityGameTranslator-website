/**
 * How what opens and closes moves: the CSS writes only what the compositor can do, reads no media query, and the
 * attribute that switches it to calm follows ambient/motion.js — the single place that knows what the system asks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.join(here, '..', '..', 'css', 'ui-motion.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const source = fs.readFileSync(path.join(here, '..', 'ambient', 'ui-motion.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('the stylesheet moves opacity and transform only, and reads no media query', () => {
    assert.ok(!/@media/.test(css), 'no media query: the system\'s request comes through data-motion');
    assert.ok(!/prefers-reduced-motion/.test(css));
    assert.ok(!/@keyframes/.test(css), 'transitions, not scripted frames');

    for (const [, properties] of css.matchAll(/transition\s*:([^;]+);/g)) {
        for (const part of properties.split(/,(?![^(]*\))/)) {
            const property = part.trim().split(/\s+/)[0];
            assert.ok(property === 'opacity' || property === 'transform', `a transition of ${property}: only opacity and transform`);
        }
    }
    assert.ok(!/transition-property|height|width|top\s*:|left\s*:/.test(css.replace(/translate[XY]/g, '')), 'no layout property moves');
});

test('the calm mode takes the travel away and keeps a short fade', () => {
    const calm = /html\[data-motion="calm"\]\s*{([^}]*)}/.exec(css)?.[1] ?? '';
    assert.match(calm, /--ui-rise:\s*0rem/);
    assert.match(calm, /--ui-slide:\s*0rem/);
    assert.match(calm, /--ui-scale:\s*1;/);
    assert.match(calm, /--ui-duration:\s*100ms/);
});

test('a lateral travel is turned around by the direction of the page', () => {
    assert.match(css, /html\[dir="rtl"\]\s*{\s*--ui-dir:\s*-1;/);
    assert.match(css, /data-from="end"\]\s*\.ui-from-pane\s*{\s*transform:\s*translateX\(calc\(var\(--ui-slide\) \* var\(--ui-dir\)\)\)/);
    assert.match(css, /data-from="start"\]\s*\.ui-from-pane\s*{\s*transform:\s*translateX\(calc\(var\(--ui-slide\) \* var\(--ui-dir\) \* -1\)\)/);
});

test('the interface asks motion.js and never the media query itself', () => {
    assert.ok(!/matchMedia/.test(source), 'ui-motion.js does not read the media query');
    assert.match(source, /from '\.\/motion\.js'/);
});

test('the attribute follows what the system asks, live, and the profile\'s three settings do not touch it', async () => {
    let asks = false;
    const changes = new Set();
    const root = { dataset: {} };
    globalThis.document = { documentElement: root };
    globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
    globalThis.window = { matchMedia: () => ({ get matches() { return asks; }, addEventListener: (type, fn) => changes.add(fn), addListener() {} }) };
    globalThis.matchMedia = globalThis.window.matchMedia;

    const motion = await import('../ambient/motion.js');
    const { startUiMotion } = await import('../ambient/ui-motion.js');

    const stop = startUiMotion();
    assert.equal(root.dataset.motion, 'full');

    asks = true;
    changes.forEach((fn) => fn());
    assert.equal(root.dataset.motion, 'calm', 'the system now asks for less: the next opening obeys at once');

    motion.setLevel('glitch', 'normal');
    motion.setLevel('background', 'fast');
    assert.equal(root.dataset.motion, 'calm', 'a choice on the profile does not undo the system\'s request');

    asks = false;
    changes.forEach((fn) => fn());
    motion.setLevel('glitch', 'off');
    motion.setLevel('tunnel', 'off');
    assert.equal(root.dataset.motion, 'full', 'glitches switched off for being annoying: the menus still move');

    stop();
    asks = true;
    changes.forEach((fn) => fn());
    assert.equal(root.dataset.motion, 'full', 'unsubscribed: it no longer follows');
});

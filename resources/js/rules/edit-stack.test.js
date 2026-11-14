/**
 * The stack of the editing workspace: the three defects found in the code of 2026-11-14 as tests of the stack,
 * then the rest of its rules.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as stack from './edit-stack.js';

const open = (s, kind, key, options) => stack.push(s, { kind, key }, options);
const shot = (entry) => ({ of: entry.key });

test('a line opens a term, the term opens a line: the first line is still there when they are left, one level at a time', () => {
    let s = stack.create();
    s = open(s, 'line', 'A').stack;
    s = open(s, 'term', 'T', { focus: 'field-of-A' }).stack;
    const second = open(s, 'line', 'B', { focus: 'row-of-T', snapshotOf: shot });
    s = second.stack;

    assert.equal(stack.top(s).key, 'B');
    assert.equal(stack.depth(s), 3);
    assert.equal(second.displaced.key, 'A', 'B takes the place of the edit window: A is put aside, not overwritten');
    assert.deepEqual(s.entries[0].snapshot, { of: 'A' });

    const backToT = stack.pop(s);
    assert.equal(backToT.closed.key, 'B');
    assert.equal(backToT.restore.key, 'A', 'the edit window of A is given back to its place');
    assert.deepEqual(backToT.restore.snapshot, { of: 'A' });
    assert.equal(backToT.top.key, 'T', 'and the term is the level shown');
    assert.equal(backToT.focus, 'row-of-T', 'with the focus on the row it was opened from');

    const backToA = stack.pop(backToT.stack);
    assert.equal(backToA.closed.key, 'T');
    assert.equal(backToA.restore, null, 'no other term to give back: its place is emptied');
    assert.equal(backToA.top.key, 'A');
    assert.equal(backToA.focus, 'field-of-A');

    assert.equal(stack.depth(stack.pop(backToA.stack).stack), 0, 'only then is the grid shown again');
});

test('what a level above wrote is read again by the levels under it when they come back', () => {
    let s = open(open(stack.create(), 'line', 'A').stack, 'term', 'T').stack;
    assert.equal(stack.pop(s).refresh, false, 'nothing was written: nothing to read again');

    s = stack.markStale(s);
    const back = stack.pop(s);
    assert.equal(back.top.key, 'A');
    assert.equal(back.refresh, true, 'the term was applied: the line reads its words again');
    assert.equal(stack.top(back.stack).stale, false, 'read once, not twice');
});

test('opening what the stack already holds goes back to it, never stacks it twice', () => {
    let s = stack.create();
    s = open(s, 'line', 'A').stack;
    s = open(s, 'term', 'T').stack;

    const again = open(s, 'line', 'A');
    assert.equal(again.reopened, true);
    assert.equal(again.index, 0);
    const left = stack.popTo(s, again.index);
    assert.deepEqual(left.steps.map((step) => step.closed.key), ['T']);
    assert.equal(stack.depth(left.stack), 1);

    assert.equal(open(s, 'term', 'T').reopened, true, 'the top itself: nothing to do');
    assert.equal(open(s, 'term', 'Other').reopened, false, 'another term is another level');
    assert.equal(stack.push(s, { kind: 'term', key: 'T', side: 'branch_7' }).reopened, false, 'the same key of another column is another level');
});

test('a scope (a description) shares the place of the edit window, a term has its own', () => {
    assert.equal(stack.slotOf('line'), stack.slotOf('scope'));
    assert.notEqual(stack.slotOf('line'), stack.slotOf('term'));

    const s = open(open(stack.create(), 'line', 'A').stack, 'scope', 'notes', { snapshotOf: shot });
    assert.equal(s.displaced.key, 'A');
});

test('the name of the way back is the key of the level under, cut to what a button holds', () => {
    const long = 'Press the Star Coin button twice to open the gate, then wait for the guard to leave';
    const s = open(open(stack.create(), 'line', long).stack, 'term', 'T').stack;
    const label = stack.backLabel(s, 20);
    assert.equal(label.length, 20);
    assert.ok(label.endsWith('…'));
    assert.equal(stack.backLabel(open(stack.create(), 'line', 'A').stack), '', 'nothing under: no way back to name');
    assert.equal(stack.backLabel(open(open(stack.create(), 'line', 'a\n  b').stack, 'term', 'T').stack), 'a b', 'a key with line breaks is one line');
});

test('the layout is the content: two panels from 54 rem, one panel wide enough for source and translation side by side', () => {
    assert.equal(stack.TWO_PANELS_REM, 54);
    const at = (width, levels) => stack.layout(width, levels);

    assert.deepEqual(at(320, 3), { panels: 1, sideBySide: false });
    assert.deepEqual(at(360, 2), { panels: 1, sideBySide: false });
    assert.deepEqual(at(520, 2), { panels: 1, sideBySide: false });
    assert.deepEqual(at(864, 1), { panels: 1, sideBySide: true }, 'a lone level on a laptop: source and translation next to each other');
    assert.deepEqual(at(864, 2), { panels: 2, sideBySide: false }, 'two levels: two panels, each stacked');
    assert.deepEqual(at(1200, 3), { panels: 2, sideBySide: false }, 'a third level is under the second, never a third column');
    assert.deepEqual(at(863, 1), { panels: 1, sideBySide: false }, 'one pixel short of 54 rem');
    assert.deepEqual(stack.layout(2 * 864, 1, 32), { panels: 1, sideBySide: true }, 'a larger root size moves the numbers with it');
});

test('what is opened is drawn after what it was opened from, in the reading direction: the workspace says it', () => {
    assert.equal(stack.TOP_PANEL_AT, 'end');
    const here = path.dirname(fileURLToPath(import.meta.url));
    const workspace = fs.readFileSync(path.join(here, '..', '..', 'views', 'components', 'editor', 'workspace.blade.php'), 'utf8');
    for (const slot of ['term', 'edit']) {
        assert.ok(workspace.includes(`workspaceTopIs('${slot}') ? 'order-last flex' : (workspaceUnderIs('${slot}') ? 'order-first hidden`), `the ${slot} panel: the top last, the one under it first`);
    }
    assert.ok(!workspace.includes('order-first flex'), 'never the top first');
});

test('the workspace names the same width as the layout rule', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const workspace = path.join(here, '..', '..', 'views', 'components', 'editor', 'workspace.blade.php');
    if (!fs.existsSync(workspace)) return; // the component comes with its step; from then on this holds the two together
    assert.ok(fs.readFileSync(workspace, 'utf8').includes(`${stack.TWO_PANELS_REM}rem`), 'the workspace names the same width as the rule');
});

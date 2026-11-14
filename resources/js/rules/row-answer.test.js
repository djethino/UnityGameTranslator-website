import test from 'node:test';
import assert from 'node:assert/strict';
import { answerWrites, rowModified } from './row-answer.js';
import { sameFormats } from './merge-rules.js';

const main = { v: 'Pièce', t: 'V', term: true };
const branchForms = { v: 'Pièce', t: 'V', term: true, forms: { 1: 'Pièces' } };

/** A row answered by taking the contribution's column, as the page builds it. */
const taking = (taken, over = {}) => ({
    selection: { source: 'branch_7', tag: taken.t, value: taken.v, auto: false },
    own: main, ownFormat: 2, taken, takenFormat: 2, ...over,
});

test('the dead end: the only answer is a cell that differs by its forms, and it counts one', () => {
    // The grid says « Forms differ » for this pair — the counter must agree, or Save stays disabled
    assert.equal(sameFormats(main, 2, branchForms, 2), false);
    assert.equal(rowModified(taking(branchForms)), true);
});

test('the same pair, its fields equal, is no change', () => {
    assert.equal(rowModified(taking({ ...main })), false);
});

test('a link of a sentence differs: one change, like the grid says', () => {
    const own = { v: 'Il faut [!g*0]', t: 'V', links: [{ to: 'Star', by: 'A' }] };
    const taken = { v: 'Il faut [!g*0]', t: 'V', links: [{ to: 'Moon', by: 'A' }] };
    assert.equal(rowModified(taking(taken, { own })), true);
});

test('a file of the format 1 holds no field: nothing differs by one', () => {
    assert.equal(rowModified(taking(branchForms, { takenFormat: 1 })), false);
    assert.equal(rowModified(taking(branchForms, { ownFormat: 1 })), false);
});

test('holding the Main is no change, whatever the contribution says', () => {
    const held = { selection: { source: 'main', tag: 'V', value: 'Pièce', auto: true }, own: main, ownFormat: 2, taken: main, takenFormat: 2 };
    assert.equal(rowModified(held), false);
});

test('other words, another tag, a line the Main lacks: changes, as before', () => {
    assert.equal(rowModified(taking({ v: 'Autre', t: 'A' })), true);
    assert.equal(rowModified(taking({ v: 'Pièce', t: 'H', term: true })), true);
    assert.equal(rowModified(taking(branchForms, { own: undefined })), true);
});

test('a hand edit, a tag by hand and a deletion are changes', () => {
    assert.equal(rowModified({ ...taking(main), editedValue: 'x' }), true);
    assert.equal(rowModified({ ...taking(main), tagChange: { newTag: 'V' } }), true);
    assert.equal(rowModified({ ...taking(main), deleted: true }), true);
});

test('fields a hand edit left on the line count when they differ from the Main\'s', () => {
    const row = { selection: { source: 'manual', tag: 'H', value: 'Pièce' }, own: { ...main, t: 'H' }, ownFormat: 2, takenFormat: 2 };
    assert.equal(rowModified({ ...row, editedFields: { term: true, forms: { 1: 'Pièces' } } }), true);
    assert.equal(rowModified({ ...row, editedFields: { term: true } }), false);
});

test('a claimed A is written V, a held one stays A, a hand tag is written as it is', () => {
    assert.deepEqual(answerWrites({ source: 'branch_7', tag: 'A', value: 'x', auto: false }, undefined, undefined), { value: 'x', tag: 'V' });
    assert.deepEqual(answerWrites({ source: 'main', tag: 'A', value: 'x', auto: true }, undefined, undefined), { value: 'x', tag: 'A' });
    assert.deepEqual(answerWrites({ source: 'main', tag: 'A', value: 'x' }, { newTag: 'S' }, undefined), { value: 'x', tag: 'S' });
    assert.equal(answerWrites(undefined, undefined, undefined), null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { isMetadataKey, lineFields, takenLine } from './translation-file.js';

test('_lists is metadata, like every other name of the schema', () => {
    assert.equal(isMetadataKey('_lists'), true);
});

test('lineFields keeps what a line holds beside v, t and i, and what it does not understand', () => {
    const entry = { v: 'a', t: 'A', i: 3, term: true, forms: { f1: 'x' }, from_a_newer_writer: [1] };
    assert.deepEqual(lineFields(entry), { term: true, forms: { f1: 'x' }, from_a_newer_writer: [1] });
});

test('a bare string, nothing and a list hold no field', () => {
    assert.deepEqual(lineFields('old'), {});
    assert.deepEqual(lineFields(undefined), {});
    assert.deepEqual(lineFields(null), {});
    assert.deepEqual(lineFields(['v']), {});
});

test('a taken line is its text and tag, then the fields of the side it came from — never its index', () => {
    const line = takenLine({ v: 'old', t: 'A', i: 9, links: [{ to: 'K' }] }, 'new', 'V');
    assert.deepEqual(line, { v: 'new', t: 'V', links: [{ to: 'K' }] });
    assert.deepEqual(Object.keys(line), ['v', 't', 'links']);
});

test('a line of the format 1 taken from a side is {v, t} exactly', () => {
    assert.equal(JSON.stringify(takenLine({ v: 'a', t: 'A', i: 2 }, 'b', 'H')), '{"v":"b","t":"H"}');
});

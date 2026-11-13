import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLine } from './line-view.js';
import { makeCasing } from './casing.js';

const entries = {
    'Star Coin': { v: "Pièce d'étoile", t: 'V', term: true, forms: { f1: "pièces d'étoile", f2: "de la pièce d'étoile" } },
    Key: { v: 'Touche', t: 'V' },
};
const entryOf = (key) => entries[key];
// The socle's rule, from ITS table (the corpus file): never the runtime's toUpperCase
const casing = makeCasing(JSON.parse(fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'corpus', 'data', 'first-letter.json'), 'utf8')));
const sentence = {
    v: 'Pas assez de [!g*0] et de [!g*1] !',
    t: 'A',
    links: [
        { to: 'Star Coin', form: 'f1', by: 'A', was: "pièces d'étoile" },
        { to: 'Key', case: 'lower-first', by: 'H', was: 'touche' },
    ],
};

test('the text is in clear, never a marker, and each passage sits where its text is', () => {
    const { text, passages } = readLine(sentence, entryOf, { casing });

    assert.equal(text, "Pas assez de pièces d'étoile et de touche !");
    assert.ok(!text.includes('[!g'));
    assert.deepEqual(passages.map((p) => text.slice(p.start, p.start + p.length)), ["pièces d'étoile", 'touche']);
    assert.deepEqual(passages.map((p) => [p.link, p.to, p.source, p.needsReview]),
        [[0, 'Star Coin', 'Form', false], [1, 'Key', 'Entry', false]]);
});

test('a term that changed under a sentence marks it to read again, and says what it reads now', () => {
    const moved = { ...entries, 'Star Coin': { ...entries['Star Coin'], forms: { f1: 'pièces stellaires' } } };
    const { text, passages } = readLine(sentence, (k) => moved[k], { casing });

    assert.equal(text, 'Pas assez de pièces stellaires et de touche !');
    assert.equal(passages[0].needsReview, true);
    assert.equal(passages[1].needsReview, false);
});

test('a marker with no link shows nothing, and a link no marker shows is ignored', () => {
    assert.deepEqual(readLine({ v: 'a [!g*3] b', t: 'A', links: [] }, entryOf), { text: 'a  b', passages: [] });
    assert.deepEqual(readLine({ v: 'a', t: 'A', links: [{ to: 'Key', by: 'A', was: 'x' }] }, entryOf), { text: 'a', passages: [] });
});

test('a line of the format 1 is the same string and no work, whatever it holds', () => {
    const line = { v: 'Hello [!g*0] [!note]', t: 'H' };
    assert.deepEqual(readLine(line, entryOf, { fileFormat: 1 }), { text: 'Hello [!g*0] [!note]', passages: [] });
    assert.deepEqual(readLine('old bare string', entryOf, { fileFormat: 1 }), { text: 'old bare string', passages: [] });
    assert.deepEqual(readLine(line, entryOf, { fileFormat: 2 }), { text: 'Hello  [!note]', passages: [] });
    assert.deepEqual(readLine({ v: null, t: 'H' }, entryOf), { text: '', passages: [] });
});

test('a line of the format 2 with no marker is the same string', () => {
    assert.deepEqual(readLine({ v: 'Jouer', t: 'A', term: true }, entryOf), { text: 'Jouer', passages: [] });
});

test('positions are UTF-16 units, so astral text before a passage is counted as two', () => {
    const line = { v: '😀 [!g*0]', t: 'A', links: [{ to: 'Key', by: 'A', was: 'Touche' }] };
    const { text, passages } = readLine(line, entryOf);

    assert.equal(passages[0].start, 3);
    assert.equal(text.slice(passages[0].start, passages[0].start + passages[0].length), 'Touche');
});

test('a case word this reader does not know shows the text as written, and says so', () => {
    const line = { v: '[!g*0]', t: 'A', links: [{ to: 'Key', case: 'title', by: 'A', was: 'Touche' }] };
    const { text, passages } = readLine(line, entryOf, { casing });

    assert.equal(text, 'Touche');
    assert.equal(passages[0].caseNotApplied, true);
});

test('the case comes from the socle table, so a digraph takes its titlecase, whatever the language of the page', () => {
    const entry = { Digraph: { v: 'ǆemal', t: 'V' } };
    const line = { v: '[!g*0]', t: 'A', links: [{ to: 'Digraph', case: 'upper-first', by: 'A', was: 'ǅemal' }] };
    const { text, passages } = readLine(line, (key) => entry[key], { casing });

    assert.equal(text, 'ǅemal');
    assert.equal(passages[0].needsReview, false);
});

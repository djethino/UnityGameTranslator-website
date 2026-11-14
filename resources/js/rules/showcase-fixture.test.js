/**
 * The file made to LOOK at the editors (tests/Fixtures/format-two/showcase.json) shows what it
 * promises: the two sentences to read again and no others, a case asked, a link carrying its own
 * words, the refusals, and a term cited by many lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLine } from './line-view.js';
import { makeCasing } from './casing.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const load = (name) => JSON.parse(fs.readFileSync(path.join(here, '..', '..', '..', 'tests', 'Fixtures', 'format-two', name), 'utf8'));
const casing = makeCasing(JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'first-letter.json'), 'utf8')));

const file = load('showcase.json');
const lineKeys = Object.keys(file).filter((key) => !key.startsWith('_'));
const read = (key) => readLine(file[key], (k) => file[k], { fileFormat: 2, casing });

test('exactly two sentences are to be read again', () => {
    const toRead = lineKeys.filter((key) => read(key).passages.some((p) => p.needsReview));
    assert.deepEqual(toRead.sort(), ['Star Coin sale!', 'The Guardian sleeps.']);
});

test('every sentence reads in clear: no marker is left, every passage lies inside the text', () => {
    for (const key of lineKeys) {
        const shown = read(key);
        assert.ok(!/\[!g\*\d+\]/.test(shown.text), key);
        for (const p of shown.passages) assert.ok(p.start >= 0 && p.start + p.length <= shown.text.length, key);
    }
});

test('the case asked is applied, and a sentence may carry the words it wrote itself', () => {
    assert.equal(read('Star Coins are shown here.').text, "Pièces d'étoile sont affichées ici.");
    assert.equal(read('Rare Star Coins glow.').text, "Les pièces d'étoile rares brillent.");
    assert.equal(read('One Star Coin buys bread, two Star Coins buy wine, three Star Coins buy a boat.').passages.length, 3);
    assert.equal(read('Chest [!v*0] holds a Star Coin.').text, "Le coffre [!v*0] contient une pièce d'étoile.", 'a number marker stays a marker, the term is read');
    assert.equal(read('Use the Key at the Portal.').passages.length, 2);
});

test('a term is cited by many lines, and the refused terms are listed', () => {
    const cites = lineKeys.filter((key) => (file[key].links ?? []).some((l) => l.to === 'Star Coin'));
    assert.ok(cites.length >= 40, String(cites.length));
    // a real file: no key holds a number written out where the mod would have lifted it into a marker
    const bare = lineKeys.filter((key) => /[0-9]/.test(key.replace(/\[![A-Za-z]+\*[0-9]+\]/g, '')));
    assert.deepEqual(bare, []);
    const sentences = lineKeys.filter((key) => (file[key].links ?? []).some((l) => l.to === 'Star Coin')).map((key) => key.replace(/\[![A-Za-z]+\*[0-9]+\]/g, ''));
    assert.equal(new Set(sentences).size, sentences.length, 'no series of the same sentence');
    assert.ok(file['The key is stuck.'].unlinked.length === 1 && file['Where is the portal?'].unlinked.length === 2);
});

test('the contribution holds the same words behind other terms', () => {
    const branch = load('showcase-branch.json');
    const same = lineKeys.filter((key) => branch[key] && branch[key].v === file[key].v
        && JSON.stringify(branch[key].links ?? null) !== JSON.stringify(file[key].links ?? null));
    assert.deepEqual(same.sort(), ['Not enough Star Coins!', 'Take the Key.']);
    assert.notDeepEqual(branch.Portal.forms, file.Portal.forms);
});

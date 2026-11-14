/** The fold of names, held to the socle's own cases (corpus/rules/names.json) over the socle's table. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeNamesFold } from './names-fold.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = path.join(here, '..', '..', 'corpus');
const { fold, foldCodePoint } = makeNamesFold(JSON.parse(fs.readFileSync(path.join(corpus, 'data', 'simple-capital.json'), 'utf8')));
const names = JSON.parse(fs.readFileSync(path.join(corpus, 'rules', 'names.json'), 'utf8'));

for (const c of names.cases.filter((x) => x.op === 'fold' || x.op === 'fold_code_point')) {
    test(c.id, () => {
        const actual = c.op === 'fold' ? fold(c.in.text) : foldCodePoint(c.in.code_point);
        assert.equal(actual, c.out, c.why);
    });
}

test('the answer is the table\'s, not the engine\'s: a letter the table lacks is not folded, though this engine knows it', () => {
    const table = JSON.parse(fs.readFileSync(path.join(corpus, 'data', 'simple-capital.json'), 'utf8'));
    const garay = '\u{10D70}';
    // The engine running these tests knows this letter (Unicode 16) and would answer without the table
    assert.equal(garay.toUpperCase(), '\u{10D50}', 'the premise: this engine knows it');
    assert.equal(makeNamesFold(table).fold(garay), '\u{10D50}', 'with the table: its capital');

    const without = structuredClone(table);
    delete without.capital['10D70'];
    assert.equal(makeNamesFold(without).fold(garay), garay, 'without its entry the letter stays itself: the engine is not asked');
});

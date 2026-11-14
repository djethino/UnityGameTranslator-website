/**
 * The bench of the decorations of the socle (resources/corpus/data/decorations-bench.json): invented sources of the
 * form of a real game's texts — emphasis stars, hash signs, tags with attributes, placeholders, symbols round a name —
 * and the places a naive reference finds under « word edges by UAX 29 » and « a tag is not text », as a SHA-256 over
 * their canonical text, to the UTF-16 position. A port that glues a sign to a letter, or reads the words of a tag,
 * feels it here. The time is told.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { makeCasing } from './casing.js';
import { makeWordGlue } from './word-glue.js';
import { buildIndex, cites } from './cites.js';
import { tagEnd, tagSpans } from './markup.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const data = (name) => JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', name), 'utf8'));

test('the bench answers every place of the decorated sources, to the position', () => {
    const bench = data('decorations-bench.json');
    const casing = makeCasing(data('first-letter.json'));
    const glue = makeWordGlue(data('word-glue.json'));
    const index = buildIndex(bench.terms, casing);

    const started = performance.now();
    let places = 0;
    const lines = [];
    bench.sources.forEach((source, i) => {
        for (const place of cites(index, source, null, glue)) {
            lines.push(`${i}\t${place.term}\t${place.start}\t${place.end}\n`);
            places++;
        }
    });
    const elapsed = performance.now() - started;
    console.log(`# decorations bench: ${bench.terms.length} terms, ${bench.sources.length} sources in ${elapsed.toFixed(1)} ms, ${places} places`);

    assert.equal(places, bench.places);
    assert.equal(crypto.createHash('sha256').update(lines.join(''), 'utf8').digest('hex'), bench.result_sha256);
    assert.ok(elapsed < 10_000, `${elapsed.toFixed(0)} ms for the sources`);
});

test('what is a tag: the grammar of Markup.TagEnd', () => {
    assert.equal(tagEnd('<b>x', 0), 2);
    assert.equal(tagEnd('Light<12', 5), -1, 'nothing closes it');
    assert.equal(tagEnd('<>', 0), -1, 'nothing inside');
    assert.equal(tagEnd('a < b and c > d', 2), 12, 'a limit the socle wants: « < b and c > » reads as a tag, what it hides stays hidden');
    assert.equal(tagEnd('a < b < c > d', 2), -1, 'a second « < » comes first');
    assert.equal(tagEnd('<a\nb>', 0), -1, 'a line break comes first');
    assert.equal(tagEnd('x', 0), -1);
    assert.deepEqual(tagSpans('<b>Coin</b>'), [[0, 3], [7, 11]]);
    assert.deepEqual(tagSpans('Light<12 then <i>x</i>'), [[14, 17], [18, 22]], 'an unclosed « < » does not hide the tags after it');
    assert.deepEqual(tagSpans('no tag here'), []);
});

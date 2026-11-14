/**
 * The bench of the socle (resources/corpus/data/cites-bench.json): 1 620 terms, 6 000 sources, the expected
 * answer as a SHA-256 over its canonical text. A port that tests every sentence against every term feels it
 * here; this one builds its index once and reads each source left to right. The time is measured and told.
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

const here = path.dirname(fileURLToPath(import.meta.url));
const data = (name) => JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', name), 'utf8'));

test('the bench answers every place, to the position, in a time that does not depend on the number of terms', () => {
    const bench = data('cites-bench.json');
    const casing = makeCasing(data('first-letter.json'));
    const glue = makeWordGlue(data('word-glue.json'));

    const started = performance.now();
    const index = buildIndex(bench.terms, casing);
    const indexed = performance.now();

    let places = 0;
    const lines = [];
    bench.sources.forEach((source, i) => {
        for (const place of cites(index, source, null, glue)) {
            lines.push(`${i}\t${place.term}\t${place.start}\t${place.end}\n`);
            places++;
        }
    });
    const answered = performance.now();

    console.log(`# cites bench: index of ${bench.terms.length} terms in ${(indexed - started).toFixed(1)} ms, `
        + `${bench.sources.length} sources in ${(answered - indexed).toFixed(1)} ms, ${places} places`);

    assert.equal(places, bench.places);
    assert.equal(crypto.createHash('sha256').update(lines.join(''), 'utf8').digest('hex'), bench.result_sha256);
    // A port that reads every term for every sentence takes minutes here; a limit is a machine's, this one only refuses that
    assert.ok(answered - indexed < 10_000, `${(answered - indexed).toFixed(0)} ms for the sources`);
});

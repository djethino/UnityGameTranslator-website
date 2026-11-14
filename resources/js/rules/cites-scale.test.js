/**
 * The size the user will meet: 100 000 lines and 5 000 terms. The index is built ONCE (when the set of keys
 * changes), a source is read in the time of its own length, and the rendering asks for a screenful at a time.
 * Times are measured and told; the bounds only refuse the quadratic port.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCasing } from './casing.js';
import { makeWordGlue } from './word-glue.js';
import { buildIndex, cites } from './cites.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const data = (name) => JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', name), 'utf8'));

test('5 000 terms indexed once, 100 000 sources read: the cost is the length of the texts', () => {
    const bench = data('cites-bench.json');
    const casing = makeCasing(data('first-letter.json'));
    const glue = makeWordGlue(data('word-glue.json'));

    // 5 000 terms: the bench's own, then made-up ones around them (never the same key twice)
    const terms = [...bench.terms];
    for (let i = 0; terms.length < 5000; i++) terms.push(`${bench.terms[i % bench.terms.length]} ${i}x`);

    // 100 000 sources: the bench's, again and again, each with something of its own in front
    const sources = [];
    for (let i = 0; sources.length < 100000; i++) sources.push(`${i}: ${bench.sources[i % bench.sources.length]}`);

    let started = performance.now();
    const index = buildIndex(terms, casing);
    const indexed = performance.now() - started;

    started = performance.now();
    let places = 0;
    for (const source of sources) places += cites(index, source, null, glue).length;
    const all = performance.now() - started;

    // What the screen asks for: a screenful (200 rows) at a time
    started = performance.now();
    for (let i = 0; i < 200; i++) cites(index, sources[i * 400], null, glue);
    const screen = performance.now() - started;

    console.log(`# cites at scale: index of ${terms.length} terms in ${indexed.toFixed(1)} ms; `
        + `${sources.length} sources in ${all.toFixed(0)} ms (${places} places); one screenful of 200 in ${screen.toFixed(1)} ms`);

    assert.ok(places > 0);
    assert.ok(indexed < 2000, `${indexed} ms to index`);
    assert.ok(all < 30000, `${all} ms for the whole file`);
});

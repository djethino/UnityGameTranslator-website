/** The fold of names, held to the socle's own cases (corpus/rules/names.json): what the editor shares with the mod and the Manager. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fold, foldCodePoint } from './names-fold.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const names = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'rules', 'names.json'), 'utf8'));

for (const c of names.cases.filter((x) => x.op === 'fold' || x.op === 'fold_code_point')) {
    test(c.id, () => {
        const actual = c.op === 'fold' ? fold(c.in.text) : foldCodePoint(c.in.code_point);
        assert.equal(actual, c.out, c.why);
    });
}

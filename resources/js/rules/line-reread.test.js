/**
 * An edit window that comes back is read again against the file as it is now: the term applied above it shows
 * its new words, what the person typed stays, and a conversation that waits for her is left alone.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as lineEditing from './line-edit.js';
import { reread } from './line-reread.js';

const term = (v) => ({ v, t: 'V', term: true, forms: { f1: v + 's' } });
const sentence = { v: 'Une [!g*0] brille.', t: 'A', links: [{ to: 'Star Coin', by: 'A', was: 'Pièce' }] };
const fileWith = (word) => (key) => ({ 'Star Coin': term(word), Found: sentence }[key]);
const open = (word, current = null) => lineEditing.openEdit({ key: 'Found', line: sentence, current, fileFormat: 2, entryOf: fileWith(word) });

test('the words of a term applied above the window are read again; nothing typed, so saving still writes nothing', () => {
    const edit = open('Pièce');
    assert.equal(edit.state.text, 'Une Pièce brille.');

    const back = reread(edit, fileWith('Gemme'));
    assert.equal(back.state.text, 'Une Gemme brille.', 'the field and the preview say the new word');
    assert.equal(back.question, null);
    assert.equal(lineEditing.finish(back, fileWith('Gemme')).kind, 'nothing', 'a reading is not an edit');
});

test('what the person typed stays, and the passage still follows the term', () => {
    const typed = lineEditing.type(open('Pièce'), 'Ce soir, Une Pièce brille.');
    assert.equal(typed.state.passages.length, 1);

    const back = reread(typed, fileWith('Gemme'));
    assert.equal(back.state.text, 'Ce soir, Une Gemme brille.');
    assert.equal(back.state.links[0].to, 'Star Coin');
    assert.equal(lineEditing.finish(back, fileWith('Gemme')).kind, 'write', 'the typed sentence is still hers to save');
});

test('a passage being reworded, a question waiting, or a format 1 file: the window is left as it is', () => {
    const reworded = lineEditing.type(open('Pièce'), 'Une Joyau brille.');
    assert.strictEqual(reread(reworded, fileWith('Gemme')), reworded, 'the words of the passage are being changed by her');

    const asked = { ...open('Pièce'), question: { text: 'x', entry: 'Star Coin' } };
    assert.strictEqual(reread(asked, fileWith('Gemme')), asked);

    assert.equal(reread(null, fileWith('Gemme')), null);
});

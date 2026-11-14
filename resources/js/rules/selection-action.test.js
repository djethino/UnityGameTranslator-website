import test from 'node:test';
import assert from 'node:assert/strict';
import { actionFor } from './selection-action.js';

const file = {
    'Star Coin': { v: "Pièce d'étoile", t: 'V', term: true },
    Play: { v: 'Jouer', t: 'A' },
    'Found [!g*0]': { v: 'x', t: 'A' },
    'Not enough Star Coins!': { v: 'Pas assez de [!g*0] !', t: 'A', links: [{ to: 'Star Coin', by: 'A', was: 'x' }] },
};
const lineOf = (key) => file[key];

test('words that are a term open that term; words of a plain text become one; new words make one', () => {
    assert.deepEqual(actionFor('Star Coin', lineOf, 2), { action: 'open-term', key: 'Star Coin' });
    assert.deepEqual(actionFor('  Play ', lineOf, 2), { action: 'new-term', key: 'Play', existing: file.Play });
    assert.deepEqual(actionFor('Star Gate', lineOf, 2), { action: 'new-term', key: 'Star Gate' });
});

test('nothing is offered where it would end in a refusal', () => {
    assert.equal(actionFor('Star Coin', lineOf, 1), null, 'a file of the format 1');
    assert.equal(actionFor('   ', lineOf, 2), null);
    assert.equal(actionFor('_uuid', lineOf, 2), null);
    assert.equal(actionFor('[!L*quality] coin', lineOf, 2), null);
    assert.equal(actionFor('Gate [!g*0]', lineOf, 2), null);
    assert.equal(actionFor('Not enough Star Coins!', lineOf, 2), null, 'a text that cites terms cannot be one');
});

test('the words are taken whole: a plural is not looked up as its singular', () => {
    assert.deepEqual(actionFor('Star Coins', lineOf, 2), { action: 'new-term', key: 'Star Coins' });
});

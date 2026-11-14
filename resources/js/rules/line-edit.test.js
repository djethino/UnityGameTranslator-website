/**
 * The edit conversation, end to end and with no DOM: open a sentence → type → answer → the lines to
 * write. The rules under it are held by the socle's corpus (placeholders.test.js); what is held HERE is
 * the glue the three screens share: the state kept between two gestures, and the shape of what goes out.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCasing } from './casing.js';
import { makeNamesFold } from './names-fold.js';
import {
    openEdit, textOf, type, preview, unlinkPassage, linkSelection, markRead, termChoices, finish, answer, waiting,
} from './line-edit.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const casing = makeCasing(JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'first-letter.json'), 'utf8')));

const folding = makeNamesFold(JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'simple-capital.json'), 'utf8')));

const file = () => ({
    'Star Coin': { v: "Pièce d'étoile", t: 'V', i: 1, term: true, forms: { f1: "pièces d'étoile", f2: "de la pièce d'étoile" } },
    Key: { v: 'Touche', t: 'V', term: true },
    'Not enough Star Coins!': {
        v: 'Pas assez de [!g*0] !', t: 'A', i: 3,
        links: [{ to: 'Star Coin', form: 'f1', by: 'A', was: "pièces d'étoile" }],
    },
    Play: { v: 'Jouer', t: 'A' },
});
const entryOf = (f) => (key) => f[key];
const SENTENCE = 'Not enough Star Coins!';

function open(f = file(), key = SENTENCE) {
    return openEdit({ key, line: f[key], fileFormat: 2, entryOf: entryOf(f), casing });
}

test('a file of the format 1 is a plain text: a marker in it is the game\'s, and what is written is the text with the tag a person gives', () => {
    const edit = openEdit({ key: 'k', line: { v: 'Pas assez de [!g*0] !', t: 'A' }, fileFormat: 1, entryOf: () => undefined, casing });

    assert.equal(textOf(edit), 'Pas assez de [!g*0] !');
    assert.equal(preview(edit, () => undefined, casing).passages.length, 0);
    const done = finish(type(edit, 'Pas assez de [!g*0] ?'), () => undefined, casing);
    assert.equal(done.kind, 'write');
    assert.deepEqual(done.lines.map((l) => [l.key, l.value, l.tag, l.fields]), [['k', 'Pas assez de [!g*0] ?', 'H', {}]]);
});

test('a sentence opens in clear, its term a passage, and nothing is asked', () => {
    const f = file();
    const edit = open(f);

    assert.equal(textOf(edit), "Pas assez de pièces d'étoile !");
    const shown = preview(edit, entryOf(f), casing);
    assert.equal(shown.passages.length, 1);
    assert.equal(shown.text.slice(shown.passages[0].start, shown.passages[0].start + shown.passages[0].length), "pièces d'étoile");
    assert.equal(shown.passages[0].term, 'Star Coin');
    assert.equal(shown.pending, false);
    assert.deepEqual(shown.lost, []);
    assert.deepEqual(finish(edit, entryOf(f), casing), { kind: 'nothing' }, 'saving with nothing changed writes nothing');
});

test('typing elsewhere moves the passage and writes the sentence with its marker back, links confirmed by the person', () => {
    const f = file();
    let edit = open(f);
    edit = type(edit, "Désolé : pas assez de pièces d'étoile !");

    const done = finish(edit, entryOf(f), casing);

    assert.equal(done.kind, 'write');
    assert.equal(done.lines.length, 1);
    assert.equal(done.lines[0].key, SENTENCE);
    assert.equal(done.lines[0].value, 'Désolé : pas assez de [!g*0] !');
    assert.equal(done.lines[0].tag, 'H', 'a person\'s rewording is H, and the page does not decide it again');
    assert.deepEqual(done.lines[0].fields.links, [{ to: 'Star Coin', form: 'f1', by: 'H', was: "pièces d'étoile" }]);
    assert.equal('unlinked' in done.lines[0].fields, false);
});

test('typing a letter at a time, then undoing, leaves the line as it was', () => {
    const f = file();
    let edit = open(f);
    const original = textOf(edit);

    for (const text of ["Pas assez de pièces d'étoile !!", "Pas assez de pièces d'étoile !", "Xas assez de pièces d'étoile !", original]) {
        edit = type(edit, text);
    }

    assert.deepEqual(finish(edit, entryOf(f), casing), { kind: 'nothing' });
});

test('words changed inside a term wait for a question, and one answer settles all the passages of that term', () => {
    const f = file();
    let edit = open(f);
    edit = type(edit, "Pas assez de pièces rares d'étoile !");

    assert.equal(preview(edit, entryOf(f), casing).pending, true);
    assert.equal(waiting(edit, entryOf(f), casing).text, "pièces rares d'étoile");

    const asked = finish(edit, entryOf(f), casing);
    assert.equal(asked.kind, 'question');
    assert.deepEqual(asked.question, { entry: 'Star Coin', text: "pièces rares d'étoile", passages: [0] });

    edit = answer(asked.edit, 'AllTexts', entryOf(f), casing);
    const done = finish(edit, entryOf(f), casing);

    assert.equal(done.kind, 'write');
    // The sentence, then the term that gained a written form — in the same hand-over
    assert.deepEqual(done.lines.map((l) => l.key), [SENTENCE, 'Star Coin']);
    assert.equal(done.lines[0].value, 'Pas assez de [!g*0] !');
    assert.equal(done.lines[0].fields.links[0].form, 'f3', 'the next form number, never one already given');
    assert.deepEqual(done.lines[1].fields.forms, { f1: "pièces d'étoile", f2: "de la pièce d'étoile", f3: "pièces rares d'étoile" });
    assert.equal(done.lines[1].tag, 'V', "the term's tag does not move");
    assert.equal(done.lines[1].fields.term, true, 'and what the term already held goes with it');
    assert.equal(done.lines[1].value, "Pièce d'étoile");
});

test('« Only this text » gives the link its own writing and does not touch the term', () => {
    const f = file();
    let edit = open(f);
    edit = type(edit, "Pas assez de pièces rares d'étoile !");
    edit = answer(finish(edit, entryOf(f), casing).edit, 'OnlyThisText', entryOf(f), casing);

    const done = finish(edit, entryOf(f), casing);

    assert.deepEqual(done.lines.map((l) => l.key), [SENTENCE]);
    assert.equal(done.lines[0].fields.links[0].own, "pièces rares d'étoile");
});

test('typing a link marker into the text is refused, in words the page writes from a code', () => {
    const f = file();
    let edit = open(f);
    edit = type(edit, "Pas assez de [!g*0] pièces d'étoile !");

    assert.deepEqual(finish(edit, entryOf(f), casing), { kind: 'problem', code: 'text-has-link-marker' });
});

test('erasing a term loses the link and says why; pasting its words back brings it back', () => {
    const f = file();
    let edit = open(f);
    edit = type(edit, 'Pas assez de  !');

    let shown = preview(edit, entryOf(f), casing);
    assert.equal(shown.passages.length, 0);
    assert.deepEqual(shown.lost, [{ words: "pièces d'étoile", reason: 'Deleted' }]);

    edit = type(edit, "Pas assez de pièces d'étoile !");
    shown = preview(edit, entryOf(f), casing);
    assert.equal(shown.passages.length, 1, 'the link is known, so it is restored by the words coming back');
    assert.deepEqual(shown.lost, []);
});

test('a change that covers the term AND the words around it drops the link, with its reason', () => {
    const f = file();
    let edit = open(f);
    edit = type(edit, 'Il manque des sous !');

    assert.deepEqual(preview(edit, entryOf(f), casing).lost, [{ words: "pièces d'étoile", reason: 'Straddled' }]);
    const done = finish(edit, entryOf(f), casing);
    assert.equal(done.lines[0].value, 'Il manque des sous !');
    assert.equal('links' in done.lines[0].fields, false, 'no link is written for a text that no longer holds one');
});

test('Unlink keeps the words, drops the link and keeps the term away; the line says so', () => {
    const f = file();
    const edit = open(f);

    const { edit: next, problem } = unlinkPassage(edit, 0, entryOf(f), casing);
    assert.equal(problem, null);

    const done = finish(next, entryOf(f), casing);
    assert.equal(done.lines[0].value, "Pas assez de pièces d'étoile !");
    assert.deepEqual(done.lines[0].fields.unlinked, [{ to: 'Star Coin' }]);
    assert.equal('links' in done.lines[0].fields, false);
});

test('Link to term turns a selection that is a known writing into a passage, with no question', () => {
    const f = file();
    let edit = open(f, 'Play');
    edit = type(edit, 'Jouer à Touche');
    const start = 'Jouer à '.length;

    const { edit: linked, problem } = linkSelection(edit, start, 'Touche'.length, 'Key', null, entryOf(f), casing);
    assert.equal(problem, null);
    assert.equal(waiting(linked, entryOf(f), casing), null);

    const done = finish(linked, entryOf(f), casing);
    assert.equal(done.lines[0].value, 'Jouer à [!g*0]');
    assert.deepEqual(done.lines[0].fields.links, [{ to: 'Key', by: 'H', was: 'Touche' }]);
});

test('Link to term refuses a selection that touches a passage, and says it before anything changes', () => {
    const f = file();
    const edit = open(f);

    const { edit: same, problem } = linkSelection(edit, 15, 5, 'Key', null, entryOf(f), casing);

    assert.equal(problem, 'already-a-term');
    assert.equal(same, edit);
});

test('Mark as read confirms what the links read today and writes nothing else', () => {
    const f = file();
    f['Star Coin'].forms.f1 = 'pièces stellaires'; // the term moved under the sentence
    const edit = open(f);

    assert.equal(preview(edit, entryOf(f), casing).passages[0].needsReview, true);
    const { edit: read, problem } = markRead(edit, entryOf(f), casing);
    assert.equal(problem, null);

    const done = finish(read, entryOf(f), casing);
    assert.equal(done.kind, 'write');
    assert.equal(done.lines[0].value, 'Pas assez de [!g*0] !', 'the words are the same');
    assert.equal(done.lines[0].fields.links[0].was, 'pièces stellaires');
    assert.equal(done.lines[0].fields.links[0].by, 'A', 'the link stays the machine\'s: marking read confirms the words only');
});

test('the line carries over what it held besides its links: term mark, forms, class', () => {
    const f = file();
    f[SENTENCE].class = { t0123456789ab: 'c0' };
    f[SENTENCE].oracle = 'line';
    let edit = open(f);
    edit = type(edit, "Oups : pas assez de pièces d'étoile !");

    const done = finish(edit, entryOf(f), casing);

    assert.equal(done.kind, 'write');
    assert.deepEqual(done.lines[0].fields.class, { t0123456789ab: 'c0' });
    assert.equal(done.lines[0].fields.oracle, 'line');
    assert.equal('i' in done.lines[0].fields, false, 'the order index is not a field the edit writes');
});

test('a line the file would refuse is said BEFORE the click: a term that cites another, a slot of a list the file lacks', () => {
    const f = file();
    f[SENTENCE].term = true;
    const asTerm = finish(type(open(f), "Oups : pas assez de pièces d'étoile !"), entryOf(f), casing);
    assert.deepEqual(asTerm, { kind: 'refused', code: 'entry-has-link-marker' });

    const plain = { Play: { v: 'Jouer', t: 'A' } };
    const slot = finish(type(openEdit({ key: '[!L*names] says hi', line: { v: 'x', t: 'A' }, fileFormat: 2, entryOf: (k) => plain[k], casing }), '[!L*names] dit coucou'), (k) => plain[k], casing, (name) => name === 'names');
    assert.equal(slot.kind, 'write', 'the list the file holds');
    const lacking = finish(type(openEdit({ key: '[!L*names] says hi', line: { v: 'x', t: 'A' }, fileFormat: 2, entryOf: (k) => plain[k], casing }), '[!L*names] dit coucou'), (k) => plain[k], casing);
    assert.deepEqual(lacking, { kind: 'refused', code: 'slot-list-missing' });
});

test('a sentence with no link in a file of the format 2 is plain text, and a link can still be added to it', () => {
    const f = file();
    let edit = open(f, 'Play');

    assert.equal(preview(edit, entryOf(f), casing).passages.length, 0);
    edit = type(edit, 'Jouer !');
    const done = finish(edit, entryOf(f), casing);
    assert.deepEqual(done.lines.map((l) => [l.key, l.value]), [['Play', 'Jouer !']]);
    assert.deepEqual(done.lines[0].fields, {});
});

test('the terms to link to are the lines marked term, found by their key or their words', () => {
    const f = file();

    assert.deepEqual(termChoices(f, '', folding).items.map((t) => t.key), ['Key', 'Star Coin']);
    assert.deepEqual(termChoices(f, 'pièce', folding).items.map((t) => t.key), ['Star Coin']);
    assert.deepEqual(termChoices(f, 'TOUCHE', folding).items.map((t) => t.key), ['Key'], 'by the term\'s own words, whatever the case');
    assert.deepEqual(termChoices(f, 'zzz', folding), { items: [], total: 0 });

    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`t${String(i).padStart(2, '0')}`, { v: `mot ${i}`, t: 'V', term: true }]));
    const cut = termChoices(many, '', folding, 50);
    assert.equal(cut.items.length, 50);
    assert.equal(cut.total, 80, 'the list says it is cut: the count is the whole');
});

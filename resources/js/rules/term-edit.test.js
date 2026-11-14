/**
 * The term window's controller: what it says before Apply, what Apply writes, and what it refuses.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as termEdit from './term-edit.js';
import { readLine } from './line-view.js';
import { makeCasing } from './casing.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const showcase = JSON.parse(fs.readFileSync(path.join(here, '..', '..', '..', 'tests', 'Fixtures', 'format-two', 'showcase.json'), 'utf8'));

const lineKeys = (file) => Object.keys(file).filter((key) => !key.startsWith('_'));
const fresh = () => structuredClone(showcase);
const lists = {};
const table = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'first-letter.json'), 'utf8'));
const caseTable = makeCasing(table);

/** What a reader sees of every sentence citing the term: its clear text and whether it is to be read again. */
function observe(file, key) {
    const entryOf = (k) => file[k];
    return Object.fromEntries(lineKeys(file)
        .filter((k) => (file[k].links ?? []).some((l) => l.to === key))
        .map((k) => {
            const read = readLine(file[k], entryOf, { fileFormat: 2, casing: caseTable });
            return [k, { text: read.text, review: read.passages.some((p) => p.needsReview) }];
        }));
}

test('a file of the format 1 has no term window; a line that is gone has none either', () => {
    assert.equal(termEdit.open('Star Coin', fresh()['Star Coin'], 1), null);
    assert.equal(termEdit.open('Gone', undefined, 2), null);
    assert.notEqual(termEdit.open('Star Coin', fresh()['Star Coin'], 2), null);
});

test('nothing changed: Apply has no number and writes nothing', () => {
    const file = fresh();
    const state = termEdit.open('Guardian', file.Guardian, 2);

    assert.equal(termEdit.count(state), 0);
    assert.equal(termEdit.write(state, file.Guardian), null);
});

test('the number is what changed in the window: the word, each form edited, added or removed', () => {
    const file = fresh();
    let state = termEdit.open('Star Coin', file['Star Coin'], 2);

    state = termEdit.setWord(state, 'Pièce stellaire');
    assert.equal(termEdit.count(state), 1);
    state = termEdit.setForm(state, 'f1', 'pièces stellaires');
    state = termEdit.addForm(state);
    state = termEdit.setForm(state, 'f4', 'des pièces stellaires');
    state = termEdit.removeForm(state, 'f3');

    assert.deepEqual(termEdit.changes(state).map((c) => c.kind), ['word', 'form-text', 'form-added', 'form-removed']);
    assert.equal(termEdit.count(state), 4);

    // typing the old word back is no change
    assert.equal(termEdit.count(termEdit.setWord(termEdit.open('Guardian', file.Guardian, 2), 'Gardienne')), 0);
});

test('a new form takes the next free number, even above one just removed', () => {
    const file = fresh();
    let state = termEdit.open('Star Coin', file['Star Coin'], 2);
    state = termEdit.removeForm(state, 'f3');
    assert.equal(termEdit.addForm(state).forms.at(-1).id, 'f4', 'f3 is not handed out again while the window remembers it');
});

const small = () => ({
    Coin: { v: "Pièce d'étoile", t: 'V', term: true, forms: { f1: "pièces d'étoile", f2: "de la pièce d'étoile" } },
    S1: { v: 'Une [!g*0] brille.', t: 'A', links: [{ to: 'Coin', by: 'A', was: "Pièce d'étoile" }] },
    S2: { v: 'Des [!g*0] brillent.', t: 'A', links: [{ to: 'Coin', form: 'f1', by: 'A', was: "pièces d'étoile" }] },
    S3: { v: 'Le prix [!g*0].', t: 'A', links: [{ to: 'Coin', form: 'f2', by: 'A', was: "de la pièce d'étoile" }] },
    S4: { v: 'Des [!g*0].', t: 'H', links: [{ to: 'Coin', by: 'H', was: 'pièces rares', own: 'pièces rares' }] },
    S5: { v: 'Cette [!g*0] est à moi.', t: 'H', links: [{ to: 'Coin', by: 'H', was: "Pièce d'étoile" }] },
    S6: { v: 'Rien ici.', t: 'A' },
});

test('the impact said before is the impact seen after, for a word and for a form', () => {
    for (const [change, texts, review] of [
        [(state) => termEdit.setWord(state, 'Pièce stellaire'), 2, 2], // S1 and S5 follow the word; S2, S3 name a form; S4 keeps its own writing
        [(state) => termEdit.setForm(state, 'f1', 'pièces stellaires'), 1, 1],
        [(state) => termEdit.removeForm(termEdit.setForm(state, 'f1', "pièces d'étoile"), 'f2'), 1, 1], // S3 falls back on the word
    ]) {
        const file = small();
        const before = observe(file, 'Coin');
        const state = change(termEdit.open('Coin', file.Coin, 2));
        const said = termEdit.effect(state, file.Coin, file, lists);

        const written = termEdit.write(state, file.Coin);
        file.Coin = { ...file.Coin, v: written.value, ...written.fields };
        const seen = observe(file, 'Coin');

        assert.equal(said.texts, Object.keys(seen).filter((k) => seen[k].text !== before[k].text).length);
        assert.equal(said.review, Object.keys(seen).filter((k) => seen[k].review).length);
        assert.equal(said.texts, texts);
        assert.equal(said.review, review);
    }
});

test('a text written by a person is read again, never rewritten: its words, its `was` and its text stay', () => {
    const file = small();
    const stored = structuredClone(file.S5);
    let state = termEdit.open('Coin', file.Coin, 2);
    state = termEdit.setWord(state, 'Pièce stellaire');
    const written = termEdit.write(state, file.Coin);

    assert.deepEqual(Object.keys(written.fields).sort(), ['forms', 'term'], 'only the term line is written');
    file.Coin = { ...file.Coin, v: written.value, ...written.fields };
    assert.deepEqual(file.S5, stored, 'the sentence is untouched');
    assert.equal(observe(file, 'Coin').S5.text, 'Cette Pièce stellaire est à moi.', 'and it follows the term');
    assert.equal(observe(file, 'Coin').S5.review, true, 'to be read again');
    assert.equal(observe(file, 'Coin').S4.text, 'Des pièces rares.', 'its own writing stays');
    assert.equal(observe(file, 'Coin').S4.review, false);
});

test('a form changed reaches only the sentences that name it; a sentence with its own writing never follows', () => {
    const file = fresh();
    const citing = lineKeys(file).filter((k) => (file[k].links ?? []).some((l) => l.to === 'Star Coin' && l.form === 'f1'));

    let state = termEdit.open('Star Coin', file['Star Coin'], 2);
    state = termEdit.setForm(state, 'f1', 'pièces stellaires');
    const said = termEdit.effect(state, file['Star Coin'], file, lists);

    const changing = said.uses.filter((u) => u.text_changes).map((u) => u.key);
    assert.deepEqual(changing.sort(), citing.filter((k) => !(file[k].links ?? []).every((l) => l.own)).sort());
    assert.ok(!changing.includes('Rare Star Coins glow.'), 'its link carries its own writing: it keeps it');
});

test('a form a sentence cites cannot be removed, and the window can say which sentences before the click', () => {
    const file = fresh();
    const state = termEdit.open('Star Coin', file['Star Coin'], 2);

    const cited = termEdit.blockers(state, 'f1', file);
    assert.ok(cited.sentences.includes('Not enough Star Coins!'));
    assert.equal(cited.template, false);

    // a form nobody names is free to go; one added in this very window too
    file.Orphan = { v: 'x', t: 'H' };
    let withNew = termEdit.addForm(state);
    assert.deepEqual(termEdit.blockers(withNew, 'f4', file), { sentences: [], template: false });
    const uncited = termEdit.open('Portal', { v: 'Portail', t: 'V', term: true, forms: { f1: 'portails', f9: 'rien' } }, 2);
    assert.deepEqual(termEdit.blockers(uncited, 'f9', file), { sentences: [], template: false });
});

test('a form the term itself uses for a template cannot be removed either', () => {
    const file = { Coin: { v: 'Pièce', t: 'V', term: true, forms: { f1: 'pièces' }, use: { t0123456789ab: 'f1' } } };
    const state = termEdit.open('Coin', file.Coin, 2);
    assert.equal(termEdit.blockers(state, 'f1', file).template, true);
});

test('what Apply writes is the term line alone, with its other fields kept and a word changed marked as a person\'s', () => {
    const file = fresh();
    let state = termEdit.open('Star Coin', file['Star Coin'], 2);
    state = termEdit.setWord(state, 'Pièce stellaire');
    const written = termEdit.write(state, file['Star Coin']);

    assert.equal(written.key, 'Star Coin');
    assert.equal(written.value, 'Pièce stellaire');
    assert.equal(written.tag, 'H');
    assert.equal(written.valueChanged, true);
    assert.equal(written.fields.term, true);
    assert.deepEqual(written.fields.forms, file['Star Coin'].forms, 'the forms are untouched when only the word moved');
    assert.ok(!('v' in written.fields) && !('t' in written.fields));

    // forms alone: the line's own tag stays, the word is the one it had
    let formsOnly = termEdit.open('Star Coin', file['Star Coin'], 2);
    formsOnly = termEdit.setForm(formsOnly, 'f2', 'de la pièce stellaire');
    const second = termEdit.write(formsOnly, file['Star Coin']);
    assert.equal(second.valueChanged, false);
    assert.equal(second.tag, 'V');
    assert.equal(second.value, file['Star Coin'].v);
});

test('Apply refuses an empty word and an empty form, and says which', () => {
    const file = fresh();
    let state = termEdit.open('Star Coin', file['Star Coin'], 2);

    assert.equal(termEdit.problem(termEdit.setWord(state, '  ')), 'empty-word');
    assert.equal(termEdit.problem(termEdit.addForm(state)), 'empty-form');
    assert.equal(termEdit.problem(state), null);
});

test('removing every form leaves a term line with no forms member', () => {
    const file = fresh();
    let state = termEdit.open('Portal', file.Portal, 2);
    for (const form of [...state.forms]) state = termEdit.removeForm(state, form.id);

    const written = termEdit.write(state, file.Portal);
    assert.ok(!('forms' in written.fields));
});

test('a new term: made from two selections; refused while the key is empty or not a text of the game', () => {
    const file = fresh();
    const lookup = (key) => file[key];

    assert.equal(termEdit.problem(termEdit.openNew('', 'Porte'), lookup), 'empty-key');
    assert.equal(termEdit.problem(termEdit.openNew('_uuid', 'x'), lookup), 'bad-key');
    assert.equal(termEdit.problem(termEdit.openNew('[!L*quality] coin', 'x'), lookup), 'bad-key');
    assert.equal(termEdit.problem(termEdit.openNew('Gate [!g*0]', 'x'), lookup), 'bad-key');
    assert.equal(termEdit.problem(termEdit.openNew('Star Gate', '  '), lookup), 'empty-word');
    assert.equal(termEdit.problem(termEdit.openNew('Star Gate', 'Porte'), lookup), null);
});

test('a key the file holds as an ordinary text BECOMES a term: its translation is the word proposed, nothing is made twice', () => {
    const file = fresh();
    const lookup = (key) => file[key];
    let state = termEdit.openNew('Play', 'Lancer', file.Play);

    assert.equal(state.becomes, true);
    assert.equal(state.word, 'Jouer', 'the translation that is already there, modifiable');
    assert.equal(termEdit.problem(state, lookup), null);
    assert.equal(termEdit.count(state), 1, 'one act: the line is marked');

    const marked = termEdit.write(state, file.Play);
    assert.equal(marked.valueChanged, false, 'the words are the ones it had: its tag stays');
    assert.equal(marked.tag, file.Play.t);
    assert.equal(marked.fields.term, true);
    assert.ok(!('forms' in marked.fields));

    state = termEdit.setWord(state, 'Lancer');
    assert.equal(termEdit.count(state), 2, 'and its word changed on the way');
    assert.equal(termEdit.write(state, file.Play).valueChanged, true);
});

test('a key that is already a term is refused here (that window is opened); a text that cites terms cannot become one', () => {
    const file = fresh();
    const lookup = (key) => file[key];

    assert.equal(termEdit.problem(termEdit.openNew('Star Coin', 'x', file['Star Coin']), lookup), 'key-is-term');
    assert.equal(termEdit.problem(termEdit.openNew('Not enough Star Coins!', 'x', file['Not enough Star Coins!']), lookup), 'cites');
});

test('typing another key looks the line up again, and keeps the word a person wrote', () => {
    const file = fresh();
    let state = termEdit.openNew('', 'Porte');
    assert.equal(state.word, 'Porte');

    state = termEdit.setKey(state, 'Play', file.Play);
    assert.equal(state.becomes, true);
    assert.equal(state.word, 'Jouer', 'the translation of the line replaces the selection while the person has not written the word');

    state = termEdit.setWord(state, 'Mon mot');
    state = termEdit.setKey(state, 'Quit', file.Quit);
    assert.equal(state.word, 'Mon mot');
});

test('a new term writes one term line, a person\'s, and says nothing will change elsewhere', () => {
    const file = fresh();
    let state = termEdit.openNew('  Star Gate ', " Porte d'étoile ");

    assert.equal(termEdit.count(state), 1);
    const effect = termEdit.effect(state, {}, file, lists);
    assert.deepEqual([effect.texts, effect.review], [0, 0]);

    state = termEdit.addForm(state);
    state = termEdit.setForm(state, 'f1', "portes d'étoile");
    const written = termEdit.write(state, {});

    assert.equal(written.key, 'Star Gate');
    assert.equal(written.value, "Porte d'étoile");
    assert.equal(written.tag, 'H');
    assert.equal(written.isNew, true);
    assert.deepEqual(written.fields, { term: true, forms: { f1: "portes d'étoile" } });
});

test('with the case table, the impact announced is the impact the screen sees, links that ask for a capital included', async () => {
    const casing = caseTable;
    const file = fresh();
    const seeReview = (f) => Object.values(observe(f, 'Star Coin')).filter((o) => o.review).length;

    let state = termEdit.open('Star Coin', file['Star Coin'], 2);
    const untouched = termEdit.effect(state, file['Star Coin'], file, lists, casing);
    assert.equal(untouched.texts, 0);
    assert.equal(untouched.review, seeReview(file), 'a term left as it is adds nothing: only the sentence already to be read again is counted, as the screen counts it');

    const before = observe(file, 'Star Coin');
    state = termEdit.setWord(state, 'Pièce stellaire');
    const said = termEdit.effect(state, file['Star Coin'], file, lists, casing);
    const written = termEdit.write(state, file['Star Coin']);
    const after = structuredClone(file);
    after['Star Coin'] = { ...after['Star Coin'], v: written.value, ...written.fields };
    const seen = observe(after, 'Star Coin');

    assert.equal(said.texts, Object.keys(seen).filter((k) => seen[k].text !== before[k].text).length);
    assert.equal(said.review, seeReview(after), 'the screen counts the same sentences to read again');
});

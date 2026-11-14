/**
 * The edit window of the shared core: the conversation held between the text field and the pure
 * controller (`line-edit.js`), without a browser — what is checked is what the core stages, asks and
 * refuses, not how the window looks (analyse/smart-suivi-site.md, « À voir au navigateur »).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCasing } from './casing.js';
import { makeNamesFold } from './names-fold.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const table = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'first-letter.json'), 'utf8'));

let casingRequests = 0;
globalThis.window = {
    location: { search: '' },
    history: { state: { ugtWork: 'testsitting' }, replaceState() {} },
    crypto: globalThis.crypto,
    UGT: {
        loadCasing: () => { casingRequests++; return Promise.resolve(makeCasing(table)); },
        loadNamesFold: () => Promise.resolve(makeNamesFold(JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'simple-capital.json'), 'utf8')))),
    },
};
globalThis.document = { getElementById: () => null, addEventListener() {}, removeEventListener() {}, querySelector: () => null, body: { classList: { add() {}, remove() {} } } };

const { editorCore } = await import('../components/translation-editor.js');

const linesOf = () => ({
    'Star Coin': { v: "Pièce d'étoile", t: 'V', i: 1, term: true, forms: { f1: "pièces d'étoile" } },
    'Not enough Star Coins!': { v: 'Pas assez de [!g*0] !', t: 'A', i: 2, links: [{ to: 'Star Coin', form: 'f1', by: 'A', was: "pièces d'étoile" }] },
    Play: { v: 'Jouer', t: 'A' },
    Key: { v: 'Touche', t: 'V', term: true },
});

function windowEditor(lines, { format = 2 } = {}) {
    const core = editorCore({ view: 'test', termLabels: {} });
    core.termDictionary = () => (key) => lines[key];
    core.termFormat = () => format;
    core.termFile = () => lines;
    core.writtenSide = () => 'file';
    core.writtenLine = (key) => (lines[key] === undefined ? null : [lines[key], 'file']);
    core._debouncedQuery = '';
    core.$nextTick = (callback) => callback();
    core.$watch = () => {};
    core.focusRow = () => {};
    core.isDeleted = () => false;
    return core;
}

const open = async (core, key) => {
    await core._askForTermCasing();
    core.editCell(key, core.getValue ? core.getValue(core.termFile()[key]) : core.termFile()[key].v);
    await Promise.resolve();
};

test('a sentence of a file of the format 2 opens in clear, and the rule follows each change of the field', async () => {
    const core = windowEditor(linesOf());
    await open(core, 'Not enough Star Coins!');

    assert.notEqual(core.lineEdit, null);
    assert.equal(core.editModalValue, "Pas assez de pièces d'étoile !");
    assert.equal(core.lineEditView.passages.length, 1);

    core.editModalValue = "Il manque : pas assez de pièces d'étoile !";
    core.onModalText(core.editModalValue);
    assert.equal(core.lineEditView.passages[0].start, "Il manque : pas assez de ".length);
});

test('a file of the format 1 opens nothing: the rule is never asked', async () => {
    const core = windowEditor({ k: { v: 'Hello [!g*0]', t: 'H' } }, { format: 1 });
    casingRequests = 0;
    core.editCell('k', 'Hello [!g*0]');
    await Promise.resolve();

    assert.equal(core.lineEdit, null);
    assert.equal(core.editModalValue, 'Hello [!g*0]');
    core.onModalText('Hello [!g*0] more');
    assert.equal(core.lineEdit, null);
    assert.equal(casingRequests, 0);
});

test('saving a reworded sentence stages its text and its whole set of fields; the row reads in clear', async () => {
    const core = windowEditor(linesOf());
    await open(core, 'Not enough Star Coins!');
    core.editModalValue = "Désolé : pas assez de pièces d'étoile !";
    core.onModalText(core.editModalValue);

    core.saveEditModal();

    assert.equal(core.editedValues['Not enough Star Coins!'], 'Désolé : pas assez de [!g*0] !');
    assert.equal(core.editedFields['Not enough Star Coins!'].links[0].to, 'Star Coin');
    assert.equal(core.editedText('Not enough Star Coins!'), "Désolé : pas assez de pièces d'étoile !");
    assert.ok(!core.editedHtml('Not enough Star Coins!').includes('[!g'));
});

test('a pending term form is what a sentence reads against before the save', async () => {
    const core = windowEditor(linesOf());
    await core._askForTermCasing();
    core.editedFields = {
        'Star Coin': { term: true, forms: { f1: "pièces d'étoile", f2: 'autre' } },
        'Not enough Star Coins!': { links: [{ to: 'Star Coin', form: 'f2', by: 'H', was: 'autre' }] },
    };
    core.editedValues = { 'Not enough Star Coins!': 'Pas assez de [!g*0] !' };
    core._rebuildTermOverlay();

    assert.equal(core.editedText('Not enough Star Coins!'), 'Pas assez de autre !');
});

test('Link to term: offered on a selection only, and the term is linked on save', async () => {
    const core = windowEditor(linesOf());
    await open(core, 'Play');
    core.editModalValue = 'Jouer Touche';
    core.onModalText(core.editModalValue);

    assert.equal(core.lineEditHasSelection, false);
    core.lineEditSelection = { start: 6, end: 12 };
    assert.equal(core.lineEditHasSelection, true);

    core.pickTerm('Key');
    assert.equal(core.lineEditView.passages[0].term, 'Key');
    core.saveEditModal();
    assert.equal(core.editedValues.Play, 'Jouer [!g*0]');
    assert.equal(core.editedFields.Play.links[0].to, 'Key');
});

test('changed words ask their question first; « All texts » stages the term as a tag change that changes nothing', async () => {
    const core = windowEditor(linesOf());
    await open(core, 'Not enough Star Coins!');
    core.editModalValue = "Pas assez de pièces rares d'étoile !";
    core.onModalText(core.editModalValue);

    core.saveEditModal();
    assert.equal(core.editModal.open, true, 'the window stays open on the question');
    assert.notEqual(core.lineEditQuestion, null);
    assert.deepEqual(core.editedValues, {}, 'nothing is staged yet');

    core.answerLineEdit('AllTexts');

    assert.equal(core.editModal.open, false);
    const forms = core.editedFields['Star Coin'].forms;
    assert.ok(Object.values(forms).includes("pièces rares d'étoile"));
    assert.equal(core.tagChanges['Star Coin'].newTag, 'V');
    assert.equal(core.tagChanges['Star Coin'].originalTag, 'V');
});

test('typing back what the file holds withdraws the pending edit', async () => {
    const core = windowEditor(linesOf());
    core.editedValues = { 'Not enough Star Coins!': 'Pas assez de [!g*0] !!' };
    core.editedFields = { 'Not enough Star Coins!': {} };
    await open(core, 'Not enough Star Coins!');
    core.editModalValue = "Pas assez de pièces d'étoile !";
    core.onModalText(core.editModalValue);
    core.saveEditModal();

    assert.equal('Not enough Star Coins!' in core.editedValues, false);
    assert.equal('Not enough Star Coins!' in core.editedFields, false);
});

test('the question is one translated sentence: the words and the term are escaped and in bold', async () => {
    const lines = linesOf();
    lines['Star Coin'].forms.f1 = "pièces d'étoile";
    const core = windowEditor(lines);
    core.termLabels = { question: '“:words” is a new form of “:term”. Apply to:' };
    await open(core, 'Not enough Star Coins!');
    core.editModalValue = "Pas assez de <b>pièces</b> d'étoile !";
    core.onModalText(core.editModalValue);
    core.lineEditQuestion = { entry: 'Star Coin', text: '<b>x</b> & y', passages: [0] };

    const html = core.lineEditQuestionHtml;

    assert.equal(html, '“<strong class="text-cyan-300">&lt;b&gt;x&lt;/b&gt; &amp; y</strong>” is a new form of “<strong class="text-cyan-300">Star Coin</strong>”. Apply to:');
    core.lineEditQuestion = null;
    assert.equal(core.lineEditQuestionHtml, '');
});

/**
 * The term window of the shared core: it edits the term, stages ONE line, and every sentence reads the new
 * words at once — without a browser (what is checked is what the core says, stages and refuses).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCasing } from './casing.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const table = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'first-letter.json'), 'utf8'));

globalThis.window = {
    location: { search: '' },
    history: { state: { ugtWork: 'testsitting' }, replaceState() {} },
    crypto: globalThis.crypto,
    UGT: { loadCasing: () => Promise.resolve(makeCasing(table)) },
};
globalThis.document = { getElementById: () => null, addEventListener() {}, removeEventListener() {}, querySelector: () => null, body: { classList: { add() {}, remove() {} } } };

const { editorCore } = await import('../components/translation-editor.js');

const linesOf = () => ({
    _uuid: 'u',
    'Star Coin': { v: "Pièce d'étoile", t: 'V', i: 1, term: true, forms: { f1: "pièces d'étoile", f2: "de la pièce d'étoile" } },
    'Found one': { v: 'Une [!g*0] brille.', t: 'A', i: 2, links: [{ to: 'Star Coin', by: 'A', was: "Pièce d'étoile" }] },
    'Found some': { v: 'Des [!g*0] brillent.', t: 'A', i: 3, links: [{ to: 'Star Coin', form: 'f1', by: 'H', was: "pièces d'étoile" }] },
    'Its price': { v: 'Le prix [!g*0].', t: 'A', i: 4, links: [{ to: 'Star Coin', form: 'f2', by: 'A', was: "de la pièce d'étoile" }] },
    Play: { v: 'Jouer', t: 'A', i: 5 },
    Key: { v: 'Clé', t: 'V', i: 6, term: true },
});

function windowEditor(lines, { format = 2, side = 'file' } = {}) {
    const core = editorCore({ view: 'test', termLabels: { termTextsChange: ':count texts will change', termToReview: ':count to review', termFormCited: 'Used by :count texts' } });
    core.termDictionary = () => (key) => lines[key];
    core.termFormat = () => format;
    core.termFile = () => lines;
    core.writtenSide = () => side;
    core.writtenLine = (key) => (lines[key] === undefined || key.startsWith('_') ? null : [lines[key], side]);
    core.data = lines;
    core.allKeys = Object.keys(lines).filter((key) => !key.startsWith('_'));
    core._debouncedQuery = '';
    core.isDeleted = () => false;
    core.focusRow = () => {};
    core.persistPendingState = () => {};
    core.forgetTagSetByHand = () => {};
    return core;
}

const open = async (core, key = 'Star Coin') => {
    await core._askForTermCasing();
    core.openTerm(key, 'file');
};

test('a term of the file being written opens as a window that edits; another column\'s, or the format 1, only reads', async () => {
    const core = windowEditor(linesOf());
    await open(core);
    assert.notEqual(core.termEdit, null);
    assert.equal(core.termEditCount, 0);

    core.closeTerm();
    core.openTerm('Star Coin', 'branch_1');
    assert.equal(core.termEdit, null, 'a column that is somebody else\'s');
    assert.equal(core.termWindowData.exists, true, 'it still reads');

    const one = windowEditor(linesOf(), { format: 1 });
    one.openTerm('Star Coin', 'file');
    assert.equal(one.termEdit, null, 'the format 1: no term window that edits');
});

test('the impact is said before: how many texts change, how many are to be read again', async () => {
    const core = windowEditor(linesOf());
    await open(core);

    core.setTermWord('Pièce stellaire');
    assert.equal(core.termTextsLine, '1 texts will change', 'only the sentence that reads the word itself');
    assert.equal(core.termReviewLine, '1 to review');
    assert.equal(core.termEditCount, 1);

    core.setTermForm('f1', 'pièces stellaires');
    assert.equal(core.termTextsLine, '2 texts will change');
    assert.equal(core.termEditCount, 2);
});

test('a form a sentence cites cannot be removed, and the window knows who before the click', async () => {
    const core = windowEditor(linesOf());
    await open(core);

    const row = core.termFormRows.find((r) => r.id === 'f1');
    assert.equal(row.blocked, true);
    assert.equal(row.cited, 1);
    assert.equal(core.termFormCitedLine(row), 'Used by 1 texts');

    core.removeTermForm('f1');
    assert.equal(core.termEdit.forms.length, 2, 'refused: nothing was removed');

    core.addTermForm();
    const added = core.termEdit.forms.at(-1).id;
    core.removeTermForm(added);
    assert.equal(core.termEdit.forms.length, 2, 'a form added here is free to go');
});

test('Apply stages the term line alone, and every sentence reads the new word before anything is saved', async () => {
    const lines = linesOf();
    const core = windowEditor(lines);
    await open(core);
    assert.equal(core.entryText(lines['Found one'], 'file'), "Une Pièce d'étoile brille.");

    core.setTermWord('Pièce stellaire');
    core.applyTerm();

    assert.equal(core.termWindow.open, false);
    assert.deepEqual(Object.keys(core.editedValues), ['Star Coin'], 'one line, no sentence');
    assert.equal(core.editedValues['Star Coin'], 'Pièce stellaire');
    assert.equal(core.editedFields['Star Coin'].term, true);
    assert.deepEqual(core.editedFields['Star Coin'].forms, lines['Star Coin'].forms);
    assert.equal(lines['Star Coin'].v, "Pièce d'étoile", 'the stored line is the file\'s, untouched until Save');

    assert.equal(core.entryText(lines['Found one'], 'file'), 'Une Pièce stellaire brille.');
    assert.equal(core.entryText(lines['Found some'], 'file'), "Des pièces d'étoile brillent.", 'it names a form: the word moved, not its form');
    assert.equal(core.rowNeedsReview('Found one'), true, 'the sentence is to be read again');
    assert.equal(core.rowNeedsReview('Found some'), false);
    assert.equal(lines['Found one'].links[0].was, "Pièce d'étoile", 'its `was` is a person\'s reading: never rewritten');
});

test('a change of forms alone is staged as a tag change that changes nothing, the word and the tag kept', async () => {
    const lines = linesOf();
    const core = windowEditor(lines);
    await open(core);

    core.setTermForm('f1', 'pièces stellaires');
    core.applyTerm();

    assert.deepEqual(core.editedValues, {});
    assert.deepEqual(core.tagChanges['Star Coin'], { newTag: 'V', originalTag: 'V', value: "Pièce d'étoile" });
    assert.equal(core.editedFields['Star Coin'].forms.f1, 'pièces stellaires');
    assert.equal(core.entryText(lines['Found some'], 'file'), 'Des pièces stellaires brillent.');
});

test('Cancel writes nothing, Apply writes nothing without a change, and an empty word or form is refused', async () => {
    const core = windowEditor(linesOf());
    await open(core);

    core.setTermWord('Autre mot');
    core.closeTerm();
    assert.deepEqual(core.editedValues, {});

    await open(core);
    core.applyTerm();
    assert.deepEqual(core.editedFields, {}, 'nothing changed: nothing staged');

    core.addTermForm();
    core.applyTerm();
    assert.equal(core.termProblem, 'empty-form');
    assert.equal(core.termWindow.open, true, 'the window stays open on the refusal');
    assert.deepEqual(core.editedFields, {});

    core.setTermWord('  ');
    core.applyTerm();
    assert.equal(core.termProblem, 'empty-word');
});

test('writing the stored words back withdraws the pending edit of the term', async () => {
    const lines = linesOf();
    const core = windowEditor(lines);
    await open(core);
    core.setTermWord('Pièce stellaire');
    core.applyTerm();
    assert.equal(core.entryText(lines['Found one'], 'file'), 'Une Pièce stellaire brille.');

    await open(core);
    assert.equal(core.termEdit.word, 'Pièce stellaire', 'the window opens on what is pending');
    core.setTermWord("Pièce d'étoile");
    core.applyTerm();

    assert.deepEqual(core.editedValues, {});
    assert.deepEqual(core.editedFields, {});
    assert.equal(core.entryText(lines['Found one'], 'file'), "Une Pièce d'étoile brille.");
});

test('the glossary: the rows that are terms, and how many texts cite each', async () => {
    const core = windowEditor(linesOf());
    const counts = core._computeTagCounts();

    assert.equal(counts.terms, 2);
    assert.equal(core.rowIsTerm('Star Coin'), true);
    assert.equal(core.rowIsTerm('Play'), false);
    assert.equal(core._citeCounts['Star Coin'], 3);
    assert.equal(core._citeCounts.Key ?? 0, 0);

    core.rowPassesFilters = () => true;
    core.hasPlaceholderWarning = () => false;
    core.rowSortValue = (key) => key;
    core.filters.termsOnly = true;
    assert.deepEqual(core._computeFilteredKeys().slice().sort(), ['Key', 'Star Coin']);
});

test('« Used in » lists the texts in the file\'s order, the order of the grids, not the order of the letters', async () => {
    const lines = {
        Star: { v: 'Étoile', t: 'V', term: true },
        'Text 10': { v: 'Dix [!g*0]', t: 'A', links: [{ to: 'Star', by: 'A', was: 'Étoile' }] },
        'Text 9': { v: 'Neuf [!g*0]', t: 'A', links: [{ to: 'Star', by: 'A', was: 'Étoile' }] },
        'Text 11': { v: 'Onze [!g*0]', t: 'A', links: [{ to: 'Star', by: 'A', was: 'Étoile' }] },
    };
    const core = windowEditor(lines);
    await open(core, 'Star');

    assert.deepEqual(core.termWindowData.uses.map((use) => use.key), ['Text 10', 'Text 9', 'Text 11']);
});

function sentenceEditor(lines) {
    const core = windowEditor(lines);
    core.$nextTick = (callback) => callback();
    core.$watch = () => {};
    core.canEdit = () => true;
    core.storedValue = (key) => core.getValue(lines[key]);
    return core;
}

test('New term: the two selections make a term line, and the sentence is linked to it in the same hand-over', async () => {
    const lines = linesOf();
    const core = sentenceEditor(lines);
    await core._askForTermCasing();
    core.editCell('Play', 'Jouer');
    await Promise.resolve();
    core.editModalValue = 'Jouer à la Porte';
    core.onModalText(core.editModalValue);
    core.lineEditSelection = { start: 11, end: 16 };
    core.termKeySelection = 'Gate';

    core.openNewTerm();
    assert.equal(core.termEdit.isNew, true);
    assert.equal(core.termEdit.word, 'Porte');
    assert.equal(core.termEdit.key, 'Gate');
    assert.equal(core.termEditCount, 1);

    core.applyTerm();

    assert.equal(core.termWindow.open, false);
    assert.equal(core.editedValues.Gate, 'Porte');
    assert.equal(core.editedFields.Gate.term, true);
    assert.ok(core.allKeys.includes('Gate'), 'its row is in the grid');
    assert.equal(lines.Gate.t, 'H', 'held in the file data as an empty capture until the save');
    assert.equal(core.lineEditView.passages.length, 1);
    assert.equal(core.lineEditView.passages[0].term, 'Gate', 'the selection is a passage of the new term');
    assert.equal(core.editModal.open, true, 'the sentence is still being edited');

    core.saveEditModal();
    assert.equal(core.editedValues.Play, 'Jouer à la [!g*0]');
    assert.equal(core.editedFields.Play.links[0].to, 'Gate');
});

test('New term is refused for a key the file holds, or an empty one, and says which', async () => {
    const core = sentenceEditor(linesOf());
    await core._askForTermCasing();
    core.editCell('Play', 'Jouer');
    await Promise.resolve();
    core.editModalValue = 'Jouer Clé';
    core.onModalText(core.editModalValue);
    core.lineEditSelection = { start: 6, end: 9 };

    core.openNewTerm();
    core.applyTerm();
    assert.equal(core.termProblem, 'empty-key');

    core.setTermKey('Key');
    core.applyTerm();
    assert.equal(core.termProblem, 'key-exists');
    assert.deepEqual(core.editedValues, {}, 'nothing was born');
});

test('without a selection in the sentence, New term does not open', async () => {
    const core = sentenceEditor(linesOf());
    await core._askForTermCasing();
    core.editCell('Play', 'Jouer');
    await Promise.resolve();
    core.openNewTerm();

    assert.equal(core.termEdit, null);
    assert.equal(core.lineEditProblem, 'bad-selection');
});

test('after Apply the window says the change waits for the page\'s Save, and lists the texts to read, each a way in', async () => {
    const lines = linesOf();
    const core = sentenceEditor(lines);
    await open(core);
    assert.equal(core.termHasPending, false);

    core.setTermWord('Pièce stellaire');
    core.applyTerm();
    await open(core);

    assert.equal(core.termHasPending, true);
    assert.equal(core.termUsesToRead, 1, 'the one sentence that reads the word itself');

    core.openUse('Found one');
    assert.equal(core.termWindow.open, false);
    assert.equal(core.editModal.open, true);
    assert.equal(core.editModal.key, 'Found one');
});

test('a new term whose words an existing term already has is told so, and not refused', async () => {
    const core = sentenceEditor(linesOf());
    await core._askForTermCasing();
    core.editCell('Play', 'Jouer');
    await Promise.resolve();
    core.editModalValue = "Jouer pièces d'étoile";
    core.onModalText(core.editModalValue);
    core.lineEditSelection = { start: 6, end: 21 };

    core.openNewTerm();
    assert.deepEqual(core.termSimilar, ['Star Coin'], 'it is a form of that term');
    assert.equal(core.termEdit.isNew, true);
});

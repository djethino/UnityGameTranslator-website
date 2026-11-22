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
import { makeNamesFold } from './names-fold.js';
import { makeWordGlue } from './word-glue.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const table = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'first-letter.json'), 'utf8'));

const glueTable = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'word-glue.json'), 'utf8'));
let glueLoads = 0;
globalThis.window = {
    location: { search: '' },
    history: { state: { ugtWork: 'testsitting' }, replaceState() {} },
    crypto: globalThis.crypto,
    UGT: {
        loadCasing: () => Promise.resolve(makeCasing(table)),
        loadNamesFold: () => Promise.resolve(makeNamesFold(JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'simple-capital.json'), 'utf8')))),
        loadWordGlue: () => { glueLoads++; return Promise.resolve(makeWordGlue(glueTable)); },
    },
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
    const core = editorCore({ view: 'test', termLabels: { termTextsChange: 'Texts that change: :count', termToReview: 'To review: :count', termFormCited: 'Used in texts: :count. Cannot be removed.' } });
    core.$nextTick = (callback) => callback();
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
    assert.equal(core.termTextsLine, 'Texts that change: 1', 'only the sentence that reads the word itself');
    assert.equal(core.termReviewLine, 'To review: 1');
    assert.equal(core.termEditCount, 1);

    core.setTermForm('f1', 'pièces stellaires');
    assert.equal(core.termTextsLine, 'Texts that change: 2');
    assert.equal(core.termEditCount, 2);
});

test('a form a sentence cites cannot be removed, and the window knows who before the click', async () => {
    const core = windowEditor(linesOf());
    await open(core);

    const row = core.termFormRows.find((r) => r.id === 'f1');
    assert.equal(row.blocked, true);
    assert.equal(row.cited, 1);
    assert.equal(core.termFormCitedLine(row), 'Used in texts: 1. Cannot be removed.');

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

function sentenceEditor(lines, options) {
    const core = windowEditor(lines, options);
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

async function selecting(lines, words, key, text = 'Jouer Clé') {
    const core = sentenceEditor(lines);
    await core._askForTermCasing();
    core.editCell('Play', 'Jouer');
    await Promise.resolve();
    core.editModalValue = text;
    core.onModalText(core.editModalValue);
    core.lineEditSelection = { start: text.indexOf(words), end: text.indexOf(words) + words.length };
    core.termKeySelection = key;
    return core;
}

test('New term is refused for an empty key or one that is not a text of the game, and says which', async () => {
    const core = await selecting(linesOf(), 'Clé', '');
    core.openNewTerm();
    core.applyTerm();
    assert.equal(core.termProblem, 'empty-key');

    core.setTermKey('_uuid');
    core.applyTerm();
    assert.equal(core.termProblem, 'bad-key');
    assert.deepEqual(core.editedValues, {}, 'nothing was born');
});

test('a source text the file already holds BECOMES a term: its translation is proposed, the line is not made twice', async () => {
    const lines = linesOf();
    lines.Gate = { v: 'Porte', t: 'A', i: 7 };
    const core = await selecting(lines, 'Clé', 'Gate');
    const rows = core.allKeys.length;

    core.openNewTerm();
    assert.equal(core.termEdit.becomes, true);
    assert.equal(core.termEdit.word, 'Porte', 'what the line says today, modifiable');
    core.applyTerm();

    assert.equal(core.allKeys.length, rows, 'no second line');
    assert.deepEqual(core.editedValues, {}, 'the words are the ones it had');
    assert.equal(core.editedFields.Gate.term, true);
    assert.deepEqual(core.tagChanges.Gate, { newTag: 'A', originalTag: 'A', value: 'Porte' }, 'and its tag stays');
    assert.equal(core._provisional.Gate, undefined, 'it is a real line: nothing provisional');
    assert.equal(core.entryText(lines.Play, 'file'), 'Jouer', 'sentences are untouched');
    assert.equal(core.lineEditView.passages[0]?.term, 'Gate', 'and the selection is linked to it');
});

test('a source text that is already a term opens THAT term, to be edited', async () => {
    const core = await selecting(linesOf(), 'Clé', 'Star Coin');

    core.openNewTerm();

    assert.equal(core.termEdit.isNew, false);
    assert.equal(core.termEdit.key, 'Star Coin');
    assert.equal(core.termWindow.key, 'Star Coin');
});

test('a text that cites terms cannot become one, and says so', async () => {
    const core = await selecting(linesOf(), 'Clé', 'Found one');
    core.openNewTerm();
    core.applyTerm();

    assert.equal(core.termProblem, 'cites');
    assert.deepEqual(core.editedFields, {});
});

test('the row of a term made here: in the grid, last by capture order, tagged as a person\'s, gone with the pending work', async () => {
    const lines = linesOf();
    const core = await selecting(lines, 'Clé', 'Gate');
    core.rowPassesFilters = () => true;
    core.hasPlaceholderWarning = () => false;
    core.rowSortValue = (key) => core.getOrderIndex(lines[key]);
    core.sortColumn = 'index';
    core.sortDirection = 'asc';
    core.openNewTerm();
    core.setTermWord('Porte');
    core.applyTerm();

    assert.ok(core.allKeys.includes('Gate'));
    assert.equal(lines.Gate.t, 'H', 'held as an empty capture until the save');
    assert.equal(core.isEdited('Gate'), true);
    core.rowQualityTag = () => 'H';
    assert.equal(core.isCaptureRow('Gate'), false, 'counted as the person\'s writing, not as a capture waiting');
    assert.equal(core._computeFilteredKeys().at(-1), 'Gate', 'a line with no capture order comes last');
    assert.equal(core._computeTagCounts().terms, 3, 'and the glossary counts it');

    // She changes her mind: the row leaves with the pending work
    core.revertRow('Gate');
    assert.ok(!core.allKeys.includes('Gate'));
    assert.equal('Gate' in lines, false);
    assert.deepEqual(core.editedValues, {});
});

test('closing the edit window without saving the sentence keeps the term waiting; saving the page makes its row real', async () => {
    const lines = linesOf();
    const core = await selecting(lines, 'Clé', 'Gate');
    core.openNewTerm();
    core.setTermWord('Porte');
    core.applyTerm();
    core.closeEditModal();

    assert.equal(core.editedValues.Gate, 'Porte', 'still pending');
    assert.equal(core.editedValues.Play, undefined, 'the sentence was not touched');
    assert.ok(core.allKeys.includes('Gate'));

    core.clearPendingState();
    assert.deepEqual(core._provisional, {}, 'saved: the row belongs to the file');
});

test('a term made and not saved comes back after a reload, with its row', async () => {
    const lines = linesOf();
    const core = windowEditor(lines);
    core.editedValues = { Gate: 'Porte' };
    core.editedFields = { Gate: { term: true } };

    core._ensurePendingRows();
    core._rebuildTermOverlay();

    assert.ok(core.allKeys.includes('Gate'));
    assert.equal(core._lineOf('Gate').term, true, 'and sentences can read it');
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
    assert.equal(core.termWindow.open, true, 'the term stays under the line: the way back to it');
    assert.equal(core.editModal.open, true);
    assert.equal(core.editModal.key, 'Found one');
    core.closeEditModal();
    assert.equal(core.termWindow.open, true, 'and leaving the line gives it back');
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

// ── the button that stands by a selection in a key ──────────────────────

function selectIn(words) {
    const node = {};
    globalThis.window.innerWidth = 1200;
    globalThis.window.getSelection = () => ({
        toString: () => words,
        anchorNode: node,
        getRangeAt: () => ({ getBoundingClientRect: () => ({ right: 300, bottom: 80 }) }),
        removeAllRanges() { words = ''; },
    });
    return { currentTarget: { contains: (n) => n === node } };
}

test('a selection in a key makes the button appear by it; words that are a term say « Open term »', () => {
    const core = windowEditor(linesOf());

    core.noteSelection(selectIn('Play'), 'key');
    assert.deepEqual([core.selectionTool.visible, core.selectionTool.action, core.selectionTool.key], [true, 'new-term', 'Play']);
    assert.equal(core.selectionToolStyle, 'left:300px;top:86px');

    core.noteSelection(selectIn('Star Coin'), 'key');
    assert.equal(core.selectionTool.action, 'open-term');

    core.noteSelection(selectIn(''), 'key');
    assert.equal(core.selectionTool.visible, false, 'it goes with the selection');
    core.noteSelection(selectIn('Found one'), 'key');
    assert.equal(core.selectionTool.visible, false, 'a text that cites terms offers nothing: it would end in a refusal');
});

test('the button opens the term window of the words: the translation of a line that is there is the word proposed', () => {
    const core = windowEditor(linesOf());
    core.noteSelection(selectIn('Play'), 'key');
    core.useSelectionTool();

    assert.equal(core.selectionTool.visible, false);
    assert.equal(core.termEdit.key, 'Play');
    assert.equal(core.termEdit.becomes, true);
    assert.equal(core.termEdit.word, 'Jouer');
    assert.equal(core.termWindow.open, true);

    core.closeTerm();
    core.noteSelection(selectIn('Star Gate'), 'key');
    core.useSelectionTool();
    assert.equal(core.termEdit.word, '', 'new words: the translation is to be written');

    core.closeTerm();
    core.noteSelection(selectIn('Star Coin'), 'key');
    core.useSelectionTool();
    assert.equal(core.termEdit.isNew, false, 'the term that exists, to be edited');
});

test('the key T does what the button does, and only while it is there and nobody is typing', () => {
    const core = windowEditor(linesOf());
    const press = (key, target = { tagName: 'BODY' }) => {
        let prevented = false;
        core.handleEditorKeydown({ key, target, preventDefault() { prevented = true; } });
        return prevented;
    };

    assert.equal(press('t'), false, 'no button: T is nothing');
    core.noteSelection(selectIn('Star Gate'), 'key');
    assert.equal(press('t', { tagName: 'INPUT' }), false, 'a field keeps its keys');
    assert.equal(core.selectionTool.visible, true);
    assert.equal(press('T'), true);
    assert.equal(core.termEdit.key, 'Star Gate');
});

test('the source of the edit window: the same button, and the words feed the window\'s own New term', async () => {
    const core = sentenceEditor(linesOf());
    await core._askForTermCasing();
    core.editCell('Play', 'Jouer');
    await Promise.resolve();
    core.editModalValue = 'Jouer Porte';
    core.onModalText(core.editModalValue);
    core.lineEditSelection = { start: 6, end: 11 };

    core.noteSelection(selectIn('Star Gate'), 'modal-key');
    assert.equal(core.termKeySelection, 'Star Gate');
    core.useSelectionTool();

    assert.equal(core.termEdit.key, 'Star Gate');
    assert.equal(core.termEdit.word, 'Porte', 'the translation selected in the window is the word');
});

// ── the keys in colour: what the source cites (rules/cites.js, the table of word edges) ──

const keyedLines = () => ({
    'Star Coin': { v: "Pièce d'étoile", t: 'V', i: 1, term: true, forms: { f1: "pièces d'étoile" } },
    'Take the Star Coin': { v: 'Prenez la [!g*0].', t: 'A', i: 2, links: [{ to: 'Star Coin', by: 'A', was: "Pièce d'étoile", case: 'lower-first' }] },
    'Hide the Star Coin': { v: 'Cachez la pièce.', t: 'A', i: 3 },
    'Spend a Star Coin': { v: 'Dépensez une pièce.', t: 'A', i: 4, unlinked: [{ to: 'Star Coin' }] },
    'A star Coin appears': { v: '', t: 'H', i: 5 },
    Play: { v: 'Jouer', t: 'A', i: 6 },
});

async function keyed(lines = keyedLines(), options) {
    const core = sentenceEditor(lines, options);
    core._computeTagCounts();
    await core._askForGlue();
    await core._askForTermCasing();
    return core;
}

test('a key shows the terms it cites in colour, each a way into the term; the row of a term is entirely one', async () => {
    const core = await keyed();

    const html = core.highlightKey('Take the Star Coin');
    assert.ok(html.includes('data-term="Star Coin"'), html);
    assert.ok(html.includes('>Star Coin</span>'));
    assert.ok(html.includes('text-cyan-300') && !html.includes('term-absent'), 'the translation writes it: no alert');

    const own = core.highlightKey('Star Coin');
    assert.ok(own.includes('data-term="Star Coin"') && own.includes('>Star Coin</span>'), 'the key of a term is the term, whole');

    assert.equal(core.highlightKey('Play'), core.highlightValue('Play'), 'a key that cites nothing is drawn as ever');
});

test('a term the source cites and the translation does not write is in the alert shape, and says so under the field', async () => {
    const lines = keyedLines();
    const core = await keyed(lines);

    const html = core.highlightKey('Hide the Star Coin');
    assert.ok(html.includes('term-absent') && html.includes('text-amber-300'), html);

    assert.ok(!core.highlightKey('Spend a Star Coin').includes('term-absent'), 'refused by the line: never proposed, no alert');
    assert.ok(!core.highlightKey('A star Coin appears').includes('term-absent'), 'nothing to be absent from: the line has no translation yet');
    assert.ok(core.highlightKey('A star Coin appears').includes('data-term="Star Coin"'), 'the first letter in either case is found');

    core.termLabels = { notUsed: ':term = :word. Not used here.' };
    core.editCell('Hide the Star Coin', 'Cachez la pièce.');
    await Promise.resolve();
    assert.deepEqual(core.lineEditNotUsed.map((item) => item.text), ["Star Coin = Pièce d'étoile. Not used here."]);

    // She links it: the line goes
    core.editModalValue = "Cachez la pièce d'étoile.";
    core.onModalText(core.editModalValue);
    core.lineEditSelection = { start: 9, end: 25 };
    core.pickTerm('Star Coin');
    assert.deepEqual(core.lineEditNotUsed, []);
});

test('a term unlinked in the edit window is not said to be missing', async () => {
    const core = await keyed();
    core.editCell('Hide the Star Coin', 'Cachez la pièce.');
    await Promise.resolve();
    core.lineEdit = { ...core.lineEdit, state: { ...core.lineEdit.state, unlinked: ['Star Coin'] } };

    assert.deepEqual(core.lineEditNotUsed, []);
});

test('a selection that IS the citation of a term says Open term, not only the exact key', async () => {
    const core = await keyed();

    core.noteSelection(selectIn('star Coin'), 'key');
    assert.equal(core.selectionTool.action, 'open-term');
    assert.equal(core.selectionTool.key, 'Star Coin');
});

test('New term lists the texts that cite its words, and what they say today', async () => {
    const lines = keyedLines();
    lines['Where is the Star Gate?'] = { v: 'Où est la porte ?', t: 'A', i: 7 };
    lines['Open the Star Gate'] = { v: 'Ouvrez la porte', t: 'A', i: 8 };
    const core = await keyed(lines);

    core.noteSelection(selectIn('Star Gate'), 'key');
    core.useSelectionTool();

    // The window's own lines: every text whose source cites the words, with what it says today
    assert.equal(core.termLinesOn, true);
    assert.deepEqual(core.termLinesSections.flatMap((section) => section.rows).map((row) => [row.key, row.text]), [
        ['Where is the Star Gate?', 'Où est la porte ?'],
        ['Open the Star Gate', 'Ouvrez la porte'],
    ]);
    assert.equal(core.termLinesTotal, 2);
});

test('a file of the format 1 loads neither the table nor the index, and shows its keys as it always did', () => {
    const before = glueLoads;
    const core = windowEditor(keyedLines(), { format: 1 });
    core._computeTagCounts();

    assert.equal(core.highlightKey('Hide the Star Coin'), core.highlightValue('Hide the Star Coin'));
    assert.deepEqual(core.citationsOf('Hide the Star Coin'), []);
    core.noteSelection(selectIn('Star Coin'), 'key');
    assert.equal(core.selectionTool.visible, false);
    assert.equal(glueLoads, before, 'the table was not asked for');
});

test('the index is built again when a term is made, and not before', async () => {
    const lines = keyedLines();
    const core = await keyed(lines);
    assert.deepEqual(core.citationsOf('Cross the Star Gate').map((place) => place.term), []);

    lines['Star Gate'] = { v: 'Porte stellaire', t: 'H', term: true };
    core.allKeys.push('Star Gate');
    core._computeTagCounts();

    assert.deepEqual(core.citationsOf('Cross the Star Gate').map((place) => place.term), ['Star Gate']);
});

// ── The lines of the window: one window to see, change and make a term ──

function gateLines() {
    return {
        ...keyedLines(),
        'Where is the Star Gate?': { v: 'Où est la porte ?', t: 'A', i: 20 },
        'Open the Star Gate': { v: 'Ouvrez la porte', t: 'A', i: 21 },
        'Hide the Star Gate': { v: 'Cachez le passage', t: 'A', i: 22 },
        'Close the Star Gate': { v: 'Fermez le passage', t: 'A', i: 23 },
        'Seal the Star Gate': { v: '', t: 'C', i: 24 },
    };
}

async function gateWindow(options) {
    const core = await keyed(gateLines(), options);
    core.noteSelection(selectIn('Star Gate'), 'key');
    core.useSelectionTool();
    core.setTermWord('porte');
    return core;
}

const gateRows = (core) => Object.fromEntries(core.termLinesSections.flatMap((section) => section.rows.map((row) => [row.key, row.state])));

test('the window of a new term lists its lines by what was found, and Apply writes the term and the lines it found, N counted', async () => {
    const core = await gateWindow();

    assert.equal(core.termLinesOn, true);
    assert.deepEqual(gateRows(core), {
        'Where is the Star Gate?': 'found', 'Open the Star Gate': 'found',
        'Hide the Star Gate': 'notfound', 'Close the Star Gate': 'notfound', 'Seal the Star Gate': 'empty',
    });
    assert.equal(core.termApplyCount, 3, 'the term and the two lines');

    core.applyTerm();
    assert.equal(core.termWindow.open, false);
    assert.equal(core.editedValues['Star Gate'], 'porte', 'the term, made');
    for (const key of ['Where is the Star Gate?', 'Open the Star Gate']) {
        assert.deepEqual(core.editedFields[key].links.map((link) => [link.to, link.by]), [['Star Gate', 'A']], 'found by the rule, accepted with the batch');
        assert.match(core.editedValues[key], /^Où est|^Ouvrez/);
        assert.match(core.editedValues[key], /\[!g\*0\]/);
    }
    assert.equal(core.editedValues['Hide the Star Gate'], undefined, 'nothing found, nothing written');
});

test('an unchecked line says nothing is written for it, and leaves the count', async () => {
    const core = await gateWindow();

    core.toggleTermLine('Open the Star Gate');
    assert.equal(core.termApplyCount, 2);
    const row = core.termLinesSections.flatMap((section) => section.rows).find((r) => r.key === 'Open the Star Gate');
    assert.equal(row.notWritten, true);

    core.applyTerm();
    assert.equal(core.editedFields['Open the Star Gate'], undefined);
});

test('selecting words in a line that was not found asks the question, says how many texts would match, and answers for all of them', async () => {
    const core = await gateWindow();

    core.selectTermWords('Hide the Star Gate', 'Cachez le '.length, 'passage'.length);
    assert.deepEqual([core.termLinesQuestion.key, core.termLinesQuestion.words, core.termLinesQuestion.matches], ['Hide the Star Gate', 'passage', 1]);

    core.answerTermLine('form');
    assert.equal(core.termEdit.forms.length, 1);
    assert.equal(core.termEdit.forms[0].text, 'passage');
    assert.equal(gateRows(core)['Close the Star Gate'], 'found', 'the other text that writes it passes to found at once');
    assert.equal(core.termApplyCount, 5, 'the term, the two found, the selected one and the one the form brought');
});

test('closing with gestures waiting says so once, and the second close leaves them behind', async () => {
    const core = await gateWindow();
    core.termLabels.gesturesWaiting = 'Changes not applied: :count';

    core.toggleTermLine('Open the Star Gate');
    core.closeTerm();
    assert.equal(core.termWindow.open, true, 'kept open for the notice');
    assert.equal(core.termLinesNoticeText, 'Changes not applied: 1');

    core.closeTerm();
    assert.equal(core.termWindow.open, false);
    assert.deepEqual(core.editedValues, {}, 'nothing was written');
});

test('a section shows a window of lines and more on request; its box acts on all of them', async () => {
    const lines = { ...keyedLines() };
    for (let i = 0; i < 450; i++) lines[`Open the Star Gate ${i}`] = { v: `Ouvrez la porte ${i}`, t: 'A', i: 100 + i };
    const core = await keyed(lines);
    core.noteSelection(selectIn('Star Gate'), 'key');
    core.useSelectionTool();
    core.setTermWord('porte');

    const [section] = core.termLinesSections;
    assert.equal(section.total, 450);
    assert.equal(section.rows.length, 200);
    assert.equal(section.more, true);

    core.toggleTermSection(section.id);
    assert.equal(core.termApplyCount, 1, 'the box unchecked every line, drawn or not: only the term is left');

    core.showMoreTermLines(section.id);
    assert.equal(core.termLinesSections[0].rows.length, 400);
});

test('a file of the format 1 has no lines in the window', async () => {
    const core = windowEditor(linesOf(), { format: 1 });
    await core._askForTermCasing();
    core.openTerm('Star Coin', 'file');
    assert.equal(core.termLinesOn, false);
    assert.deepEqual(core.termLinesSections, []);
});

// ── The workspace: levels opened from one another, and the way back ─────

async function workspace(lines = gateLines()) {
    const core = await keyed(lines);
    core.openToRead = (key) => core.editCell(key, core.storedValue(key));
    core.$nextTick = (callback) => callback();
    return core;
}

const typeInto = (core, text) => { core.editModalValue = text; core.onModalText(text); };

test('a line opens a term, the term opens a line: the first line, as typed, is there when they are left, one level at a time', async () => {
    const core = await workspace();
    core.editCell('Where is the Star Gate?', 'Où est la porte ?');
    await Promise.resolve();
    typeInto(core, 'Où donc est la porte ?');
    const typed = core.editModalValue;

    core.openTerm('Star Coin', 'file');
    assert.equal(core.workspaceDepth, 2);
    core.editTermLine('Hide the Star Gate'); // the row's Edit: the whole edit window of that line, stacked
    assert.equal(core.workspaceDepth, 3);
    assert.equal(core.editModal.key, 'Hide the Star Gate', 'the line opened takes the edit window');
    assert.equal(core.termWindow.open, true, 'and the term stays under it');

    core.closeEditModal(); // Cancel
    assert.equal(core.workspaceDepth, 2);
    assert.equal(core.termWindow.key, 'Star Coin');
    assert.equal(core.editModal.key, 'Where is the Star Gate?', 'the first line is back in its place');
    assert.equal(core.editModalValue, typed, 'with what was typed in it');

    core.closeTerm();
    assert.equal(core.workspaceDepth, 1);
    assert.equal(core.editModal.open, true, 'never the grid while a level is left');
    core.closeEditModal();
    assert.equal(core.workspaceDepth, 0);
});

test('a term applied above an edit window is read again in it', async () => {
    const lines = linesOf();
    const core = await workspace(lines);
    core.editCell('Found one', 'Une [!g*0] brille.');
    await Promise.resolve();
    assert.equal(core.lineEditView.text, "Une Pièce d'étoile brille.");

    core.openTerm('Star Coin', 'file');
    core.setTermWord('Gemme');
    core.applyTerm();

    assert.equal(core.workspaceDepth, 1);
    assert.equal(core.lineEditView.text, 'Une Gemme brille.', 'the preview says the new word');
    assert.equal(core.editModalValue, 'Une Gemme brille.', 'and so does the field');
});

test('Escape leaves ONE level, whatever key was pressed before, and says what waits before leaving', async () => {
    const core = await workspace();
    core.termLabels.gesturesWaiting = 'Changes not applied: :count';
    core.editCell('Where is the Star Gate?', 'Où est la porte ?');
    await Promise.resolve();
    core.noteSelection(selectIn('Star Gate'), 'modal-key');
    core.useSelectionTool();
    core.setTermWord('porte');
    assert.equal(core.workspaceDepth, 2);

    core.toggleTermLine('Open the Star Gate');
    let kept = false;
    const escape = () => core.escapeWorkspace({ key: 'Escape', preventDefault() { kept = true; }, stopPropagation() {} });
    escape();
    assert.equal(core.workspaceDepth, 2, 'a gesture waits: said first');
    assert.equal(core.termLinesNoticeText, 'Changes not applied: 1');

    escape();
    assert.equal(core.workspaceDepth, 1, 'the term left, the line is still there');
    assert.equal(core.editModal.open, true);
    escape();
    assert.equal(core.workspaceDepth, 0);
    assert.equal(kept, true);
});

test('opening what a level already holds goes back to it, and the terms of the stack are not stacked twice', async () => {
    const core = await workspace();
    core.editCell('Where is the Star Gate?', 'Où est la porte ?');
    await Promise.resolve();
    core.openTerm('Star Coin', 'file');
    core.editCell('Where is the Star Gate?', 'Où est la porte ?');
    assert.equal(core.workspaceDepth, 1, 'the line was already under: back to it');
    assert.equal(core.termWindow.open, false);
});

test('a sentence the file would refuse is not offered for saving: the window says so before anything is staged', async () => {
    const lines = { ...linesOf(), '[!L*names] says hi': { v: 'x', t: 'A', i: 30 } };
    const core = await workspace(lines);
    core.editCell('[!L*names] says hi', 'x');
    await Promise.resolve();
    typeInto(core, '[!L*names] dit coucou');
    core.saveEditModal();

    assert.equal(core.lineEditProblem, 'refused');
    assert.equal(core.lineEditRefusal, 'slot-list-missing', 'a list the file does not hold');
    assert.equal(core.editModal.open, true, 'the work is still there');
    assert.deepEqual(core.editedValues, {}, 'nothing was staged');
});

const rect = (bottom) => ({ bottom });

function typingField({ fieldBottom, bodyBottom, caretAtEnd }) {
    const body = { scrollTop: 10, getBoundingClientRect: () => rect(bodyBottom) };
    const field = {
        offsetParent: {}, style: {}, value: 'x'.repeat(20), selectionEnd: caretAtEnd ? 20 : 3,
        scrollHeight: 598, offsetHeight: 600, clientHeight: 598,
        getBoundingClientRect: () => rect(fieldBottom),
        closest: (selector) => (selector === '[data-panel-body]' ? body : null),
    };
    return { field, body };
}

test('the field never scrolls inside itself: it is as tall as its text at every width, and the body is the one that scrolls', async () => {
    const core = await workspace(linesOf());
    const { field } = typingField({ fieldBottom: 900, bodyBottom: 400, caretAtEnd: true });
    core.fitField(field);
    assert.equal(field.style.height, '600px', 'its whole text, whatever room the panel leaves: no ceiling, no floor to fall to');
});

test('typing at the end of a long text keeps the line she writes in view, by scrolling the body — and only then', async () => {
    const core = await workspace(linesOf());

    const below = typingField({ fieldBottom: 900, bodyBottom: 700, caretAtEnd: true });
    core.typedInField(below.field);
    assert.equal(below.body.scrollTop, 210, 'the end of the text was under the foot of the body: shown');

    const inView = typingField({ fieldBottom: 650, bodyBottom: 700, caretAtEnd: true });
    core.typedInField(inView.field);
    assert.equal(inView.body.scrollTop, 10, 'already in view: nothing moves');

    const middle = typingField({ fieldBottom: 900, bodyBottom: 700, caretAtEnd: false });
    core.typedInField(middle.field);
    assert.equal(middle.body.scrollTop, 10, 'typing in the middle: the browser\'s own reveal of the caret is the one that counts');
});

test('a long text opens with its START in view and the caret at its end: the field is focused without scrolling to it', async () => {
    const core = await workspace(linesOf());
    const field = { focusedWith: null, selected: null, value: 'x'.repeat(30), focus(options) { this.focusedWith = options; }, setSelectionRange(a, b) { this.selected = [a, b]; } };
    const real = globalThis.document.getElementById;
    globalThis.document.getElementById = (id) => (id === 'editModalTextarea' ? field : null);
    try {
        core.editCell('Found one', 'Une [!g*0] brille.');
        assert.deepEqual(field.focusedWith, { preventScroll: true }, 'focusing would scroll the panel to the caret, at the end of a long text');
        assert.deepEqual(field.selected, [30, 30], 'the caret is at the end, as it always was');
    } finally { globalThis.document.getElementById = real; }
});

test('a form the sentence being edited links to cannot be removed from the term opened over it, and the sentence is never refused for it', async () => {
    const lines = linesOf();
    lines['Star Coin'].forms.f3 = 'des pièces';
    const core = await workspace(lines);
    core.editCell('Found one', 'Une [!g*0] brille.');
    await Promise.resolve();
    // The person links words to the third form of the term, in this window: the file does not hold that link yet
    core.lineEdit = { ...core.lineEdit, state: { ...core.lineEdit.state, links: [{ ...core.lineEdit.state.links[0], form: 'f3' }] } };

    core.openTerm('Star Coin', 'file');
    const row = core.termFormRows.find((form) => form.id === 'f3');
    assert.equal(row.blocked, true, 'its Remove is not there, and the window says it is used');
    assert.equal(row.cited, 1);
    core.removeTermForm('f3');
    assert.equal(core.termFormRows.some((form) => form.id === 'f3'), true, 'and a click that gets there anyway changes nothing');
});

test('a marker or a placeholder typed in the word or a form is said under the field, before the click, and Apply waits', async () => {
    const lines = { ...linesOf(), 'Press [!v*0]': { v: 'Appuyer sur [!v*0]', t: 'V', i: 40, term: true, forms: { f1: 'Appuyez' } } };
    const core = await workspace(lines);
    core.termLabels.problemMarker = 'Remove the term marker from the text.';
    core.termLabels.problemSlotMarker = 'Remove the slot marker from the text.';
    core.placeholderLabels = { invented: 'No :token in the source.', count: ':token: :found, not :expected.', sequence: 'Keep :sequence.' };
    core.openTerm('Press [!v*0]', 'file');
    assert.equal(core.termFieldProblems.count, 0);

    core.setTermWord('Appuyer sur [!g*0]');
    assert.deepEqual(core.termFieldProblems.word, ['Remove the term marker from the text.']);
    core.setTermWord('Appuyer sur [!L*weapon]');
    assert.deepEqual(core.termFieldProblems.word, ['Remove the slot marker from the text.']);

    core.setTermWord('Appuyer');
    assert.equal(core.termFieldProblems.word.length > 0, true, 'the key\'s placeholder is dropped: said with the words the other windows use');
    core.setTermWord('Appuyer sur [!v*0]');
    assert.equal(core.termFieldProblems.count, 0, 'kept: nothing to say');

    core.setTermForm('f1', 'Appuyez [!v*9]');
    assert.deepEqual(core.termFormRows.find((form) => form.id === 'f1').problems, ['No [!v*9] in the source.']);
    assert.equal(core.termFieldProblems.count, 1);
});

test('the term picker cannot be reached before the tables are loaded: the sentence does not open until they are', async () => {
    const lines = linesOf();
    const core = await workspace(lines);
    let release;
    const slow = new Promise((resolve) => { release = resolve; });
    const real = globalThis.window.UGT.loadNamesFold;
    globalThis.window.UGT.loadNamesFold = () => slow;
    try {
        // A fresh page: nothing asked yet
        core._termCasingRequested = false;
        core._termCasingReady = false;
        core.termFolding = null;

        core.editCell('Found one', 'Une [!g*0] brille.');
        await new Promise((resolve) => setTimeout(resolve, 0)); // everything that does not wait for the table has happened
        assert.equal(core.lineEdit, null, 'no conversation, so no button « Link to term » to open the picker with');
        assert.deepEqual(core.termPickerResults, { items: [], total: 0 }, 'and nothing to list if it were asked');

        release(await real());
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.notEqual(core.lineEdit, null, 'the tables are here: the sentence opens');
        assert.notEqual(core.termFolding, null);
        core.openTermPicker();
        assert.equal(core.termPickerResults.items.length > 0, true, 'and the picker lists terms');
    } finally {
        globalThis.window.UGT.loadNamesFold = real;
    }
});

test('the first panel comes from below, one opened from another from the end of the row, and they leave the way they came', async () => {
    const core = await workspace();
    const root = { attrs: {}, setAttribute(name, value) { this.attrs[name] = value; } };
    const real = globalThis.document.querySelector;
    globalThis.document.querySelector = (selector) => (selector === '[data-workspace]' ? root : null);
    try {
        core.editCell('Where is the Star Gate?', 'Où est la porte ?');
        assert.equal(root.attrs['data-from'], 'below', 'the first panel rises into place');

        core.openTerm('Star Coin', 'file');
        assert.equal(root.attrs['data-from'], 'end', 'the second comes from the end of the row, the first glides to make room');

        core.closeTerm();
        assert.equal(root.attrs['data-from'], 'end', 'it leaves towards the end: back the way it came');

        core.closeEditModal();
        assert.equal(root.attrs['data-from'], 'below', 'the last one goes down');
    } finally {
        globalThis.document.querySelector = real;
    }
});

// ── Focus given back, and a glide that never depends on an event arriving ──

function fakePage() {
    const field = { focused: 0, focus() { this.focused++; } };
    const word = { focused: 0, focus() { this.focused++; } };
    const rects = { edit: { left: 500 }, term: { left: 40 } };
    const listeners = [];
    const panel = (slot) => ({
        offsetParent: {}, animations: [], getBoundingClientRect: () => rects[slot],
        animate(frames) { this.animations.push(frames); return {}; },
        addEventListener(type, fn) { listeners.push({ slot, type, fn }); },
        removeEventListener(type, fn) { const at = listeners.findIndex((l) => l.slot === slot && l.type === type && l.fn === fn); if (at >= 0) listeners.splice(at, 1); },
    });
    const panels = { edit: panel('edit'), term: panel('term') };
    const real = { query: globalThis.document.querySelector, active: globalThis.document.activeElement, body: globalThis.document.body };
    globalThis.document.body = {};
    globalThis.document.activeElement = globalThis.document.body;
    globalThis.document.documentElement = { dataset: { motion: 'full' } };
    globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => (name === '--ui-duration' ? '160ms' : 'ease') });
    globalThis.document.querySelector = (selector) => {
        if (selector === '#editModalTextarea') return field;
        if (selector === '#term-word') return word;
        const m = /data-panel="(edit|term)"/.exec(selector);
        return m ? panels[m[1]] : null;
    };
    return { field, word, panels, rects, listeners, restore() { Object.assign(globalThis.document, { querySelector: real.query, activeElement: real.active, body: real.body }); } };
}

test('after Escape from the term, the cursor is back in the field of the line, even when a click on a word of the preview left the focus on nothing', async () => {
    const page = fakePage();
    try {
        const core = await workspace(linesOf());
        core.editCell('Found one', 'Une [!g*0] brille.');
        await Promise.resolve();
        // The person clicked the coloured word of the preview: it takes no focus, the page is where the focus is
        core.openTerm('Star Coin', 'file');
        core.escapeWorkspace({ key: 'Escape', preventDefault() {}, stopPropagation() {} });

        assert.equal(core.workspaceDepth, 1);
        assert.equal(page.field.focused, 1, 'the field of the translation, where she was typing');
    } finally { page.restore(); }
});

test('when a control that can be found again had the focus, it is that control that gets it back', async () => {
    const page = fakePage();
    try {
        const core = await workspace(linesOf());
        core.openTerm('Star Coin', 'file');
        const row = { focused: 0, focus() { this.focused++; } };
        const button = { id: '', closest: (selector) => (selector === '[data-focus]' ? { dataset: { focus: 'term-line:Found one' } } : null) };
        const past = globalThis.document.querySelector;
        globalThis.document.querySelector = (selector) => (selector === '[data-focus="term-line:Found one"]' ? row : past(selector));
        globalThis.document.activeElement = button;

        core.editTermLine('Found one');
        globalThis.document.activeElement = globalThis.document.body;
        core.escapeWorkspace({ key: 'Escape', preventDefault() {}, stopPropagation() {} });

        assert.equal(row.focused, 1, 'the row of the list it was opened from');
        assert.equal(page.word.focused, 0);
    } finally { page.restore(); }
});

test('the panel that stays glides when the one that leaves ends ITS OWN transition, and not on a child of it', async () => {
    const page = fakePage();
    try {
        const core = await workspace(linesOf());
        core.editCell('Found one', 'Une [!g*0] brille.');
        await Promise.resolve();
        core.openTerm('Star Coin', 'file');
        page.panels.edit.animations.length = 0;

        // Before the term leaves, the line stands at 500; once it has gone the layout puts it at 40
        core.escapeWorkspace({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
        page.rects.edit = { left: 40 };
        const waiting = page.listeners.filter((l) => l.slot === 'term' && l.type === 'transitionend');
        assert.equal(waiting.length, 1, 'it waits on the leaving panel');

        waiting[0].fn({ target: {}, propertyName: 'opacity' });
        assert.equal(page.panels.edit.animations.length, 0, 'the transition of a child does not count');
        waiting[0].fn({ target: page.panels.term, propertyName: 'background-color' });
        assert.equal(page.panels.edit.animations.length, 0, 'nor another property of its own');

        waiting[0].fn({ target: page.panels.term, propertyName: 'opacity' });
        assert.deepEqual(page.panels.edit.animations, [[{ transform: 'translateX(460px)' }, { transform: 'none' }]], 'its own end: the line glides from 500 to 40');
        assert.equal(page.listeners.length, 0, 'and the wait is over');
    } finally { page.restore(); }
});

test('an event that never comes leaves the final state set, and the wait is forgotten at the next opening', async () => {
    const page = fakePage();
    try {
        const core = await workspace(linesOf());
        core.editCell('Found one', 'Une [!g*0] brille.');
        await Promise.resolve();
        core.openTerm('Star Coin', 'file');
        core.escapeWorkspace({ key: 'Escape', preventDefault() {}, stopPropagation() {} });

        // No transitionend, ever (a tab in the background, a transition cancelled): the state is the final one already
        assert.equal(core.workspaceDepth, 1);
        assert.equal(core.termWindow.open, false, 'the term is gone');
        assert.equal(core.editModal.open, true, 'the line is where it belongs');
        assert.equal(page.listeners.filter((l) => l.type === 'transitionend').length, 1, 'a wait is pending…');

        core.openTerm('Star Coin', 'file');
        assert.equal(page.listeners.filter((l) => l.type === 'transitionend').length, 0, '…and the next opening forgets it: it cannot fire later for a movement nobody asked for');
    } finally { page.restore(); }
});

test('a transition cancelled forgets the wait', async () => {
    const page = fakePage();
    try {
        const core = await workspace(linesOf());
        core.editCell('Found one', 'Une [!g*0] brille.');
        await Promise.resolve();
        core.openTerm('Star Coin', 'file');
        core.escapeWorkspace({ key: 'Escape', preventDefault() {}, stopPropagation() {} });

        page.listeners.find((l) => l.type === 'transitioncancel').fn({});
        assert.equal(page.listeners.length, 0);
    } finally { page.restore(); }
});

// ── The tag of words: typed by a person (H), the AI's proposal seen and kept (V) ──────

test('a word typed in the window of a term is the person\'s: H, M and S kept', async () => {
    const core = await workspace(linesOf());
    core.openTerm('Star Coin', 'file');
    core.setTermWord('Gemme');
    const termEditing = await import('./term-edit.js');

    for (const [stored, written] of [['V', 'H'], ['A', 'H'], ['H', 'H'], ['M', 'M'], ['S', 'S']]) {
        const staged = termEditing.write(core.termEdit, { ...linesOf()['Star Coin'], t: stored });
        assert.equal(staged.tag, written, `a term stored ${stored}, its word changed by hand`);
    }
});

test('the AI\'s word for an open term, applied as it came, is staged V; retouched, it is H', async () => {
    const core = await workspace(linesOf());
    core.openTerm('Star Coin', 'file');
    assert.equal(core.termWordTranslated('Star Coin', 'Pièce stellaire'), true, 'the answer lands in the window');
    assert.equal(core.termEdit.word, 'Pièce stellaire');
    core.applyTerm();
    assert.equal(core.editedValues['Star Coin'], 'Pièce stellaire');
    assert.equal(core.tagAfterSave('Star Coin'), 'V', 'seen and kept as it came: validated, the tag the save writes');

    const again = await workspace(linesOf());
    again.openTerm('Star Coin', 'file');
    again.termWordTranslated('Star Coin', 'Pièce stellaire');
    again.setTermWord('Pièce stellaire !');
    again.applyTerm();
    assert.equal(again.tagAfterSave('Star Coin'), 'H', 'what she changed is hers');
    assert.equal(again.aiProposals['Star Coin'], undefined, 'and no proposal is remembered for it');
});

test('a retranslation staged as a proposal previews V; rewritten afterwards it is H; a skipped line stays S', async () => {
    const core = await workspace(linesOf());
    core.proposeEdit('Play', 'Lancer', 'Jouer');
    assert.equal(core.tagAfterSave('Play'), 'V', 'the AI\'s words kept as they came');
    core.stageEdit('Play', 'Lancer la partie', 'Jouer');
    assert.equal(core.tagAfterSave('Play'), 'H', 'rewritten: the person\'s');
    core.stageEdit('Play', 'Lancer', 'Jouer');
    assert.equal(core.tagAfterSave('Play'), 'V', 'put back to the letter: kept');

    const lines = linesOf();
    lines.Play = { v: 'Jouer', t: 'S', i: 5 };
    const skipped = await workspace(lines);
    skipped.proposeEdit('Play', 'Lancer', 'Jouer');
    assert.equal(skipped.tagAfterSave('Play'), 'S', 'M and S stay what they are');
});

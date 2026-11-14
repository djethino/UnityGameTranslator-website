/**
 * The lines of the term window: the 40 lines of « Key », from the creation of the term to `Apply`.
 *
 * The finder is the real one (term-finder.js over the socle's `written_in`, from the table of word edges).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCasing } from './casing.js';
import * as termEdit from './term-edit.js';
import * as lines from './term-lines.js';
import { ALL_TEXTS, ONLY_THIS_TEXT } from './link-editing.js';
import { makeWordGlue } from './word-glue.js';
import { makeFinder } from './term-finder.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const casing = makeCasing(JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'first-letter.json'), 'utf8')));

const glue = makeWordGlue(JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'word-glue.json'), 'utf8')));
const findPlaces = makeFinder({ casing, glue });

const file = {};
const rows = [];
const add = (source, translation, cited = 1) => {
    file[source] = { v: translation, t: 'A' };
    rows.push({ key: source, line: file[source], cited });
};
for (let i = 1; i <= 31; i++) add(`Pick up the Key (${i})`, `Prenez la clef (${i}).`);
for (let i = 1; i <= 6; i++) add(`Find another Key (${i})`, `Trouvez d'autres clefs (${i}).`);
add('Press a piano Key', 'Appuyez sur une touche de piano.');
add('Use the Key here', 'Utilisez la touche ici.');
add('Press any Key', 'Appuyez sur une touche.');
add('Hide the Key', '');

const entryOf = (key) => file[key];

const opened = ({ word = 'clef', existing = undefined } = {}) => {
    let term = termEdit.openNew('Key', '', existing);
    term = termEdit.setWord(term, word);
    return lines.open({ term, original: existing ?? {}, rows, fileFormat: 2, casing, entryOf, findPlaces });
};

const states = (ctrl) => lines.readAll(ctrl).reduce((all, l) => ({ ...all, [l.state]: (all[l.state] ?? 0) + 1 }), {});

test('a file of the format 1 has no such window', () => {
    assert.equal(lines.open({ term: termEdit.openNew('Key', 'x'), original: {}, rows, fileFormat: 1, casing, entryOf, findPlaces }), null);
});

test('« Key » created as « clef »: 31 lines found and checked, the others to deal with, the capture apart', () => {
    const ctrl = opened();

    assert.deepEqual(states(ctrl), { found: 31, notfound: 9, empty: 1 });
    const found = lines.readAll(ctrl).filter((l) => l.state === 'found');
    assert.ok(found.every((l) => l.checked && l.chosen.length === 1), 'proposed, checked, one place');

    const sections = lines.sections(ctrl);
    assert.deepEqual(sections.map((s) => [s.state, s.total]), [['found', 31], ['notfound', 9], ['empty', 1]]);
    assert.equal(sections[0].writing, 'clef');
});

test('the capture cannot be checked: there is nothing to link', () => {
    const ctrl = lines.check(opened(), 'Hide the Key', true);

    assert.equal(lines.read(ctrl, 'Hide the Key').checked, false);
    assert.equal(lines.gestures(ctrl), 0);
});

test('selecting « clefs » in a line: the question, said how many lines it would make match, then they pass to found at once', () => {
    let ctrl = opened();
    const key = 'Find another Key (1)';
    const text = lines.read(ctrl, key).text;

    const selected = lines.selectWords(ctrl, key, text.indexOf('clefs'), 'clefs'.length);
    assert.equal(selected.problem, null);
    assert.deepEqual(selected.question && [selected.question.entry, selected.question.text], ['Key', 'clefs'], 'not a writing the term knows: the question');
    assert.deepEqual(lines.previewForm(selected.ctrl, 'clefs'), { matches: 5 }, 'said BEFORE the answer: the five other lines');

    const answered = lines.answerQuestion(selected.ctrl, key, selected.question, ALL_TEXTS);
    ctrl = answered.ctrl;
    assert.equal(answered.flipped.length, 5);
    assert.deepEqual(ctrl.term.forms.map((f) => [f.id, f.text]), [['f1', 'clefs']], 'a form of the TERM, given once');
    assert.equal(lines.read(ctrl, key).state, 'found');
    assert.equal(lines.read(ctrl, key).touched, true, 'hers');
    assert.deepEqual(states(ctrl), { found: 37, notfound: 3, empty: 1 });
});

test('« only this line »: the words stay that line\'s own, the term is not given a form', () => {
    const ctrl = opened();
    const key = 'Find another Key (1)';
    const text = lines.read(ctrl, key).text;
    const selected = lines.selectWords(ctrl, key, text.indexOf('clefs'), 5);
    const answered = lines.answerQuestion(selected.ctrl, key, selected.question, ONLY_THIS_TEXT);

    assert.deepEqual(answered.ctrl.term.forms, []);
    assert.deepEqual(answered.flipped, []);
    const written = lines.writes(answered.ctrl).lines.find((l) => l.key === key);
    assert.equal(written.fields.links[0].own, 'clefs');
});

test('Unlink: the line leaves the batch, is kept in the line, and is undone on the line', () => {
    let ctrl = opened();
    const key = 'Press a piano Key';

    ctrl = lines.unlinkLine(ctrl, key).ctrl;
    assert.equal(lines.read(ctrl, key).state, 'refused');
    assert.deepEqual(lines.writes(ctrl).lines.find((l) => l.key === key).fields.unlinked, [{ to: 'Key' }]);

    ctrl = lines.undo(ctrl, key);
    assert.equal(lines.read(ctrl, key).state, 'notfound');
    assert.equal(lines.writes(ctrl).lines.some((l) => l.key === key), false);
});

test('the true value for one line: corrected where it stands, read again, and found if it now writes the term', () => {
    let ctrl = opened();
    const key = 'Use the Key here';

    ctrl = lines.correct(ctrl, key, 'Utilisez la clef ici.');
    const line = lines.read(ctrl, key);
    assert.equal(line.state, 'found');
    assert.equal(line.corrected, true);

    const written = lines.writes(ctrl).lines.find((l) => l.key === key);
    assert.equal(written.value, 'Utilisez la [!g*0] ici.');
    assert.equal(written.how, 'linked');
});

test('Apply (N): the whole conversation — 31 found, 6 by a form, 1 corrected, 1 unlinked, the rest untouched', () => {
    let ctrl = opened();
    const plural = 'Find another Key (1)';
    const text = lines.read(ctrl, plural).text;
    const selected = lines.selectWords(ctrl, plural, text.indexOf('clefs'), 5);
    ctrl = lines.answerQuestion(selected.ctrl, plural, selected.question, ALL_TEXTS).ctrl;
    ctrl = lines.unlinkLine(ctrl, 'Press a piano Key').ctrl;
    ctrl = lines.correct(ctrl, 'Use the Key here', 'Utilisez la clef ici.');

    const out = lines.writes(ctrl);

    assert.deepEqual(out.problems, []);
    assert.equal(out.n, 1 + 31 + 6 + 1 + 1, 'the term line and each line written');
    assert.equal(out.term.key, 'Key');
    assert.equal(out.term.value, 'clef');
    assert.deepEqual(out.term.fields, { term: true, forms: { f1: 'clefs' } });
    assert.equal(out.lines.some((l) => l.key === 'Press any Key'), false, 'a line left alone is not written');
    assert.equal(out.lines.some((l) => l.key === 'Hide the Key'), false, 'nor the capture');

    const by = (key) => out.lines.find((l) => l.key === key).fields.links[0].by;
    assert.equal(by('Pick up the Key (1)'), lines.LINK_AUTHOR.accepted, 'found and left checked: the machine\'s');
    assert.equal(by('Find another Key (2)'), lines.LINK_AUTHOR.accepted, 'passed to found by the form she gave: still left checked');
    assert.equal(by(plural), lines.LINK_AUTHOR.touched, 'the line she selected in: hers');
    assert.equal(by('Use the Key here'), lines.LINK_AUTHOR.touched, 'corrected by her');
    assert.deepEqual(lines.LINK_AUTHOR, { touched: 'H', accepted: 'A' });

    const second = out.lines.find((l) => l.key === 'Find another Key (2)');
    assert.equal(second.fields.links[0].form, 'f1');
    assert.equal(second.value, "Trouvez d'autres [!g*0] (2).");
});

test('a section\'s box acts on ALL its lines, and an unchecked line is not written', () => {
    let ctrl = opened();
    ctrl = lines.checkSection(ctrl, 'found:0', false);

    assert.equal(lines.sections(ctrl)[0].checked, 0);
    const out = lines.writes(ctrl);
    assert.equal(out.lines.length, 0);
    assert.equal(out.n, 1, 'only the term line');
    assert.equal(lines.gestures(ctrl), 31, 'and the window knows there are gestures waiting');

    ctrl = lines.checkSection(ctrl, 'found:0', true);
    assert.equal(lines.writes(ctrl).lines.length, 31);
});

test('a line with more places than the source cites asks to choose; one that cites the term as many times links them all', () => {
    const local = {};
    const sixRows = [];
    const put = (source, translation, cited) => { local[source] = { v: translation, t: 'A' }; sixRows.push({ key: source, line: local[source], cited }); };
    put('A Key', 'Une clef et une clef.', 1);
    put('One Key, another Key', 'Une clef, une autre clef.', 2);
    const term = termEdit.setWord(termEdit.openNew('Key', ''), 'clef');
    let ctrl = lines.open({ term, original: {}, rows: sixRows, fileFormat: 2, casing, entryOf: (k) => local[k], findPlaces });

    assert.equal(lines.read(ctrl, 'A Key').state, 'several');
    assert.equal(lines.read(ctrl, 'A Key').checked, false);
    assert.equal(lines.read(ctrl, 'One Key, another Key').state, 'found');
    assert.deepEqual(lines.read(ctrl, 'One Key, another Key').chosen, [0, 1], 'cited twice: both places');

    ctrl = lines.choosePlace(ctrl, 'A Key', 1);
    assert.deepEqual(lines.read(ctrl, 'A Key').chosen, [1]);
    assert.equal(lines.read(ctrl, 'A Key').checked, true);
    assert.deepEqual(lines.read(lines.choosePlace(ctrl, 'A Key', 0), 'A Key').chosen, [1], 'the source cites the term once: not two places');

    const out = lines.writes(ctrl);
    assert.equal(out.lines.find((l) => l.key === 'A Key').value, 'Une clef et une [!g*0].');
    assert.equal(out.lines.find((l) => l.key === 'One Key, another Key').value, 'Une [!g*0], une autre [!g*1].');
});

test('seeing a term that exists: the lines already linked are not written again, and one can be unlinked', () => {
    const local = {
        Key: { v: 'clef', t: 'V', term: true },
        'Take the Key': { v: 'Prenez la [!g*0].', t: 'A', links: [{ to: 'Key', by: 'A', was: 'clef' }] },
        'Hide the Key': { v: 'Cachez la clef.', t: 'A' },
    };
    const there = [{ key: 'Take the Key', line: local['Take the Key'] }, { key: 'Hide the Key', line: local['Hide the Key'] }];
    const term = termEdit.open('Key', local.Key, 2);
    let ctrl = lines.open({ term, original: local.Key, rows: there, fileFormat: 2, casing, entryOf: (k) => local[k], findPlaces });

    assert.equal(lines.read(ctrl, 'Take the Key').state, 'linked');
    assert.equal(lines.read(ctrl, 'Hide the Key').state, 'found', 'the term applied to one more line: the optimisation, by hand');

    let out = lines.writes(ctrl);
    assert.deepEqual(out.lines.map((l) => l.key), ['Hide the Key']);
    assert.equal(out.term, null, 'the term is as it was');
    assert.equal(out.n, 1);

    ctrl = lines.unlinkLine(ctrl, 'Take the Key').ctrl;
    out = lines.writes(ctrl);
    const written = out.lines.find((l) => l.key === 'Take the Key');
    assert.equal(written.value, 'Prenez la clef.', 'the words stay, the marker goes');
    assert.deepEqual(written.fields.unlinked, [{ to: 'Key' }]);
});

test('changing the word of the term reads every line again; the places chosen are forgotten', () => {
    let ctrl = opened();
    assert.equal(lines.read(ctrl, 'Pick up the Key (1)').state, 'found');

    ctrl = lines.withTerm(ctrl, termEdit.setWord(ctrl.term, 'touche'));
    assert.equal(lines.read(ctrl, 'Pick up the Key (1)').state, 'notfound');
    assert.equal(lines.read(ctrl, 'Press any Key').state, 'found');
});

// ── Another term, longer, holds the same words (finding.md §9) ──────────

test('« Star Coin » and « Coin » in one line: the shorter term is not offered the place the longer one takes', () => {
    const word = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'word-glue.json'), 'utf8'));
    const local = { 'Take the Star Coin': { v: 'Prenez la pièce stellaire.', t: 'A' } };
    const row = [{ key: 'Take the Star Coin', line: local['Take the Star Coin'], cited: 1 }];
    const starCoin = { key: 'Star Coin', v: 'pièce stellaire', forms: {} };
    const open = (termKey, word2, others) => lines.open({
        term: termEdit.setWord(termEdit.openNew(termKey, ''), word2), original: {}, rows: row, fileFormat: 2, casing,
        entryOf: (k) => local[k], findPlaces: makeFinder({ casing, glue: makeWordGlue(word), othersCitedBy: () => others }),
    });

    // « Coin » alone would find « pièce » inside « pièce stellaire »: the longer term, cited by the same source, has it
    assert.equal(lines.read(open('Coin', 'pièce', []), 'Take the Star Coin').state, 'found', 'alone, it would');
    assert.equal(lines.read(open('Coin', 'pièce', [starCoin]), 'Take the Star Coin').state, 'notfound', 'with the longer term cited, it does not');
    // and the longer term keeps its place against the shorter one
    assert.equal(lines.read(open('Star Coin', 'pièce stellaire', [{ key: 'Coin', v: 'pièce', forms: {} }]), 'Take the Star Coin').state, 'found');
});

test('a candidate writing is a place like the others: the words about to be selected are looked for, not yet a form', () => {
    const ctrl = opened();
    assert.equal(lines.previewForm(ctrl, 'clefs').matches, 6, 'six lines write « clefs »: the preview, before anything is answered');
    assert.deepEqual(ctrl.term.forms, [], 'and the term was not changed by asking');
});

// ── The count of times the source cites the term ────────────────────────

test('the source cites the term twice, the translation writes it once: found, one place, no alert', () => {
    const local = { 'Three coins and two coins': { v: 'Trois pièces et deux.', t: 'A' } };
    const ctrl = lines.open({
        term: termEdit.setWord(termEdit.openNew('Coin', ''), 'pièces'), original: {}, rows: [{ key: 'Three coins and two coins', line: local['Three coins and two coins'], cited: 2 }],
        fileFormat: 2, casing, entryOf: (k) => local[k], findPlaces,
    });
    const line = lines.read(ctrl, 'Three coins and two coins');
    assert.equal(line.state, 'found');
    assert.equal(line.places.length, 1);
    assert.equal(line.chosen.length, 1);
});

test('the source cites the term once, the translation writes it twice: several, the person chooses one', () => {
    const local = { 'One coin': { v: 'Une pièce, une autre pièce.', t: 'A' } };
    const ctrl = lines.open({
        term: termEdit.setWord(termEdit.openNew('Coin', ''), 'pièce'), original: {}, rows: [{ key: 'One coin', line: local['One coin'], cited: 1 }],
        fileFormat: 2, casing, entryOf: (k) => local[k], findPlaces,
    });
    const line = lines.read(ctrl, 'One coin');
    assert.equal(line.state, 'several');
    assert.equal(line.places.length, 2);
    assert.equal(line.chosen.length, 0);
    const after = lines.choosePlace(ctrl, 'One coin', 1);
    assert.equal(lines.read(after, 'One coin').chosen.length, 1);
});

// ── A refusal the file already holds ────────────────────────────────────

test('« Link » on a line that is « not this term »: the refusal is lifted, written and counted', () => {
    const local = { 'Press any Key': { v: 'Appuyez sur une clef.', t: 'A', unlinked: [{ to: 'Key' }] } };
    const ctrl = lines.open({
        term: termEdit.setWord(termEdit.openNew('Key', ''), 'clef'), original: {}, rows: [{ key: 'Press any Key', line: local['Press any Key'], cited: 1 }],
        fileFormat: 2, casing, entryOf: (k) => local[k], findPlaces,
    });
    assert.equal(lines.read(ctrl, 'Press any Key').state, 'refused');
    assert.equal(lines.writes(ctrl).lines.length, 0, 'a refusal left alone writes nothing');

    const lifted = lines.reinstate(ctrl, 'Press any Key');
    assert.equal(lines.read(lifted, 'Press any Key').state, 'found');
    const written = lines.writes(lifted);
    assert.equal(written.lines.length, 1);
    assert.deepEqual((written.lines[0].fields.unlinked ?? []), [], 'the refusal is gone from the line');
    assert.equal(written.lines[0].fields.links.length, 1, 'and the term is linked');

    const back = lines.undo(lifted, 'Press any Key');
    assert.equal(lines.read(back, 'Press any Key').state, 'refused');
});

test('a controller answers once per line for as long as it lives (the window reads it on every draw)', () => {
    const ctrl = opened();
    assert.strictEqual(lines.read(ctrl, 'Hide the Key'), lines.read(ctrl, 'Hide the Key'));
    assert.notStrictEqual(lines.read(ctrl, 'Hide the Key'), lines.read(lines.withTerm(ctrl, ctrl.term), 'Hide the Key'));
});

// ── A line of the list written elsewhere ────────────────────────────────

test('a line written in its own window is read again, and the gestures on the OTHER lines stay', () => {
    let ctrl = opened();
    ctrl = lines.check(ctrl, 'Pick up the Key (1)', false);
    const other = lines.selectWords(ctrl, 'Find another Key (1)', lines.read(ctrl, 'Find another Key (1)').text.indexOf('clefs'), 'clefs'.length);
    ctrl = other.ctrl;

    // « Use the Key here » was not found; the person wrote « clef » in it, in the edit window of that line
    assert.equal(lines.read(ctrl, 'Use the Key here').state, 'notfound');
    ctrl = lines.correct(ctrl, 'Use the Key here', 'Utilisez la clef ici.');
    assert.equal(lines.read(ctrl, 'Use the Key here').corrected, true);

    const written = { v: 'Utilisez la clef ici et là.', t: 'H' };
    const next = lines.refreshRow(ctrl, 'Use the Key here', { line: written });

    const line = lines.read(next, 'Use the Key here');
    assert.equal(line.text, 'Utilisez la clef ici et là.');
    assert.equal(line.state, 'found', 'its state is recomputed from what it is now');
    assert.equal(line.touched, false);
    assert.equal(line.corrected, false, 'what was done in the list on this line is what the window wrote now');
    assert.equal(lines.read(next, 'Pick up the Key (1)').checked, false, 'the other lines keep their gestures');
    assert.equal(lines.read(next, 'Find another Key (1)').row.gesture, 'selected');
    assert.equal(lines.refreshRow(next, 'Not in the list', { line: written }), next, 'a line the list does not hold is nothing to it');
});

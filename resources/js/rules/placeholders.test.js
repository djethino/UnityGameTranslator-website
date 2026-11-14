/**
 * The editor's executor of the shared corpus — `node --test resources/js/rules/`, no framework,
 * like every other Checks project here.
 *
 * 🔴 Which operations the editor must hold is the manifest's business (`sides.editor` in
 * resources/corpus/manifest.json): this file fails when a listed operation has no dispatch, and
 * when a dispatch is not listed. The cases are the specification; the C# and the PHP answer the
 * same file. See common/corpus/README.md.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as placeholders from './placeholders.js';
import { isMetadataKey, isLine } from './translation-file.js';
import * as lineEndings from './line-endings.js';
import * as lineMarkers from './line-markers.js';
import * as lineWrites from './line-writes.js';
import * as linkReading from './link-reading.js';
import * as textDiff from './text-diff.js';
import * as passageBorder from './passage-border.js';
import * as linkEditing from './link-editing.js';
import * as lineEditing from './line-edit.js';
import { makeCasing } from './casing.js';
import { makeNamesFold } from './names-fold.js';
import * as mergeRules from './merge-rules.js';
import * as termChanges from './term-changes.js';
import * as templateIds from './template-ids.js';
import * as templateUses from './template-uses.js';
import { tagAfterPerson, tagOfWords } from './person-tag.js';
import { makeWordGlue } from './word-glue.js';
import * as citing from './cites.js';
import { actionFor } from './selection-action.js';
import { writtenIn } from './written-in.js';
import { writtenAmong, writingsOf } from './term-finder.js';
import * as termEdit from './term-edit.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = path.resolve(here, '..', '..', 'corpus');
const read = (relative) => JSON.parse(fs.readFileSync(path.join(corpus, relative), 'utf8'));

// ── link_editing: the corpus's form of a state, and back ──────────────────────────────────────────
// The corpus writes a state the way the C# checks read it (snake_case, defaults for what is absent:
// a passage with no `origin` is as it was shown, `open` false, `order` its position, a lost one's
// reason `Deleted`); the library holds camelCase and every link with its six members. The executor
// does the translation, the rules do not know it.
const entriesOf = (i) => (key) => i.entries?.[key];
const stateIn = (s) => ({
    text: s.text ?? '',
    format2: s.format2 ?? true,
    passages: (s.passages ?? []).map((p, index) => ({
        start: p.start,
        length: p.length,
        origin: 'origin' in p ? p.origin : (s.text ?? '').substr(p.start, p.length),
        open: p.open === true,
        order: p.order ?? index,
    })),
    links: (s.links ?? []).map(linkEditing.linkOf),
    lost: (s.lost ?? []).map((l, index) => ({
        words: l.words ?? '',
        origin: l.origin ?? l.words ?? '',
        link: linkEditing.linkOf(l.link),
        reason: l.reason ?? 'Deleted',
        order: l.order ?? index,
    })),
    unlinked: s.unlinked ?? [],
    newForms: (s.new_forms ?? []).map((f) => ({ entry: f.entry, id: f.id, text: f.text })),
    damaged: s.damaged === true,
});
const snake = (value) => {
    if (Array.isArray(value)) return value.map(snake);
    if (value !== null && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, inner]) =>
            [key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), snake(inner)]));
    }
    return value;
};
const act = (result) => snake(result);

/** A draft as the corpus writes it, as the library holds it. */
const draftIn = (s) => ({
    key: s.key, word: s.word, wordTouched: s.word_touched === true,
    forms: (s.forms ?? []).map((f) => ({ id: f.id, text: f.text, added: f.added === true })),
    selected: s.selected ?? null, isNew: s.is_new === true, becomes: s.becomes === true,
    ...(s.proposal === undefined ? {} : { proposal: s.proposal }),
    original: { v: s.original?.v ?? '', forms: (s.original?.forms ?? []).map((f) => ({ id: f.id, text: f.text, added: false })) },
});

const casing = makeCasing(JSON.parse(fs.readFileSync(path.join(corpus, 'data', 'first-letter.json'), 'utf8')));
const folding = makeNamesFold(JSON.parse(fs.readFileSync(path.join(corpus, 'data', 'simple-capital.json'), 'utf8')));
const glue = makeWordGlue(JSON.parse(fs.readFileSync(path.join(corpus, 'data', 'word-glue.json'), 'utf8')));
const casingOf = (i) => (i.casing === 'first-letter' ? casing : {});

/**
 * line_edit/run: a script of gestures over ONE conversation (the state is never compared, only what each gesture
 * that SAYS something said, in order). `type` and `answer` say nothing; a question the editor kept is the one
 * `finish` handed back.
 */
function runLineEdit(i) {
    const entryOf = (key) => i.entries?.[key];
    const hasList = (name) => (i.lists ?? []).includes(name);
    const cas = casingOf(i);
    let edit = lineEditing.openEdit({ key: i.key, line: i.line, current: i.current ?? null, fileFormat: i.file_format ?? 2, entryOf, casing: cas });
    const said = [];

    for (const step of i.steps) {
        if (step.do === 'type') edit = lineEditing.type(edit, step.text);
        else if (step.do === 'answer') edit = lineEditing.answer(edit, step.choice, entryOf, cas);
        else if (step.do === 'waiting') said.push({ do: 'waiting', question: lineEditing.waiting(edit, entryOf, cas) });
        else if (step.do === 'preview') said.push({ do: 'preview', ...snake(lineEditing.preview(edit, entryOf, cas)) });
        else if (step.do === 'unlink' || step.do === 'link' || step.do === 'mark_read') {
            const done = step.do === 'unlink' ? lineEditing.unlinkPassage(edit, step.passage, entryOf, cas)
                : step.do === 'link' ? lineEditing.linkSelection(edit, step.start, step.length, step.term, step.form ?? null, entryOf, cas)
                    : lineEditing.markRead(edit, entryOf, cas);
            edit = done.edit;
            said.push({ do: step.do, problem: done.problem });
        } else if (step.do === 'finish') {
            const result = lineEditing.finish(edit, entryOf, cas, hasList);
            if (result.kind === 'question') {
                edit = result.edit;
                said.push({ do: 'finish', kind: 'question', question: result.question });
            } else if (result.kind === 'write') {
                said.push({ do: 'finish', kind: 'write', lines: result.lines.map((line) => ({ ...line.fields, v: line.value, t: line.tag, key: line.key })) });
            } else {
                said.push({ do: 'finish', ...result });
            }
        } else {
            throw new Error(`unknown gesture ${step.do}`);
        }
    }
    return said;
}

/** rule/op → what the EDITOR answers. One line per operation, calling the rule and nothing else. */
const held = {
    'translation_file_keys/is_metadata_key': (i) => isMetadataKey(i.key ?? ''),
    'translation_file_keys/is_line': (i) => isLine(i.key ?? '', i.line_shaped === true),
    'line_endings/to_lf': (i) => lineEndings.toLf(i.text ?? null),
    'line_endings/of_line': (i) => {
        const line = lineEndings.ofLine(i.line ?? {});
        // The corpus lists the refused entries by key; the file holds them as {to}
        if (Array.isArray(line.unlinked)) line.unlinked = line.unlinked.map((item) => item?.to ?? item);
        return line;
    },
    'line_markers/link_numbers': (i) => lineMarkers.linkNumbers(i.text ?? null),
    'line_markers/closed_slots': (i) => lineMarkers.closedSlots(i.text ?? null),
    'line_markers/open_slots': (i) => lineMarkers.openSlots(i.text ?? null),
    'line_markers/open_slot_ref': (i) => lineMarkers.openSlotRef(i.agrees ?? null),
    // `casing: first-letter` hands in the socle's rule, read from ITS table (casing.js): the editor's
    // answers are the table's, never the runtime's `toUpperCase`.
    'line_writes/refusal': (i) => lineWrites.refusal(i.key, i.line, i.file_format, (key) => i.entries?.[key], (name) => (i.lists ?? []).includes(name), i.by_machine === true, i.previous ?? null),
    'casing/upper_first': (i) => casing.upperFirst(i.text ?? null),
    'casing/lower_first': (i) => casing.lowerFirst(i.text ?? null),
    'link_reading/read': (i) => {
        const read = linkReading.readLink(i.link, (key) => i.entries?.[key], casingOf(i));
        return { text: read.text, source: read.source, case_not_applied: read.caseNotApplied };
    },
    'link_reading/needs_review': (i) => linkReading.needsReview(i.link, { text: i.read_text, source: i.source }),
    'term_changes/impact': (i) => termChanges.impact(i.entry_key, i.lines, i.lists ?? {}, i.after ?? null, casing),
    'template_uses/key': (i) => templateUses.keyOf(i.template_id, i.list),
    'template_uses/template_of': (i) => templateUses.templateOf(i.key),
    'template_uses/for': (i) => templateUses.forEntry(i.line, i.template_id, i.list),
    'line_edit/run': runLineEdit,
    'line_edit/term_choices': (i) => lineEditing.termChoices(i.file, i.query, folding, i.limit ?? 50),
    'line_edit/tag_of_words': (i) => tagOfWords(i.stored ?? null, i.written, i.proposal ?? null),
    'line_edit/tag_after_person': (i) => tagAfterPerson(i.stored ?? null),
    'template_ids/of': (i) => templateIds.templateIdOf(i.key ?? ''),
    'link_finding/cites': (i) => citing.cites(citing.buildIndex(i.terms, casing), i.source, i.unlinked ?? null, glue),
    'link_finding/written_in': (i) => writtenIn(i.text, i.writings, i.claimed ?? null, casing, glue),
    // term_edit: the corpus writes a draft in snake_case; the library holds camelCase
    'term_edit/open': (i) => snake(termEdit.open(i.key, i.line, i.file_format)),
    'term_edit/open_new': (i) => snake(termEdit.openNew(i.key, i.selected, i.existing)),
    'term_edit/rebase': (i) => snake(termEdit.rebase(draftIn(i.state), i.line)),
    'term_edit/set_key': (i) => snake(termEdit.setKey(draftIn(i.state), i.text, i.existing)),
    'term_edit/set_word': (i) => snake(termEdit.setWord(draftIn(i.state), i.text)),
    'term_edit/propose_word': (i) => snake(termEdit.proposeWord(draftIn(i.state), i.text)),
    'term_edit/set_form': (i) => snake(termEdit.setForm(draftIn(i.state), i.id, i.text)),
    'term_edit/add_form': (i) => snake(termEdit.addForm(draftIn(i.state))),
    'term_edit/remove_form': (i) => snake(termEdit.removeForm(draftIn(i.state), i.id)),
    'term_edit/blockers': (i) => termEdit.blockers(draftIn(i.state), i.id, i.file),
    'term_edit/changes': (i) => termEdit.changes(draftIn(i.state)),
    'term_edit/count': (i) => termEdit.count(draftIn(i.state)),
    'term_edit/problem': (i) => termEdit.problem(draftIn(i.state), (key) => i.lookup?.[key]),
    'term_edit/after': (i) => termEdit.after(draftIn(i.state), i.original),
    'term_edit/effect': (i) => {
        const effect = termEdit.effect(draftIn(i.state), i.original, i.file, i.lists ?? {}, casingOf(i));
        return { texts: effect.texts, review: effect.review, uses: effect.uses, forms_to_redo: effect.formsToRedo };
    },
    'term_edit/write': (i) => {
        const written = termEdit.write(draftIn(i.state), i.original);
        return written === null ? null : { ...snake({ ...written, fields: undefined }), fields: written.fields };
    },
    'link_finding/written_among': (i) => writtenAmong(i.text, i.term_key, i.writings, i.others ?? [], i.claimed ?? null, casing, glue),
    'link_finding/writings_of': (i) => writingsOf(i.line),
    'link_finding/cited_whole': (i) => citing.citedWhole(i.terms, i.words, i.unlinked ?? null, casing, glue),
    'selection_action/for': (i) => actionFor(i.words, (key) => i.file[key], i.file_format, (text) => {
        const refused = (i.file[text]?.unlinked ?? []).map((item) => item?.to ?? item);
        return citing.citedWhole(i.terms, text, refused, casing, glue);
    }),
    'word_glue/is_glued': (i) => glue.isGlued(i.code_point),
    'word_glue/edge_before': (i) => glue.edgeBefore(i.text, i.index),
    'word_glue/edge_after': (i) => glue.edgeAfter(i.text, i.index),
    'merge/same': (i) => mergeRules.same(i.a, i.b),
    'merge/same_formats': (i) => mergeRules.sameFormats(i.a, i.a_format, i.b, i.b_format),
    'text_diff/hunk': (i) => {
        const h = textDiff.hunk(i.old ?? '', i.new ?? '');
        return h === null ? null : { old_start: h.oldStart, old_end: h.oldEnd, new_start: h.newStart, new_end: h.newEnd };
    },
    'passage_border/touches': (i) => passageBorder.touches(i.hunk_start, i.hunk_end, i.passage_start, i.passage_end, i.open === true),
    'passage_border/straddles': (i) => passageBorder.straddles(i.hunk_start, i.hunk_end, i.passage_start, i.passage_end, i.open === true),
    'passage_border/stays_open': (i) => passageBorder.staysOpen(i.hunk_start, i.hunk_end, i.passage_start, i.passage_end, i.open === true),
    'passage_border/absorbed_at': (i) => passageBorder.absorbedAt(i.text ?? '', i.start, i.end, i.writing ?? ''),
    'link_editing/show': (i) => snake(linkEditing.show(i.line, i.file_format ?? 2, entriesOf(i), casingOf(i))),
    'link_editing/view': (i) => snake(linkEditing.view(stateIn(i.state), entriesOf(i), casingOf(i))),
    'link_editing/step': (i) => snake(i.steps.reduce((state, text) => linkEditing.step(state, text), stateIn(i.state))),
    'link_editing/settle': (i) => snake(linkEditing.settle(stateIn(i.state), entriesOf(i), casingOf(i))),
    'link_editing/next_question': (i) => linkEditing.nextQuestion(stateIn(i.state), entriesOf(i), casingOf(i)),
    'link_editing/answer': (i) => snake(linkEditing.answer(stateIn(i.state), i.question, i.answer, entriesOf(i), casingOf(i))),
    'link_editing/unlink': (i) => act(linkEditing.unlink(stateIn(i.state), i.passage, entriesOf(i), casingOf(i))),
    'link_editing/link_to': (i) => act(linkEditing.linkTo(stateIn(i.state), i.start, i.length, i.entry, i.form ?? null, entriesOf(i), casingOf(i))),
    'link_editing/mark_as_read': (i) => act(linkEditing.markAsRead(stateIn(i.state), entriesOf(i), casingOf(i))),
    'link_editing/resume': (i) => snake(linkEditing.resume(stateIn(i.original), stateIn(i.current), entriesOf(i), casingOf(i))),
    'placeholders/frozen_sequences': (i) => placeholders.frozenSequences(i.source ?? ''),
    'placeholders/accepts_edit': (i) => placeholders.acceptsEdit(i.source ?? '', i.edited ?? ''),
    // The facts a screen words in its own language: the shape of the site's editProblems, taken as the socle's EditFaults
    'placeholders/edit_faults': (i) => placeholders.editProblems(i.source ?? '', i.edited ?? ''),
    'placeholders/tokens': (i) => placeholders.tokens(i.text ?? ''),
    'placeholders/invented': (i) => placeholders.invented(i.source ?? '', i.translation),
    'placeholders/tally': (i) => placeholders.tally(i.text ?? ''),
};

/**
 * 🔴 What the manifest lists for the editor and this file does NOT hold yet — written, not silent
 * (2026-11-13). Each is a port to come; the test below is a ratchet: it fails the day one of them is
 * held, until it is taken off this list, and it fails if the list names something the manifest does
 * not.
 *
 * - `line_writes/refusal`, `template_ids/of`: with the saving of an edited line (the editor asks what
 *   any writer owes the file; `template_ids` is only needed to CALCULATE an id, which reading and
 *   stepping never do).
 * - `term_changes/impact`: the term window's « what does changing this word touch » — not asked yet.
 * - Held since this file's last change: text_diff, passage_border, link_editing, link_reading,
 *   line_markers, line_endings, and the format 2 cases of placeholders.
 * - The case rule is NOT here as an operation: it is a parameter (`casing`) every rule takes, absent
 *   until the socle writes THE rule (generated Unicode tables, no language). The page must not give a
 *   browser's.
 */
const WAITING = [];

const manifest = read('manifest.json');
const listed = [];
for (const [rule, ops] of Object.entries(manifest.sides?.editor ?? {})) {
    for (const op of ops) listed.push(`${rule}/${op}`);
}

test('the manifest and the dispatch name the same operations', () => {
    const dispatched = Object.keys(held);
    assert.deepEqual(WAITING.filter((id) => !listed.includes(id) || dispatched.includes(id)), [],
        'WAITING names something the manifest no longer lists, or something this file now holds: take it off the list');
    assert.deepEqual(listed.filter((id) => !dispatched.includes(id) && !WAITING.includes(id)), [],
        'LISTED FOR THE EDITOR, NOT HELD: the manifest says the editor answers these and nothing here does');
    assert.deepEqual(dispatched.filter((id) => !listed.includes(id)), [],
        'HELD, NOT LISTED: an operation answered here that the manifest does not know the editor holds');
    assert.ok(listed.length > 0, 'the editor holds nothing: the manifest was mis-read');
});

/**
 * The corpus's comparison, as the C# executor does it: scalars exact, lists exact in length and
 * order, objects PARTIAL — the keys the case names must match, the others are not judged.
 */
function agrees(expected, actual) {
    if (expected === null) return actual === null ? '' : `expected null, got ${show(actual)}`;
    if (Array.isArray(expected)) {
        if (!Array.isArray(actual)) return `expected a list, got ${show(actual)}`;
        if (actual.length !== expected.length) return `expected ${expected.length} item(s), got ${actual.length}: ${show(actual)}`;
        for (let i = 0; i < expected.length; i++) {
            const inner = agrees(expected[i], actual[i]);
            if (inner) return `item ${i}: ${inner}`;
        }
        return '';
    }
    if (typeof expected === 'object') {
        if ('approx' in expected) {
            const tol = expected.tol ?? 1e-9;
            return Math.abs(actual - expected.approx) <= tol ? '' : `expected ≈${expected.approx}, got ${show(actual)}`;
        }
        if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) return `expected an object, got ${show(actual)}`;
        for (const [key, value] of Object.entries(expected)) {
            if (!(key in actual)) return `no '${key}' in ${show(actual)}`;
            const inner = agrees(value, actual[key]);
            if (inner) return `'${key}': ${inner}`;
        }
        return '';
    }
    if (typeof expected === 'number') {
        return typeof actual === 'number' && Math.abs(actual - expected) < 1e-9 ? '' : `expected ${expected}, got ${show(actual)}`;
    }
    return actual === expected ? '' : `expected ${show(expected)}, got ${show(actual)}`;
}

const show = (value) => JSON.stringify(value);

for (const [rule, ops] of Object.entries(manifest.sides?.editor ?? {})) {
    const file = read(`rules/${rule}.json`);
    const byId = Object.fromEntries(file.cases.map((c) => [c.id, c]));

    for (const op of ops) {
        const id = `${rule}/${op}`;
        if (WAITING.includes(id)) continue;
        const call = held[id];
        const cases = file.cases.filter((c) => c.op === op);

        test(`${id} has a dispatch and cases`, () => {
            assert.ok(call, `${id} has no dispatch`);
            assert.ok(cases.length > 0, `${id} has no case in the corpus`);
        });
        if (!call) continue;

        for (const c of cases) {
            test(c.id, () => {
                assert.ok('out' in c, `${c.id}: the case has no 'out'`);
                const actual = call(c.in ?? {});
                const out = c.out;

                if (out && typeof out === 'object' && !Array.isArray(out) && 'same_as' in out) {
                    const other = byId[out.same_as];
                    assert.ok(other, `${c.id}: same_as names an unknown case '${out.same_as}'`);
                    const otherCall = held[`${rule}/${other.op}`];
                    assert.ok(otherCall, `${c.id}: same_as case '${other.id}' is an operation the editor does not hold`);
                    const detail = agrees(otherCall(other.in ?? {}), actual);
                    assert.equal(detail, '', `${c.id} — expected the answer of ${other.id}: ${detail} — ${c.why}`);
                    return;
                }
                if (out && typeof out === 'object' && !Array.isArray(out)) {
                    for (const relation of ['above', 'below', 'level']) {
                        if (!(relation in out)) continue;
                        const rhs = call(out[relation]);
                        const holds = relation === 'above' ? actual > rhs : relation === 'below' ? actual < rhs : actual === rhs;
                        assert.ok(holds, `${c.id} — expected ${actual} ${relation} ${rhs} — ${c.why}`);
                        return;
                    }
                }

                const detail = agrees(out, actual);
                assert.equal(detail, '', `${c.id} — ${detail} — ${c.why}`);
            });
        }
    }
}

/**
 * The lines of the term window: every line whose SOURCE cites the term, each in one state, and what applying
 * the term to them writes. Pure: no DOM, no network, nothing written — the window asks it what to draw and what
 * `Apply` sends. It is the same window for seeing, changing and making a term (conception §4.2, §4.3): the term
 * is `term-edit.js`, a line of the list is a SENTENCE edited by `line-edit.js` / `link-editing.js` — nothing of
 * their rules is written again here (selecting words to link, the question « form of the term / only this
 * text », unlinking, retyping the translation).
 *
 * 🔴 **Nothing of the socle's rules is written here either.** Which lines cite the term (`cites.js`) is given
 * in `rows`; where the term's writings are in a translation is `findPlaces`, handed in: the site holds no rule
 * of its own for it (the socle's operation for « the places of ONE term in ONE text »).
 *
 * States of a line — `linked` (already linked to this term) · `found` (a writing of the term is in its
 * translation, once for each time the source cites the term: proposed, checked) · `several` (more places than
 * the source cites: the person chooses) · `notfound` (no writing: the person selects the words that stand for
 * the term) · `empty` (no translation yet: nothing to link) · `refused` (« not this term »: kept in the line).
 */
import * as linkEditing from './link-editing.js';
import * as lineEditing from './line-edit.js';
import * as termEdit from './term-edit.js';

/**
 * Who laid the link. A line the person touched herself (selection, correction, choice of a form, unlinking)
 * is hers; a line merely left checked was found by the machine and accepted with the batch — a later
 * optimisation may look at it again. ONE place to change it.
 */
export const LINK_AUTHOR = Object.freeze({ touched: 'H', accepted: 'A' });

const asLine = (line) => (typeof line === 'string' ? { v: line } : (line ?? { v: '' }));

/** The term as the window would leave it, and the entries the rules read: the draft for the term, the file for the rest. */
const draftOf = (ctrl) => termEdit.after(ctrl.term, ctrl.original);
const entryOfFor = (ctrl) => {
    const draft = draftOf(ctrl);
    return (key) => (key === ctrl.term.key ? draft : ctrl.entryOf(key));
};

/**
 * @param term the state of `term-edit.js` (the word, the forms)
 * @param original the term's line as the file stores it (`{}` for a term that does not exist yet)
 * @param rows `[{key, line, current?, cited}]` — the lines whose source cites the term (`cited`: how many times), and the
 *        lines already linked to it, in the file's order; `current` is the line as already edited and waiting, when it is
 * @param entryOf (key) => a line of the file being written
 * @param hasList (name) => does the file hold a list of that name? (what the file is asked before a line is offered to be written)
 * @param findPlaces (term, text, {termKey, key, links, unlinked, passages}) => `[{start, length, form, case}]`: where the
 *        term's writings are in a text — term-finder.js, over the socle's operation
 * @returns the controller, or null for a file of the format 1 (there is no such window)
 */
export function open({ term, original, rows, fileFormat, casing = {}, entryOf, findPlaces, hasList = () => false }) {
    if (fileFormat < 2) return null;

    const ctrl = { term, original, fileFormat, casing, entryOf, findPlaces, hasList, order: [], rows: {} };
    for (const row of rows) {
        ctrl.order.push(row.key);
        ctrl.rows[row.key] = { key: row.key, line: asLine(row.line), current: row.current ?? null, cited: Math.max(row.cited ?? 1, 1), edit: null, gesture: null, chosen: null, checked: null, history: [] };
    }
    return ctrl;
}

// ── What a line is now ──────────────────────────────────────────────────

const editOf = (ctrl, row) => row.edit ?? lineEditing.openEdit({
    key: row.key, line: row.line, current: row.current, fileFormat: ctrl.fileFormat, entryOf: entryOfFor(ctrl), casing: ctrl.casing,
});

/**
 * One line, read: its state, its text in clear, the places of the term in it, which are chosen, whether it is
 * checked, whether the person touched it.
 */
export function read(ctrl, key) {
    // A controller is never changed, only replaced: what it says of a line stays true for as long as it lives
    let memo = readings.get(ctrl);
    if (memo === undefined) readings.set(ctrl, memo = new Map());
    let line = memo.get(key);
    if (line === undefined) memo.set(key, line = reading(ctrl, key));
    return line;
}

const readings = new WeakMap();

function reading(ctrl, key) {
    const row = ctrl.rows[key];
    const edit = editOf(ctrl, row);
    const st = edit.state;
    const termKey = ctrl.term.key;

    const storedLinked = edit.original.links.some((l) => l.to === termKey);
    const nowLinked = st.links.some((l) => l.to === termKey);
    const refusedNow = (st.unlinked ?? []).includes(termKey);
    const refusedBefore = (edit.original.unlinked ?? []).includes(termKey);
    const corrected = st.text !== edit.original.text;
    const touched = row.gesture !== null;

    const base = { key, row, edit, text: st.text, cited: row.cited, corrected, touched, places: [], chosen: [], checked: false };

    if (refusedNow && !nowLinked) return { ...base, state: 'refused', touched: touched || !refusedBefore };
    if (nowLinked) {
        // Linked in the file: nothing to do unless she touched it; linked just now (selection): hers
        return { ...base, state: storedLinked ? 'linked' : 'found', checked: row.checked ?? true, touched: touched || !storedLinked };
    }
    if (st.text.trim() === '') return { ...base, state: 'empty' };

    const places = ctrl.findPlaces(draftOf(ctrl), st.text, { termKey, key, links: st.links, unlinked: st.unlinked ?? [], passages: st.passages });
    if (places.length === 0) return { ...base, state: 'notfound' };

    if (places.length <= row.cited) {
        const chosen = row.chosen ?? places.map((_, i) => i);
        return { ...base, state: 'found', places, chosen, checked: row.checked ?? chosen.length > 0 };
    }
    const chosen = row.chosen ?? [];
    return { ...base, state: 'several', places, chosen, checked: chosen.length > 0 && (row.checked ?? true) };
}

/** Every line, read, in the file's order. */
export const readAll = (ctrl) => ctrl.order.map((key) => read(ctrl, key));

const SECTION_ORDER = ['linked', 'found', 'several', 'notfound', 'empty', 'refused'];

/**
 * The lines grouped by what was found in them: one section per writing (« pièce d'étoile » · 31, « pièces
 * d'étoile » · 12), then `several`, `notfound`, `empty` and `refused`. A section's box acts on ALL its lines.
 */
export function sections(ctrl) {
    const draft = draftOf(ctrl);
    const by = new Map();
    for (const line of readAll(ctrl)) {
        let form = null;
        if (line.state === 'found') {
            const place = line.places[line.chosen[0] ?? 0];
            const link = line.edit.state.links.find((l) => l.to === ctrl.term.key);
            form = place ? (place.form ?? '0') : (link ? (link.form ?? '0') : '0');
        }
        const id = line.state === 'found' ? `found:${form}` : line.state;
        if (!by.has(id)) {
            const writing = form === null ? null : (form === '0' ? draft.v : (draft.forms?.[form] ?? draft.v));
            by.set(id, { id, state: line.state, form, writing, keys: [], checked: 0 });
        }
        const section = by.get(id);
        section.keys.push(line.key);
        if (line.checked) section.checked++;
    }

    return [...by.values()]
        .map((section) => ({ ...section, total: section.keys.length }))
        .sort((a, b) => SECTION_ORDER.indexOf(a.state) - SECTION_ORDER.indexOf(b.state) || b.total - a.total);
}

// ── The acts ────────────────────────────────────────────────────────────

/** A line changed by an act, with what it was kept to undo. */
const replaced = (ctrl, key, changes) => {
    const row = ctrl.rows[key];
    const { history, ...before } = row;
    return { ...ctrl, rows: { ...ctrl.rows, [key]: { ...row, ...changes, history: [...history, before] } } };
};

/** Check or uncheck one line (a line that has nothing to link cannot be checked). */
export function check(ctrl, key, checked) {
    const line = read(ctrl, key);
    if (!['found', 'several', 'linked'].includes(line.state)) return ctrl;
    if (line.state === 'several' && checked && line.chosen.length === 0) return ctrl;
    return replaced(ctrl, key, { checked });
}

/** A section's box: ALL its lines, drawn or not. */
export function checkSection(ctrl, sectionId, checked) {
    const section = sections(ctrl).find((s) => s.id === sectionId);
    if (!section) return ctrl;
    return section.keys.reduce((next, key) => check(next, key, checked), ctrl);
}

/** On a `several` line: take or leave one of the places of the term in its translation. */
export function choosePlace(ctrl, key, index) {
    const line = read(ctrl, key);
    if (line.state !== 'several' && line.state !== 'found') return ctrl;
    if (index < 0 || index >= line.places.length) return ctrl;

    const chosen = line.chosen.includes(index) ? line.chosen.filter((i) => i !== index) : [...line.chosen, index].sort((a, b) => a - b);
    // The source cites the term that many times: no more places than it
    if (chosen.length > line.cited) return ctrl;
    return replaced(ctrl, key, { chosen, checked: chosen.length > 0, gesture: 'chosen' });
}

/**
 * `notfound`: the person selects, in the translation of the line, the words that stand for the term — the
 * very gesture of `Link to term` (line-edit.js). Returns the question when the words are not a writing the term
 * knows: « form of the term » or « only this line » (`answerQuestion`).
 */
export function selectWords(ctrl, key, start, length) {
    const row = ctrl.rows[key];
    const entryOf = entryOfFor(ctrl);
    const { edit, problem } = lineEditing.linkSelection(editOf(ctrl, row), start, length, ctrl.term.key, null, entryOf, ctrl.casing);
    if (problem) return { ctrl, question: null, problem };

    const question = lineEditing.waiting(edit, entryOf, ctrl.casing);
    return { ctrl: replaced(ctrl, key, { edit, gesture: 'selected', checked: true }), question, problem: null };
}

/**
 * How many lines a writing would make `found` — said BEFORE the person answers « form of the term » (« 6 texts
 * now match »): the lines with no writing found whose translation holds these words.
 */
export function previewForm(ctrl, words) {
    const added = termEdit.addForm(ctrl.term);
    const trial = { ...ctrl, term: termEdit.setForm(added, added.forms.at(-1).id, words) };
    let matches = 0;
    for (const key of ctrl.order) {
        if (read(ctrl, key).state !== 'notfound') continue;
        if (read(trial, key).state === 'found') matches++;
    }
    return { matches };
}

/**
 * The answer: `linkEditing.ALL_TEXTS` (the words become a written FORM of the term, and every line that writes
 * them once passes to `found` at once) or `linkEditing.ONLY_THIS_TEXT` (the line's own writing, which never
 * follows the term). Returns the lines that passed from `notfound` to `found`.
 */
export function answerQuestion(ctrl, key, question, choice) {
    const row = ctrl.rows[key];
    const entryOf = entryOfFor(ctrl);
    const before = new Set(ctrl.order.filter((k) => read(ctrl, k).state === 'notfound'));

    const answered = lineEditing.answer({ ...row.edit, question }, choice, entryOf, ctrl.casing);
    let term = ctrl.term;
    const forms = (answered.state.newForms ?? []).filter((f) => f.entry === ctrl.term.key);

    // The new writing belongs to the TERM, whose draft every line reads: it is moved there, once
    for (const form of forms) {
        const added = termEdit.addForm(term);
        term = termEdit.setForm(added, added.forms.at(-1).id, form.text);
    }
    const settled = { ...answered, state: { ...answered.state, newForms: (answered.state.newForms ?? []).filter((f) => f.entry !== ctrl.term.key) } };

    const next = replaced({ ...ctrl, term }, key, { edit: settled, gesture: 'selected', checked: true });
    const flipped = [...before].filter((k) => k !== key && read(next, k).state === 'found');
    return { ctrl: next, flipped };
}

/** `Unlink`: this line is not about this term (the piano's key): kept in the line, so the machine does not offer it again. */
export function unlinkLine(ctrl, key) {
    const row = ctrl.rows[key];
    const edit = editOf(ctrl, row);
    const termKey = ctrl.term.key;

    const index = edit.state.links.findIndex((l) => l.to === termKey);
    if (index >= 0) {
        const { edit: next, problem } = lineEditing.unlinkPassage(edit, index, entryOfFor(ctrl), ctrl.casing);
        if (problem) return { ctrl, problem };
        return { ctrl: replaced(ctrl, key, { edit: next, gesture: 'unlinked', checked: false }), problem: null };
    }

    const unlinked = [...(edit.state.unlinked ?? [])];
    if (!unlinked.includes(termKey)) unlinked.push(termKey);
    const next = { ...edit, state: { ...edit.state, unlinked } };
    return { ctrl: replaced(ctrl, key, { edit: next, gesture: 'unlinked', checked: false }), problem: null };
}

/**
 * `Link` on a line that is « not this term »: a refusal the file already holds is lifted. It is a decision, so
 * it is written (and counted), whatever the line is then — found, not found, empty.
 */
export function reinstate(ctrl, key) {
    const row = ctrl.rows[key];
    const edit = editOf(ctrl, row);
    const termKey = ctrl.term.key;
    if (!(edit.state.unlinked ?? []).includes(termKey)) return ctrl;

    const next = { ...edit, state: { ...edit.state, unlinked: edit.state.unlinked.filter((t) => t !== termKey) } };
    return replaced(ctrl, key, { edit: next, gesture: 'reinstated', chosen: null, checked: null });
}

/** « Give the true value for this line »: the translation is corrected where it stands, and read again like a typing in the edit window. */
export function correct(ctrl, key, text) {
    const row = ctrl.rows[key];
    const edit = lineEditing.type(editOf(ctrl, row), text);
    return replaced(ctrl, key, { edit, gesture: 'corrected', chosen: null, checked: null });
}

/** Undo the last act on a line (unchecking, unlinking, correcting, selecting). */
export function undo(ctrl, key) {
    const row = ctrl.rows[key];
    if (row.history.length === 0) return ctrl;

    const history = row.history.slice(0, -1);
    const previous = row.history[row.history.length - 1];
    return { ...ctrl, rows: { ...ctrl.rows, [key]: { ...previous, history } } };
}

/**
 * A line of the list was written elsewhere (the full edit window of that line, opened over this one): its state,
 * its text and its places are read again from what it is now; what the person had done to the OTHER lines stays.
 * To raise with the socle, step 5.
 */
export function refreshRow(ctrl, key, { line, current = null }) {
    const row = ctrl.rows[key];
    if (row === undefined) return ctrl;
    return { ...ctrl, rows: { ...ctrl.rows, [key]: { ...row, line: asLine(line), current, edit: null, gesture: null, chosen: null, checked: null, history: [] } } };
}

/** The term changed in the window (its word, a form): the lines are read again against it; the places chosen are forgotten. */
export function withTerm(ctrl, term) {
    const rows = {};
    for (const [key, row] of Object.entries(ctrl.rows)) {
        rows[key] = row.chosen !== null ? { ...row, chosen: null, checked: row.gesture === 'chosen' ? null : row.checked } : row;
    }
    return { ...ctrl, term, rows };
}

/** How many lines use a written form of the term in a link not yet written (its `Remove` is refused while they do). */
export function formUses(ctrl, formId) {
    let uses = 0;
    for (const key of ctrl.order) {
        const line = read(ctrl, key);
        if (line.state === 'found' && line.checked) {
            if (line.touched ? line.edit.state.links.some((l) => l.to === ctrl.term.key && l.form === formId) : line.places.some((p, i) => line.chosen.includes(i) && p.form === formId)) uses++;
        }
    }
    return uses;
}

// ── What Apply writes ───────────────────────────────────────────────────

/** Keep what each link of the line was before, except the one to this term, which is the author's of this act. */
const authors = (links, stored, termKey, author) => links.map((link) => {
    if (link.to === termKey) return { ...link, by: author };
    const was = stored.find((l) => l.to === link.to && l.form === (link.form ?? null) && (l.case ?? null) === (link.case ?? null));
    return was ? { ...link, by: was.by ?? link.by } : link;
});

/**
 * Everything Apply puts in the pending work, as ONE batch: the term's own line (when the window changed it, or
 * made it) and one line per line of the list the person's acts or the checked proposals write.
 *
 * @returns {{term: object|null, lines: Array<{key, value, tag, fields, how}>, problems: string[], n: number}}
 *          `n` is the N of `Apply (N)`: the lines written, the term's included
 */
export function writes(ctrl) {
    const entryOf = entryOfFor(ctrl);
    const termKey = ctrl.term.key;
    const lines = [];
    const problems = [];

    /** The places chosen become links, in the line's own edit (the words are a writing the term knows: no question) */
    const link = (key, edit, line) => {
        for (const index of line.chosen) {
            const place = line.places[index];
            const done = linkEditing.linkTo(edit.state, place.start, place.length, termKey, null, entryOf, ctrl.casing);
            if (done.problem) problems.push(`${key}: ${done.problem}`);
            else edit = { ...edit, state: done.state };
        }
        return edit;
    };

    for (const key of ctrl.order) {
        const line = read(ctrl, key);
        let edit = line.edit;
        let how = null;
        // A line the person touched is hers; one merely left checked was found by the machine and accepted with the batch
        const author = line.row.gesture === null ? LINK_AUTHOR.accepted : LINK_AUTHOR.touched;

        if (line.state === 'refused' && line.touched) how = 'unlinked';
        else if ((line.state === 'found' || line.state === 'several') && line.checked) {
            // Found by the rule and not linked yet: link it; linked just now by her selection: it is already
            if (!edit.state.links.some((l) => l.to === termKey)) edit = link(key, edit, line);
            how = 'linked';
        } else if (line.row.gesture === 'reinstated') how = 'reinstated';
        else if (line.corrected) how = 'corrected';

        if (how === null) continue;

        const outcome = lineEditing.finish(edit, entryOf, ctrl.casing, ctrl.hasList);
        if (outcome.kind === 'question') { problems.push(`${key}: answer-first`); continue; }
        if (outcome.kind === 'problem' || outcome.kind === 'refused') { problems.push(`${key}: ${outcome.code}`); continue; }
        if (outcome.kind === 'nothing') continue;

        const [sentence] = outcome.lines;
        const fields = { ...sentence.fields };
        if (fields.links) fields.links = authors(fields.links, edit.original.links, termKey, author);
        lines.push({ key, value: sentence.value, tag: sentence.tag, fields, how });
    }

    const term = termEdit.count(ctrl.term) > 0 ? termEdit.write(ctrl.term, ctrl.original) : null;
    return { term, lines, problems, n: (term === null ? 0 : 1) + lines.length };
}

/** Gestures waiting in the list (closing without Apply says so): lines touched, and proposals unchecked. */
export function gestures(ctrl) {
    let n = 0;
    for (const key of ctrl.order) {
        const row = ctrl.rows[key];
        if (row.gesture !== null || row.checked !== null) n++;
    }
    return n;
}

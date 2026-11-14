/**
 * Editing a term from its window: its word and its written forms. Pure: no DOM, no network, nothing
 * written — the page asks it what the window says and what Apply writes.
 *
 * 🔴 What it holds to (analyse/edition-glossaire-conception.md, §4.2 and R2, R3, R7):
 *  - ONE act writes: `write()` — `Apply (N)`, N being what changed in the window; nothing is written until
 *    then, and `Cancel` leaves everything as it was;
 *  - the impact is said BEFORE: how many texts change and how many are to be read again, from the socle's
 *    own rule (term-changes.js), never a count of this file's own;
 *  - a form a sentence cites cannot be removed, and the window says which before the click;
 *  - no sentence is written: they read the term through their link (R3), so the only line this writes is
 *    the term's own. A link made by a person follows the term like any other and becomes « to read again »
 *    (its `was` still names the words read when it was set); a link that carries the sentence's OWN
 *    writing (`own`) keeps it and never follows (link-reading.js). Nothing here touches a `was`, an `own`
 *    or a text: that is R2.
 */
import { impact as termImpact } from './term-changes.js';
import { closedSlots, linkNumbers, openSlots } from './line-markers.js';
import { acceptsEdit, invented } from './placeholders.js';
import { isMetadataKey, lineFields } from './translation-file.js';
import { tagOfWords } from './person-tag.js';

const own = Object.prototype.hasOwnProperty;

const formNumber = (id) => {
    const m = /^f([0-9]+)$/.exec(id);
    return m ? Number(m[1]) : 0;
};

/** The window for a term line, or null when it does not exist (a file of the format 1, a line that is gone). */
export function open(key, line, fileFormat) {
    if (fileFormat < 2 || line === null || line === undefined || typeof line !== 'object') return null;

    const forms = [];
    if (line.forms && typeof line.forms === 'object') {
        for (const [id, text] of Object.entries(line.forms)) forms.push({ id, text: String(text ?? ''), added: false });
    }

    return {
        key, word: String(line.v ?? ''), wordTouched: false, forms, selected: null, isNew: false, becomes: false,
        original: { v: String(line.v ?? ''), forms: forms.map((f) => ({ ...f })) },
    };
}

/**
 * The same draft, counted against another line: what Apply stages is the difference from the STORED
 * line, whatever was already staged when the window opened.
 */
export function rebase(state, line) {
    const forms = [];
    if (line.forms && typeof line.forms === 'object') {
        for (const [id, text] of Object.entries(line.forms)) forms.push({ id, text: String(text ?? ''), added: false });
    }
    return { ...state, original: { v: String(line.v ?? ''), forms } };
}

const formsOf = (line) => (line && line.forms && typeof line.forms === 'object'
    ? Object.entries(line.forms).map(([id, text]) => ({ id, text: String(text ?? ''), added: false })) : []);

/**
 * A term made from words a person selected: the source's (the key of the line) and the translation's
 * (its word). Nothing is written until `Apply`.
 *
 * 🔴 The key is very often a line the file ALREADY holds — the name of an object is its own line in the
 * inventory — and then it is not made twice: that line BECOMES a term (`term: true`), its translation
 * is proposed as the word, and the window says so. `existing` is that line, or nothing when the key is
 * new (the line is created). A key that is already a term is not for this window: it is opened.
 */
export function openNew(key, selected, existing) {
    const line = existing && typeof existing === 'object' ? existing : null;
    const forms = formsOf(line);

    return {
        key: String(key ?? '').trim(),
        selected: String(selected ?? '').trim(),
        word: line ? String(line.v ?? '') : String(selected ?? '').trim(),
        wordTouched: false,
        forms,
        isNew: true,
        becomes: line !== null,
        original: { v: line ? String(line.v ?? '') : '', forms: forms.map((f) => ({ ...f })) },
    };
}

/** The key was typed or corrected: the line it names is looked at again; a word the person wrote stays. */
export function setKey(state, text, existing) {
    const next = openNew(text, state.selected, existing);
    const keepsForms = state.wordTouched || state.forms.some((f) => f.added);

    return {
        ...next,
        key: String(text ?? ''),
        word: state.wordTouched ? state.word : next.word,
        wordTouched: state.wordTouched,
        forms: keepsForms ? state.forms : next.forms,
    };
}

export const setWord = (state, text) => ({ ...state, word: String(text ?? ''), wordTouched: true });

/**
 * The word is what the AI proposed: it is the word, and it is remembered as the proposal, so that saving it as it came
 * is the machine's writing (`write`: tag A) and retouching it is the person's. A later typing changes the word and
 * keeps the proposal (`setWord`).
 *
 * ⚠ **Nothing in the page calls this yet** — see person-tag.js `tagOfWords`: whether a proposal kept as it came is A is
 * the user's decision, not taken. Until then the window proposes nothing and writes what it always wrote.
 */
export const proposeWord = (state, text) => ({ ...setWord(state, text), proposal: String(text ?? '') });

export const setForm = (state, id, text) => ({
    ...state, forms: state.forms.map((form) => (form.id === id ? { ...form, text: String(text ?? '') } : form)),
});

/** A new form, empty, under the next free number of this term's forms. */
export function addForm(state) {
    let max = 0;
    for (const form of state.forms) max = Math.max(max, formNumber(form.id));
    for (const form of state.original.forms) max = Math.max(max, formNumber(form.id));

    return { ...state, forms: [...state.forms, { id: `f${max + 1}`, text: '', added: true }] };
}

export const removeForm = (state, id) => ({ ...state, forms: state.forms.filter((form) => form.id !== id) });

/**
 * Who needs a form: the sentences whose link names it, and the term's own `use` of a template. A form
 * added in this window is needed by nobody.
 *
 * @returns {{sentences: string[], template: boolean}}
 */
export function blockers(state, id, file) {
    const form = state.forms.find((f) => f.id === id);
    if (!form || form.added) return { sentences: [], template: false };

    const sentences = [];
    for (const [key, line] of Object.entries(file)) {
        if (key === state.key || !line || typeof line !== 'object' || !Array.isArray(line.links)) continue;
        if (line.links.some((link) => link.to === state.key && link.form === id)) sentences.push(key);
    }

    const termLine = own.call(file, state.key) ? file[state.key] : null;
    const use = termLine?.use && typeof termLine.use === 'object' ? Object.values(termLine.use) : [];
    const template = use.some((u) => u === id || (u && typeof u === 'object' && Object.values(u).includes(id)));

    return { sentences, template };
}

/** What changed in the window, one entry per word or form. */
export function changes(state) {
    const out = [];
    // A new term is ONE act (a line created, or a line marked): its word is part of it unless the line was there
    if (state.isNew) out.push({ kind: 'term' });
    if (state.word !== state.original.v && !(state.isNew && state.original.v === '')) out.push({ kind: 'word' });

    for (const form of state.forms) {
        const was = state.original.forms.find((f) => f.id === form.id);
        if (!was) out.push({ kind: 'form-added', id: form.id });
        else if (was.text !== form.text) out.push({ kind: 'form-text', id: form.id });
    }
    for (const was of state.original.forms) {
        if (!state.forms.some((f) => f.id === was.id)) out.push({ kind: 'form-removed', id: was.id });
    }

    return out;
}

/** The N of `Apply (N)`. */
export const count = (state) => changes(state).length;

/** Does the text hold a `[!g*N]`, a `[!L*…]` or a `[!T*N]`? (the markers the format 2 adds to a text) */
const holdsMarker = (text) => linkNumbers(text).length > 0 || closedSlots(text).length > 0 || openSlots(text).length > 0;

/** Why Apply cannot write what the window holds, or null. The order is the socle's (`TermEdit.Problem`). */
export function problem(state, lookup = () => undefined) {
    if (state.isNew) {
        const key = state.key.trim();
        if (key === '') return 'empty-key';
        // Not a text of the game: a name of the file, or a template, or one that already holds a marker
        if (isMetadataKey(key) || closedSlots(key).length > 0 || key.includes('[!')) return 'bad-key';
        const line = lookup(key);
        // Already a term: that window is opened, not made again
        if (line && line.term === true) return 'key-is-term';
        // A term does not cite another term (LineWrites): a text that holds links cannot become one
        if (line && ((Array.isArray(line.links) && line.links.length > 0) || String(line.v ?? '').includes('[!g*'))) return 'cites';
    }
    if (state.word.trim() === '') return 'empty-word';
    if (state.forms.some((form) => form.text.trim() === '')) return 'empty-form';
    // A marker of the format 2 typed in the word or a form is nobody's link: the file refuses it, said before the click
    if (holdsMarker(state.word)) return 'word-has-marker';
    if (state.forms.some((form) => holdsMarker(form.text))) return 'form-has-marker';
    // The game's own placeholders are the key's: the word keeps them all and adds none, a form adds none
    const key = state.key.trim();
    if (!acceptsEdit(key, state.word).accepted) return 'word-placeholders';
    if (state.forms.some((form) => invented(key, form.text).length > 0)) return 'form-placeholders';
    return null;
}

/** The term's line as it would be: its other fields untouched, its word and forms as the window holds them. */
export function after(state, original) {
    const line = { ...original, v: state.word };
    if (state.isNew) line.term = true;
    delete line.forms;
    if (state.forms.length > 0) {
        const forms = {};
        for (const form of state.forms) forms[form.id] = form.text;
        line.forms = forms;
    }
    return line;
}

/**
 * What the change does, said before it is applied — the socle's rule on the file as it stands, laid over
 * the line as the window would leave it.
 *
 * @param file `{key: line}` in the file's order (the file being written)
 * @param lists the game's lists, `{name: [values]}`
 */
export function effect(state, original, file, lists, casing = {}) {
    const lines = {};
    for (const [key, line] of Object.entries(file)) {
        if (line && typeof line === 'object' && !Array.isArray(line)) lines[key] = line;
    }
    lines[state.key] = original;

    const result = termImpact(state.key, lines, lists, after(state, original), casing);

    return {
        texts: result.uses.filter((use) => use.text_changes).length,
        review: result.uses.filter((use) => use.needs_review_after).length,
        uses: result.uses,
        formsToRedo: result.forms_to_redo,
    };
}

/**
 * What Apply writes: the term's own line and nothing else — or null when nothing changed.
 *
 * A changed word is a person's writing (tag H, but M and S stay: `person-tag.js`; a proposal of the AI kept as it came
 * would be A, and nothing proposes one yet); a change of forms alone keeps the tag the line has.
 * `fields` is the line's whole set of fields as it would be, the shape every write of a line takes.
 */
export function write(state, original) {
    if (count(state) === 0) return null;

    const line = after(state, original);
    const valueChanged = state.word !== String(original.v ?? '');

    return {
        key: state.isNew ? state.key.trim() : state.key,
        value: state.word,
        valueChanged,
        tag: valueChanged ? tagOfWords(original.t ?? null, state.word, state.proposal ?? null) : (original.t ?? 'H'),
        originalValue: original.v ?? '',
        originalTag: original.t ?? 'H',
        isNew: state.isNew === true,
        fields: lineFields(line),
    };
}

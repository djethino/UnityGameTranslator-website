/**
 * Editing a sentence that holds links — the whole conversation, pure. A port of `common/LineEditing.cs`, held to
 * resources/corpus/rules/line_edit.json (`run`, `term_choices`, `tag_after_person`).
 *
 * What the edit window of the three screens does, with no DOM: it opens a sentence of a file of the
 * format 2 (`openEdit`), is told every change of the text (`type`), draws what `preview` says, takes
 * the three acts of the person on a passage (`unlinkPassage`, `linkSelection`, `markRead`), asks the
 * questions saving needs (`finish` → `answer` → `finish`…) and, at the end, hands back the LINES to
 * write (`finish` → `write`). The rules are the socle's (link-editing.js, held to its corpus); this file
 * only keeps the state between two gestures and shapes what goes out.
 *
 * 🔴 **A file of the format 1 is opened as a plain text**: `show` reads it as it is (a `[!g*0]` in it is the game's),
 * `step` follows it with no passage, and what is written is its text with the tag a person gives. The three screens
 * do not open it at all (they ask the file's format first): the window then does what it always did.
 *
 * 🔴 **What leaves is the line ENTIRE** — `v`, and every other field of the line as the person left it
 * (links, refused entries, and what the line already held: term mark, forms, class…) — plus, when she
 * answered « All texts », the other line that changes (the TERM, with its new written form). Both go to
 * the server in the same request, which is one atomic write (refusalOfWrite asks all of them before
 * any is written): never two requests of which one could fail alone.
 *
 * The case functions are the callers' own (`casing`): this file gives none.
 */
import {
    show, view, step, settle, nextQuestion, answer as answerQuestion,
    unlink, linkTo, markAsRead, resume,
} from './link-editing.js';
import { refusal } from './line-writes.js';
import { tagAfterPerson } from './person-tag.js';

/** The fields a line holds besides its words, its tag and its order index — what an edit must carry over. */
const NOT_FIELDS = new Set(['v', 't', 'i']);

const fieldsOf = (line) => Object.fromEntries(
    Object.entries(line ?? {}).filter(([name]) => !NOT_FIELDS.has(name)));

/**
 * Open a sentence to edit it.
 *
 * @param key the line's key (the game's text)
 * @param line the line as the file holds it
 * @param current a line edited and waiting to be saved, or null
 * @param fileFormat the file's format
 * @param entryOf (key) => the line of an entry of THIS file
 */
export function openEdit({ key, line, current = null, fileFormat, entryOf, casing = {} }) {
    const asLine = (value) => (typeof value === 'string' ? { v: value } : (value ?? { v: '' }));
    const original = show(asLine(line), fileFormat, entryOf, casing);

    // `current` is a line already edited and waiting (not yet saved): the conversation resumes from it, while
    // « nothing changed » is still judged against what the FILE holds
    const state = current === null ? original : show(asLine(current), fileFormat, entryOf, casing);

    return { key, line: asLine(line), fileFormat, original, state, question: null, problem: null };
}

/** The text the field holds: the sentence in clear. */
export const textOf = (edit) => edit.state.text;

/**
 * The text of the field changed (a keystroke, a paste, an undo): one change, exact. The state is
 * replaced by what the rule returns; a question that was open is closed (the words moved under it).
 */
export function type(edit, text) {
    if (text === edit.state.text) return edit;

    return { ...edit, state: step(edit.state, text), question: null, problem: null };
}

/**
 * What the preview draws, beside the field: the text, its passages with how each reads and what it
 * waits for, and the passages the last changes LOST with their reason.
 *
 * `lost[].reason` is `Deleted` (all its words erased), `Straddled` (a change covered the term and
 * words around it: nothing is guessed) or `EntryGone` (the term no longer exists): codes, never words —
 * the page writes the sentence.
 */
export function preview(edit, entryOf, casing = {}) {
    const state = edit.state;
    const views = view(state, entryOf, casing);

    return {
        text: state.text,
        passages: views.map((passage, index) => ({
            ...passage,
            index,
            term: state.links[index].to,
            by: state.links[index].by,
            own: state.links[index].own !== null && state.links[index].own !== undefined,
        })),
        lost: (state.lost ?? []).map((l) => ({ words: l.words, reason: l.reason })),
        damaged: state.damaged === true,
        pending: views.some((passage) => passage.pending),
    };
}

/** The result of an act: the edit, and why it could not be done (a code, null when done). */
const acted = (edit, result) => ({ edit: result.problem ? edit : { ...edit, state: result.state, question: null }, problem: result.problem ?? null });

/** `Unlink`: the words stay, the link goes, and the term is kept away from the machine in this sentence. */
export function unlinkPassage(edit, passage, entryOf, casing = {}) {
    return acted(edit, unlink(edit.state, passage, entryOf, casing));
}

/**
 * `Link to term`: the words selected in the field become a passage of that term. With a form given, the
 * selection is replaced by that form's words.
 */
export function linkSelection(edit, start, length, termKey, formId, entryOf, casing = {}) {
    return acted(edit, linkTo(edit.state, start, length, termKey, formId ?? null, entryOf, casing));
}

/** `Mark as read`: every link takes the words it reads today as the ones a person read. */
export function markRead(edit, entryOf, casing = {}) {
    return acted(edit, markAsRead(edit.state, entryOf, casing));
}

/**
 * The terms a person can link a selection to: the lines of the file marked `term`, whose key or words
 * contain the query but for case (the socle's fold of names, never the runtime's `toLowerCase`: no language
 * rule). `total` is how many there are, `items` the first `limit` in the ordinal order of the keys (UTF-16
 * code units, like the file's): the list says it is cut.
 *
 * @param folding the fold of names (names-fold.js `makeNamesFold`), from the socle's table
 */
export function termChoices(file, query, folding, limit = 50) {
    const { includesFolded } = folding;
    const needle = String(query ?? '').trim();
    const all = [];
    for (const [key, line] of Object.entries(file ?? {})) {
        if (line === null || typeof line !== 'object' || line.term !== true) continue;
        if (needle !== '' && !includesFolded(key, needle) && !includesFolded(String(line.v ?? ''), needle)) continue;
        all.push({ key, text: String(line.v ?? ''), forms: Object.entries(line.forms ?? {}).map(([id, text]) => ({ id, text })) });
    }
    all.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

    return { items: all.slice(0, limit), total: all.length };
}

/** A link as the file writes it: only the members it holds. */
function linkForFile(link) {
    const out = { to: link.to };
    for (const member of ['form', 'case', 'by', 'was', 'own']) {
        if (link[member] !== null && link[member] !== undefined) out[member] = link[member];
    }
    return out;
}

/**
 * Saving. One of:
 *  - `{kind: 'nothing'}` — nothing differs from what was shown: nothing is written;
 *  - `{kind: 'problem', code}` — the text cannot be saved as it stands (`text-has-link-marker`);
 *  - `{kind: 'question', question, edit}` — answer it (`answer`) and call `finish` again; at most one at
 *    a time, and `edit` is the settled edit to keep;
 *  - `{kind: 'refused', code}` — the FILE would refuse these lines (a code of `line-writes.js`): known before
 *    the click, so said before it, never by the server after the work;
 *  - `{kind: 'write', lines}` — what to send: `lines` is an array of `{key, value, tag, fields}`, the
 *    sentence first, then each term that gained a written form. A person's rewording is H (M and S stay what
 *    they are, `person-tag.js`); a term's own tag does not move.
 *
 * @param entryOf (key) => the line of an entry of THIS file (a term's tag and fields are carried over from it)
 * @param hasList (name) => does the file's `_lists` hold a list of that name? (the slots of a template ask)
 */
export function finish(edit, entryOf, casing = {}, hasList = () => false) {
    const outcome = resume(edit.original, edit.state, entryOf, casing);

    if (outcome.question) {
        return { kind: 'question', question: outcome.question, edit: { ...edit, state: settle(edit.state, entryOf, casing), question: outcome.question } };
    }
    if (outcome.problem) return { kind: 'problem', code: outcome.problem };
    if (!outcome.changed) return { kind: 'nothing' };

    // The sentence: its words with the markers, and every field the line held, links and refusals replaced
    const previous = fieldsOf(typeof edit.line === 'string' ? {} : edit.line);
    delete previous.links;
    delete previous.unlinked;
    const fields = { ...previous };
    if (outcome.links.length > 0) fields.links = outcome.links.map(linkForFile);
    if (outcome.unlinked.length > 0) fields.unlinked = outcome.unlinked.map((to) => ({ to }));

    const lines = [{ key: edit.key, value: outcome.v, tag: tagAfterPerson(edit.line.t), fields }];

    // The terms that gained a written form (« All texts »): one line each, however many forms it gained
    const byTerm = new Map();
    for (const form of outcome.newForms) {
        if (!byTerm.has(form.entry)) byTerm.set(form.entry, []);
        byTerm.get(form.entry).push(form);
    }
    for (const [termKey, added] of byTerm) {
        const term = entryOf(termKey) ?? { v: '', t: 'A' };
        const termFields = fieldsOf(term);
        termFields.forms = { ...(term.forms ?? {}), ...Object.fromEntries(added.map((form) => [form.id, form.text])) };
        lines.push({ key: termKey, value: term.v ?? '', tag: term.t ?? 'A', fields: termFields });
    }

    // The file is asked before the write is offered: each line as the file will hold it, the targets of the links as they will stand
    const written = new Map(lines.map((line) => [line.key, { ...line.fields, v: line.value, t: line.tag }]));
    const after = (key) => (written.has(key) ? written.get(key) : entryOf(key));
    for (const line of lines) {
        const previousLine = line.key === edit.key ? edit.line : (entryOf(line.key) ?? null);
        const code = refusal(line.key, written.get(line.key), edit.fileFormat, after, hasList, false, previousLine);
        if (code !== null) return { kind: 'refused', code };
    }

    return { kind: 'write', lines };
}

/** The answer to the question `finish` asked: `AllTexts` or `OnlyThisText`. Call `finish` again after. */
export function answer(edit, choice, entryOf, casing = {}) {
    return { ...edit, state: answerQuestion(edit.state, edit.question, choice, entryOf, casing), question: null };
}

/** What `finish` would ask next, without writing anything: for the page to know whether Save is blocked. */
export function waiting(edit, entryOf, casing = {}) {
    return nextQuestion(edit.state, entryOf, casing);
}

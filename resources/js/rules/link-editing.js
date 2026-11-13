/**
 * The text a person edits, with its links: the same pure rules for the four editors, which only draw
 * (common spec/translation-file/editing.md). A port of `common/LinkEditing.cs`, held to
 * resources/corpus/rules/link_editing.json (`node --test resources/js/rules/`).
 *
 * 🔴 **The person never sees a marker or a number.** She edits the sentence in clear; the colour of
 * the linked words is the editor's. The editor calls `step` at every change of the text it sees — one
 * keystroke, paste, undo or composition is one change, one hunk, EXACT — and keeps the state it gets
 * back. That is not following the keyboard: no cursor, no key, no clipboard, only two successive texts.
 *
 * ⚠ **A link is known, never guessed**: words that were never a passage stay ordinary, even when they
 * spell a term exactly. A change that cannot be read as the same link (`Straddled`) drops the link and
 * says why. ⚠ **A format 1 text goes through untouched**: no link, no decision, the same string.
 *
 * ⚠ **The case is not this rule's to decide.** The two case functions (`casing.upperFirst`,
 * `casing.lowerFirst`) are the CALLERS' own, as in the C#: this file gives none, and the page must not
 * give a browser's (a case change must read the same in the game and in the editor — the socle writes
 * that rule). Without them a text is compared as written.
 *
 * Every function takes a state and returns the next one; nothing is modified in place. A state:
 *   { text, format2, passages: [{start, length, origin, open, order}], links: [link], lost: [{words,
 *     origin, link, reason, order}], unlinked: [key], newForms: [{entry, id, text}], damaged }
 * where a link is always {to, form, case, by, was, own} (null for an absent member) and `unlinked`
 * holds KEYS (the file writes them as {to}).
 */
import { hunk as textHunk } from './text-diff.js';
import { touches, straddles, staysOpen, absorbedAt } from './passage-border.js';
import { readLink, needsReview, OWN_FORM, UPPER_FIRST, LOWER_FIRST } from './link-reading.js';
import { linkNumbers, linkSpans } from './line-markers.js';

export const BY_PERSON = 'H';
export const ALL_TEXTS = 'AllTexts';
export const ONLY_THIS_TEXT = 'OnlyThisText';

const count = (list) => (list ? list.length : 0);
const isSurrogate = (char) => {
    const unit = char.charCodeAt(0);
    return unit >= 0xd800 && unit <= 0xdfff;
};

/** A link with all six members, null when absent. */
export function linkOf(link = {}) {
    return {
        to: link.to ?? null, form: link.form ?? null, case: link.case ?? null,
        by: link.by ?? null, was: link.was ?? null, own: link.own ?? null,
    };
}

// ── Show ────────────────────────────────────────────────────────────────

/**
 * The text in clear and its passages, from a line of the file.
 * @param line the line in the file's form: {v, links?, unlinked?: [{to}]}
 */
export function show(line, fileFormat, entryOf, casing = {}) {
    const v = line.v ?? '';
    const format2 = fileFormat >= 2;
    const unlinked = (line.unlinked ?? []).map((item) => (typeof item === 'string' ? item : item.to));

    // A format 1 text, or a format 2 text with no link and no marker: the string as it is.
    if (!format2 || (count(line.links) === 0 && !v.includes('[!g*'))) return plain(v, format2, unlinked);

    const links = line.links ?? [];
    let text = '';
    let at = 0;
    const passages = [];
    const kept = [];
    let damaged = false;

    for (const span of linkSpans(v)) {
        text += v.slice(at, span.start);
        at = span.start + span.length;

        if (span.number >= links.length) {
            damaged = true;
            continue;
        }

        const link = linkOf(links[span.number]);
        const shown = readLink(link, entryOf, casing).text;
        passages.push({ start: text.length, length: shown.length, origin: shown, open: false, order: passages.length });
        kept.push(link);
        text += shown;
    }
    text += v.slice(at);

    return { text, format2: true, passages, links: kept, lost: [], unlinked, newForms: [], damaged };
}

/** How each passage reads now: its source, whether it is « to read again », whether it waits for its question. */
export function view(state, entryOf, casing = {}) {
    const settled = settle(state, entryOf, casing);
    const lookup = withNewForms(entryOf, settled.newForms);
    return settled.passages.map((p, i) => {
        const link = settled.links[i];
        const read = readLink(link, lookup, casing);
        return {
            start: p.start,
            length: p.length,
            source: read.source,
            needsReview: needsReview(link, read),
            caseNotApplied: read.caseNotApplied,
            pending: isPending(settled, i),
            open: p.open,
        };
    });
}

// ── Step ────────────────────────────────────────────────────────────────

/**
 * What one change of the text does to the passages (spec §4). Call it at every change of the text; the
 * state it returns is the base of the next call. The links are not touched: whether changed words are
 * a known writing is read by `settle`, when somebody needs to know.
 */
export function step(state, newText) {
    if (state.text === newText) return state;

    // No passage, nothing remembered: the text is only a text.
    if (count(state.passages) === 0 && count(state.lost) === 0) return { ...state, text: newText };

    return stepCore(state, newText);
}

function stepCore(state, newText) {
    const found = slide(state.text, newText, textHunk(state.text, newText), state.passages);
    const shift = (found.newEnd - found.newStart) - (found.oldEnd - found.oldStart);

    const passages = [];
    const links = [];
    const lost = [...(state.lost ?? [])];
    const before = [...lost]; // what a LATER step may bring back: not what this one removes

    state.passages.forEach((original, i) => {
        const p = { ...original };
        const a = p.start;
        const b = p.start + p.length;
        const link = state.links[i];

        if (straddles(found.oldStart, found.oldEnd, a, b, p.open)) {
            lost.push({ words: state.text.substr(a, p.length), origin: p.origin, link, reason: 'Straddled', order: p.order });
            return;
        }

        if (touches(found.oldStart, found.oldEnd, a, b, p.open)) {
            const end = b + shift;
            if (end <= a) {
                lost.push({ words: state.text.substr(a, p.length), origin: p.origin, link, reason: 'Deleted', order: p.order });
                return;
            }
            p.length = end - a;
            p.open = staysOpen(found.oldStart, found.oldEnd, a, b, p.open);
        } else {
            if (found.oldEnd <= a) p.start = a + shift;
            p.open = false;
        }

        passages.push(p);
        links.push(link);
    });

    // A passage lost EARLIER comes back when the words inserted now are exactly its words, once.
    const inserted = found.newEnd - found.newStart;
    if (inserted > 0 && before.length > 0) {
        const words = newText.substr(found.newStart, inserted);
        let pick = -1;
        for (let i = 0; i < before.length; i++) {
            if (before[i].reason !== 'EntryGone' && before[i].words === words
                && (pick < 0 || before[i].order < before[pick].order)) pick = i;
        }

        if (pick >= 0 && !overlapsAny(passages, found.newStart, found.newEnd)) {
            const back = before[pick];
            let at = 0;
            while (at < passages.length && passages[at].start < found.newStart) at++;
            passages.splice(at, 0, { start: found.newStart, length: inserted, origin: back.origin, open: false, order: back.order });
            links.splice(at, 0, back.link);
            const index = lost.indexOf(back);
            if (index >= 0) lost.splice(index, 1);
        }
    }

    return { ...state, text: newText, passages, links, lost };
}

/**
 * A hunk can often be placed more than one way with no change in what the texts say (erasing the last
 * word of a passage with the space after it, or the space before it). The three lines of the diff place
 * it at the right-most; it slides left or right while the text it passes over is the text it leaves
 * behind, to the placement that straddles the fewest passages — the unslid one first, then one step
 * left, one step right, two steps left… (spec §4).
 */
function slide(o, f, cur, passages) {
    if (count(passages) === 0) return cur;

    let maxLeft = 0;
    while (cur.oldStart - maxLeft - 1 >= 0 && cur.newStart - maxLeft - 1 >= 0
        && o[cur.oldStart - maxLeft - 1] === o[cur.oldEnd - maxLeft - 1]
        && f[cur.newStart - maxLeft - 1] === f[cur.newEnd - maxLeft - 1]
        && !isSurrogate(o[cur.oldStart - maxLeft - 1]) && !isSurrogate(f[cur.newStart - maxLeft - 1])) maxLeft++;

    let maxRight = 0;
    while (cur.oldEnd + maxRight < o.length && cur.newEnd + maxRight < f.length
        && o[cur.oldStart + maxRight] === o[cur.oldEnd + maxRight]
        && f[cur.newStart + maxRight] === f[cur.newEnd + maxRight]
        && !isSurrogate(o[cur.oldEnd + maxRight]) && !isSurrogate(f[cur.newEnd + maxRight])) maxRight++;

    let best = cur;
    let bestCost = straddled(cur, passages);
    for (let stepSize = 1; bestCost > 0 && (stepSize <= maxLeft || stepSize <= maxRight); stepSize++) {
        for (let side = 0; side < 2; side++) {
            const shift = side === 0 ? -stepSize : stepSize;
            if (shift < 0 ? -shift > maxLeft : shift > maxRight) continue;
            const moved = {
                oldStart: cur.oldStart + shift, oldEnd: cur.oldEnd + shift,
                newStart: cur.newStart + shift, newEnd: cur.newEnd + shift,
            };
            const cost = straddled(moved, passages);
            if (cost < bestCost) {
                best = moved;
                bestCost = cost;
            }
        }
    }
    return best;
}

function straddled(h, passages) {
    return passages.filter((p) => straddles(h.oldStart, h.oldEnd, p.start, p.start + p.length, p.open)).length;
}

function overlapsAny(passages, from, to) {
    return passages.some((p) => from < p.start + p.length && to > p.start);
}

// ── Settle ──────────────────────────────────────────────────────────────

/**
 * Reads what the changed passages are: words equal to their `origin` are as they were; words that are a
 * writing the term already has (exact, or with the first letter's case) point the link at it; words that
 * complete such a writing found in the text are widened to it (absorption); a term that no longer exists
 * drops the passage (its words stay, as ordinary text). What remains changed is waiting for its question
 * (`nextQuestion`). Idempotent; the acts and `resume` call it first.
 */
export function settle(state, entryOf, casing = {}) {
    const n = count(state.passages);
    if (n === 0) return state;
    if (!state.passages.some((_, i) => isPending(state, i))) return state;

    const lookup = withNewForms(entryOf, state.newForms);
    const passages = state.passages.map((p) => ({ ...p }));
    const links = [...state.links];
    const lost = [...(state.lost ?? [])];
    const dropped = [];

    for (let i = 0; i < n; i++) {
        if (!isPending(state, i)) continue;

        const p = passages[i];
        const link = links[i];
        let words = state.text.substr(p.start, p.length);
        const entry = link.to ? lookup(link.to) ?? null : null;

        if (!entry) {
            lost.push({ words, origin: p.origin, link, reason: 'EntryGone', order: p.order });
            dropped.push(i);
            continue;
        }

        let known = knownWriting(entry, words, casing);
        if (!known) {
            const absorbed = absorb(state, passages, i, entry, casing);
            if (!absorbed) continue; // still pending
            p.start = absorbed.start;
            p.length = absorbed.words.length;
            words = absorbed.words;
            known = knownWriting(entry, words, casing);
        }

        p.origin = words;
        links[i] = linkOf({ to: link.to, form: known.form, case: known.casing, by: BY_PERSON, was: words });
    }

    for (let k = dropped.length - 1; k >= 0; k--) {
        passages.splice(dropped[k], 1);
        links.splice(dropped[k], 1);
    }

    return { ...state, passages, links, lost };
}

/** A writing of the term that contains the changed words, found in the text and overlapping no other passage. */
function absorb(state, passages, index, entry, casing) {
    const p = passages[index];
    for (const writing of variants(entry, casing)) {
        const at = absorbedAt(state.text, p.start, p.start + p.length, writing);
        if (at < 0) continue;

        const clash = passages.some((q, j) => j !== index && at < q.start + q.length && at + writing.length > q.start);
        if (clash) continue;

        return { start: at, words: writing };
    }
    return null;
}

// ── The question ────────────────────────────────────────────────────────

/**
 * The one question to ask next, or null. Passages that are the same term with the same new words share
 * it (one answer for both: it is the same writing of the same term); others are asked one at a time.
 * The indices are those of `settle`'s state.
 */
export function nextQuestion(state, entryOf, casing = {}) {
    state = settle(state, entryOf, casing);
    for (let i = 0; i < count(state.passages); i++) {
        if (!isPending(state, i)) continue;

        const words = state.text.substr(state.passages[i].start, state.passages[i].length);
        const entry = state.links[i].to ?? '';
        const same = [i];
        for (let j = i + 1; j < state.passages.length; j++) {
            if (isPending(state, j) && (state.links[j].to ?? '') === entry
                && state.text.substr(state.passages[j].start, state.passages[j].length) === words) same.push(j);
        }
        return { entry, text: words, passages: same };
    }
    return null;
}

/** The answer to `nextQuestion`: `AllTexts` (the words become a written form of the term) or `OnlyThisText`. */
export function answer(state, question, choice, entryOf, casing = {}) {
    state = settle(state, entryOf, casing);
    const passages = state.passages.map((p) => ({ ...p }));
    const links = [...state.links];
    const forms = [...(state.newForms ?? [])];

    let id = null;
    if (choice === ALL_TEXTS) {
        for (const f of forms) if (f.entry === question.entry && f.text === question.text) id = f.id;

        if (id === null) {
            let max = 0;
            const entry = entryOf(question.entry);
            if (entry?.forms) for (const key of Object.keys(entry.forms)) max = Math.max(max, formNumber(key));
            for (const f of forms) if (f.entry === question.entry) max = Math.max(max, formNumber(f.id));
            id = `f${max + 1}`;
            forms.push({ entry: question.entry, id, text: question.text });
        }
    }

    for (const i of question.passages) {
        const link = links[i];
        links[i] = choice === ALL_TEXTS
            ? linkOf({ to: link.to, form: id, by: BY_PERSON, was: question.text })
            : linkOf({ to: link.to, form: link.form, by: BY_PERSON, was: question.text, own: question.text });
        passages[i].origin = question.text;
    }

    return { ...state, passages, links, newForms: forms };
}

// ── The acts of the person ──────────────────────────────────────────────

const problem = (state, code) => ({ state, problem: code });

/** `Unlink`: the words stay, the link goes, and the term is retained as « not here » for the machine. */
export function unlink(state, passage, entryOf, casing = {}) {
    state = settle(state, entryOf, casing);
    if (hasPending(state)) return problem(state, 'answer-first');
    if (passage < 0 || passage >= count(state.passages)) return problem(state, 'no-such-passage');

    const passages = [...state.passages];
    const links = [...state.links];
    const term = links[passage].to ?? '';
    passages.splice(passage, 1);
    links.splice(passage, 1);

    const unlinked = [...(state.unlinked ?? [])];
    // A term that no longer exists has nothing to be kept away from.
    if (entryOf(term) && !unlinked.includes(term)) unlinked.push(term);

    // The machine would take the other passages of that term away on its next pass: a person's word keeps them.
    for (let i = 0; i < links.length; i++) {
        if (links[i].to === term && links[i].by !== BY_PERSON) links[i] = { ...links[i], by: BY_PERSON };
    }

    return { state: { ...state, passages, links, unlinked }, problem: null };
}

/**
 * `Link to term`: the selected words become a passage of that term. With a form given, the selection is
 * replaced by that form's words. A selection that is not a known writing becomes a changed passage — the
 * same question as changed words.
 */
export function linkTo(state, start, length, entryKey, formId, entryOf, casing = {}) {
    state = settle(state, entryOf, casing);
    if (hasPending(state)) return problem(state, 'answer-first');
    if (start < 0 || length <= 0 || start + length > state.text.length) return problem(state, 'bad-selection');

    const passages = (state.passages ?? []).map((p) => ({ ...p }));
    const links = [...(state.links ?? [])];
    for (const p of passages) {
        if (start < p.start + p.length && start + length > p.start) return problem(state, 'already-a-term');
    }

    const entry = withNewForms(entryOf, state.newForms)(entryKey);
    if (!entry) return problem(state, 'term-gone');

    let text = state.text;
    const words = text.substr(start, length);
    const link = linkOf({ to: entryKey, by: BY_PERSON, was: words });
    let origin = words;

    if (formId !== null && formId !== undefined) {
        const writing = formId === OWN_FORM ? entry.v : formOf(entry, formId);
        if (!writing) return problem(state, 'no-such-form');
        text = text.slice(0, start) + writing + text.slice(start + length);
        const shift = writing.length - length;
        for (const p of passages) if (p.start >= start + length) p.start += shift;
        link.form = formId === OWN_FORM ? null : formId;
        link.was = writing;
        length = writing.length;
        origin = writing;
    } else {
        const known = knownWriting(entry, words, casing);
        if (known) {
            link.form = known.form;
            link.case = known.casing;
        } else {
            origin = ''; // not a writing of the term: it waits for its question like changed words
        }
    }

    let order = 0;
    for (const p of passages) order = Math.max(order, p.order + 1);
    for (const l of state.lost ?? []) order = Math.max(order, l.order + 1);

    let at = 0;
    while (at < passages.length && passages[at].start < start) at++;
    passages.splice(at, 0, { start, length, origin, open: false, order });
    links.splice(at, 0, link);

    const unlinked = (state.unlinked ?? []).filter((key) => key !== entryKey);

    return { state: { ...state, text, passages, links, unlinked }, problem: null };
}

/** `Mark as read`: every link takes the words it reads today as the ones a person read. Nothing else moves. */
export function markAsRead(state, entryOf, casing = {}) {
    state = settle(state, entryOf, casing);
    if (hasPending(state)) return problem(state, 'answer-first');

    const lookup = withNewForms(entryOf, state.newForms);
    const links = [...(state.links ?? [])];
    let any = false;
    for (let i = 0; i < links.length; i++) {
        const read = readLink(links[i], lookup, casing);
        if (read.source === 'Was' || read.source === 'Key') continue;
        links[i] = { ...links[i], was: read.text };
        any = true;
    }
    // The term is gone: there is nothing to read again, and the person is told what to do instead.
    if (!any) return problem(state, 'nothing-to-read');

    return { state: { ...state, links }, problem: null };
}

// ── Resume ──────────────────────────────────────────────────────────────

const outcome = (fields) => ({
    changed: false, problem: null, question: null, v: null, links: null, newForms: null, unlinked: null, ...fields,
});

/**
 * What to write: `v` with its markers, the links, the forms to add, the refused entries — or the
 * question still to ask, or why the text cannot be saved. `original` is the state `show` gave.
 *
 * A real modification confirms the links of the line (they were under the person's eyes): each takes
 * the words it reads now as `was` and becomes `by: H`. Saving with nothing different writes nothing.
 * `Mark as read` alone moves only `was`.
 */
export function resume(original, current, entryOf, casing = {}) {
    current = settle(current, entryOf, casing);
    const question = nextQuestion(current, entryOf, casing);
    if (question) return outcome({ changed: true, question });

    if (current.format2 && current.text.includes('[!g*') && linkNumbers(current.text).length > 0) {
        return outcome({ changed: true, problem: 'text-has-link-marker' });
    }

    const sameText = original.text === current.text;
    const passageCount = count(current.passages);

    // The plain case: no link anywhere. The string goes through as it is.
    if (passageCount === 0 && count(original.passages) === 0 && !current.damaged && !original.damaged
        && count(current.newForms) === 0 && sameStrings(original.unlinked, current.unlinked)) {
        return sameText
            ? outcome({ changed: false })
            : outcome({ changed: true, v: current.text, links: [], newForms: [], unlinked: current.unlinked ?? [] });
    }

    const onlyWas = sameText && samePassages(original, current) && sameStrings(original.unlinked, current.unlinked)
        && count(current.newForms) === count(original.newForms) && sameLinks(original.links, current.links, false);
    const identical = onlyWas && sameLinks(original.links, current.links, true);
    if (identical) return outcome({ changed: false });

    const links = [...(current.links ?? [])];
    if (!onlyWas) {
        const lookup = withNewForms(entryOf, current.newForms);
        for (let i = 0; i < links.length; i++) {
            const read = readLink(links[i], lookup, casing);
            links[i] = { ...links[i], by: BY_PERSON, was: read.text };
        }
    }

    let v = '';
    let at = 0;
    for (let i = 0; i < passageCount; i++) {
        const p = current.passages[i];
        v += `${current.text.slice(at, p.start)}[!g*${i}]`;
        at = p.start + p.length;
    }
    v += current.text.slice(at);

    return outcome({ changed: true, v, links, newForms: current.newForms ?? [], unlinked: current.unlinked ?? [] });
}

// ── Helpers ─────────────────────────────────────────────────────────────

function plain(text, format2, unlinked) {
    return { text, format2, passages: [], links: [], lost: [], unlinked, newForms: [], damaged: false };
}

/** Changed words: not what the passage had when its link was last settled. */
function isPending(state, index) {
    const p = state.passages[index];
    if (p.origin === null || p.origin === undefined) return false;
    return p.origin.length !== p.length || state.text.substr(p.start, p.length) !== p.origin;
}

function hasPending(state) {
    return count(state.passages) > 0 && state.passages.some((_, i) => isPending(state, i));
}

function formNumber(id) {
    const m = /^f([0-9]+)$/.exec(id);
    return m ? Number(m[1]) : 0;
}

function formOf(entry, formId) {
    return entry.forms && Object.prototype.hasOwnProperty.call(entry.forms, formId) ? entry.forms[formId] : null;
}

/** The writings of a term, each with the first-letter case variants the caller's functions give — in order. */
function variants(entry, casing) {
    const writings = [entry.v ?? ''];
    if (entry.forms) for (const text of Object.values(entry.forms)) writings.push(text);

    const seen = [];
    for (const w of writings) {
        if (w.length === 0) continue;
        const list = [w];
        if (casing.upperFirst) list.push(casing.upperFirst(w));
        if (casing.lowerFirst) list.push(casing.lowerFirst(w));
        for (const variant of list) {
            if (variant && !seen.includes(variant)) seen.push(variant);
        }
    }
    return seen;
}

/**
 * Are these words a writing the term already has? Exactly, or with the first letter's case the caller's
 * own functions give. A known writing needs no question. Returns {form, casing} or null.
 */
function knownWriting(entry, words, casing) {
    const writings = [{ form: null, text: entry.v ?? '' }];
    if (entry.forms) for (const [id, text] of Object.entries(entry.forms)) writings.push({ form: id, text });

    for (const w of writings) {
        if (w.text.length > 0 && w.text === words) return { form: w.form, casing: null };
    }
    for (const w of writings) {
        if (w.text.length === 0) continue;
        if (casing.upperFirst && casing.upperFirst(w.text) === words) return { form: w.form, casing: UPPER_FIRST };
        if (casing.lowerFirst && casing.lowerFirst(w.text) === words) return { form: w.form, casing: LOWER_FIRST };
    }
    return null;
}

/** The file's lines, with the forms this editing adds already on their term. */
function withNewForms(entryOf, added) {
    if (count(added) === 0) return entryOf;
    return (key) => {
        const line = entryOf(key);
        if (!line) return line;
        const forms = { ...(line.forms ?? {}) };
        for (const f of added) if (f.entry === key) forms[f.id] = f.text;
        return { ...line, forms };
    };
}

function samePassages(a, b) {
    if (count(a.passages) !== count(b.passages)) return false;
    return a.passages.every((p, i) => p.start === b.passages[i].start && p.length === b.passages[i].length);
}

function sameLinks(a, b, withWas) {
    if (count(a) !== count(b)) return false;
    return (a ?? []).every((x, i) => {
        const y = b[i];
        if (x.to !== y.to || x.form !== y.form || x.case !== y.case || x.by !== y.by || x.own !== y.own) return false;
        return !(withWas && x.was !== y.was);
    });
}

function sameStrings(a, b) {
    if (count(a) !== count(b)) return false;
    return (a ?? []).every((x) => (b ?? []).includes(x));
}

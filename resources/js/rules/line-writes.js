/**
 * What a writer owes a file before a line of it is written: the guarantees that keep every reader from meeting
 * a marker with nothing behind it. A port of `common/LineWrites.cs` and of app/Support/LineWrites.php, held to
 * resources/corpus/rules/line_writes.json.
 *
 * 🔴 The first reason found is the answer, in the order below — the order is part of the contract, because a port
 * that answered another one first would say something else about the same line. The CODE is what the corpus
 * freezes; the editor shows its own sentence. The edit window asks this BEFORE it offers to save (rules/line-edit.js
 * `finish`): a refusal that is known before the click is told before it, never by the server after the work.
 *
 * ⚠ « Written » is not « read »: a file already on disk that breaks one of these is still read; only a NEW write
 * is refused.
 *
 * Lines are the file's: `forms`, `class` and `use` are objects, `links` a list of `{to, form, case, by, was, own}`,
 * `unlinked` a list of `{to}` (or of keys, as the editor holds them).
 */
import { linkNumbers, closedSlots, openSlots, openSlotRef } from './line-markers.js';

export const OWN_FORM = '0';
const BY_PERSON = 'H';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : null);
const linksOf = (line) => (Array.isArray(line.links) ? line.links.filter(isObject) : []);
const unlinkedKeys = (line) => (Array.isArray(line.unlinked) ? line.unlinked : [])
    .map((item) => (typeof item === 'string' ? item : (isObject(item) && typeof item.to === 'string' ? item.to : null)))
    .filter((to) => to !== null);

/** Does this line hold any field of the format 2 (the shape being right, as `LineFields::held` asks)? */
function holdsAny(line) {
    const strings = (value) => isObject(value) && Object.keys(value).length > 0 && Object.values(value).every((v) => typeof v === 'string');
    return line.term === true
        || strings(line.forms)
        || (isObject(line.use) && Object.keys(line.use).length > 0)
        || strings(line.class)
        || (typeof line.oracle === 'string' && line.oracle !== '')
        || linksOf(line).length > 0
        || unlinkedKeys(line).length > 0;
}

/** Which text of the line holds a « \r », or null. */
function carriageReturnIn(line) {
    for (const [id, form] of Object.entries(isObject(line.forms) ? line.forms : {})) {
        if (typeof form === 'string' && form.includes('\r')) return `its form ${id}`;
    }
    const links = linksOf(line);
    for (let i = 0; i < links.length; i++) {
        if (typeof links[i].was === 'string' && links[i].was.includes('\r')) return `the \`was\` of link ${i}`;
        if (typeof links[i].own === 'string' && links[i].own.includes('\r')) return `the own writing of link ${i}`;
        if (typeof links[i].to === 'string' && links[i].to.includes('\r')) return `the target of link ${i}`;
    }
    for (const to of unlinkedKeys(line)) {
        if (to.includes('\r')) return 'a refused entry';
    }
    return null;
}

/** The line's own text, or one of its written forms, shows a `[!g*N]`. */
function hasLinkMarker(line) {
    if (linkNumbers(text(line.v)).length > 0) return true;
    return Object.values(isObject(line.forms) ? line.forms : {}).some((form) => linkNumbers(text(form)).length > 0);
}

const hasForm = (entry, form) => isObject(entry.forms) && Object.prototype.hasOwnProperty.call(entry.forms, form);
const formExists = (line, form) => form === OWN_FORM || hasForm(line, form);

const heldBefore = (previous, link) => (previous === null ? [] : linksOf(previous)).some((old) =>
    (old.to ?? null) === (link.to ?? null) && (old.form ?? null) === (link.form ?? null)
    && (old.case ?? null) === (link.case ?? null) && (old.by ?? null) === (link.by ?? null)
    && (old.was ?? null) === (link.was ?? null) && (old.own ?? null) === (link.own ?? null));

function sameMap(a, b) {
    const left = isObject(a) ? a : {};
    const right = isObject(b) ? b : {};
    const keys = Object.keys(left);
    if (keys.length !== Object.keys(right).length) return false;
    return keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && right[key] === left[key]);
}

function sameSet(a, b) {
    if (b.length === 0) return false;
    return a.every((x) => b.includes(x)) && b.every((x) => a.includes(x));
}

/**
 * Why this line may not be written, or null when it may.
 *
 * @param key the line's key — the game's text, where a template holds its slots
 * @param line the line to write
 * @param fileFormat the file's format
 * @param entryOf (key) => the line of an entry by its key, as the file will hold it; undefined when there is none
 * @param hasList (name) => does the file's `_lists` hold a list of that name?
 * @param byMachine the writer is the machine — a person's decisions are then protected
 * @param previous the line as it was, when it exists
 * @returns the code of the first reason, or null
 */
export function refusal(key, line, fileFormat, entryOf, hasList, byMachine = false, previous = null) {
    if (fileFormat < 2 && holdsAny(line)) return 'format-2-field-in-format-1';

    // Everything below is the format 2's. A line of a format 1 file holds the game's text as it always did
    if (fileFormat < 2) return null;

    if (carriageReturnIn(line) !== null) return 'carriage-return-in-text';

    const value = text(line.v);
    const links = linksOf(line);
    const markers = linkNumbers(value);

    for (const n of markers) {
        if (n >= links.length) return 'marker-without-link';
    }
    for (let i = 0; i < links.length; i++) {
        if (!markers.includes(i)) return 'link-without-marker';
    }

    for (const link of links) {
        const to = link.to ?? null;
        const entry = to === null || to === '' ? null : (entryOf(to) ?? null);
        if (entry === null) return 'link-entry-missing';
        if (hasLinkMarker(entry)) return 'entry-has-link-marker';

        const form = link.form ?? null;
        if (form !== null && form !== '' && form !== OWN_FORM && !hasForm(entry, form)) return 'link-form-missing';
    }

    if (line.term === true && hasLinkMarker(line)) return 'entry-has-link-marker';

    // The key holds the slots of a template; its translation repeats them. Both are checked.
    const openInKey = openSlots(key);
    for (const source of [key, value ?? '']) {
        for (const slot of closedSlots(source)) {
            if (!hasList(slot.list)) return 'slot-list-missing';
            if (slot.agrees !== null) {
                const open = openSlotRef(slot.agrees);
                const known = hasList(slot.agrees) || (open >= 0 && openInKey.includes(open));
                if (!known) return 'slot-list-missing';
            }
        }
    }

    for (const open of openSlots(value)) {
        if (!openInKey.includes(open)) return 'slot-open-missing';
    }

    const use = isObject(line.use) ? line.use : {};
    for (const [templateId, taken] of Object.entries(use)) {
        // What a template takes in the slots of ONE list: `ID:LIST`, and the list is the file's (the first `:` splits)
        const at = templateId.indexOf(':');
        if (at >= 0 && !hasList(templateId.slice(at + 1))) return 'slot-list-missing';

        if (typeof taken === 'string' && !formExists(line, taken)) return 'use-form-missing';
        if (isObject(taken)) {
            for (const form of Object.values(taken)) {
                if (typeof form !== 'string' || !formExists(line, form)) return 'use-form-missing';
            }
        }
    }

    if (byMachine) {
        if (previous !== null) {
            const person = previous.t === 'H' || previous.t === 'V';
            if (person && ((line.v ?? null) !== (previous.v ?? null) || !sameMap(line.forms, previous.forms) || !sameMap(line.class, previous.class))) {
                return 'machine-changed-person-line';
            }
        }
        for (const link of links) {
            if (link.by === BY_PERSON && !heldBefore(previous, link)) return 'machine-wrote-person-link';
        }
        const unlinked = unlinkedKeys(line);
        if (unlinked.length > 0 && !sameSet(unlinked, previous === null ? [] : unlinkedKeys(previous))) return 'machine-wrote-unlinked';
    }

    return null;
}

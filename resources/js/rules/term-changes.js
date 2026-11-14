/**
 * Changing the word of a term, or one of its written forms: which lines are touched and in what state
 * they are left — what the term window says BEFORE the change is applied.
 *
 * 🔴 A port of `common/TermChanges.cs`, held to resources/corpus/rules/term_changes.json. Pure: it reads
 * the file and the term's line as it WOULD be, and writes nothing. Nothing is changed behind the
 * sentences' back: a sentence keeps its own `was`, which is how it learns the text it shows is no longer
 * the one a person read — « to read again » is computed from the file as it will stand, never stored.
 *
 * Lists are the game's (`_lists`): a term is used by a template when it is a value of a list one of the
 * template's slots reads. What the template makes of it is not a line of the file, so there is no `was`:
 * a template a person validated (H or V) is to read again when its assembled text changes, a machine's
 * (A) is just assembled again.
 */
import { closedSlots } from './line-markers.js';
import { OWN_FORM, needsReview, readLink } from './link-reading.js';
import { templateIdOf } from './template-ids.js';
import { forEntry } from './template-uses.js';

const own = Object.prototype.hasOwnProperty;
const empty = (text) => text === null || text === undefined || text === '';

/**
 * @param entryKey the key of the term's line
 * @param lines the lines of the file, `{key: line}` in the file's order
 * @param lists the game's lists, `{name: [values]}`
 * @param after the term's line as it would be (new text, new forms, new use/class); null when the term goes
 * @param casing the case functions of the project's table (casing.js), as `readLink` takes them: a link that asks
 *        for a capital or a small letter is read WITH it, as the screen reads it
 * @returns {{uses: Array<{key, kind: 'Link'|'Template', text_changes, needs_review_after, source_after}>, forms_to_redo: string[]}}
 */
export function impact(entryKey, lines, lists, after, casing = {}) {
    const uses = [];
    const redo = [];

    const before = own.call(lines, entryKey) ? lines[entryKey] : null;
    if (before === null || before === undefined) return { uses, forms_to_redo: redo };

    if (after && after.v !== before.v && before.forms) {
        for (const [id, text] of Object.entries(before.forms)) {
            if (formText(after, id, false) === text) redo.push(id);
        }
    }

    for (const [key, line] of Object.entries(lines)) {
        if (key === entryKey) continue;

        if (closedSlots(key).length > 0) {
            const slots = slotsOfTerm(key, entryKey, lists);
            if (slots.length === 0) continue;
            const changes = templateChanges(templateIdOf(key), slots, before, after);
            const person = line.t === 'H' || line.t === 'V';
            uses.push({ key, kind: 'Template', text_changes: changes, needs_review_after: changes && person, source_after: 'Form' });
            continue;
        }

        if (!Array.isArray(line.links)) continue;

        let any = false;
        let textChanges = false;
        let review = false;
        let source = 'Form';
        for (const link of line.links) {
            if (link.to !== entryKey) continue;

            const readBefore = readLink(link, (k) => (k === entryKey ? before : null), casing);
            const readAfter = readLink(link, (k) => (k === entryKey ? after : null), casing);

            if (readBefore.text !== readAfter.text) textChanges = true;
            const needs = needsReview(link, readAfter);
            if (!any || (needs && !review)) source = readAfter.source;
            review = review || needs;
            any = true;
        }

        if (any) uses.push({ key, kind: 'Link', text_changes: textChanges, needs_review_after: review, source_after: source });
    }

    return { uses, forms_to_redo: redo };
}

/** The lists of the template's slots that hold this term, one entry per such slot. */
function slotsOfTerm(templateKey, entryKey, lists) {
    return closedSlots(templateKey).map((slot) => slot.list).filter((list) => own.call(lists, list) && lists[list].includes(entryKey));
}

/** Does what the template takes from the term in the slots of ITS lists (its forms, its class) differ? */
function templateChanges(templateId, slotLists, before, after) {
    if (!after) return true;

    if ((before.class?.[templateId] ?? null) !== (after.class?.[templateId] ?? null)) return true;

    return slotLists.some((list) => {
        const use = forEntry(before, templateId, list);
        const taken = [];
        if (use && typeof use === 'object' && Object.keys(use).length > 0) taken.push(...Object.values(use));
        else taken.push(typeof use === 'string' && use !== '' ? use : OWN_FORM);

        return taken.some((formId) => formText(before, formId, true) !== formText(after, formId, true));
    });
}

/** The text of a form of an entry; the entry's own text for « 0 », and when the form is not there (when `fallBack`). */
function formText(entry, formId, fallBack) {
    if (formId !== OWN_FORM && entry.forms && own.call(entry.forms, formId) && !empty(entry.forms[formId])) return entry.forms[formId];
    return formId === OWN_FORM || fallBack ? entry.v : null;
}

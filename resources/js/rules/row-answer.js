/**
 * What a row of the merge screen would write, and whether that is a CHANGE of the Main — the one
 * calculation behind the counter, the Save button, the « modified only » filter and the row's revert
 * control.
 *
 * 🔴 Answered is not CHANGED. Every contested row arrives answered, and since a tie is answered by
 * holding the Main, counting the mere presence of an answer put a modification on rows that write the
 * line back unchanged. So the question is what the row WOULD write against what the Main holds.
 *
 * 🔴 And what it writes is the whole LINE, not the words and the tag: a line taken from a contribution
 * carries its terms, forms and links, which replace the Main's (MergeController, TranslationService::
 * takenFields). So two columns that say the same words with the same tag and differ in a field — the
 * grid's « Forms differ », « Terms differ » — are a change, by the SAME rule the grid uses
 * (merge-rules.js, `sameFields`, only when both files are of the format 2). Counted on the words and
 * the tag alone, the one answer a person could give on such a row left Save disabled.
 */
import { sameFields } from './merge-rules.js';

const valueOf = (entry) => {
    if (entry === null || entry === undefined) return '';
    return typeof entry === 'object' ? (entry.v || '') : String(entry);
};
const tagOf = (entry) => (entry !== null && typeof entry === 'object' ? (entry.t || 'A') : 'A');

/**
 * What the answer on a row would be written as: `{value, tag}`, or null when the row has no answer.
 * The client's side of TranslationService::resolveMergedTag, and it has to stay its mirror.
 *
 * ⚠ `auto` tells a held answer from a claimed one, and the server reads it the same way (`claimed:
 * !auto` in MergeController): only a CLAIMED `A` becomes a `V`.
 *
 * @param {{source: string, tag: string, value: string, auto?: boolean}|undefined} selection
 * @param {{newTag: string}|undefined} tagChange
 * @param {string|undefined} editedValue  what the person typed on a hand-edited row
 */
export function answerWrites(selection, tagChange, editedValue) {
    if (!selection) return null;

    const source = tagChange ? 'tagchange' : selection.source;
    const tag = tagChange ? tagChange.newTag : selection.tag;
    const value = selection.source === 'manual' ? (editedValue ?? selection.value) : selection.value;

    if (source === 'tagchange' || tag === 'M' || tag === 'S') return { value, tag };
    if (source === 'manual') return { value, tag: 'H' };

    return { value, tag: tag === 'A' && selection.auto !== true ? 'V' : tag };
}

/**
 * Does this row change the Main?
 *
 * @param {object}  row
 * @param {object=} row.selection     the answer on the row
 * @param {object=} row.tagChange     a tag set by hand
 * @param {string=} row.editedValue   a text typed by hand
 * @param {object=} row.editedFields  the whole set of fields a hand edit left on the line
 * @param {boolean} row.deleted       the row is to be deleted
 * @param {*}       row.own           the Main's line, undefined when it holds none
 * @param {number}  row.ownFormat     the Main's file format
 * @param {*}       row.taken         the line of the column the answer points at (a contribution's, or the Main's)
 * @param {number}  row.takenFormat   that column's file format
 */
export function rowModified({ selection, tagChange, editedValue, editedFields, deleted, own, ownFormat, taken, takenFormat }) {
    if (editedValue !== undefined || tagChange !== undefined || deleted) return true;

    const writes = answerWrites(selection, undefined, undefined);
    if (!writes) return false;

    // A line the Main does not hold at all: taking it adds one.
    if (own === undefined) return true;

    if (writes.value !== valueOf(own) || writes.tag !== tagOf(own)) return true;

    // Same words, same tag: the fields are all that is left. Only a file of the format 2 holds any.
    if (ownFormat < 2 || takenFormat < 2) return false;
    if (editedFields !== undefined) return !sameFields(editedFields, own);
    if (taken === undefined) return false;

    return !sameFields(taken, own);
}

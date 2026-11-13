/**
 * Reading a link: what a `[!g*N]` shows, and whether the sentence must be read again.
 *
 * 🔴 A port of `common/LinkReading.cs`, held to resources/corpus/rules/link_reading.json
 * (`node --test resources/js/rules/`). Never a hole, never the marker. The marker is replaced by,
 * in this order: the sentence's own writing (`own`, which passes before every form and keeps no
 * case); the form the link names on the entry's line (`0` is the entry's own translation); the
 * entry's translation, when no form is named or the form is gone or empty; `was`, when the entry
 * is gone or has nothing to give; the entry's key, when even `was` is missing.
 *
 * ⚠ The case of a letter is not this rule's to decide: it holds no case mapping. The caller hands
 * in `{upperFirst, lowerFirst}` (see line-view.js, which gives the browser's, in the text's
 * language); a text they leave alone is shown as written and `caseNotApplied` says so.
 *
 * « To read again » is computed, never stored: `needsReview(link, read)`.
 */
export const UPPER_FIRST = 'upper-first';
export const LOWER_FIRST = 'lower-first';
export const OWN_FORM = '0';

const empty = (text) => text === null || text === undefined || text === '';

/**
 * What a link reads now.
 *
 * @param link {to, form?, case?, by?, was?, own?}
 * @param entryOf (key) => the line of that entry, or undefined/null
 * @param casing {upperFirst?, lowerFirst?} functions of a text, or none
 * @returns {{text: string, source: 'Form'|'Entry'|'Was'|'Own'|'Key', caseNotApplied: boolean}}
 */
export function readLink(link, entryOf, casing = {}) {
    if (!empty(link.own)) return { text: link.own, source: 'Own', caseNotApplied: false };

    const entry = empty(link.to) ? null : entryOf(link.to) ?? null;
    let text = null;
    let source = 'Form';

    if (entry) {
        const own = entry.v;
        if (link.form !== undefined && link.form !== null && link.form !== OWN_FORM) {
            const forms = entry.forms;
            text = forms && Object.prototype.hasOwnProperty.call(forms, link.form) ? forms[link.form] : null;
            source = 'Form';
        } else if (link.form === OWN_FORM && !empty(own)) {
            text = own;
            source = 'Form';
        }

        if (empty(text) && !empty(own)) {
            text = own;
            source = 'Entry';
        }
    }

    if (empty(text)) {
        if (!empty(link.was)) return { text: link.was, source: 'Was', caseNotApplied: false };
        return { text: link.to ?? '', source: 'Key', caseNotApplied: false };
    }

    const read = { text, source, caseNotApplied: false };

    if (link.case !== undefined && link.case !== null) {
        const change = link.case === UPPER_FIRST ? casing.upperFirst
            : link.case === LOWER_FIRST ? casing.lowerFirst : null;

        if (!change) {
            read.caseNotApplied = true;
        } else {
            const changed = change(read.text);
            // A function that answers nothing has not answered: the text stays as written
            if (empty(changed)) read.caseNotApplied = true;
            else read.text = changed;
        }
    }

    return read;
}

/**
 * Must the person read this sentence again? Yes when what the link reads today is no longer what
 * it read when it was set or confirmed (`was`), or when the entry is gone and only `was` is
 * shown. The sentence's own writing does not follow the term: nothing moved under it. A link with
 * no `was` was never confirmed: yes.
 */
export function needsReview(link, read) {
    if (read.source === 'Own') return false;

    return link.was === undefined || link.was === null
        || read.source === 'Was' || read.source === 'Key'
        || link.was !== read.text;
}

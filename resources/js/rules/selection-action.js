/**
 * What a selection in a KEY (the game's text, the source) can do: one question, one answer, so that the
 * grid, the edit window and the floating button agree. Pure.
 *
 *  - the words are already a term: `open-term` — that window is the one to open;
 *  - they can become one: `new-term` (a line the file holds is marked, a new one is created, see
 *    term-edit.js `openNew`);
 *  - nothing: a file of the format 1, words that are not a text of the game (a name of the file, a
 *    template, a marker), or a text that cites terms itself — a path that is known to end in a refusal
 *    is not offered (ux-rules, « jamais d'impasse »).
 *
 * No rule of citation is written here: the words are taken as a whole, exactly as selected.
 */
import { closedSlots } from './line-markers.js';
import { isMetadataKey } from './translation-file.js';

/**
 * @param words the text selected, as the person selected it (trimmed here, nothing else is done to it)
 * @param lineOf (key) => the line of the file being written with its pending work, or undefined
 * @param fileFormat the format of that file
 * @param citedBy (words) => the key of the term those words ARE the citation of (cites.js), or null
 * @returns {null | {action: 'open-term' | 'new-term', key: string, existing?: object}}
 */
export function actionFor(words, lineOf, fileFormat, citedBy = () => null) {
    if (fileFormat < 2) return null;

    const key = String(words ?? '').trim();
    if (key === '') return null;
    if (isMetadataKey(key) || closedSlots(key).length > 0 || key.includes('[!')) return null;

    const line = lineOf(key);
    if (line && line.term === true) return { action: 'open-term', key };

    // The words ARE the citation of a term (its key with the first letter in the other case, say): that term
    const cited = citedBy(key);
    if (cited !== null && cited !== undefined) return { action: 'open-term', key: cited };
    if (line && ((Array.isArray(line.links) && line.links.length > 0) || String(line.v ?? '').includes('[!g*'))) return null;

    return line ? { action: 'new-term', key, existing: line } : { action: 'new-term', key };
}

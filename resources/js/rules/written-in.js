/**
 * WHERE a term is written in a text: every place its writings (its word, its forms, a candidate) hold in the
 * text of a line, at word edges, the first letter in either case — what the term REPLACES in the translation
 * (common spec/translation-file/finding.md §9). A port of `LinkFinding.WrittenIn`, held to
 * resources/corpus/rules/link_finding.json (`written_in`).
 *
 * 🔴 No rule of the site's own: the word edges are the table's (word-glue.js), the first letter's case the
 * table's (casing.js). ONE term has the text to itself: it does not know that a longer word of ANOTHER term
 * holds the same place — the caller settles that (term-finder.js), as the finder of the source does.
 *
 * One place is what `Find` would link; several are the person's to choose; none is « not found ».
 */

import { tagSpans, touchesTag } from './markup.js';

const overlaps = (taken, start, end) => taken.some(([from, to]) => start < to && end > from);

/** Every place where `variant` stands in `text` at word edges. */
function look(text, variant, casing, writing, into, glue, tags) {
    for (let at = text.indexOf(variant); at >= 0; at = at + 1 <= text.length ? text.indexOf(variant, at + 1) : -1) {
        const end = at + variant.length;
        // A tag is not text: a place that touches one is no place (markup.js)
        if (glue.edgeBefore(text, at) && glue.edgeAfter(text, end) && !touchesTag(tags, at, end)) into.push({ writing, start: at, end, case: casing });
    }
}

/**
 * @param text the text SHOWN of the line (no marker)
 * @param writings `[{words, form}]`: the term's word first (form null), its forms in the order of their ids, then any candidate
 * @param claimed `[[start, end]]`: the passages the line already links; a place that overlaps one is not offered
 * @param casing {upperFirst, lowerFirst} (casing.js)
 * @param glue the word edges (word-glue.js)
 * @returns {Array<{writing: number, start: number, end: number, case: 'upper-first'|'lower-first'|null}>} in reading order
 */
export function writtenIn(text, writings, claimed, casing, glue) {
    if (text === '' || writings.length === 0) return [];
    if (text.includes('[!g*')) return [];

    const found = [];
    const tags = tagSpans(text);
    const seen = new Set();
    writings.forEach((writing, w) => {
        const words = writing.words;
        if (words === null || words === undefined || words === '' || words.includes('[!') || seen.has(words)) return;
        seen.add(words);

        const up = casing.upperFirst(words);
        const low = casing.lowerFirst(words);
        look(text, words, null, w, found, glue, tags);
        if (up !== words) look(text, up, 'upper-first', w, found, glue, tags);
        if (low !== words) look(text, low, 'lower-first', w, found, glue, tags);
    });

    // The longest first; as written before another writing's capital on the same words; the first writing; the place
    found.sort((a, b) => (b.end - b.start) - (a.end - a.start)
        || (a.case === null ? 0 : 1) - (b.case === null ? 0 : 1)
        || a.writing - b.writing
        || a.start - b.start);

    const taken = (claimed ?? []).map(([start, end]) => [start, end]);
    const result = [];
    for (const place of found) {
        if (overlaps(taken, place.start, place.end)) continue;
        taken.push([place.start, place.end]);
        result.push(place);
    }

    return result.sort((a, b) => a.start - b.start);
}

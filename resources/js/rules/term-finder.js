/**
 * The finder the term window hands to its lines (term-lines.js `findPlaces`): the places where THIS term is
 * written in the translation of a line — the socle's operation (written-in.js) for the term, and the one thing
 * that operation does not know: another term, longer, cited by the same source, may hold the same words
 * (« Star Coin » and « Coin » in one line). The places are then taken across the terms, the longest first,
 * and the term of the window keeps only what it wins (finding.md §9).
 *
 * No rule of the site's own: the arbitration is the one `Find` makes ACROSS terms, with the same order — the
 * longest first, as written before a capital, then the order of the keys.
 */
import { writtenIn } from './written-in.js';

/** The writings of a term line, in the order the rule wants: its word first, then its forms in the ordinal order of their ids. */
export function writingsOf(line) {
    const forms = Object.keys(line.forms ?? {}).sort().map((id) => ({ words: line.forms[id], form: id }));
    return [{ words: line.v ?? '', form: null }, ...forms];
}

/**
 * @param casing the case functions (casing.js)
 * @param glue the word edges (word-glue.js)
 * @param othersCitedBy (rowKey, termKey) => the other terms the SOURCE of that line cites: `[{key, v, forms}]`
 * @returns (draft, text, context) => `[{start, length, form, case, writing}]`
 *   where `context` is `{termKey, key, passages}` (the line's key and the passages it already links)
 */
export function makeFinder({ casing, glue, othersCitedBy = () => [] }) {
    return (draft, text, context) => {
        const claimed = (context.passages ?? []).map((p) => [p.start, p.start + p.length]);
        const writings = writingsOf(draft);
        const mine = writtenIn(text, writings, claimed, casing, glue);
        if (mine.length === 0) return [];

        const others = othersCitedBy(context.key, context.termKey);
        let kept = mine.map((place) => ({ ...place, term: context.termKey }));

        if (others.length > 0) {
            const all = [...kept];
            for (const other of others) {
                for (const place of writtenIn(text, writingsOf(other), claimed, casing, glue)) all.push({ ...place, term: other.key });
            }
            all.sort((a, b) => (b.end - b.start) - (a.end - a.start)
                || (a.case === null ? 0 : 1) - (b.case === null ? 0 : 1)
                || (a.term < b.term ? -1 : a.term > b.term ? 1 : 0)
                || a.writing - b.writing
                || a.start - b.start);

            const taken = [];
            const won = [];
            for (const place of all) {
                if (taken.some(([from, to]) => place.start < to && place.end > from)) continue;
                taken.push([place.start, place.end]);
                if (place.term === context.termKey) won.push(place);
            }
            kept = won.sort((a, b) => a.start - b.start);
        }

        return kept.map((place) => ({
            start: place.start, length: place.end - place.start, form: writings[place.writing].form, case: place.case, writing: place.writing,
        }));
    };
}

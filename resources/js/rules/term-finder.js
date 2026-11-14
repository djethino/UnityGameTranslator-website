/**
 * The places where THIS term is written in the translation of a line, when other, longer terms cited by the
 * same source may hold the same words (« Star Coin » and « Coin » in one line): `WrittenAmong`, a port of
 * `LinkFinding.WrittenAmong` / `WritingsOf`, held to resources/corpus/rules/link_finding.json.
 *
 * No rule of the site's own: the places of every term are taken across the terms with the order `Find` makes —
 * the longest first, as written before another writing's capital, then the ordinal order of the keys — and the
 * term asked keeps only what it wins.
 */
import { writtenIn } from './written-in.js';

/** The writings of a term line, in the order the rule wants: its word first, then its forms in the ordinal order of their ids. */
export function writingsOf(line) {
    const forms = Object.keys(line.forms ?? {}).sort().map((id) => ({ words: line.forms[id], form: id }));
    return [{ words: line.v ?? '', form: null }, ...forms];
}

/**
 * @param writings `[{words, form}]` of the term asked
 * @param others `[{key, writings}]`: the other terms the same source cites
 * @param claimed `[[start, end]]` or null: passages no term is offered
 * @returns `[{writing, start, end, case}]`: the places THIS term wins, in reading order
 */
export function writtenAmong(text, termKey, writings, others, claimed, casing, glue) {
    const mine = writtenIn(text, writings, claimed, casing, glue);
    if (mine.length === 0 || others.length === 0) return mine;

    const all = mine.map((place) => ({ ...place, term: termKey }));
    for (const other of others) {
        for (const place of writtenIn(text, other.writings, claimed, casing, glue)) all.push({ ...place, term: other.key });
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
        if (place.term === termKey) won.push({ writing: place.writing, start: place.start, end: place.end, case: place.case });
    }
    return won.sort((a, b) => a.start - b.start);
}

/**
 * The finder the term window hands to its lines (term-lines.js `findPlaces`).
 *
 * @param othersCitedBy (rowKey, termKey) => the other terms the SOURCE of that line cites: `[{key, v, forms}]`
 * @returns (draft, text, {termKey, key, passages}) => `[{start, length, form, case, writing}]`
 */
export function makeFinder({ casing, glue, othersCitedBy = () => [] }) {
    return (draft, text, context) => {
        const claimed = (context.passages ?? []).map((p) => [p.start, p.start + p.length]);
        const writings = writingsOf(draft);
        const others = othersCitedBy(context.key, context.termKey).map((other) => ({ key: other.key, writings: writingsOf(other) }));

        return writtenAmong(text, context.termKey, writings, others, claimed, casing, glue).map((place) => ({
            start: place.start, length: place.end - place.start, form: writings[place.writing].form, case: place.case, writing: place.writing,
        }));
    };
}

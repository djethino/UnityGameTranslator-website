/**
 * Do two lines say the same thing? — the question « identical or different » of every column.
 *
 * 🔴 A port of `common/Merge.Same` and `TranslationLine.SameFields`, held to the `same` and
 * `same_formats` cases of resources/corpus/rules/merge.json (`node --test resources/js/rules/`).
 * Not the words alone: the words, the tag AND the fields of the format 2 (term mark, forms, what a
 * template takes, class, oracle, links, refused entries). Two lines with the same words and the same
 * tag but another link are two DIFFERENT lines, settled like two different words — the page must not
 * say « identical » to what the merge rule would not.
 *
 * The comparison is on the STORED text (`v`, markers included), because that is what is written and
 * what the rule compares; what a person READS of it is another question (line-view.js).
 */

const tagOf = (line) => (line.t === undefined || line.t === null || line.t === '' ? 'A' : line.t);

const filled = (map) => map !== null && typeof map === 'object' && !Array.isArray(map) && Object.keys(map).length > 0;
const sortedMap = (map) => Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * The fields a line holds, in their canonical form: absent when empty (an empty map, an empty list,
 * `term: false`, an empty oracle are « not held »), maps in key order, the refused entries as a sorted
 * set, links in the line's own order (their position is the number of their marker).
 */
export function heldFields(line) {
    const held = {};
    if (line.term === true) held.term = true;
    if (filled(line.forms)) held.forms = sortedMap(line.forms);
    if (filled(line.use)) {
        held.use = Object.fromEntries(Object.entries(sortedMap(line.use)).map(([id, taken]) =>
            [id, filled(taken) ? sortedMap(taken) : taken]));
    }
    if (filled(line.class)) held.class = sortedMap(line.class);
    if (typeof line.oracle === 'string' && line.oracle !== '') held.oracle = line.oracle;
    if (Array.isArray(line.links) && line.links.length > 0) {
        held.links = line.links.map((link) => ({
            to: link.to ?? null, form: link.form ?? null, case: link.case ?? null,
            by: link.by ?? null, was: link.was ?? null, own: link.own ?? null,
        }));
    }
    if (Array.isArray(line.unlinked) && line.unlinked.length > 0) {
        held.unlinked = line.unlinked.map((item) => (typeof item === 'string' ? item : item.to)).sort();
    }
    return held;
}

/** A stored entry as a line: a bare string of an old file is its words, tag A. */
const lineOf = (entry) => (typeof entry === 'string' ? { v: entry, t: 'A' } : (entry ?? { v: '', t: 'A' }));

export function sameFields(a, b) {
    return JSON.stringify(heldFields(lineOf(a))) === JSON.stringify(heldFields(lineOf(b)));
}

/** Same words, same tag (a missing tag reads as A), same fields. */
export function same(a, b) {
    const x = lineOf(a);
    const y = lineOf(b);
    return (x.v ?? null) === (y.v ?? null) && tagOf(x) === tagOf(y) && sameFields(x, y);
}

/**
 * The same, for two lines of two live files, each of its own format: the words and the tag always, the
 * fields only when BOTH files are of the format 2 — a format 1 file has no opinion about them.
 */
export function sameFormats(a, aFormat, b, bFormat) {
    const x = lineOf(a);
    const y = lineOf(b);
    return (x.v ?? null) === (y.v ?? null) && tagOf(x) === tagOf(y)
        && (aFormat < 2 || bFormat < 2 || sameFields(x, y));
}

/**
 * WHERE a source cites the terms of a file — the candidate half of finding links (common
 * spec/translation-file/finding.md §3 and §8). A port of `LinkFinding.Cites` and `TermIndex.OfKeys`, held to
 * resources/corpus/rules/link_finding.json (`cites`) and to the bench resources/corpus/data/cites-bench.json.
 *
 * 🔴 **No rule of the site's own**: a term is cited by its KEY, found in the source at word edges (word-glue.js,
 * from the table), the first letter in either case (casing.js, from the table), the longest first and never
 * overlapping; no ending is allowed (« Star Coins » cites « Star Coin » only if the file has a term for it).
 *
 * 🔴 **An index, once.** A file of 100 000 lines and 5 000 terms must not test every sentence against every term at
 * every rendering. `buildIndex` makes a trie over the keys (and their first letter in the other case) when the SET
 * of keys changes; `cites` reads a source left to right, trying a match only where a word may begin: a sentence
 * costs its own length, not the number of terms.
 */

import { tagSpans, touchesTag } from './markup.js';

/** A key that is empty, or a template (it holds a closed slot), is no key. */
const usable = (key) => key !== '' && !key.includes('[!L*');

function insert(root, text, term) {
    let node = root;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (node.next === null) node.next = new Map();
        let next = node.next.get(c);
        if (next === undefined) {
            next = { next: null, hits: null };
            node.next.set(c, next);
        }
        node = next;
    }
    if (node.hits === null) node.hits = [];
    node.hits.push(term);
}

/**
 * The index of KEYS (no writings: what a source cites), built from the keys of the terms.
 * @param keys the keys of the terms
 * @param casing {upperFirst, lowerFirst} of casing.js — the first letter in either case is found as well
 */
export function buildIndex(keys, casing) {
    const seen = new Set();
    const ordered = [];
    for (const key of keys) {
        if (typeof key === 'string' && usable(key) && !seen.has(key)) {
            seen.add(key);
            ordered.push(key);
        }
    }
    // The ORDINAL order of the keys (UTF-16 units, the default sort): an identifier means the same whatever order the file lists them in
    ordered.sort();

    const root = { next: null, hits: null };
    const termOf = new Map();
    ordered.forEach((key, term) => {
        termOf.set(key, term);
        insert(root, key, term);
        const up = casing.upperFirst(key);
        const low = casing.lowerFirst(key);
        if (up !== key) insert(root, up, term);
        if (low !== key) insert(root, low, term);
    });

    return { keys: ordered, termOf, root };
}

/**
 * The places where `source` cites a term of the index, in reading order, `[start, end)` in UTF-16 units; a term
 * cited twice is two places. The source of a term's own line, and a template, cite nothing; a term in `refused`
 * (the line's `unlinked`) is never proposed, its place still taken.
 *
 * @returns {Array<{term: string, start: number, end: number}>}
 */
export function cites(index, source, refused, glue) {
    if (typeof source !== 'string' || source === '' || index.keys.length === 0) return [];
    if (index.termOf.has(source) || source.includes('[!L*')) return [];

    const found = [];
    // A tag is not text: the words of one (a colour, a sprite's name) are no place, and a place touching one is refused
    const tags = tagSpans(source);
    for (let i = 0; i < source.length; i++) {
        if (!glue.edgeBefore(source, i)) continue;
        let node = index.root;
        for (let k = i; k < source.length; k++) {
            if (node.next === null) break;
            node = node.next.get(source[k]);
            if (node === undefined) break;
            if (node.hits === null || !glue.edgeAfter(source, k + 1)) continue;
            if (tags.length > 0 && touchesTag(tags, i, k + 1)) continue;
            for (const term of node.hits) found.push({ start: i, end: k + 1, term });
        }
    }

    // The longest first, then the order of the keys, then the place; what overlaps a place taken has none left
    found.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.term - b.term || a.start - b.start);

    const refusedSet = refused && refused.length > 0 ? new Set(refused) : null;
    const taken = [];
    const places = [];
    for (const place of found) {
        let overlaps = false;
        for (const t of taken) {
            if (place.start < t[1] && place.end > t[0]) { overlaps = true; break; }
        }
        if (overlaps) continue;
        taken.push([place.start, place.end]);
        const key = index.keys[place.term];
        if (refusedSet !== null && refusedSet.has(key)) continue;
        places.push({ term: key, start: place.start, end: place.end });
    }

    return places.sort((a, b) => a.start - b.start);
}

/**
 * The term the WORDS are the citation of: one place, covering all the words (its key with the first letter in
 * the other case, say) — or null. Words that are exactly a key are the term itself (the caller opens it first);
 * no ending is allowed, a plural is not its singular. A port of `LinkFinding.CitedWhole`, held to the corpus.
 *
 * @param index an index already built over `terms` (a page asks this on every selection), or null to build one
 */
export function citedWhole(terms, words, unlinked, casing, glue, index = null) {
    if (typeof words !== 'string' || words === '') return null;
    const places = cites(index ?? buildIndex(terms, casing), words, unlinked, glue);
    return places.length === 1 && places[0].start === 0 && places[0].end === words.length ? places[0].term : null;
}

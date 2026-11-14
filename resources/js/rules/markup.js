/**
 * What is a TAG in a text of a game, and where: `<b>`, `</color>`, `<sprite name=Coin>`. A port of the grammar of
 * `Markup.TagEnd` (common/src/…/Markup.cs): a `<`, at least one character that is none of `<` `>` and a line break,
 * then a `>`. `Light<12` is no tag (nothing closes it), `<>` is none, `a < b and c > d` is none (a second `<` or a line
 * break comes first) — and a text with no `<` has none, which is the only thing the common case costs.
 *
 * Used by finding links (cites.js, written-in.js): a tag is not text, so the words of one — a colour name, the name of
 * a sprite, an attribute — are never a place of a term, and a place that touches one is refused.
 */

/** Where the tag that opens at `at` ends (the index of its `>`), or -1 when no tag opens there. */
export function tagEnd(text, at) {
    if (text === null || text === undefined || at < 0 || at >= text.length || text[at] !== '<') return -1;
    for (let k = at + 1; k < text.length; k++) {
        const c = text[k];
        if (c === '>') return k > at + 1 ? k : -1;
        if (c === '<' || c === '\n' || c === '\r') return -1;
    }
    return -1;
}

/**
 * The tags of a text as `[start, end)` spans, in reading order. Computed once per text; `indexOf('<')` first, so a
 * text without any costs one scan.
 */
export function tagSpans(text) {
    const spans = [];
    if (!text) return spans;

    for (let at = text.indexOf('<'); at >= 0; at = text.indexOf('<', at + 1)) {
        const end = tagEnd(text, at);
        if (end >= 0) {
            spans.push([at, end + 1]);
            at = end;
        }
    }
    return spans;
}

/** Does the place `[start, end)` touch a tag of those spans? */
export const touchesTag = (spans, start, end) => spans.some(([from, to]) => start < to && from < end);

/**
 * THE border rule and its companions, in one place so they change together (common
 * spec/translation-file/editing.md §4, §8): which differences touch a linked passage, which reach outside
 * it, whether it stays open for the next keystroke, and which writing of a term a changed passage is
 * widened to. A port of `common/PassageBorder` (TextDiff.cs), held to
 * resources/corpus/rules/passage_border.json.
 *
 * **The border rule (default of 2026-11-13, the user's opinion pending)**: a difference stuck to the edge
 * of a passage is OUTSIDE it. **Open** is its one exception: a passage whose end was just replaced or
 * erased stays open, so the next characters typed at its end are its own. To change any of it, change
 * these four functions and the cases — nothing else knows where an edge is.
 */

/**
 * Does the hunk `[hunkStart, hunkEnd)` of the old text touch the passage `[passageStart, passageEnd)`?
 * An insertion (empty old range) touches strictly inside, or at the very end of an OPEN passage; a
 * deletion or replacement touches when it overlaps.
 */
export function touches(hunkStart, hunkEnd, passageStart, passageEnd, open) {
    return hunkStart === hunkEnd
        ? (passageStart < hunkStart && hunkStart < passageEnd) || (open && hunkStart === passageEnd)
        : hunkStart < passageEnd && hunkEnd > passageStart;
}

/** A touching hunk that also reaches outside the passage: it covers words around it. */
export function straddles(hunkStart, hunkEnd, passageStart, passageEnd, open) {
    return touches(hunkStart, hunkEnd, passageStart, passageEnd, open)
        && hunkStart < hunkEnd && (hunkStart < passageStart || hunkEnd > passageEnd);
}

/** Is the passage open for the next change after this hunk: it was touched, and the hunk reached its end. */
export function staysOpen(hunkStart, hunkEnd, passageStart, passageEnd, open) {
    return touches(hunkStart, hunkEnd, passageStart, passageEnd, open) && hunkEnd >= passageEnd;
}

/**
 * Where a writing found in the text contains the changed words `[start, end)`: the leftmost occurrence
 * of `writing` that starts at or before `start` and ends at or after `end`; -1 when there is none.
 */
export function absorbedAt(text, start, end, writing) {
    if (!writing || end - start > writing.length || end > text.length) return -1;
    const from = Math.max(0, end - writing.length);
    const to = Math.min(start, text.length - writing.length);
    for (let at = from; at <= to; at++) {
        if (text.startsWith(writing, at)) return at;
    }
    return -1;
}

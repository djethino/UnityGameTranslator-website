/**
 * How two SUCCESSIVE texts differ, in three lines (common spec/translation-file/editing.md §2): the
 * longest common prefix, then the longest common suffix of what is left of both texts, and what lies
 * between is ONE hunk — the old range replaced by the new. A port of `common/TextDiff.cs`, held to
 * resources/corpus/rules/text_diff.json (`node --test resources/js/rules/`).
 *
 * No table, no search for an alignment: linear in time and memory. A surrogate pair is never cut (the
 * prefix and the suffix back off one unit rather than end or begin between its halves); offsets are
 * UTF-16 units, which is what a JavaScript string is made of.
 *
 * Meant for two SUCCESSIVE texts — one keystroke, one paste, one undo is one hunk — never for « the
 * text at opening » against « the text at saving ».
 */
const isHighSurrogate = (unit) => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit) => unit >= 0xdc00 && unit <= 0xdfff;

/** The one hunk between the two texts, `{oldStart, oldEnd, newStart, newEnd}`, or null when equal. */
export function hunk(oldText, newText) {
    if (oldText === newText) return null;

    const shortest = Math.min(oldText.length, newText.length);

    let prefix = 0;
    while (prefix < shortest && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) prefix++;
    if (prefix > 0 && isHighSurrogate(oldText.charCodeAt(prefix - 1))) prefix--;

    const room = shortest - prefix;
    let suffix = 0;
    while (suffix < room
        && oldText.charCodeAt(oldText.length - 1 - suffix) === newText.charCodeAt(newText.length - 1 - suffix)) suffix++;
    if (suffix > 0 && isLowSurrogate(oldText.charCodeAt(oldText.length - suffix))) suffix--;

    return {
        oldStart: prefix,
        oldEnd: oldText.length - suffix,
        newStart: prefix,
        newEnd: newText.length - suffix,
    };
}

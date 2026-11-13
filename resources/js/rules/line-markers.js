/**
 * The markers the format 2 adds to the text of a line, and what they look like — nothing about
 * what they mean. A port of `common/LineMarkers.cs` and of app/Support/LineMarkers.php, held to
 * resources/corpus/rules/line_markers.json. The three patterns are the `x-markers` of
 * resources/spec/translation-file/schema.json; a marker is never recognised by a looser rule
 * (« [!note] » in a game's text is the game's). N is canonical: no sign, no leading zero, at most
 * nine digits.
 */
const NUMBER = '(0|[1-9][0-9]{0,8})';
const NAME = String.raw`([^\]\[:=*]+)`;
/** The three patterns, without flags: Placeholders holds them inside a larger one. */
export const LINK = String.raw`\[!g\*` + NUMBER + String.raw`\]`;
export const CLOSED_SLOT = String.raw`\[!L\*` + NAME + String.raw`(\*)?(?:=` + NAME + String.raw`)?\]`;
export const OPEN_SLOT = String.raw`\[!T\*` + NUMBER + String.raw`\]`;

/** The N of every `[!g*N]`, in reading order, a repeated one repeated. */
export function linkNumbers(text) {
    if (!text) return [];
    return [...text.matchAll(new RegExp(LINK, 'gu'))].map((m) => Number(m[1]));
}

/** Every closed slot of the text, in reading order. */
export function closedSlots(text) {
    if (!text) return [];
    return [...text.matchAll(new RegExp(CLOSED_SLOT, 'gu'))].map((m) => ({
        list: m[1],
        repeated: m[2] !== undefined,
        agrees: m[3] === undefined ? null : m[3],
    }));
}

/** The N of every `[!T*N]`, in reading order. */
export function openSlots(text) {
    if (!text) return [];
    return [...text.matchAll(new RegExp(OPEN_SLOT, 'gu'))].map((m) => Number(m[1]));
}

/** Every `[!g*N]` of the text with its place — UTF-16 start, length and N — in reading order. */
export function linkSpans(text) {
    if (!text) return [];
    return [...text.matchAll(new RegExp(LINK, 'gu'))].map((m) => ({
        start: m.index,
        length: m[0].length,
        number: Number(m[1]),
    }));
}

/** The N of an open-slot reference (`T0` gives 0), or -1 when the text names a list. */
export function openSlotRef(agrees) {
    if (agrees === null || agrees === undefined) return -1;
    const m = new RegExp(`^T${NUMBER}$`, 'u').exec(agrees);
    return m ? Number(m[1]) : -1;
}

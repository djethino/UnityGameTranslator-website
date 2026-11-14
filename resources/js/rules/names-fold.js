/**
 * The names of things compared without caring about case: every code point written as its simple capital — the
 * socle's `Names` (corpus/rules/names.json), for the editor's own needs (the list of terms a selection can be linked
 * to). `toLowerCase` is NOT that: it turns the dotted capital I into two code points and a capital sigma at the end
 * of a word into the final one, so « i » would find « İ » and « οδοσ » would not find « ΟΔΟΣ ».
 *
 * 🔴 « No bridge between ASCII and the rest »: a letter that is not ASCII stays itself when its capital is (the
 * dotless i, the long s). A capital that takes more than one code point (the sharp s) stays too — simple only.
 * The capitals are the runtime's here, where the mod and the Manager carry a generated table: the cases of the
 * corpus (`names.json`, `fold`) are replayed over this one by names-fold.test.js.
 */

/** The simple capital of one code point, or itself. */
export function foldCodePoint(codePoint) {
    const char = String.fromCodePoint(codePoint);
    const upper = char.toUpperCase();
    const single = [...upper];
    if (single.length !== 1) return codePoint;
    const folded = upper.codePointAt(0);
    return codePoint > 0x7f && folded <= 0x7f ? codePoint : folded;
}

/** The text with every code point written as its simple capital. */
export function fold(text) {
    let out = '';
    for (const char of String(text ?? '')) out += String.fromCodePoint(foldCodePoint(char.codePointAt(0)));
    return out;
}

/** Is that part found in the text, but for case? */
export const includesFolded = (text, part) => fold(text).includes(fold(part));

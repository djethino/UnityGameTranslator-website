/**
 * The names of things compared without caring about case: every code point written as its SIMPLE capital — the
 * socle's `Names` (corpus/rules/names.json), from ITS table (resources/corpus/data/simple-capital.json, one Unicode
 * version for the whole project): never the runtime's. `toLowerCase` turns the dotted capital I into two code
 * points and a final sigma into another letter; `toUpperCase` gives two code points for the Greek letters with an
 * iota subscript (`ᾳ` → `ΑΙ`, where the simple capital is `ᾼ`) and knows only the Unicode of the browser (a Garay
 * letter of Unicode 16 is no letter to an older one). The answers are the table's.
 *
 * No bridge between ASCII and the rest: the table leaves out the dotless i and the long s (`left_out`). It holds
 * every code point that has a capital other than itself, one code point to one; any other stays itself.
 *
 * The table is data, handed in: `makeNamesFold(table)` (the page loads it once, see `loadNamesFold`).
 */

/** The functions of the rule, over the table `{capital: {HEX: 'X'}}`. */
export function makeNamesFold(table) {
    const capital = table.capital;

    /** The simple capital of one code point, or itself. */
    const foldCodePoint = (codePoint) => {
        const mapped = capital[codePoint.toString(16).toUpperCase()];
        return mapped === undefined ? codePoint : mapped.codePointAt(0);
    };

    /** The text with every code point written as its simple capital. */
    const fold = (text) => {
        let out = '';
        for (const char of String(text ?? '')) out += String.fromCodePoint(foldCodePoint(char.codePointAt(0)));
        return out;
    };

    return { fold, foldCodePoint, includesFolded: (text, part) => fold(text).includes(fold(part)) };
}

/** The table the page uses: the corpus file, its own chunk of the bundle, fetched once. */
export const loadNamesFold = () => import('../../corpus/data/simple-capital.json').then((module) => makeNamesFold(module.default));

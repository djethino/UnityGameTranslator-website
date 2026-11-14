/**
 * Where a word ends, for finding a term in a text (common spec/translation-file/finding.md §5): an edge cuts
 * a word when the code point just inside it and the one just outside it are BOTH written stuck together into
 * words. A port of `common/WordGlue.cs`, held to resources/corpus/rules/word_glue.json.
 *
 * 🔴 **The table is read, the engine is never asked**: a browser's `\b` or `\p{L}` is the browser's Unicode,
 * not the project's (one version for the whole project, in the table's `unicode_version`). This file holds no
 * range and names no script: `makeWordGlue` takes `resources/corpus/data/word-glue.json`, which the page loads
 * once, as a chunk of its own, and only for a file that holds terms.
 */

/** The three questions of the rule over the table `{glued: [first, last, first, last, …]}` (inclusive ranges, sorted). */
export function makeWordGlue(table) {
    const ranges = table.glued;
    const count = ranges.length / 2;

    const isGlued = (codePoint) => {
        let lo = 0;
        let hi = count - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (codePoint < ranges[mid * 2]) hi = mid - 1;
            else if (codePoint > ranges[mid * 2 + 1]) lo = mid + 1;
            else return true;
        }
        return false;
    };

    // A surrogate pair is one code point; a lone surrogate is itself
    const codePointAt = (text, i) => {
        const c = text.charCodeAt(i);
        if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
            const d = text.charCodeAt(i + 1);
            if (d >= 0xdc00 && d <= 0xdfff) return ((c - 0xd800) << 10) + (d - 0xdc00) + 0x10000;
        }
        return c;
    };
    const codePointBefore = (text, i) => {
        const c = text.charCodeAt(i - 1);
        if (c >= 0xdc00 && c <= 0xdfff && i >= 2) {
            const h = text.charCodeAt(i - 2);
            if (h >= 0xd800 && h <= 0xdbff) return ((h - 0xd800) << 10) + (c - 0xdc00) + 0x10000;
        }
        return c;
    };

    return {
        isGlued,
        /** May a word begin at `index`: not between a glued character before it and one at it? */
        edgeBefore(text, index) {
            if (index <= 0 || index >= text.length) return true;
            return !(isGlued(codePointAt(text, index)) && isGlued(codePointBefore(text, index)));
        },
        /** May a word end just before `index` (an exclusive end)? */
        edgeAfter(text, index) {
            if (index <= 0 || index >= text.length) return true;
            return !(isGlued(codePointBefore(text, index)) && isGlued(codePointAt(text, index)));
        },
    };
}

/** The table the page uses: the corpus file, fetched as its OWN chunk (10 KB the pages without a term do not carry). */
export const loadWordGlue = () => import('../../corpus/data/word-glue.json').then((module) => makeWordGlue(module.default));

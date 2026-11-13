/**
 * The rule for line endings, written once: every text of a translation file is LF only, and every
 * reader makes it so BEFORE anything else. A port of `common/LineEndings.cs` and of
 * app/Support/LineEndings.php, held to resources/corpus/rules/line_endings.json
 * (`node --test resources/js/rules/`).
 *
 * CRLF becomes LF, then a lone CR becomes LF. NEL, U+2028 and U+2029 are text, not line endings.
 */
export function toLf(text) {
    if (text === null || text === undefined || !text.includes('\r')) return text;
    return text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

/**
 * A line with LF alone in every text it holds: its translation, the written forms, the `to`, `was`
 * and `own` of its links and the refused entries. Returns a new line; the argument is not touched.
 */
export function ofLine(line) {
    const result = { ...line };
    if (typeof result.v === 'string') result.v = toLf(result.v);
    if (result.forms && typeof result.forms === 'object') {
        result.forms = Object.fromEntries(Object.entries(result.forms)
            .map(([id, form]) => [id, typeof form === 'string' ? toLf(form) : form]));
    }
    if (Array.isArray(result.links)) {
        result.links = result.links.map((link) => {
            if (link === null || typeof link !== 'object') return link;
            const fixed = { ...link };
            for (const member of ['to', 'was', 'own']) {
                if (typeof fixed[member] === 'string') fixed[member] = toLf(fixed[member]);
            }
            return fixed;
        });
    }
    if (Array.isArray(result.unlinked)) {
        result.unlinked = result.unlinked.map((item) =>
            item !== null && typeof item === 'object' && typeof item.to === 'string' ? { ...item, to: toLf(item.to) } : item);
    }
    return result;
}

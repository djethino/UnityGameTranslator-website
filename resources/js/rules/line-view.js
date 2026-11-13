/**
 * A line as a person reads it: the text in clear, with the passages that come from terms.
 *
 * 🔴 NEVER a `[!g*N]` on a screen. The marker of a link is replaced by what the link reads
 * (link-reading.js); a marker with no link behind it shows nothing (draft Q6: the writer's rules
 * keep that from happening, a reader still never shows a hole). A line of a file of the format 1
 * is the same string, with no passage and no work: a `[!g*0]` there is the game's own text.
 *
 * Positions are UTF-16 units of the text returned, the units of JavaScript strings, so they cut
 * the strings of the page as they are (the unit every port of the socle agrees on).
 */
import { linkNumbers } from './line-markers.js';
import { readLink, needsReview } from './link-reading.js';

const LINK_MARKER = /\[!g\*(0|[1-9][0-9]{0,8})\]/gu;

/**
 * @param line the line as the file holds it: {v, links?, …}, or a bare string, or null
 * @param entryOf (key) => the line of that entry, or undefined
 * @param options {fileFormat: number, casing: {upperFirst?, lowerFirst?}} — the case functions come
 *        from the socle's rule (generated Unicode tables, no language, one pinned version), not from
 *        the browser: until that rule is written and ported, none is given and a link that asks for a
 *        case shows its text as written, `caseNotApplied` saying so
 * @returns {{text: string, passages: Array<{start: number, length: number, link: number, to: string,
 *           source: string, needsReview: boolean, caseNotApplied: boolean}>}}
 */
export function readLine(line, entryOf, { fileFormat = 2, casing = {} } = {}) {
    const value = typeof line === 'string' ? line : (line?.v ?? '');
    const links = Array.isArray(line?.links) ? line.links : [];

    if (fileFormat < 2 || typeof value !== 'string' || (links.length === 0 && linkNumbers(value).length === 0)) {
        return { text: value ?? '', passages: [] };
    }

    let text = '';
    let last = 0;
    const passages = [];

    for (const marker of value.matchAll(LINK_MARKER)) {
        text += value.slice(last, marker.index);
        last = marker.index + marker[0].length;

        const link = links[Number(marker[1])];
        if (!link) continue; // a marker with nothing behind it shows nothing

        const read = readLink(link, entryOf, casing);
        passages.push({
            start: text.length,
            length: read.text.length,
            link: Number(marker[1]),
            to: link.to,
            source: read.source,
            needsReview: needsReview(link, read),
            caseNotApplied: read.caseNotApplied,
        });
        text += read.text;
    }

    return { text: text + value.slice(last), passages };
}

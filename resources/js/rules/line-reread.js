/**
 * An edit window that comes back to the top of the workspace is read again: while another level was on top, a
 * term it holds a link to may have been applied, and the words of that link are the term's new ones now. The
 * sentence the person was typing stays as it is; only the words of the passages that nobody touched are read
 * again. Pure.
 *
 * Not read again (the edit is returned as it is): a question waiting for its answer, a passage whose words the
 * person is rewording, a passage lost, a form not yet written. Their conversation is theirs to finish first;
 * saying so is the page's business, and nothing here pretends to know what they meant.
 */
import * as lineEditing from './line-edit.js';

/**
 * @param edit the conversation of `line-edit.js`
 * @param entryOf (key) => the line of an entry of THIS file, as it is now
 * @returns the same edit, or a new one that reads the passages through the file as it is now
 */
export function reread(edit, entryOf, casing = {}) {
    if (edit === null || edit.question !== null) return edit;

    const state = edit.state;
    if (!state.format2 || state.passages.length === 0) return edit;
    if ((state.lost ?? []).length > 0 || (state.newForms ?? []).length > 0 || state.damaged) return edit;
    for (const passage of state.passages) {
        if (state.text.substr(passage.start, passage.length) !== passage.origin) return edit;
    }

    // The sentence as the state would write it: its words, the markers back where the passages are, the links as they are
    let v = '';
    let at = 0;
    state.passages.forEach((passage, index) => {
        v += `${state.text.slice(at, passage.start)}[!g*${index}]`;
        at = passage.start + passage.length;
    });
    v += state.text.slice(at);

    const current = { ...edit.line, v, links: state.links, unlinked: state.unlinked ?? [] };
    const next = lineEditing.openEdit({ key: edit.key, line: edit.line, current, fileFormat: edit.fileFormat, entryOf, casing });

    // `original` is the file's line read through the file as it is now: nothing typed, nothing to write, as before
    return next === null ? edit : next;
}

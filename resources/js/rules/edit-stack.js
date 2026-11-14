/**
 * The stack of the editing workspace: a LINE (the edit window), a TERM (its window), or a `scope` (a field that
 * is not a translated line, like a contribution's description) opened from one another, and the way back. Pure:
 * no DOM, nothing written — the page asks it what to restore, what to read again and where the focus goes.
 *
 * 🔴 What it holds to (the user, 2026-11-14: « on devrait revenir sur l'écran précédent »):
 *  - opening something pushes it; Apply, Cancel, Close, Escape pop ONE level and give back the level below WITH
 *    its state, read again when the level above wrote something;
 *  - never back to the grid while the stack is not empty;
 *  - opening what the stack already holds (same kind, same key) goes BACK to it, it is not stacked twice.
 *
 * The page keeps ONE place for each sort of level (`editModal…` for a line or a scope, `termWindow…` for a term);
 * those are the TOP of its sort. A level of the same sort pushed over a live one displaces it: its state is put
 * aside (`snapshot`) and given back when the level above leaves. Levels alternate in practice (a line opens a
 * term, a term opens a line), so at most two are ever live — the top and the one under it, which is what the
 * workspace draws side by side.
 *
 * The widths are the CONTENT's: a panel holds a readable line of text, 26 rem; two panels and the gap between
 * them are 54 rem. `layout()` says what fits; the CSS says the same with a container query on the same number
 * (a test holds the two to each other).
 */

/** A readable panel: 60 to 75 characters of text and the buttons of a row that wrap under it. */
export const PANEL_REM = 26;
export const GAP_REM = 2;
/** Two panels side by side, or one panel wide enough to put a source and its translation side by side. */
export const TWO_PANELS_REM = 2 * PANEL_REM + GAP_REM;

/**
 * Where the level on top is drawn: at the END of the row, in the reading direction of the page (the right of a page
 * that reads left to right) — what is opened is read after what it was opened from. The level under it is at the start.
 */
export const TOP_PANEL_AT = 'end';

export const KINDS = Object.freeze(['line', 'term', 'scope']);

/** The place of the page a sort of level lives in: a line and a scope share the edit window's. */
export const slotOf = (kind) => (kind === 'term' ? 'term' : 'edit');

export const create = () => ({ entries: [] });
export const depth = (stack) => stack.entries.length;
export const top = (stack) => stack.entries[stack.entries.length - 1] ?? null;
export const below = (stack) => (stack.entries.length > 1 ? stack.entries[stack.entries.length - 2] : null);

/** The index of the last level of that sort, key and side (the column a term was opened from), or -1. */
export function find(stack, kind, key, side = null) {
    for (let i = stack.entries.length - 1; i >= 0; i--) {
        const entry = stack.entries[i];
        if (entry.kind === kind && entry.key === key && entry.side === side) return i;
    }
    return -1;
}

const copy = (stack, entries) => ({ entries });

/**
 * Open a level.
 *
 * @param entry `{kind, key, side?}`
 * @param focus what had the focus on the level it is opened from, to give it back
 * @param snapshotOf (displacedEntry) => the state of the level the new one displaces (only called when there is one)
 * @returns `{stack, reopened, displaced}` — `reopened`: the stack already held it, nothing was pushed and the
 *          levels above it are to be left (use `popTo`, which this called)
 */
export function push(stack, entry, { focus = null, snapshotOf = () => null } = {}) {
    const at = find(stack, entry.kind, entry.key, entry.side ?? null);
    if (at >= 0) return { stack, reopened: true, displaced: null, index: at };

    const entries = stack.entries.map((e) => ({ ...e }));
    if (entries.length > 0) entries[entries.length - 1].focus = focus;

    const slot = slotOf(entry.kind);
    let displaced = null;
    for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i].slot === slot && entries[i].live) {
            entries[i].snapshot = snapshotOf(entries[i]);
            entries[i].live = false;
            displaced = entries[i];
            break;
        }
    }

    entries.push({ kind: entry.kind, key: entry.key, side: entry.side ?? null, slot, live: true, snapshot: null, stale: false, focus: null });
    return { stack: copy(stack, entries), reopened: false, displaced, index: entries.length - 1 };
}

/**
 * Leave the top level. Gives back what the page does with it:
 *  - `closed`: the level that left; its place of the page is emptied unless `restore` says otherwise;
 *  - `restore`: the nearest level under it of the SAME sort, displaced earlier, whose `snapshot` goes back in place;
 *  - `top`: the level now on top, `refresh`: it is to be read again (a level above it wrote), `focus`: where it goes.
 */
export function pop(stack) {
    if (stack.entries.length === 0) return { stack, closed: null, restore: null, top: null, refresh: false, focus: null };

    const entries = stack.entries.map((e) => ({ ...e }));
    const closed = entries.pop();

    let restore = null;
    for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i].slot === closed.slot) {
            if (!entries[i].live) {
                restore = { ...entries[i] };
                entries[i].live = true;
                entries[i].snapshot = null;
            }
            break;
        }
    }

    const now = entries[entries.length - 1] ?? null;
    const refresh = now !== null && now.stale;
    const focus = now === null ? null : now.focus;
    if (now !== null) {
        now.stale = false;
        now.focus = null;
        if (restore !== null && restore.kind === now.kind && restore.key === now.key) restore.stale = refresh;
    }
    return { stack: copy(stack, entries), closed, restore, top: now === null ? null : { ...now }, refresh, focus };
}

/** Leave every level above `index`, one pop each, in order: what the page undoes is `steps[i].closed`/`restore`. */
export function popTo(stack, index) {
    const steps = [];
    let next = stack;
    while (next.entries.length > index + 1) {
        const step = pop(next);
        steps.push(step);
        next = step.stack;
    }
    return { stack: next, steps };
}

/** Something was written: every level under the top reads it again when it comes back. */
export function markStale(stack) {
    if (stack.entries.length < 2) return stack;
    return copy(stack, stack.entries.map((entry, i) => (i < stack.entries.length - 1 ? { ...entry, stale: true } : entry)));
}

/** The name of the way back on a narrow screen: the key of the level under the top, cut to what a button holds. */
export function backLabel(stack, max = 36) {
    const under = below(stack);
    if (under === null) return '';
    const key = under.key.replace(/\s+/g, ' ').trim();
    return key.length <= max ? key : key.slice(0, max - 1).trimEnd() + '…';
}

/**
 * What fits in a workspace of that width (the workspace's own, not the screen's), at that root size.
 *
 * @returns {{panels: 1|2, sideBySide: boolean}} `panels`: the levels drawn at once; `sideBySide`: the panel (or the
 *          only panel) is wide enough to put the source and the translation of a line next to each other
 */
export function layout(width, levels, rem = 16) {
    const two = TWO_PANELS_REM * rem;
    const panels = levels >= 2 && width >= two ? 2 : 1;
    return { panels, sideBySide: width / panels >= two };
}

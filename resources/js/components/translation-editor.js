/**
 * Shared core for the client-side translation editors: merge-preview
 * (Compare flow) and edit-session (anonymous live edit). They are ONE
 * application for the user — features and UX must stay aligned, so any
 * behavior that makes sense for both lives here, once.
 *
 * The pages keep a thin inline Alpine component (nonce'd script) that
 * spreads editorCore() and adds page-specific state/logic. Inline scripts
 * can't import bundled modules, so app.js exposes this factory on
 * window.UGT.
 *
 * Alpine CSP build constraints (apply to the PAGE templates, not here):
 *  - no property assignments in inline expressions (obj.prop = x throws)
 *  - x-model only on top-level identifiers (hence editModalValue, replaceValue)
 *  - x-html is prohibited entirely — use x-safe-html (custom directive in
 *    app.js) with the highlight helpers below, which escape everything
 *  - nested mutations happen inside these JS methods, which is fine
 */

import { editorWorkbench } from './editor-workbench.js';
import { editorColumns } from './editor-columns.js';
import { editorTextMode } from './editor-text-mode.js';
import { editorHScroll } from './editor-hscroll.js';
import { editorOffScreen } from './editor-offscreen.js';
import { editorMetadata } from './editor-metadata.js';
import { editorPin } from './editor-pin.js';
import { editorTermLines } from './editor-term-lines.js';
import { editorWorkspace } from './editor-workspace.js';
import { editProblems, frozenSpans } from '../rules/placeholders.js';
import { directionOf, markupSpans } from '../rules/direction.js';
import { snapToGraphemes } from '../rules/graphemes.js';
import { readLine } from '../rules/line-view.js';
import { closedSlots, linkNumbers, openSlots } from '../rules/line-markers.js';
import { sameFormats, heldFields } from '../rules/merge-rules.js';
import * as lineEditing from '../rules/line-edit.js';
import * as termEditing from '../rules/term-edit.js';
import { tagOfWords } from '../rules/person-tag.js';
import { actionFor } from '../rules/selection-action.js';
import { buildIndex, cites, citedWhole } from '../rules/cites.js';

/**
 * Normalize line endings to Unix format (\n). Order matters: \r\n first,
 * then \r, otherwise \r\n would become \n\n. Keys must stay consistent
 * across platforms.
 */
export function normalizeLineEndings(text) {
    if (typeof text !== 'string') return text;
    return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Compose a page component on top of the shared core.
 *
 * NOT a spread: `{ ...core }` would EVALUATE the core's getters
 * (filteredKeys & co) at composition time, before the page half exists,
 * and copy their values instead of the accessors. Property descriptors
 * keep getters as getters; page members override core ones on collision.
 */
export function composeEditor(config, page) {
    return Object.defineProperties(editorCore(config), Object.getOwnPropertyDescriptors(page));
}

/**
 * Shared editor state + behaviors.
 *
 * config:
 *  - view        : which SCREEN this is — 'merge', 'edit', 'preview', 'live'. Every storage key
 *                  below is built from it, so two screens can never read each other's state.
 *                  A merge and an edit of the same file are two screens, not two settings of one
 *  - scope       : what identifies the DOCUMENT (uuid, translation id…), for column widths only
 *  - filters     : default filter map (page-specific names allowed)
 *
 * The consuming component must define (used by the core):
 *  - rowPassesFilters(key)          page-specific category/tag filtering
 *  - rowMatchesSearch(key, query)   respecting this.searchScope, and matching
 *                                   pending edited values on their OLD value
 *                                   too (an edit must not hide its row)
 *  - rowSortValue(key, column)      value for non-'key' sort columns, based
 *                                   on STORED values (rows must not jump
 *                                   around while an edit is pending)
 *  - storedValue(key)               the row's STORED editable value (the one
 *                                   the edit modal opens on) — used by
 *                                   replace and the placeholder guard
 *  - allKeys                        array of keys to list
 */
/**
 * The id of the WORK SESSION this page is part of.
 *
 * 🔴 **Survives a refresh, never a reopening — and that is the whole rule.** Closing a page without
 * applying is a cancel in anybody's head: coming back later to decisions made in a previous sitting,
 * silently restored and possibly far down the list, is how somebody presses Save on work they no
 * longer remember doing. A refresh is the opposite: nothing was decided, the page simply came back.
 *
 * `history.state` draws exactly that line — the browser keeps it across F5 and gives a fresh entry
 * nothing. Verified in Chrome rather than assumed.
 *
 * ⚠ `?w=` wins over the stored state, for screens whose own controls NAVIGATE: the merge view
 * changes which contributions it shows through a GET form, so without carrying the id in it, hiding
 * one contribution would throw away everything decided about the others.
 *
 * ⚠ Not `crypto.randomUUID()`: it does not exist outside a secure context, and the development site
 * is plain http — so it would work in production and be missing exactly where it gets written.
 */
export function workSessionId(search) {
    const fromUrl = new URLSearchParams(search ?? window.location.search).get('w');
    if (fromUrl && /^[a-z0-9]{6,32}$/.test(fromUrl)) return fromUrl;

    try {
        if (window.history.state?.ugtWork) return window.history.state.ugtWork;
    } catch (e) { /* history blocked: fall through to a fresh one */ }

    const bytes = new Uint32Array(2);
    window.crypto.getRandomValues(bytes);
    const id = bytes[0].toString(36) + bytes[1].toString(36);

    try {
        // Merged, never replaced: the entry may already carry somebody else's state.
        window.history.replaceState({ ...(window.history.state || {}), ugtWork: id }, '');
    } catch (e) { /* history blocked: the id lives for this page only, which still beats sharing */ }

    return id;
}

export function editorCore(config) {
    // 🔴 **Three scopes, and each one is a decision.** See workSessionId above for the first.
    //
    // | what | kept for | why |
    // |---|---|---|
    // | how you read + what you decided | this SITTING, on this VIEW | a merge and an edit of the same file are two screens, not two settings of one; and reopening either is a new sitting |
    // | column widths | this VIEW, on this DOCUMENT | measured against this file's content: carried to a file with source lines ten times longer, they pushed the translation column off screen, grab edges included |
    // | show the index column, show line breaks | this VIEW | a way of reading a grid, worth keeping — but the grids do not hold the same columns, so one answer for all four was one answer too few |
    const view = config.view;
    const workKey = 'ugt_work_' + view + '_' + workSessionId();
    const persistKey = workKey + '_ui';
    const pendingKey = workKey + '_pending';
    const widthsKey = 'ugt_cols_' + view + (config.scope ? '_' + config.scope : '');

    // Placeholder verdicts, one per row, keyed by the row and remembered against the exact text
    // judged. The quality bar and the filter ask for every row of the file on every recompute
    // (a search keystroke, a staged edit), and the rule runs five passes over each value; with
    // this, a row is re-judged only when its projected text changed. Closure state, not a data
    // member: a reactive Map would make each verdict a dependency of everything that read it.
    const placeholderVerdicts = new Map();

    // What the sources of a file cite: the keys of its terms, the trie built over them ONCE (when the SET of
    // keys changes — a term made, a term deleted — never per rendering), and the places found per source.
    // Closure state for the same reason as the verdicts above; loaded only for a file of the format 2 that
    // holds terms (the table of word edges is a chunk of its own).
    const citing = { keys: [], signature: '', index: null, cache: new Map(), glue: null, glueAsked: null };

    /** Same, for the value ON FILE: what the broken-placeholder filter keeps listed after a fix. */
    const storedVerdicts = new Map();

    // « Needs review » verdicts, one per line object (see needsReview). Closure state like the two above.
    const termVerdicts = new WeakMap();

    const core = {
        // ── Workbench mode (see editor-workbench.js) ──────────────────────
        ...editorWorkbench(),
        // ── Resizable columns (see editor-columns.js) ─────────────────────
        ...editorColumns(),
        // ── Flowing text or line breaks (see editor-text-mode.js) ─────────
        ...editorTextMode(config.view),
        // ── Reachable horizontal scrollbar (see editor-hscroll.js) ────────
        ...editorHScroll(),
        ...editorOffScreen(),
        // ── What a translation carries besides its lines (see editor-metadata.js) ──
        ...editorMetadata(),
        // ── Pinning the reference column (see editor-pin.js) ──────────────
        ...editorPin(),

        // ── Is this page still describing the file as it is? ─────────────
        //
        // 🔴 **A page left open goes stale in two different ways, and neither used to be visible
        // until Save.** The file can be rewritten underneath — another tab, another machine, the mod
        // uploading captures, a contribution updated by its author — and a comparison's session
        // expires on its own (15 minutes, 2 hours once opened). The per-line guard at save time
        // protects the FILE; it does nothing for the person who spent an hour reading a state that
        // no longer exists.
        //
        // ⚠ **Asked when the page comes back into view, never on a timer.** These screens are not
        // connected to anything live — the live editor is, and polls for that reason. Here the only
        // moment worth asking is the moment somebody returns to the page.

        /** The file moved under this page. */
        stale: false,
        /** The session that authorises writing is gone — reloading will not bring it back. */
        sessionLost: false,
        /** The mark the last answer carried, or null until the first one establishes it. */
        _freshMark: null,
        _freshnessTimer: null,

        /** Page hook: where to ask. Null on a screen with nothing to check. */
        freshnessUrl() { return null; },

        /** Page hook: the answer reduced to one comparable string — see the pages for what counts. */
        freshnessMark(state) { return JSON.stringify(state); },

        initFreshness() {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') this.checkFreshness();
            });

            // 🔴 **Coming back to the tab was the ONLY thing that asked**, and it is the one case
            // where somebody is not looking. Watched in the foreground — a comparison open beside
            // the game — the page never asked again: the mod released the token, the site had the
            // answer ready, and the page went on offering to save into a comparison that no longer
            // existed. Observed 2026-09-09: a backup restored in the game, and the page still live
            // minutes later.
            //
            // ⚠ Half a minute rather than seconds. It answers two questions that both keep — the
            // file was changed elsewhere, the session is gone — and neither is worth a request per
            // second. The check stops asking on its own once it knows (see checkFreshness), so this
            // does not keep polling after the answer.
            //
            // ⚠ Only while visible: a background tab asking every thirty seconds for hours is the
            // kind of thing that gets a page throttled, and it learns nothing nobody is reading.
            this._freshnessTimer = setInterval(() => {
                if (document.visibilityState === 'visible') this.checkFreshness();
            }, 30000);
        },

        /**
         * One request, and nothing to say when it fails.
         *
         * ⚠ **The first answer establishes the mark rather than reporting a change** — same shape as
         * the live editor's first poll. Without it, opening a page would announce that it is already
         * out of date.
         *
         * ⚠ **Silent on a network error**: a hiccup in the Wi-Fi is not news about the file, and an
         * alarm that cries wolf is worse than no alarm. Only a definite answer speaks.
         *
         * ⚠ Stops asking once it knows: the message stays until the page is reloaded, and asking
         * again could only say the same thing.
         */
        /**
         * The stale banner's way out. A method rather than `window.location.reload()` in the
         * template: this site runs the CSP build of Alpine, whose parser refuses a call on a
         * global — the button did nothing, and said nothing (2026-09-18). Reloading is safe
         * here: the sitting's pending work is kept under its own id, and the page reads it back.
         */
        reloadPage() {
            window.location.reload();
        },

        checkFreshness() {
            const url = this.freshnessUrl();

            // ⚠ Nothing more to learn: both answers are final and the banner stays until the page
            // is reloaded. Stopping the timer here is what keeps "asks until it knows" true.
            if (this.stale || this.sessionLost) {
                if (this._freshnessTimer) {
                    clearInterval(this._freshnessTimer);
                    this._freshnessTimer = null;
                }
                return;
            }

            if (!url) return;

            fetch(url, { headers: { Accept: 'application/json' } })
                .then((response) => {
                    // The comparison's own guard already answers this on a dead token, with the
                    // words to match — see resolveMergePreviewPaths.
                    if (response.status === 410) {
                        this.sessionLost = true;
                        return null;
                    }
                    return response.ok ? response.json() : null;
                })
                .then((state) => {
                    if (!state) return;

                    const mark = this.freshnessMark(state);
                    if (this._freshMark === null) {
                        this._freshMark = mark;
                        return;
                    }
                    if (mark !== this._freshMark) this.stale = true;
                })
                .catch(() => { /* network hiccup: not news about the file */ });
        },

        /**
         * The grid's geometry just changed — everything measured FROM it has to be told.
         *
         * 🔴 **Defined here because TWO modules need it and a hook has one implementation.** The
         * modules are spread into this object, so the last one to define a name wins: the pin did,
         * silently, and the off-screen marks never heard about a resize. Dragging a column left the
         * arrows describing the layout as it was before the drag — pointing at a contribution now in
         * plain sight, or silent about one that had just left it.
         *
         * ⚠ Announced rather than observed: the width map is mutated key by key, so an effect that
         * merely reads it subscribes to nothing.
         */
        onColumnsResized() {
            this.applyPinOffsets();
            this.refreshOffScreenSides();
        },

        // ── Pending work (kept until the page-specific save) ─────────────
        editedValues: {},   // key -> new value
        editedFields: {},   // key -> the line's WHOLE set of fields, when it was edited with links in it (line-edit.js)
        tagChanges: {},     // key -> { newTag, originalTag, value }
        deletions: {},      // key -> true (marked for removal on save)
        aiProposals: {},    // key -> the AI's words proposed for that line: a pending edit still equal to them is V (tagOfEdit)

        // ── Edit modal ────────────────────────────────────────────────────
        editModal: {
            open: false,
            key: '',
            originalValue: '',
            // What is being edited. 'line' is a translated line; a page may use the same box on
            // something else — see editCell.
            scope: 'line'
        },
        // Top-level on purpose: the Alpine CSP build prohibits property
        // assignments in inline expressions, so x-model can't target
        // editModal.value
        editModalValue: '',

        // ── Tag dropdown (Skip only, same rule everywhere) ────────────────
        tagDropdown: {
            open: false,
            key: '',
            currentTag: '',
            originalTag: '',
            value: '',
            x: 0,
            y: 0
        },

        // The page's wording for a broken placeholder (sequence, count, invented, blocked), in
        // its own language — see placeholderProblemText. The rule itself has no screen.
        placeholderLabels: { ...(config.placeholderLabels ?? {}) },

        // ── Terms in clear (rules/line-view.js) ───────────────────────────
        //
        // 🔴 A sentence that holds links is SHOWN in clear: each `[!g*N]` is replaced by the words its
        // link reads today (rules/link-reading.js), and those words are drawn as a term (`.term-passage`).
        // Never a marker, never a number. A line with no link — every line of a file of the format 1,
        // which cannot hold one — takes the old path untouched: this costs it one property read.
        //
        // The page's wording for the term marks (the tooltip of « needs review »), in its own language.
        termLabels: { ...(config.termLabels ?? {}) },

        /** The socle's case rule, once its table is loaded (rules/casing.js); none before, and for a file with no link. */
        termCasing: {},
        /** The fold of names (rules/names-fold.js), once its table is loaded, with the case table. */
        termFolding: null,
        _termCasingRequested: false,
        _termCasingReady: false,

        /**
         * Page hook: where the links of a side are read. A function key → line of THAT side's file (the
         * Main's for the Main, a contribution's own for a contribution, the local file for the local
         * column…), or null on a screen that reads none. A link points at a line of its own file.
         */
        termDictionary(side) {
            const file = this.termFile(side);
            return file ? (key) => file[key] : null;
        },

        // ── The file as it WILL stand ──────────────────────────────────────
        //
        // A sentence reads its term through its link (R3): when a term is edited and not yet saved, every
        // sentence on screen already reads the new words. The written side's dictionary therefore has the
        // pending lines laid over it. A line edited with its fields has them as its WHOLE set, so the
        // laid line is built from them, never merged with the stored one. Kept per pending line while it
        // does not change, so a sentence's remembered reading (lineViewOf) is not redone for nothing.
        _termOverlay: {},
        _overlayCache: {},
        termOverlayVersion: 0,

        _rebuildTermOverlay(reactive = true) {
            const side = this.writtenSide();
            const overlay = {};
            if (side !== null && this.termFormat(side) >= 2) {
                for (const key of Object.keys(this.editedFields)) {
                    const written = this.writtenLine(key);
                    // A line the file does not hold yet (a term just made) has nothing under it
                    if (written === null && this.editedValues[key] === undefined) continue;
                    const base = written === null ? {} : (typeof written[0] === 'string' ? { v: written[0] } : written[0]);
                    const fields = this.editedFields[key];
                    const v = this.editedValues[key] ?? base.v;
                    const known = this._overlayCache[key];
                    if (known && known.fields === fields && known.v === v && known.base === base) {
                        overlay[key] = known.line;
                        continue;
                    }
                    const line = { v, ...(base.t === undefined ? {} : { t: base.t }), ...fields };
                    this._overlayCache[key] = { fields, v, base, line };
                    overlay[key] = line;
                }
            }
            this._termOverlay = overlay;
            if (reactive) this.termOverlayVersion++;
        },

        /** What a link on this side is read against: the file, with the pending term edits when it is the one written. */
        _dictionaryOf(side) {
            const base = this.termDictionary(side);
            if (!base) return base;

            // read here so that whatever draws from it is redone when a pending edit changes
            void this.termOverlayVersion;
            if (side !== this.writtenSide()) return base;

            const overlay = this._termOverlay;
            return (key) => (Object.prototype.hasOwnProperty.call(overlay, key) ? overlay[key] : base(key));
        },

        /** Page hook: the lines of a side's file, as an object key → line — what the term window scans. */
        termFile(side) { return null; },

        // ── The term window ────────────────────────────────────────────────
        //
        // A click on the words of a term opens it: its word, its forms, the sentences that cite it. It
        // opens OVER the edit window when that is open (decision of 2026-11-13). In the file being
        // WRITTEN, on a file of the format 2, the word and the forms are fields: `Apply (N)` stages the
        // change as every edit is staged (the page's own Save writes it), `Cancel` and Escape write
        // nothing. Elsewhere (a column that is somebody else's, a term that is gone, the format 1) it
        // only reads. The rules live in rules/term-edit.js; the sentences are found once, when it opens.
        termWindow: { open: false, key: '', side: '' },
        termWindowData: { exists: true, translation: '', forms: [], uses: [] },
        termEdit: null,
        termSimilar: [],
        termEffect: { texts: 0, review: 0, formsToRedo: [] },
        termBlocked: {},
        termProblem: '',
        _termScope: null,

        openTerm(key, side) {
            if (!this._enter('term', key, side)) return;
            const file = this.termFile(side);
            const dictionary = this._dictionaryOf(side);
            const line = dictionary ? dictionary(key) : undefined;
            const entry = typeof line === 'string' ? { v: line } : (line ?? null);

            const forms = [];
            if (entry?.forms && typeof entry.forms === 'object') {
                for (const [id, text] of Object.entries(entry.forms)) forms.push({ id, text });
            }

            const uses = [];
            if (file) {
                for (const [useKey, useLine] of Object.entries(file)) {
                    if (useLine === null || typeof useLine !== 'object' || !Array.isArray(useLine.links)) continue;
                    if (useLine.links.some((link) => link.to === key)) uses.push(useKey);
                }
            }

            this.termWindowData = {
                exists: entry !== null,
                translation: entry === null ? '' : String(entry.v ?? ''),
                forms,
                uses: uses.map((useKey) => ({ key: useKey, text: this.entryText(file[useKey], side) })),
            };

            this.termEdit = null;
            this.termSimilar = [];
            this.termProblem = '';
            this.termBlocked = {};
            this._termScope = null;
            if (entry !== null && side === this.writtenSide() && file && Object.prototype.hasOwnProperty.call(file, key)) {
                this.termEdit = termEditing.open(key, entry, this.termFormat(side));
                if (this.termEdit !== null) this._scopeOfTerm(key, file);
            }
            this.termWindow = { open: true, key, side };
            this._termLinesShut();
            if (this.termEdit !== null) {
                this._refreshTermEffect();
                this._termLinesOpen();
            }
            this._focusTermWord();
        },

        /** A level that opens takes the focus: the word of the term, to be read or changed. */
        _focusTermWord() {
            this.$nextTick(() => document.getElementById('term-word')?.focus());
        },

        /**
         * What the impact and the removal check read, found ONCE: the term's own stored line, the sentences
         * that link to it and the templates — a keystroke in a field then costs a handful of lines, not
         * the file.
         */
        _scopeOfTerm(key, file) {
            const lines = {};
            for (const [lineKey, line] of Object.entries(file)) {
                if (line === null || typeof line !== 'object' || Array.isArray(line)) continue;
                if (lineKey === key || closedSlots(lineKey).length > 0 || (Array.isArray(line.links) && line.links.some((link) => link.to === key))) {
                    lines[lineKey] = line;
                }
            }

            const lists = {};
            const held = file._lists?.lists;
            if (held && typeof held === 'object') {
                for (const [name, list] of Object.entries(held)) if (Array.isArray(list?.values)) lists[name] = list.values;
            }

            this._termScope = { lines, lists, stored: file[key] };
        },

        /** The impact, the forms nobody may lose and the problem — redone after every change of the window. */
        _refreshTermEffect() {
            const scope = this._termScope;
            if (this.termEdit === null || scope === null) return;

            this.termEffect = termEditing.effect(this.termEdit, scope.stored, scope.lines, scope.lists, this.termCasing);

            const blocked = {};
            for (const form of this.termEdit.forms) {
                const who = termEditing.blockers(this.termEdit, form.id, scope.lines);
                if (who.sentences.length > 0 || who.template) blocked[form.id] = who;
            }
            this.termBlocked = blocked;
            this.termProblem = '';
        },

        setTermWord(text) {
            if (this.termEdit === null) return;
            this.termEdit = termEditing.setWord(this.termEdit, text);
            this._refreshTermEffect();
            this._termLinesSync();
        },

        /** The AI's word for the open term: the word of the window like a typed one, remembered as the proposal (written V if kept). */
        proposeTermWord(text) {
            if (this.termEdit === null) return;
            this.termEdit = termEditing.proposeWord(this.termEdit, text);
            this._refreshTermEffect();
            this._termLinesSync();
        },

        setTermForm(id, text) {
            if (this.termEdit === null) return;
            this.termEdit = termEditing.setForm(this.termEdit, id, text);
            this._refreshTermEffect();
            this._termLinesSync();
        },

        addTermForm() {
            if (this.termEdit === null) return;
            this.termEdit = termEditing.addForm(this.termEdit);
            this._refreshTermEffect();
            this._termLinesSync();
        },

        /** Refused, and said before the click (the button is not there), while a sentence needs the form. */
        removeTermForm(id) {
            if (this.termEdit === null || this.termBlocked[id] !== undefined || this.termLinesFormUses(id) > 0 || this._editsUsingForm(this.termEdit.key, id) > 0) return;
            this.termEdit = termEditing.removeForm(this.termEdit, id);
            this._refreshTermEffect();
            this._termLinesSync();
        },

        /** The term has a change waiting for the page's Save: the window says so, like every edit. */
        get termHasPending() {
            return this.termEdit !== null && !this.termEdit.isNew && this.editedFields[this.termEdit.key] !== undefined;
        },

        /** Texts that cite the term and are to be read again, counted as the screen counts them. */
        get termUsesToRead() {
            return this.termWindowData.uses.filter((use) => this.rowNeedsReview(use.key)).length;
        },

        /** From the list of texts of a term: close the window and open that text, to read it again. */
        openUse(key) {
            // The term stays under the line: the way back to it is the stack's
            this.openToRead(key);
        },

        /** The terms whose word, or one of whose forms, is exactly these words (no case, no language rule). */
        _similarTerms(word) {
            const file = this._writtenFile() ?? {};
            const found = [];
            for (const [key, line] of Object.entries(file)) {
                if (line === null || typeof line !== 'object' || line.term !== true) continue;
                if (line.v === word || Object.values(line.forms ?? {}).includes(word)) found.push(key);
            }
            return found;
        },

        /** The N of `Apply (N)`: what changed in the window. */
        get termEditCount() {
            return this.termEdit === null ? 0 : termEditing.count(this.termEdit);
        },

        /** The forms as the window lists them: each with what holds it, and whether it was derived from the old word. */
        get termFormRows() {
            if (this.termEdit === null) return [];
            return this.termEdit.forms.map((form) => {
                const who = this.termBlocked[form.id];
                // The lines of the window that write this form, not applied yet, and the sentences being edited that
                // link to it, hold it as the stored sentences do
                const written = this.termLinesFormUses(form.id) + this._editsUsingForm(this.termEdit.key, form.id, who ? who.sentences : []);
                return {
                    id: form.id,
                    text: form.text,
                    cited: (who ? who.sentences.length : 0) + written,
                    template: who ? who.template : false,
                    blocked: who !== undefined || written > 0,
                    redo: this.termEffect.formsToRedo.includes(form.id),
                    problems: this.termFieldProblems.forms[form.id] ?? [],
                };
            });
        },

        /**
         * What is wrong with the word and the forms as they stand, in words, said under the field that holds it
         * (`TermEdit.Problem`: a marker of the format 2 in the field, a placeholder the key does not have, one it
         * lost in the word). Known before the click, so told before it, and Apply waits.
         */
        get termFieldProblems() {
            const none = { word: [], forms: {}, count: 0 };
            const state = this.termEdit;
            if (state === null) return none;

            const marker = (text) => {
                if (linkNumbers(text).length > 0) return [this.termLabels.problemMarker ?? ''];
                if (closedSlots(text).length > 0 || openSlots(text).length > 0) return [this.termLabels.problemSlotMarker ?? ''];
                return [];
            };
            const key = state.key.trim();
            const said = (problems) => problems.map((problem) => this.placeholderProblemText(problem));

            const word = state.word.trim() === '' ? [] : [...marker(state.word), ...(marker(state.word).length > 0 ? [] : said(editProblems(key, state.word)))];
            const forms = {};
            let count = word.length;
            for (const form of state.forms) {
                const texts = form.text.trim() === '' ? [] : [...marker(form.text), ...said(editProblems(key, form.text).filter((problem) => problem.kind === 'invented'))];
                if (texts.length > 0) forms[form.id] = texts;
                count += texts.length;
            }
            return { word, forms, count };
        },

        /** « :count texts will change » — empty when none does. */
        get termTextsLine() {
            const template = this.termLabels.termTextsChange ?? '';
            return this.termEdit === null || this.termEffect.texts === 0 || template === ''
                ? '' : template.split(':count').join(String(this.termEffect.texts));
        },

        /** « :count to review » — empty when none is. */
        get termReviewLine() {
            const template = this.termLabels.termToReview ?? '';
            return this.termEdit === null || this.termEffect.review === 0 || template === ''
                ? '' : template.split(':count').join(String(this.termEffect.review));
        },

        /** « Used by :count texts » for a form someone needs. */
        termFormCitedLine(row) {
            const template = row.template && row.cited === 0 ? (this.termLabels.termFormTemplate ?? '') : (this.termLabels.termFormCited ?? '');
            return template.split(':count').join(String(row.cited));
        },

        /**
         * Apply (N): ONE batch, as every edit is staged (the page's own Save writes it) — the term's own line
         * when the window changed it or made it, and each line of the list the person's acts or the checked
         * proposals write. The sentences read the term through their link, so nothing else is staged.
         */
        applyTerm() {
            const state = this.termEdit;
            if (state === null || this.termApplyCount === 0) return;

            const problem = termEditing.problem(state, (key) => this._lineOf(key));
            if (problem !== null) {
                this.termProblem = problem;
                return;
            }

            const plan = this.termLinesOn ? this._termLinesPlan() : null;
            if (this.termLinesOn && plan === null) return;

            if (state.isNew) {
                this._createTerm(state);
            } else {
                // What is staged is the difference from the STORED line, whatever was already staged before
                const stored = this._termScope.stored;
                const written = termEditing.write(termEditing.rebase(state, stored), stored);
                if (written === null) this._unstageTerm(state.key);
                else this._stageTerm(written);
            }

            for (const line of plan?.lines ?? []) this._stageSentence(line);
            this._rebuildTermOverlay();
            this.persistPendingState();
            this._shutTerm();
        },

        /**
         * New term (conception §4.3): the line is born with the words the person selected — the source's
         * as its key, the translation's as its word — and the sentence she is editing is linked to it, in
         * the same hand-over (the server judges both together). The selection in the sentence becomes a
         * passage of the new term like any other.
         */
        _createTerm(state) {
            // The line the key names, as the file STORES it: a text that is there becomes a term, nothing is made twice
            const file = this._writtenFile();
            const key = state.key.trim();
            const stored = file !== null && Object.prototype.hasOwnProperty.call(file, key) ? file[key] : null;
            const written = termEditing.write(state, stored ?? {});
            if (stored === null) this._registerNewLine(written.key);
            this._stageTerm(written);

            if (this.lineEdit !== null && this.lineEditSelection.end > this.lineEditSelection.start) {
                this._linkSelectionTo(written.key);
            }
        },

        /**
         * The line of a term that does not exist yet, held in the file's data as an empty capture so that
         * the grid can show its row; nothing is sent for it but what is pending. The row appears in its
         * place in the sorted keys.
         */
        _registerNewLine(key) {
            const file = this._writtenFile();
            if (file && !Object.prototype.hasOwnProperty.call(file, key)) {
                file[key] = { v: '', t: 'H', term: true };
                this._provisional[key] = true;
            }
            if (!this.allKeys.includes(key)) {
                this.allKeys.push(key);
                this.allKeys.sort();
            }
        },

        /** The rows made for terms that exist only as pending work: they leave with the work. */
        _provisional: {},

        _dropProvisional(key) {
            if (this._provisional[key] !== true) return;
            delete this._provisional[key];
            const file = this._writtenFile();
            if (file) delete file[key];
            const at = this.allKeys.indexOf(key);
            if (at >= 0) this.allKeys.splice(at, 1);
        },

        /**
         * After a page load: a term made and not saved, restored from the pending work of this sitting, has
         * no row in the data the server sent. It gets its row back, so that nothing waits unseen.
         */
        _ensurePendingRows() {
            const file = this._writtenFile();
            if (file === null || file === undefined) return;
            for (const key of Object.keys(this.editedValues)) {
                if (!Object.prototype.hasOwnProperty.call(file, key)) this._registerNewLine(key);
            }
        },

        /** The refusal is about a slot marker the person typed (`[!L*…]`, `[!T*…]`) that the file cannot honour: she removes it. */
        get lineEditRefusalIsSlot() {
            return this.lineEditRefusal === 'slot-list-missing' || this.lineEditRefusal === 'slot-open-missing';
        },

        /** Does the file being written hold a list of that name in its `_lists`? (what the slots of a template ask of a writer) */
        _hasList() {
            const lists = this._writtenFile()?._lists?.lists;
            return (name) => lists !== null && typeof lists === 'object' && Object.prototype.hasOwnProperty.call(lists, name);
        },

        /** The line a key names on the file being written, with the pending work laid over it, or nothing. */
        _lineOf(key) {
            const side = this.writtenSide();
            const dictionary = side === null ? null : this._dictionaryOf(side);
            const line = dictionary ? dictionary(key) : undefined;
            return typeof line === 'string' ? { v: line } : (line ?? undefined);
        },

        /** The words selected in the SOURCE of the sentence being edited, noted when the mouse is released there. */
        termKeySelection: '',

        // ── The button that appears by a selection in a key ────────────────
        //
        // A selection in a KEY (the game's text) offers `New term` — or `Open term` when the words already
        // are one — in a small button at the end of the selection, never a menu on the right click (it
        // replaces the browser's, is not found, and does not exist by touch). It does not take the focus
        // nor undo the selection (mousedown is held back); a click, or the key T, uses it; it goes when the
        // selection does, or the page moves. What is offered is decided in rules/selection-action.js.
        selectionTool: { visible: false, x: 0, y: 0, action: '', key: '' },

        /** Called on the mouse release / key release inside a key: the cell of the grid, the key of the edit window. */
        noteSelection(event, zone) {
            const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
            const words = selection ? String(selection).trim() : '';
            const holder = event?.currentTarget ?? null;
            const inside = words !== '' && holder && selection.anchorNode && holder.contains(selection.anchorNode);

            // The edit window's « New term » button reads the same words
            if (zone === 'modal-key') this.termKeySelection = inside ? words : '';

            const side = this.writtenSide();
            const action = inside && side !== null
                ? actionFor(words, (key) => this._lineOf(key), this.termFormat(side), (text) => this._termCitedWhole(text)) : null;
            if (action === null) {
                this._hideSelectionTool();
                return;
            }

            const rect = selection.getRangeAt(0).getBoundingClientRect();
            this.selectionTool = {
                visible: true,
                x: Math.max(8, Math.min(rect.right, (window.innerWidth ?? 1024) - 160)),
                y: rect.bottom + 6,
                action: action.action,
                key: action.key,
            };
        },

        _hideSelectionTool() {
            if (this.selectionTool.visible) this.selectionTool = { visible: false, x: 0, y: 0, action: '', key: '' };
        },

        get selectionToolStyle() {
            return 'left:' + this.selectionTool.x + 'px;top:' + this.selectionTool.y + 'px';
        },

        get selectionToolTip() {
            return (this.selectionTool.action === 'open-term' ? this.termLabels.openTermTip : this.termLabels.newTermTip) ?? '';
        },

        /** The term the words ARE the citation of — one place, the whole words — or null (the socle's `CitedWhole`, rules/cites.js). */
        _termCitedWhole(words) {
            void this.citeVersion;
            if (citing.keys.length === 0) return null;
            if (citing.glue === null || !this._termCasingReady) {
                this._askForGlue();
                this._askForTermCasing();
                return null;
            }

            if (citing.index === null) citing.index = buildIndex(citing.keys, this.termCasing);
            const refused = (this._lineOf(words)?.unlinked ?? []).map((item) => (typeof item === 'string' ? item : item.to));
            return citedWhole(citing.keys, words, refused, this.termCasing, citing.glue, citing.index);
        },

        /** The click on the button, or the key T. */
        useSelectionTool() {
            const tool = this.selectionTool;
            if (!tool.visible) return;
            this._hideSelectionTool();
            if (typeof window.getSelection === 'function') window.getSelection()?.removeAllRanges?.();

            if (tool.action === 'open-term') this.openTerm(tool.key, this.writtenSide());
            else this.openNewTermFor(tool.key);
        },

        /** `New term` of the edit window: the translation's words selected, and the source's noted. */
        openNewTerm() {
            if (this.lineEdit === null) return;
            const { start, end } = this.lineEditSelection;
            if (this.editModalValue.slice(start, end).trim() === '') {
                this.lineEditProblem = 'bad-selection';
                return;
            }
            this.openNewTermFor(this.termKeySelection.trim());
        },

        /**
         * The window of a term that is not one yet, opened on the words of a key. The word is the
         * translation's selection when a sentence is being edited, else what the line already says, else
         * nothing: it is to be written. A key that already is a term opens that term.
         */
        openNewTermFor(key) {
            const { start, end } = this.lineEditSelection;
            const word = this.lineEdit !== null && end > start ? this.editModalValue.slice(start, end).trim() : '';

            const existing = key === '' ? undefined : this._lineOf(key);
            if (existing && existing.term === true) {
                // Already a term: that is the window to open (and `Link to term` is the way to link to it)
                this.openTerm(key, this.writtenSide());
                return;
            }

            if (!this._enter('term', key === '' ? '(new)' : key)) return;
            this.termEdit = termEditing.openNew(key, word, existing);
            this.termSimilar = word === '' ? [] : this._similarTerms(word);
            this.termWindowData = { exists: true, translation: '', forms: [], uses: [] };
            this.termBlocked = {};
            this.termProblem = '';
            this.termEffect = { texts: 0, review: 0, formsToRedo: [] };
            this._termScope = { lines: {}, lists: {}, stored: {} };
            this.termWindow = { open: true, key: '', side: this.writtenSide() };
            this._termLinesShut();
            this._termLinesOpen();
            this._focusTermWord();
        },

        setTermKey(text) {
            if (this.termEdit === null || !this.termEdit.isNew) return;
            const key = String(text ?? '').trim();
            this.termEdit = termEditing.setKey(this.termEdit, text, key === '' ? undefined : this._lineOf(key));
            this.termProblem = '';
        },

        _stageTerm(written) {
            const key = written.key;
            this._stackWritten(key);
            if (written.valueChanged) {
                // A word is a person's writing: a pending edit, tagged as hers unless she chose another tag — or the AI's
                // proposal she kept as it came (written.tag V, termEditing.write): remembered, so the save writes V too
                if (written.tag === 'V' && this.termEdit?.proposal === written.value) this.aiProposals[key] = written.value;
                else delete this.aiProposals[key];
                this.editedValues[key] = written.value;
                this.forgetTagSetByHand(key);
                this.onEditStaged(key);
            } else {
                // Forms alone: the word and the tag stay what they are, the line goes out as a tag change that changes nothing
                delete this.editedValues[key];
                const held = this.tagChanges[key];
                this.tagChanges[key] = {
                    newTag: held?.newTag ?? written.tag, originalTag: held?.originalTag ?? written.originalTag, value: held?.value ?? written.originalValue,
                };
            }
            this.editedFields[key] = written.fields;
            delete this.deletions[key];
            this._rebuildTermOverlay();
            this.persistPendingState();
        },

        _unstageTerm(key) {
            delete this.editedValues[key];
            delete this.editedFields[key];
            const held = this.tagChanges[key];
            if (held && held.newTag === held.originalTag) delete this.tagChanges[key];
            this._dropProvisional(key);
            this._rebuildTermOverlay();
            this.onEditUnstaged(key);
            this.persistPendingState();
        },

        /** The chip of a term row: its window, on the file being written. */
        openTermOf(key) {
            this.openTerm(key, this.writtenSide());
        },

        /**
         * Cancel, Escape, the backdrop. Gestures waiting in the list are said once (« Changes not applied: N »)
         * and the window stays; the next close leaves them.
         */
        closeTerm() {
            if (this.termLinesGestures > 0 && !this.termLinesNotice) {
                this.termLinesNotice = true;
                return;
            }
            this._shutTerm();
        },

        _shutTerm() {
            this._clearTerm();
            this._leave('term');
        },

        /** The place of the term window, emptied. */
        _clearTerm() {
            this.termWindow = { open: false, key: '', side: '' };
            this.termEdit = null;
            this.termSimilar = [];
            this._termScope = null;
            this.termProblem = '';
            this._termLinesShut();
        },

        /**
         * A click (or Enter, or Space) on the words of a term, from the document: delegated, because the
         * cells are written by `x-safe-html` and carry no handler of their own — and in the CAPTURE phase,
         * so the cell around the words (which selects its column, or opens its editor) never hears it.
         */
        initTermWindow() {
            const passageOf = (event) => (event.target instanceof Element ? event.target.closest('.term-passage') : null);
            const open = (event, passage) => {
                event.preventDefault();
                event.stopPropagation();
                this.openTerm(passage.dataset.term ?? '', passage.dataset.side ?? '');
            };

            document.addEventListener('click', (event) => {
                const passage = passageOf(event);
                if (passage) open(event, passage);
            }, true);

            document.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                const passage = passageOf(event);
                if (passage) open(event, passage);
            }, true);

            // ONE Escape for the whole workspace: it leaves the top level (rules/edit-stack.js), whatever was pressed before
            document.addEventListener('keydown', (event) => {
                if (event.key === 'Escape') this.escapeWorkspace(event);
            }, true);

            // The button of a selection goes with the selection, and with the page that moves under it
            document.addEventListener('selectionchange', () => {
                if (!this.selectionTool.visible) return;
                const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
                if (!selection || String(selection).trim() === '') this._hideSelectionTool();
            });
            window.addEventListener('scroll', () => this._hideSelectionTool(), { passive: true, capture: true });
        },

        /** The table is a chunk of its own: asked for only when a file really holds a link. */
        _askForTermCasing() {
            if (this._termCasingRequested) return this._termCasingPromise;
            this._termCasingRequested = true;
            // The case of a first letter and the fold of names are the socle's tables, asked together: a sentence's
            // conversation and the list of terms to link to both need them before they begin
            this._termCasingPromise = Promise.all([window.UGT.loadCasing(), window.UGT.loadNamesFold()]).then(([casing, folding]) => {
                this.termCasing = casing;
                this.termFolding = folding;
                this._termCasingReady = true;
            });
            return this._termCasingPromise;
        },
        _termCasingPromise: null,

        /**
         * What a stored line shows, as the clear text and its passages — or null when the line shows
         * nothing but its plain value.
         *
         * 🔴 **Read only in a file of the format 2** (`termFormat(side)`): in the format 1 a `[!g*0]` is
         * the game's own text, and nothing here may touch it — that file costs nothing, not even a look
         * at its lines. In the format 2 a line is read when it holds links, OR a marker with none (a
         * damaged line shows nothing in its place, as the game does).
         *
         * Remembered per line object, against the term lines its links point at, the case table and the
         * side: what the cells draw, what the search reads, what the sort orders and the « needs review »
         * count asks are ONE reading, done once per change and not once per use.
         */
        lineViewOf(entry, side) {
            if (entry === null || typeof entry !== 'object') return null;
            if (this.termFormat(side) < 2) return null;

            const hasLinks = Array.isArray(entry.links) && entry.links.length > 0;
            if (!hasLinks && !(typeof entry.v === 'string' && entry.v.includes('[!g*'))) return null;

            const dictionary = this._dictionaryOf(side);
            if (!dictionary) return null;

            this._askForTermCasing();

            const links = hasLinks ? entry.links : [];
            const terms = links.map((link) => dictionary(link.to));
            const known = termVerdicts.get(entry);
            if (known && known.side === side && known.casing === this.termCasing
                && known.terms.length === terms.length && known.terms.every((term, i) => term === terms[i])) return known.view;

            const read = readLine(entry, (key) => {
                const line = dictionary(key);
                return typeof line === 'string' ? { v: line } : (line ?? undefined);
            }, { fileFormat: 2, casing: this.termCasing });
            const view = { ...read, passages: read.passages.map((passage) => ({ ...passage, side })) };

            // ⚠ A link that asks for a case, while the table is still on its way, reads as « changed »
            // (its text as written is not what was confirmed): shown, but not remembered, and its
            // verdict is unknown (needsReview) rather than false.
            if (this._termCasingReady || !links.some((link) => link.case)) {
                termVerdicts.set(entry, { side, terms, casing: this.termCasing, view });
            }
            return view;
        },

        /** The format of the file a side shows: 1 or 2. Page hook — the format 1 is read as plain text. */
        termFormat(side) { return 1; },

        /**
         * Page hook: the line of this row in the file being WRITTEN, as [entry, side], or null — the
         * live file, the Main, the target side of a comparison. The other columns are somebody else's
         * proposals, which arbitration reads anyway.
         */
        writtenLine(key) { return null; },

        /**
         * The lines « needs review » is asked of: the written one, unless the person is rewording the
         * row (they are reading it now).
         */
        reviewEntries(key) {
            const line = this.writtenLine(key);
            return line === null || this.isEdited(key) ? [] : [line];
        },

        /**
         * The stored text of the row as the placeholder gate must judge it: IN CLEAR when it holds links.
         * The gate compares a translation to its source text, and a `[!g*0]` the source never had is a
         * token « invented » — judged on the stored `v`, every sentence with a link would be flagged
         * broken. The rule is given the clear text, as the socle says (editing.md §1).
         */
        storedClear(key) {
            const line = this.writtenLine(key);
            return line === null ? this.storedValue(key) : this.entryText(line[0], line[1]);
        },

        /** Is a term of this row's line changed since the sentence was written? */
        rowNeedsReview(key) {
            return this.reviewEntries(key).some(([entry, side]) => this.needsReview(entry, side));
        },

        /**
         * One line's verdict, from the same remembered reading as everything else (lineViewOf): the count
         * and the filter ask it of every row of the file on every recompute, and it costs one pass per
         * change, not one per cell.
         */
        needsReview(entry, side) {
            const view = this.lineViewOf(entry, side);
            if (view === null) return false;

            // A link that asks for a case, with the table not here yet: no verdict rather than a false one
            if (!this._termCasingReady && Array.isArray(entry.links) && entry.links.some((link) => link.case)) return false;

            return view.passages.some((passage) => passage.needsReview);
        },

        /**
         * The text of a stored line as a person READS it: clear when it holds links, the plain value
         * otherwise (the very same string). What is searched, sorted and compared for the eye goes
         * through this, never through the stored `v` with its markers.
         */
        entryText(entry, side) {
            return this.lineViewOf(entry, side)?.text ?? this.getValue(entry);
        },

        /** A stored line as the HTML of a cell: its passages in colour, search marks and islands as ever. */
        entryHtml(entry, side) {
            const view = this.lineViewOf(entry, side);
            return view ? this._render(view.text, this.searchScope !== 'keys', view.passages)
                : this.highlightValue(this.getValue(entry));
        },

        /** The same, with the words that differ from the line facing it underlined — compared in clear on both sides. */
        differenceHtml(entry, side, otherEntry, otherSide) {
            const view = this.lineViewOf(entry, side);
            const text = view?.text ?? this.getValue(entry);
            const other = otherEntry === null || otherEntry === undefined ? null : this.entryText(otherEntry, otherSide);
            return this.highlightDifference(text, other, view?.passages ?? []);
        },

        /** The passages of a text that lie in [from, to), moved to start at `from`. */
        _passagesWithin(passages, from, to) {
            const inside = [];
            for (const p of passages) {
                const start = Math.max(p.start, from);
                const end = Math.min(p.start + p.length, to);
                if (start < end) inside.push({ ...p, start: start - from, length: end - start });
            }
            return inside;
        },

        // ── Search / filters / sort (persisted across refreshes) ─────────
        // 🔴 brokenOnly declared HERE, whatever the page lists: restoreUiState only puts back
        // the filters the object already has, and no page listed this one — it is set by the
        // banner — so it was the one filter a reload never brought back (2026-09-18).
        filters: { brokenOnly: false, reviewOnly: false, termsOnly: false, ...config.filters },
        searchQuery: '',
        // Debounced copy actually used by the filtering pipeline: on large
        // RPG files (tens of thousands of keys) re-filtering on every
        // keystroke is perceptible — waiting for a typing pause is not
        _debouncedQuery: '',
        _debounceTimer: null,
        searchScope: 'both', // 'both' | 'keys' | 'values'
        // Default sort: capture order, ascending. For existing files the
        // backfilled index IS alphabetical order (deterministic backfill),
        // so nothing jumps for current users — new captures then append in
        // the order they appeared in-game (the point of the feature).
        // Entries without an index sort last; per-session choice persists.
        sortColumn: 'index',
        sortDirection: 'asc',
        // Capture-order index column visibility — a durable preference
        // shared by ALL editors (localStorage, unlike the per-page
        // sessionStorage UI state). Visible by default (discoverability);
        // sorting by index works either way.
        showIndexColumn: true,

        // ── Search navigation + replace ───────────────────────────────────
        currentMatchIndex: 0,
        replaceOpen: false,
        // Top-level on purpose (same CSP constraint as editModalValue)
        replaceValue: '',
        // True when the main search bar scrolled off-screen — the compact
        // floating search (partials/editor-floating-search) shows instead,
        // so prev/next navigation never strands the user without controls
        searchBarOffscreen: false,
        // Row cursor visible without a search (keyboard review via arrows)
        cursorActive: false,

        // ── Windowed rendering (large files: thousands of rows) ──────────
        // 200 rows ≈ 10+ screens of long text: re-rendering the window on
        // filter/search changes is the dominant cost on real files, and it
        // scales linearly with this number
        displayLimit: 200,

        // ── filteredKeys memoization (see the getter) ─────────────────────
        _fkVersion: 0,
        _fkCache: [],
        _tagCounts: { H: 0, V: 0, A: 0, S: 0, M: 0, total: 0, broken: 0, review: 0, terms: 0 },
        _citeCounts: {},

        /**
         * Wire persistence + the memoized filter pipeline. Call from the
         * component's init().
         */
        initEditorCore() {
            this._forgetStaleSittings();
            this.initFreshness();
            this.initTermWindow();
            this.initEditorWorkbench();
            this.initTextMode();
            this.restoreUiState();
            this.initEditorColumns();
            this.initEditorPin();
            this.initOffScreen();
            this.initHScroll();
            this.restorePendingState();
            try {
                const storedIndexPref = localStorage.getItem(this._indexPrefKey());
                if (storedIndexPref !== null) {
                    this.showIndexColumn = storedIndexPref === '1';
                }
            } catch (e) { /* storage blocked: keep default */ }
            this._debouncedQuery = this.searchQuery;
            this.$watch('searchQuery', () => {
                this.persistUiState();
                clearTimeout(this._debounceTimer);
                this.replaceLeftKeys = [];
                this._debounceTimer = setTimeout(() => {
                    this._debouncedQuery = this.searchQuery;
                }, 200);
            });
            this.$watch('searchScope', () => this.persistUiState());
            // Every change of the edit window's field is told to the rule (line-edit.js)
            this.$watch('editModalValue', (text) => this.onModalText(text));
            // New search: the match cursor restarts from the first result
            this.$watch('_debouncedQuery', () => { this.currentMatchIndex = 0; });

            // Alpine does NOT memoize getters: every template consumer of
            // filteredKeys (x-for, counters, ...) would re-run the full
            // filter + sort — 4 times per interaction on a 20k-key file.
            // This effect owns the heavy compute instead: it re-runs once
            // per actual dependency change (its reads are tracked), and
            // consumers only subscribe to the version bump.
            // (Self-trigger on _fkVersion++ is filtered out by the
            // reactivity engine: an effect's own writes don't re-queue it.)
            window.Alpine.effect(() => {
                this._fkCache = this._computeFilteredKeys();
                // Same pass, same dependencies: the quality bar counts the
                // PROJECTED tags (pending edits/validations move the bar)
                this._tagCounts = this._computeTagCounts();
                this._fkVersion++;
            });

            // Track whether the main search bar is on screen (pages mark it
            // with x-ref="searchBar") to toggle the floating compact search
            if (this.$refs.searchBar && 'IntersectionObserver' in window) {
                // threshold 1, not the default 0: the handover must happen as
                // soon as the bar STARTS leaving, not once its last pixel is
                // gone. Replacing in series scrolls the page under the user,
                // and with the default the prev/next/replace buttons slid out
                // of reach while the observer still called the bar "visible" —
                // a dead zone with no controls at either end.
                //
                // ⚠ The top of the screen minus the site's bar (site-bar.js): when the bar comes
                // back it covers the band where the search bar would still count as "visible",
                // which was the same dead zone again. Its full height, whether or not it is shown
                // at this moment — for the band it may cover, the floating search is the right one.
                const siteBar = document.querySelector('[data-site-bar]')?.offsetHeight ?? 0;
                new IntersectionObserver(entries => {
                    this.searchBarOffscreen = !entries[0].isIntersecting;
                }, { threshold: 1, rootMargin: `-${siteBar}px 0px 0px 0px` }).observe(this.$refs.searchBar);
            }
        },

        // ── Deletions (marked, applied by the page-specific save) ────────

        isDeleted(key) {
            return this.deletions[key] === true;
        },

        toggleDelete(key) {
            this.focusRow(key);
            // A term made in this sitting and not saved has nothing to delete: it is simply let go
            if (this._provisional[key] === true) {
                this.revertRow(key);
                return;
            }
            if (this.deletions[key]) {
                delete this.deletions[key];
            } else {
                this.deletions[key] = true;
                // A deleted key can't also carry an edit or a tag change
                delete this.editedValues[key];
                delete this.editedFields[key];
                delete this.tagChanges[key];
                this._rebuildTermOverlay();
                this.onDeleteToggled(key);
            }
            this.persistPendingState();
        },

        /** Page hook: called when a key gets marked for deletion. */
        onDeleteToggled(key) {},

        // ── Per-row revert (the floating bar's "cancel all", row-sized) ──

        /** The row carries pending user work (edit, tag change, deletion). */
        rowHasPending(key) {
            return this.isEdited(key) || this.hasTagChange(key) || this.isDeleted(key);
        },

        /** Revert every pending change on this row. */
        revertRow(key) {
            delete this.editedValues[key];
            delete this.editedFields[key];
            delete this.tagChanges[key];
            delete this.deletions[key];
            this._dropProvisional(key);
            this._rebuildTermOverlay();
            this.onRowReverted(key);
            this.persistPendingState();
        },

        /** Page hook: extra per-row state to drop on revert (e.g. selections). */
        onRowReverted(key) {},

        // ── Which version a row is on, and how firmly ────────────────────
        //
        // 🔴 **One mechanic for every screen that arbitrates two sides.** The merge view and the
        // merge preview show the same grid, the same columns and the same gesture, and each had
        // written its own answer to "what is this row on": one an object, the other a bare string.
        // So a rule fixed in one went on being wrong in the other — the promotion below was closed
        // on the merge view and stayed open here, marking machine lines human-checked in a player's
        // own file. Nothing about the two screens justified two mechanics; what differs is which
        // columns exist and what a click means there, and that is what the hooks are for.

        /**
         * One selection, with the one flag that decides whether it VALIDATES.
         *
         * 🔴 `auto` is set exactly when the tag kept is `A`, because that is the only tag a save
         * promotes (`TranslationService::resolveMergedTag`). On V, H or S, writing the pick changes
         * no tag — nothing is claimed and nothing is held back. Keeping the rule that narrow is what
         * stops it from becoming a second, half-understood state on rows that never needed one.
         */
        pick(source, value, tag, auto = null) {
            return { source, value, tag, auto: auto === null ? tag === 'A' : auto };
        },

        /**
         * The source a row is on, whatever shape the selection has.
         *
         * ⚠ Tolerates the bare string the merge preview used to store, because a reader may come
         * back to a draft saved before this existed. A pending state that throws is a review
         * somebody loses.
         */
        pickedSource(key) {
            const sel = this.selections?.[key];
            if (sel === undefined || sel === null) return null;
            return typeof sel === 'string' ? sel : sel.source;
        },

        /** Held by the screen rather than claimed by a person — see {@link pick}. */
        isUnclaimed(key) {
            const sel = this.selections?.[key];
            return typeof sel === 'object' && sel !== null && sel.auto === true;
        },

        /**
         * What a row answers when nobody has said anything about it — null where that answer is
         * "nothing", which is a real answer too.
         *
         * 🔴 **Keeping one's own line is only worth recording when it VALIDATES.** Writing it back
         * over itself changes no byte; the one case where it does something is an `A` promoted to
         * `V`, and that is precisely the case that must not happen by itself. So an `A` is held,
         * unclaimed; anything else is left alone, because selecting it would be a no-op wearing the
         * colours of a decision — and re-clicking it a dead click.
         *
         * ⚠ Read twice, defined once: by the defaults when a page opens, and by {@link advancePick}
         * when somebody undoes. Written separately, they drifted the first time either was touched.
         */
        defaultSelection(key) {
            // 🔴 **Nothing to hold where there is nobody to answer.** "Held, not claimed" says a
            // contribution was dealt with without being validated; on a screen with no other side —
            // the merge view opened in edit mode, where somebody is simply correcting their own
            // file — it says nothing at all. Undoing a validation there brought the dashes back on
            // a row nobody had proposed anything about.
            if (!this.arbitratesAnotherSide()) return null;

            const own = this.targetEntry(key);
            if (own === undefined) return null;

            const tag = this.getTag(own);
            // 🔴 A contested row always shows where it stands, whatever its tag.
            //
            // This used to hold the Main only on an `A`, on the reasoning that keeping one's own
            // line is worth recording only when it validates. True about the FILE, and wrong about
            // the screen: on a row where a contribution proposes something else and the tags tie —
            // H against H — nothing was marked at all, so the answer that would be written was
            // invisible, and clicking the Main did nothing because there was no held pick for
            // `advancePick` to claim. Reported as "clicking it does nothing; I have to select
            // another column and come back".
            //
            // ⚠ Holding it forges nothing: the server promotes only a CLAIMED `A`
            // (TranslationService::resolveMergedTag, `claimed: !auto`), so a held Main on an H row
            // writes H over H. What made pre-selection dangerous was the promotion, not the mark.
            if (tag !== 'A' && !this.rowIsContested(key)) return null;

            // ⚠ `auto` stated, never inferred. `pick` defaults it to `tag === 'A'` — a shorthand for
            // the old rule, "held exactly where claiming would change the tag" — and on an H row it
            // would come back CLAIMED: the screen would say somebody decided this, and clicking it
            // would erase the answer instead of claiming it. Nothing here was decided by anybody.
            return this.pick(this.targetSource(), this.getValue(own), tag, true);
        },

        /**
         * Core hook: has anybody proposed something else on this row?
         *
         * ⚠ False here, so a screen with no notion of contributions is unchanged — the comparison
         * view reaches `defaultSelection` only as the landing point of an undo, and its landing must
         * stay the row it opens on.
         */
        rowIsContested(key) { return false; },

        // ── What kind of row this is ─────────────────────────────────────
        //
        // 🔴 **One vocabulary, derived from the roles.** The same four situations were named three
        // ways — `catNew`/`catDiff`/`catOther` on the merge view, `localOnly`/`onlineOnly`/
        // `different`/`same` on the comparison, nothing at all in a live edit — and two of those
        // names swap meaning with the direction: on the comparison, "local only" is what the
        // SOURCE adds when publishing and what the TARGET already holds when comparing into the
        // game. Naming the situation instead of the column is what stops that.

        /**
         * Where this row stands between the target and the sources.
         *
         * @returns {'new'|'onlyOnTarget'|'differing'|'same'}
         *   · `new`          — a source has it, the target does not
         *   · `onlyOnTarget` — the target has it, no source does
         *   · `differing`    — both, and at least one source says something else
         *   · `same`         — both, and every source agrees
         *
         * ⚠ **Tag included, never the words alone.** A contribution that only validated a line
         * (A → V) has genuinely diverged, and calling that identical hides the very thing it was
         * made for — the commonest contribution of all.
         */
        /**
         * Do two stored lines, each on its own side, say the same thing? The socle's `same` (merge-rules.js):
         * the words, the tag and — when both files are of the format 2 — the fields: a link, a form.
         */
        linesAgree(entry, side, other, otherSide) {
            return sameFormats(entry, this.termFormat(side), other, this.termFormat(otherSide));
        },

        /**
         * When two columns say the same words with the same tag and the FIELDS differ — a link, a form —
         * there is nothing to underline in the words, so the cell says it: `'links'` (a sentence: its links
         * or its refused entries), `'forms'` (a term: its mark, forms, what a template takes), `''` when
         * nothing differs, or when the words do (the underline already says that). Never on the target.
         */
        fieldsDifferKind(key, side) {
            if (side === this.targetSource()) return '';

            const own = this.targetEntry(key);
            const entry = this.entryOf(key, side);
            if (own === undefined || entry === undefined) return '';
            if (this.getValue(own) !== this.getValue(entry) || this.getTag(own) !== this.getTag(entry)) return '';
            if (this.linesAgree(entry, side, own, this.targetSource())) return '';

            const a = heldFields(typeof entry === 'string' ? { v: entry } : entry);
            const b = heldFields(typeof own === 'string' ? { v: own } : own);
            const same = (name) => JSON.stringify(a[name] ?? null) === JSON.stringify(b[name] ?? null);

            return !same('links') || !same('unlinked') ? 'links' : 'forms';
        },

        /** The chip's words in the page's language, or '' — see fieldsDifferKind. */
        fieldsDifferText(key, side) {
            const kind = this.fieldsDifferKind(key, side);
            return kind === 'links' ? (this.termLabels.differsLinks ?? '') : (kind === 'forms' ? (this.termLabels.differsForms ?? '') : '');
        },

        rowCategory(key) {
            const own = this.targetEntry(key);
            const ids = this.sourceIds();

            if (own === undefined) {
                return ids.some(id => this.entryOf(key, id) !== undefined) ? 'new' : 'same';
            }

            const ownSide = this.targetSource();
            let seen = false;

            for (const id of ids) {
                const entry = this.entryOf(key, id);
                if (entry === undefined) continue;

                seen = true;
                if (!this.linesAgree(own, ownSide, entry, id)) return 'differing';
            }

            return seen ? 'same' : 'onlyOnTarget';
        },

        /**
         * How many rows of each kind, counted once over the whole file.
         *
         * ⚠ Recomputed on demand rather than cached: it is read by the tiles and by the filter bar,
         * and a stale count beside a live grid is worse than a slow one. The loop is over keys, not
         * over rendered rows — the tiles describe the file, not the window onto it.
         */
        get categoryCounts() {
            const counts = { new: 0, onlyOnTarget: 0, differing: 0, same: 0, total: 0 };

            for (const key of this.allKeys) {
                counts[this.rowCategory(key)]++;
                counts.total++;
            }

            return counts;
        },

        /**
         * The filter box that governs a category: `catNew`, `catDiffering`, `catSame`,
         * `catOnlyOnTarget`.
         *
         * 🔴 **Derived, so a box cannot mean something the counts do not.** The boxes used to carry
         * their own names — `catNew`/`catDiff`/`catOther` here, `localOnly`/`onlineOnly`/`different`
         * /`same` there — and the mapping between the two lived in a method each screen wrote for
         * itself. Two vocabularies for four situations is two chances to disagree about which rows
         * a box hides, on the screens where hiding a row is how somebody misses a contribution.
         *
         * ⚠ **Prefixed rather than the bare category.** `filters.new` reads as the `new` OPERATOR to
         * a restricted expression parser, and this site runs @alpinejs/csp — where an expression it
         * cannot parse does not throw, it evaluates to nothing. The prefix also matches `tagH`,
         * `tagV`… so every filter in the object is named the same way.
         *
         * Page hook: a screen that does not tell two situations apart folds one onto the other —
         * see the merge view, where a line no contribution mentions is not news.
         */
        categoryFilter(category) {
            return 'cat' + category.charAt(0).toUpperCase() + category.slice(1);
        },

        /** The filter box governing a row. */
        rowCategoryFilter(key) {
            return this.categoryFilter(this.rowCategory(key));
        },

        // ── Reading a row: which column holds it, and how firmly ─────────

        /**
         * Page hook: the tint a column answers to, without its `selected-` prefix.
         *
         * ⚠ It is a COLOUR, not an identifier: the merge view paints every contribution the same
         * (`branch`), whichever one it is. Default = the column's own name, which is what a screen
         * with two named sides wants.
         */
        cellTone(source) { return source; },

        /**
         * What a cell looks like: whose version this row is on, and whether somebody said so.
         *
         * 🔴 One rule, one place. It was written twice, and the copies had drifted: the comparison
         * tested `source === 'local'` for a rewording, which was the target only one way round —
         * so publishing painted a hand-written line as an ordinary pick, in the colour of the
         * column rather than the colour of "somebody typed this".
         *
         * ⚠ **A rewording belongs to the TARGET.** It is written there and nowhere else, so that is
         * the only column that can wear its colour.
         *
         * ⚠ The tint says WHICH column is held; the modifier says how firmly. Two facts, two
         * classes, rather than four names — and the pin's stylesheet builds on `selected-<column>`,
         * so the two must keep agreeing (see editor-pin.js).
         */
        getCellClass(key, source) {
            if (source === this.targetSource() && this.isEdited(key)) {
                // Still shown, and shown as NOT going anywhere — see editIsHeld.
                return this.editIsHeld(key) ? 'selected-manual' : 'edit-set-aside';
            }
            if (this.pickedSource(key) !== source) return '';

            const held = 'selected-' + this.cellTone(source);
            return this.isUnclaimed(key) ? held + ' selection-unclaimed' : held;
        },

        /**
         * Is the pending rewording of this row the answer, or set aside by a pick elsewhere?
         *
         * 🔴 **A rewording is never destroyed by picking a column.** Somebody who reworded fifty
         * lines and then pressed "take everything from this side" would lose all fifty to one
         * click — and picking a column is not the gesture for throwing typing away; reverting the
         * row is. So the draft stays in `editedValues`, the SELECTION decides what gets written,
         * and the cell says which of the two it is looking at (`edit-set-aside`).
         *
         * ⚠ **One test, no per-screen hook.** Typing answers the row as `manual` on every screen
         * that arbitrates (onEditStaged), and `null` means nothing was picked at all — a live edit,
         * where the typing is the only answer there is. The comparison used to answer with the
         * target's column id instead, which reads the same right up to this question; aligning it
         * removed the second definition rather than adding a hook to reconcile them.
         */
        editIsHeld(key) {
            if (!this.isEdited(key)) return false;

            const picked = this.pickedSource(key);
            return picked === null || picked === 'manual';
        },

        /**
         * Page hook: is this pick worth recording at all?
         *
         * ⚠ The merge view answers no on a row whose own version is picked with nothing to change:
         * writing it back changes no byte and would count a modification nobody made. Default yes —
         * a screen that has no such case says nothing.
         */
        pickIsWorthRecording(key, source, picked) { return true; },

        /**
         * Clicking a column: hold it, claim it, let it go — then take it.
         *
         * 🔴 The same gesture on the same grid, written twice. What legitimately differed is one
         * screen's guard against a pick that writes nothing, and that is now a hook rather than a
         * second copy of the whole gesture.
         */
        select(key, source) {
            // Even on inert rows the click moves the search cursor (IDE caret)
            this.focusRow(key);
            // A deleted key must be un-deleted before picking a side again
            if (this.isDeleted(key)) return;

            // 🔴 Clicking typing a pick had set aside takes it back. The value under the cursor IS
            // that typing — it is what the cell shows — and clicking a value is how every other
            // cell on this grid is taken. Without this the click ran into advancePick, which
            // answers for the column and left the screen visibly unchanged: reported as "nothing
            // happens and the row looks unselected".
            if (source === this.targetSource() && this.isEdited(key) && !this.editIsHeld(key)) {
                this.onEditStaged(key);
                this.persistPendingState();
                return;
            }

            // Clicking the column this row is already on: held → claimed → back to its own default.
            if (this.advancePick(key, source)) return;

            // ⚠ Claimed, never auto: this ran because somebody clicked, and a pick made by hand on
            // an `A` line is exactly the validation the defaults refuse to invent.
            const picked = this.pickFrom(key, source);
            if (!picked) return;
            if (!this.pickIsWorthRecording(key, source, picked)) return;

            // ⚠ A pending rewording is NOT dropped here — it is set aside, and stays visible and
            // recoverable. What decides the file is the line below. See editIsHeld.
            this.selections[key] = picked;
            this.persistPendingState();
        },

        /**
         * Drop every pending answer on this screen, after asking.
         *
         * ⚠ Asked with the page's own words (`clearAllPrompt`), because the three screens name what
         * is being dropped differently — but the act is one, and it was written three times.
         */
        clearAll() {
            if (!window.confirm(this.clearAllPrompt)) return;

            // ⚠ Only where there are columns to pick between: the live editor has none, and
            // creating the map here would be inventing state nothing reads.
            if (this.selections) this.selections = {};
            this.clearPendingState();
        },

        /** Page hook: what the confirmation says. */
        clearAllPrompt: '',

        // ── What this screen lets somebody DO ────────────────────────────
        //
        // 🔴 **Rights are the second thing that legitimately differs between the three editors**
        // (the first being the targets) — the user's own division. Written as hooks rather than as
        // `@if`s scattered through the markup: a control that appears on one screen and not on
        // another is a decision, and a decision needs somewhere to be read.
        //
        // ⚠ **Two, not four.** The plan named `canChangeTag` and `canPick` as well; both turned out
        // to be second names for questions already answered here — `tagCellDisabled`, which the tag
        // cell component already reads, and `arbitratesAnotherSide`, which the defaults already
        // read. A synonym with no caller is the parallel path the project forbids, so neither was
        // written. See analyse/editors-mutualisation.md.

        /**
         * May somebody reword a line here?
         *
         * ⚠ True even where the target does not hold the row yet: writing one's own translation of
         * a line only a contribution carries is a normal act, and the screens already render the
         * result (`entryOnFile(key) !== undefined || isEdited(key)`). What was not normal was the
         * merge view hiding the pencil there while its double-click went on working.
         */
        canEdit(key) { return true; },

        /**
         * May somebody strike a line out?
         *
         * 🔴 Not on a row the target does not hold: there is nothing to remove. Deleting is about
         * what the saved file carries, which is why this one asks `targetEntry` and `canEdit` does
         * not — the two look alike and answer different questions.
         */
        canDelete(key) { return this.targetEntry(key) !== undefined; },

        /**
         * A pick built from whatever column somebody clicked, or null when that column holds
         * nothing for this key.
         *
         * ⚠ Claimed, always: this is the shape a CLICK produces. What a screen answers on its own
         * goes through {@link defaultSelection}, and the difference between the two is the whole of
         * "held, not claimed".
         */
        pickFrom(key, id) {
            const entry = this.entryOf(key, id);
            if (entry === undefined) return null;

            this.forgetTagSetByHand(key);
            return this.byHand(this.pick(id, this.getValue(entry), this.getTag(entry), false));
        },

        /**
         * A later gesture on the row wipes a tag somebody had set by hand.
         *
         * 🔴 **The last gesture wins — and until this existed, none of them did.** A tag set from
         * the menu lived in its own store that nothing ever cleared, so it outlived every click and
         * every rewording that followed: taking a version tagged `A` still wrote `V`, and editing a
         * line after setting `V` no longer produced the `H` an edit produces. The result depended on
         * the order of OUR code (selections applied first, tags second), never on the order the
         * reader worked in.
         *
         * ⚠ Called from the three gestures that state a new answer for the row — picking a column,
         * claiming a held one, rewording — and from nowhere else. The defaults must not clear it:
         * they run on load, after a draft has been restored.
         */
        forgetTagSetByHand(key) {
            if (!(key in this.tagChanges)) return;

            delete this.tagChanges[key];
        },

        /**
         * Mark an answer as one somebody CLICKED.
         *
         * 🔴 **Not the same question as `auto`, and they look alike enough to be mistaken for each
         * other — they were.** `auto` says "do not promote this A to V"; the defaults leave it false
         * on every line that is not an `A`, because there is nothing to promote. So reading `auto`
         * to mean "a human chose this" counted 18 rows nobody had touched, on a page just opened.
         *
         * This one says only what it says, and nothing reads it but the warning shown before hiding
         * a contribution: what is about to be lost is work, and the defaults are not work.
         *
         * ⚠ Stays in the browser: the save builds its own payload field by field.
         */
        byHand(sel) {
            return sel === null ? null : { ...sel, byHand: true };
        },

        /** Did somebody click this row's answer, as opposed to the screen answering for them? */
        isByHand(key) {
            const sel = this.selections?.[key];
            return typeof sel === 'object' && sel !== null && sel.byHand === true;
        },

        // ── The two roles every arbitrating screen has ───────────────────
        //
        // 🔴 **Roles, not sides.** These screens were written in their own vocabularies — main /
        // branch, local / online, and one with no second column at all — so every rule had to be
        // restated three times and drifted three times. What actually differs between them is
        // short: who receives, who proposes, and what each may do. Naming those two roles is what
        // lets the rest be written once.
        //
        // ⚠ **The target is the RESULT BEING BUILT, not "the file as it stands".** It starts from
        // what the receiving side holds, takes in what is picked from the sources, is edited, and
        // carries the previewed tag. That is already exactly what the Main column is on the merge
        // view; saying it out loud is what makes the comparison screen able to agree with it.

        /**
         * Page hook: the id of the column the result is built on.
         *
         * ⚠ Not always the column the tag cell describes: the comparison shows the local file's tag
         * whichever way it runs, but publishing builds its result from the SERVER file. Asking one
         * hook both questions held the wrong side the moment somebody published.
         */
        targetSource() { return 'main'; },

        /** Page hook: the entry on the target. Defaults to the one the tag cell describes. */
        targetEntry(key) { return this.entryOnFile(key); },

        /**
         * Page hook: the ids of the columns proposing something — one on the comparison screen, as
         * many as there are contributions on the merge view, none in a live edit.
         */
        sourceIds() { return []; },

        /**
         * Page hook: the entry a given column holds for this key, target included.
         *
         * ⚠ One lookup for every column, so that everything reading "what does this side say" stops
         * needing to know whether it is a branch, an upload or a server file.
         */
        entryOf(key, id) {
            return id === this.targetSource() ? this.targetEntry(key) : undefined;
        },

        /**
         * Is there a second side whose proposal would go unanswered?
         *
         * False on a screen where somebody works on their own file alone. Everything about "held,
         * not claimed" exists to answer a contribution without validating it — with no contribution
         * the state has no subject.
         *
         * ⚠ Derived from the roles rather than declared: a screen with no source has nobody to
         * answer, and that is the whole of it. A page that needs to say otherwise overrides it.
         */
        arbitratesAnotherSide() { return this.sourceIds().length > 0; },

        /**
         * Clicking the column a row is already on. Three states, in the order somebody meets them:
         * held → claimed → back to whatever the row answers on its own.
         *
         * 🔴 The last step is not "blank". Blank and "keep your own line" write the identical file,
         * so a row whose own side holds it has no third state — and blanking it lost the marks that
         * said the row had been answered at all. Where the screen's own side holds nothing, blank IS
         * the answer: on a line only the other side has, it is the only way to refuse it.
         *
         * @returns {boolean} true when it handled the click.
         */
        advancePick(key, source, value, tag) {
            const current = this.selections[key];
            if (this.pickedSource(key) !== source || source === 'manual') return false;

            // Clicking the column states a new answer, so a tag set by hand on this row goes —
            // whichever of the three steps below the click lands on. See forgetTagSetByHand.
            this.forgetTagSetByHand(key);

            if (this.isUnclaimed(key)) {
                // Claiming a held row IS a click — see byHand.
                this.selections[key] = this.byHand(
                    this.pick(source, current.value, current.tag, false));
                this.persistPendingState();
                return true;
            }

            const back = this.defaultSelection(key);

            // ⚠ The typing is not touched by any of the three steps: `manual` is not a column, so a
            // row holding its own rewording never reaches here at all (the guard above returns).
            // What does reach here is a row on a real column, which has no typing to lose.
            if (back && (back.source !== source || back.auto !== (current && current.auto))) {
                this.selections[key] = back;
            } else {
                delete this.selections[key];
            }

            this.persistPendingState();
            return true;
        },

        // ── Pending-state persistence (survives F5, never a reopening) ───

        persistPendingState() {
            try {
                sessionStorage.setItem(pendingKey, JSON.stringify({
                    // When this sitting was last touched — read by _forgetStaleSittings.
                    at: Date.now(),
                    editedValues: this.editedValues,
                    editedFields: this.editedFields,
                    tagChanges: this.tagChanges,
                    deletions: this.deletions,
                    aiProposals: this.aiProposals,
                    extra: this.pendingExtraState()
                }));
            } catch (e) { /* storage full/blocked: non-essential */ }
        },

        restorePendingState() {
            try {
                const raw = sessionStorage.getItem(pendingKey);
                if (!raw) return;
                const state = JSON.parse(raw);
                if (state.editedValues && typeof state.editedValues === 'object') this.editedValues = state.editedValues;
                if (state.editedFields && typeof state.editedFields === 'object') this.editedFields = state.editedFields;
                if (state.tagChanges && typeof state.tagChanges === 'object') this.tagChanges = state.tagChanges;
                if (state.deletions && typeof state.deletions === 'object') this.deletions = state.deletions;
                if (state.aiProposals && typeof state.aiProposals === 'object') this.aiProposals = state.aiProposals;
                this.restorePendingExtra(state.extra);
                this._rebuildTermOverlay();
            } catch (e) { /* corrupted state: keep defaults */ }
        },

        /** Call after a successful save: pending work is done. */
        clearPendingState() {
            this.editedValues = {};
            this.editedFields = {};
            this.tagChanges = {};
            this.deletions = {};
            this.aiProposals = {};
            // Saved: the rows made for new terms are real lines now
            this._provisional = {};
            this._rebuildTermOverlay();
            try {
                sessionStorage.removeItem(pendingKey);
            } catch (e) { /* non-essential */ }
        },

        /** Page hooks: extra pending state (e.g. merge selections). */
        pendingExtraState() { return null; },
        restorePendingExtra(extra) {},

        // ── Filtering pipeline ────────────────────────────────────────────

        /**
         * Memoized: the actual compute lives in the initEditorCore effect,
         * which re-runs once per real dependency change. Reading _fkVersion
         * here subscribes each consumer to those recomputes.
         */
        get filteredKeys() {
            this._fkVersion;
            return this._fkCache;
        },

        _computeFilteredKeys() {
            const query = this._debouncedQuery.toLowerCase().trim();

            // 🔴 The broken-placeholder filter is a TASK, not a facet (user, 2026-09-11): while it
            // is on, the rows are exactly the ones the banner counts, and every other filter —
            // tags, categories, pending work, whatever the page adds — is set aside and greyed
            // on the bar. Combined with them, an unchecked A would hide broken A lines while the
            // banner still said 88, and the number on the box would not be the rows below it.
            // The search stays: looking for a word among the broken lines is the point of it.
            // 🔴 And a row broken ON FILE stays listed once fixed, until the save (user,
            // 2026-09-18): judged on the edited value alone, the row vanished the moment it was
            // repaired, the next broken one took its place, and the fix read as not taken. The
            // same rule the tag filter has had all along — stored OR previewed keeps the row —
            // with a "Fixed" mark in place of the warning (isRepairedUnsaved). The banner still
            // counts what is left to fix.
            const brokenOnly = this.filters.brokenOnly === true;
            const reviewOnly = this.filters.reviewOnly === true;
            const termsOnly = this.filters.termsOnly === true;
            const keys = this.allKeys.filter(key => {
                if (brokenOnly) {
                    if (!this.hasPlaceholderWarning(key) && !this.wasBrokenOnFile(key)) return false;
                } else if (!this.rowPassesFilters(key)) {
                    return false;
                }
                // « Needs review »: a facet, on top of the others — it asks a question about the row, not about a tag
                if (reviewOnly && !this.rowNeedsReview(key)) return false;
                // « Terms »: the glossary, read as a list of rows — a facet on top of the others
                if (termsOnly && !this.rowIsTerm(key)) return false;
                if (query && !this.rowMatchesSearch(key, query)) return false;
                return true;
            });

            const col = this.sortColumn;
            const dir = this.sortDirection === 'asc' ? 1 : -1;
            // Sort values are computed ONCE per key (Schwartzian transform):
            // computing lowercase strings inside the comparator — O(n log n)
            // times — dominated the sort cost on large files
            const decorated = keys.map(key =>
                [key, col === 'key' ? key.toLowerCase() : this.rowSortValue(key, col)]
            );
            decorated.sort((a, b) => {
                if (a[1] < b[1]) return -1 * dir;
                if (a[1] > b[1]) return 1 * dir;
                return 0;
            });

            return decorated.map(entry => entry[0]);
        },

        /** Rows actually rendered (windowed). */
        get visibleKeys() {
            return this.filteredKeys.slice(0, this.displayLimit);
        },

        /** Rows hidden by the window (0 = everything is shown). */
        get hiddenCount() {
            return Math.max(0, this.filteredKeys.length - this.displayLimit);
        },

        showMore() {
            this.displayLimit += 200;
        },

        // ── Row cursor: search navigation + keyboard review ──────────────
        // One cursor over the filtered rows. With a search active it is the
        // match cursor (n/m counter, Enter/Shift+Enter); the arrow keys use
        // the same cursor to review rows without a query. Navigation is per
        // ROW, not per occurrence: the unit of work in a translation editor
        // is the line.

        get hasQuery() {
            return this._debouncedQuery.trim() !== '';
        },

        /**
         * Rows matching the active search. The filter pipeline already
         * includes the query, so when one is active the filtered rows ARE
         * the matches.
         */
        get matchKeys() {
            return this.hasQuery ? this.filteredKeys : [];
        },

        get matchCount() {
            return this.matchKeys.length;
        },

        /** Clamped cursor: the list can shrink under it (filter change). */
        get safeMatchIndex() {
            return Math.min(this.currentMatchIndex, Math.max(0, this.filteredKeys.length - 1));
        },

        /** The row the cursor points at, when the cursor is visible. */
        get cursorKey() {
            if (!this.hasQuery && !this.cursorActive) return undefined;
            return this.filteredKeys[this.safeMatchIndex];
        },

        get matchCounterText() {
            if (!this.hasQuery) return '';
            return this.matchCount === 0 ? '0/0' : (this.safeMatchIndex + 1) + '/' + this.matchCount;
        },

        /**
         * Stronger highlight on the row the cursor points at.
         *
         * 🔴 **Asked by KEY, never by position.** The rows are rendered by an `x-for` keyed on the
         * translation key — deliberately, so that a reordering moves nodes instead of rewriting
         * their contents — and a marker decided by comparing `idx` to a stored index is then a
         * position compared against a list that has just been permuted. Two rows wearing the
         * cursor at once was reported on 2026-08-23; the row's identity is what the loop is built
         * on, so it is what this asks about.
         *
         * ⚠ I could not reproduce the two-row state from filters, sorting or the workbench, so
         * this is not a confirmed fix for that report — it removes the class of fault, not a
         * demonstrated path to it.
         */
        isCurrentMatchRow(key) {
            if (this.hasQuery && this.matchCount === 0) return false;
            return key !== undefined && key === this.cursorKey;
        },

        /** Enter = next, Shift+Enter = previous (IDE convention). */
        onSearchEnter(event) {
            if (event.shiftKey) {
                this.prevMatch();
            } else {
                this.nextMatch();
            }
        },

        nextMatch() {
            if (this.filteredKeys.length === 0) return;
            this.cursorActive = true;
            this.currentMatchIndex = (this.safeMatchIndex + 1) % this.filteredKeys.length;
            this.scrollToCurrentMatch();
        },

        prevMatch() {
            if (this.filteredKeys.length === 0) return;
            this.cursorActive = true;
            this.currentMatchIndex = (this.safeMatchIndex - 1 + this.filteredKeys.length) % this.filteredKeys.length;
            this.scrollToCurrentMatch();
        },

        /** Arrow keys: clamped at the edges (no wrap — more natural). */
        moveCursor(delta) {
            if (this.filteredKeys.length === 0) return;
            if (!this.cursorActive && !this.hasQuery) {
                // First arrow press reveals the cursor where it stands
                // instead of skipping a row the user never saw selected
                this.cursorActive = true;
                this.scrollToCurrentMatch();
                return;
            }
            this.cursorActive = true;
            this.currentMatchIndex = Math.min(
                Math.max(this.safeMatchIndex + delta, 0),
                this.filteredKeys.length - 1
            );
            this.scrollToCurrentMatch();
        },

        /**
         * Keyboard review (bound with @keydown.window on each editor's
         * root): ↑↓ move the cursor, V = the page's validate action,
         * E = edit, Delete = toggle deletion.
         *
         * Escape peels one layer at a time, innermost first: the row cursor,
         * then the workbench. Taken together they would drop someone out of
         * full window while all they meant was to put the cursor away.
         *
         * Form fields and open overlays always keep their keys.
         */
        handleEditorKeydown(event) {
            const tag = (event.target.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
            // T uses the button that stands by a selection (announced in its tooltip): before the layers below,
            // since the key of the edit window is selected while that window is open
            if (this.selectionTool.visible && (event.key === 't' || event.key === 'T') && !(event.ctrlKey || event.metaKey || event.altKey)) {
                event.preventDefault();
                this.useSelectionTool();
                return;
            }
            if (this.editModal.open || this.tagDropdown.open) return;
            if (event.ctrlKey || event.metaKey || event.altKey) return;

            if (event.key === 'ArrowDown') {
                event.preventDefault();
                this.moveCursor(1);
            } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                this.moveCursor(-1);
            } else if (event.key === 'v' || event.key === 'V') {
                const key = this.cursorKey;
                if (key !== undefined) this.cursorPrimaryAction(key);
            } else if (event.key === 'e' || event.key === 'E') {
                const key = this.cursorKey;
                if (key !== undefined) {
                    event.preventDefault();
                    this.editCell(key, this.storedValue(key));
                }
            } else if (event.key === 'Delete') {
                const key = this.cursorKey;
                if (key !== undefined) this.toggleDelete(key);
            } else if (event.key === 'Escape') {
                if (this.cursorActive) {
                    this.cursorActive = false;
                } else if (this.wide) {
                    this.toggleWide();
                }
            }
        },

        /** Page hook: what V does on the cursor row (validate gestures). */
        cursorPrimaryAction(key) {},

        scrollToCurrentMatch() {
            // Only displayLimit rows are rendered: extend the window when
            // the cursor moves beyond it
            if (this.safeMatchIndex >= this.displayLimit) {
                this.displayLimit = this.safeMatchIndex + 200;
            }
            this.$nextTick(() => {
                const row = document.querySelector('[data-row-index="' + this.safeMatchIndex + '"]');
                if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
            });
        },

        /**
         * Move the search cursor onto a row the user just interacted with
         * (click, edit, delete) — "next" then resumes from there, IDE
         * style: clicking in the buffer moves the find caret. No scrolling,
         * the row is already on screen.
         */
        /**
         * Put the row cursor on this row, and show it.
         *
         * Was setMatchCursor, and it did two things wrong for the one job it has. It looked the
         * row up among the MATCHES, so with no search active it returned immediately and the
         * click moved nothing; and it never set cursorActive, so even when it did move, the
         * outline stayed invisible unless a search happened to be running.
         *
         * The result was a screen that answered a click on a value but not on a key, and only
         * sometimes — which reads as "you have to click in the right place to select a line".
         * A row is a row: clicking anywhere on it points the cursor at it.
         */
        focusRow(key) {
            const index = this.filteredKeys.indexOf(key);
            if (index === -1) return;
            this.currentMatchIndex = index;
            this.cursorActive = true;
        },

        // ── Page-level scroll shortcuts (floating bar) ────────────────────

        scrollToTop() {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        },

        scrollToBottom() {
            window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
        },

        // ── Search highlighting ───────────────────────────────────────────
        // Values are arbitrary content: everything goes through escapeHtml
        // and only our own <mark> tags are injected.

        escapeHtml(text) {
            return String(text)
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
        },

        _highlight(text) {
            return this._render(text, true);
        },

        /**
         * A line as HTML: escaped, search matches in <mark>, and every placeholder sequence and
         * markup tag wrapped in <bdi dir="ltr">.
         *
         * 🔴 The <bdi> is what keeps a right-to-left line readable. `[!v*0]` and `<color=#…>` are
         * Latin characters: inside an Arabic line they split it into runs the browser reorders,
         * and their own brackets get mirrored ("[v*0!]"). As isolated islands they stay whole and
         * the line keeps its order. Its DIRECTION is set by x-safe-html from the content
         * (rules/direction.js) — here only the islands.
         *
         * Search marks may start or end inside an island, so the text is cut at every boundary of
         * both and each piece opens or closes what it needs: <mark> always nests INSIDE <bdi>.
         */
        _render(text, withSearch, passages = []) {
            const value = String(text ?? '');
            const query = withSearch ? this._debouncedQuery.toLowerCase().trim() : '';

            const islands = [];
            for (const span of [...frozenSpans(value), ...markupSpans(value)].sort((a, b) => a.start - b.start)) {
                const last = islands[islands.length - 1];
                if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
                else islands.push({ ...span });
            }
            const marks = [];
            if (query) {
                const lower = value.toLowerCase();
                for (let idx = lower.indexOf(query); idx !== -1; idx = lower.indexOf(query, idx + query.length)) {
                    marks.push(snapToGraphemes(value, idx, idx + query.length));
                }
            }
            // The words of a term, as spans of the clear text (a cluster is never cut, like a search mark)
            const terms = passages.map((p) => ({
                ...snapToGraphemes(value, p.start, p.start + p.length),
                term: p,
            }));
            if (islands.length === 0 && marks.length === 0 && terms.length === 0) return this.escapeHtml(value);

            const cuts = new Set([0, value.length]);
            for (const span of [...islands, ...marks, ...terms]) { cuts.add(span.start); cuts.add(span.end); }
            const points = [...cuts].sort((a, b) => a - b);
            const covers = (list, at) => list.some(span => at >= span.start && at < span.end);

            let html = '';
            let inIsland = false;
            for (let i = 0; i < points.length - 1; i++) {
                const from = points[i];
                const island = covers(islands, from);
                if (island !== inIsland) { html += island ? '<bdi dir="ltr">' : '</bdi>'; inIsland = island; }
                const piece = this.escapeHtml(value.slice(from, points[i + 1]));
                const shown = covers(marks, from) ? '<mark class="search-mark">' + piece + '</mark>' : piece;
                const term = terms.find((span) => from >= span.start && from < span.end);
                html += term ? this._termSpan(term.term, shown) : shown;
            }
            if (inIsland) html += '</bdi>';
            return html;
        },

        /**
         * A passage of a term around what is drawn for it: a class for the colour, the term's key for the
         * window that will open on it (a delegated click reads `data-term`), and — when the term changed
         * after the sentence was written — a second class (a line under it, not another hue) and the
         * page's tooltip.
         */
        _termSpan(passage, inner) {
            const review = passage.needsReview === true;
            const pending = passage.pending === true;
            const absent = passage.absent === true;
            const title = review && this.termLabels.reviewTooltip
                ? ' title="' + this.escapeHtml(this.termLabels.reviewTooltip) + '"'
                : (pending && this.termLabels.pendingTooltip ? ' title="' + this.escapeHtml(this.termLabels.pendingTooltip) + '"'
                    : (absent && this.termLabels.absentTooltip ? ' title="' + this.escapeHtml(this.termLabels.absentTooltip) + '"' : ''));
            // A button for the keyboard too: it opens the term (openTerm), delegated from the document
            return '<span class="term-passage ' + (absent ? 'text-amber-300 term-absent' : 'text-cyan-300') + (review ? ' term-review' : '') + (pending ? ' term-pending' : '') + '" role="button" tabindex="0" data-term="'
                + this.escapeHtml(passage.to ?? '') + '" data-side="' + this.escapeHtml(passage.side ?? '') + '"' + title + '>' + inner + '</span>';
        },

        /**
         * Which way a text reads, for the inputs a person types in (rules/direction.js), updated
         * as they type. ⚠ Null while empty: the input then shows its placeholder, written in the
         * site's language, which must keep the page's direction — Alpine drops the attribute.
         */
        textDirection(text) {
            return text ? directionOf(text) : null;
        },

        /**
         * A line with its placeholders isolated and no search marks — for where a line is shown
         * outside the grid (the source key in the edit window), through x-safe-html like every
         * other line, so it gets its own direction too.
         */
        lineHtml(text) {
            return this._render(text, false, this._keyPassages(text));
        },

        /** Highlight helpers honoring the search scope. */
        highlightValue(text, passages = []) {
            return this._render(text, this.searchScope !== 'keys', passages);
        },

        // ── Difference highlighting ───────────────────────────────────────
        // Two lines that differ by one word looked exactly like two lines that
        // differ entirely: the reader had to compare them character by
        // character to find out what changed.
        //
        // Word-level, never character-level: values are sentences, often
        // carrying markup like <color=#ff0000>, and a character diff would
        // shred both into confetti. Whitespace stays attached to the token
        // before it, so rebuilding the string is exact.
        //
        // Search and difference are DIFFERENT QUESTIONS, so they get different
        // visual channels rather than competing: search keeps the background
        // (<mark>), difference takes the underline. A word that is both
        // searched and changed shows both — which is why the search pass runs
        // INSIDE each segment rather than over the finished string.

        _tokenize(text) {
            // Keep the separators: "a  b" and "a b" must not compare equal
            return String(text ?? '').split(/(\s+)/).filter(t => t !== '');
        },

        /**
         * Longest common subsequence over tokens, returned as segments.
         * Each segment is {text, same}. O(n*m) — fine for one line of dialogue,
         * and guarded by a length cap below.
         */
        _diffSegments(mine, theirs) {
            const a = this._tokenize(mine);
            const b = this._tokenize(theirs);

            // Pathological lines (a whole paragraph in one key) would make the
            // table crawl. Beyond the cap, say nothing rather than freeze.
            if (a.length > 400 || b.length > 400) {
                return [{ text: String(mine ?? ''), same: true }];
            }

            const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
            for (let i = a.length - 1; i >= 0; i--) {
                for (let j = b.length - 1; j >= 0; j--) {
                    lengths[i][j] = a[i] === b[j]
                        ? lengths[i + 1][j + 1] + 1
                        : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
                }
            }

            const segments = [];
            const push = (text, same) => {
                const last = segments[segments.length - 1];
                if (last && last.same === same) last.text += text;
                else segments.push({ text, same });
            };

            let i = 0;
            let j = 0;
            while (i < a.length && j < b.length) {
                if (a[i] === b[j]) {
                    push(a[i], true);
                    i++; j++;
                } else if (lengths[i + 1][j] >= lengths[i][j + 1]) {
                    push(a[i], false);
                    i++;
                } else {
                    // Present only on the other side: nothing of ours to mark
                    j++;
                }
            }
            while (i < a.length) { push(a[i], false); i++; }

            return segments;
        },

        /**
         * Render `text` with the words that differ from `other` underlined,
         * search matches still highlighted inside.
         *
         * `other` null or undefined means the line exists on one side only —
         * then NOTHING is marked. Marking every word of a brand new line says
         * nothing: a marker that applies everywhere stops marking.
         */
        highlightDifference(text, other, passages = []) {
            const value = String(text ?? '');
            if (other === null || other === undefined) return this.highlightValue(text, passages);

            const otherValue = String(other);
            if (value === otherValue) return this.highlightValue(text, passages);

            // The segments rebuild `value` exactly, so a running offset places each one in it, and the
            // passages that fall in a segment go with it
            let at = 0;
            return this._diffSegments(value, otherValue)
                .map((seg) => {
                    const inside = this._passagesWithin(passages, at, at + seg.text.length);
                    at += seg.text.length;
                    return seg.same
                        ? this.highlightValue(seg.text, inside)
                        : '<span class="diff-word">' + this.highlightValue(seg.text, inside) + '</span>';
                })
                .join('');
        },

        highlightKey(text) {
            return this._render(text, this.searchScope !== 'values', this._keyPassages(text));
        },

        // ── Replace (single-row only, on purpose) ─────────────────────────
        // A replacement is a HUMAN edit: the user navigates match by match
        // with the row in front of them, so it stages through the same path
        // as the edit modal (→ H on save, M/S preserved). Replace-all is
        // deliberately absent: it would stamp H on rows nobody read.

        /** Rows the last Replace could not touch: their match is in the words of a term. Cleared with the search. */
        replaceLeftKeys: [],

        /** The page's sentence, with `:count` in it, or nothing when no row was left. */
        get replaceLeftText() {
            const template = this.termLabels.replaceLeft ?? '';
            return this.replaceLeftKeys.length === 0 || template === ''
                ? '' : template.split(':count').join(String(this.replaceLeftKeys.length));
        },

        get replaceDisabled() {
            // Keys are the game's source texts — never replaceable
            return !this.hasQuery || this.searchScope === 'keys' || this.matchCount === 0;
        },

        toggleReplace() {
            this.replaceOpen = !this.replaceOpen;
            this.persistUiState();
        },

        /**
         * Replace every occurrence of the query in the current match row's
         * VALUE (case-insensitive match, literal replacement), stage it as
         * a manual edit, then advance. Rows matching on their key only, or
         * marked for deletion, are skipped.
         */
        replaceCurrent() {
            if (this.replaceDisabled) return;
            const key = this.matchKeys[this.safeMatchIndex];
            if (key === undefined) return;

            if (this.isDeleted(key)) {
                this.nextMatch();
                return;
            }

            const query = this._debouncedQuery.toLowerCase().trim();
            const stored = this.storedValue(key);
            const base = String(this.editedValues[key] ?? stored);
            if (!base.toLowerCase().includes(query)) {
                // 🔴 Not in silence. The search reads a sentence in CLEAR, and the words it found may be
                // the words of a TERM, which the stored text does not hold (it holds a marker): there is
                // nothing here to replace. The row is left as it is, and counted — saying why — until the
                // edit window works on the clear text, where replacing inside a term is changing the term.
                if (!this.replaceLeftKeys.includes(key)) this.replaceLeftKeys = [...this.replaceLeftKeys, key];
                this.nextMatch();
                return;
            }

            const lower = base.toLowerCase();
            let result = '';
            let pos = 0;
            let idx = lower.indexOf(query);
            while (idx !== -1) {
                result += base.slice(pos, idx) + this.replaceValue;
                pos = idx + query.length;
                idx = lower.indexOf(query, pos);
            }
            result += base.slice(pos);

            this.stageEdit(key, result, stored);
            this.nextMatch();
        },

        // ── Placeholder gate ──────────────────────────────────────────────
        // A game's text carries technical placeholders — [!v*N], [!t*N], [!STR*N], [!nl] — that
        // the game substitutes at runtime: one dropped, duplicated or invented breaks the line
        // whoever wrote it. The rule is resources/js/rules/placeholders.js, the same one the
        // mod refuses on and the PHP door holds, judged by one file of cases.
        //
        // 🔴 Compared to the SOURCE KEY, never to the stored value. Until 2026-09-11 this asked
        // "did you change the placeholders relative to the previous translation", on [!v*N]
        // alone, and only warned — so a translation that had already lost a token kept passing,
        // and a dropped [!nl] never showed. The modal's Save is greyed while a problem stands and
        // says which one (decision of 2026-09-08: prevent while the edit is still open rather
        // than fail on the server after the work is gone). The group save is deliberately NOT a
        // second barrier: saveEditModal is the only door to stageEdit for the modal, so a broken
        // line never enters editedValues from here; a replace-all can still stage one, and a
        // file can ARRIVE with one — from a mod released before its editor refused, or edited by
        // hand. The server counts those and refuses nothing (2026-09-11); this is where they are
        // named: the row badge, the banner over the grid and the filter behind it.

        /**
         * What is wrong with a row AS IT WILL BE SAVED — the pending edit if one is held, the
         * stored value otherwise. Empty when nothing is: a deleted row goes whatever it holds, a
         * row this page does not hold (an arrival on the merge screen) has no value to judge.
         */
        placeholderProblemsOf(key) {
            if (this.isDeleted(key)) return [];
            const held = this.editIsHeld(key);
            if (!held && this.entryOnFile(key) === undefined) return [];
            const value = held ? this.editedText(key) : this.storedClear(key);
            if (typeof value !== 'string') return [];

            const known = placeholderVerdicts.get(key);
            if (known && known.value === value) return known.problems;
            const problems = editProblems(key, value);
            placeholderVerdicts.set(key, { value, problems });
            return problems;
        },

        /** The row breaks a placeholder of its source. Silent on one set aside: nothing goes. */
        hasPlaceholderWarning(key) {
            return this.placeholderProblemsOf(key).length > 0;
        },

        /**
         * The row's value ON FILE breaks a placeholder — whatever is being typed into it now.
         * Cached by value, like placeholderProblemsOf: the file's value moves only on a save,
         * and the verdict moves with it.
         */
        wasBrokenOnFile(key) {
            if (this.isDeleted(key)) return false;
            if (this.entryOnFile(key) === undefined) return false;
            const value = this.storedClear(key);
            if (typeof value !== 'string') return false;

            const known = storedVerdicts.get(key);
            if (known && known.value === value) return known.problems.length > 0;
            const problems = editProblems(key, value);
            storedVerdicts.set(key, { value, problems });
            return problems.length > 0;
        },

        /** Broken on file, whole in the pending edit: fixed, and not yet saved. */
        isRepairedUnsaved(key) {
            return this.editIsHeld(key) && this.wasBrokenOnFile(key) && !this.hasPlaceholderWarning(key);
        },

        /** The badge's tooltip: every problem of the row, one per line, in the page's words. */
        placeholderWarningTitle(key) {
            return this.placeholderProblemsOf(key).map((problem) => this.placeholderProblemText(problem)).join('\n');
        },

        /** Banner click: focus the grid on the rows it counts. */
        showBrokenPlaceholders() {
            this.filters.brokenOnly = true;
            this.persistUiState();
            this.scrollToTop();
        },

        /** What is wrong with the modal's text, live, as facts; empty when it may be saved. */
        get editModalProblems() {
            if (!this.editModal.open) return [];
            // A description or a note edited in the same box has no placeholder to keep.
            if (this.editModal.scope !== undefined && this.editModal.scope !== 'line') return [];
            // 🔴 A line is never saved empty, in any editor (decided by the user, 2026-11-22; the server refuses it too:
            // TranslationService::emptiesALine). Said before the click. A line that was already empty is not a change.
            if (this.editModalValue === '' && this.editModal.originalValue !== '') return [{ kind: 'empty' }];
            return editProblems(this.editModal.key, this.editModalValue);
        },

        /** The modal cannot be saved as it stands. Greys the button; saveEditModal refuses too. */
        get editModalBlocked() {
            return this.editModalProblems.length > 0;
        },

        /** The button's tooltip while it is greyed, in the page's language; empty otherwise. */
        editModalSaveTitle() {
            if (!this.editModalBlocked) return '';
            if (this.editModalProblems[0].kind === 'empty') return this.placeholderProblemText(this.editModalProblems[0]);
            return this.placeholderLabels.blocked ?? '';
        },

        /**
         * One problem, worded for the screen from the page's own labels (the English lines of
         * the rule are a model's, not a person's). Labels arrive from the page as
         * `placeholderLabels`; a missing label falls back to the rule's line rather than to
         * nothing, so a problem is never silent.
         */
        placeholderProblemText(problem) {
            const labels = this.placeholderLabels ?? {};
            const fill = (template, values) => Object.entries(values)
                .reduce((text, [name, value]) => text.split(':' + name).join(String(value)), template);
            switch (problem.kind) {
                case 'empty':
                    return labels.empty ?? 'A line cannot be saved empty. Write a translation, or delete the line.';
                case 'sequence':
                    return labels.sequence ? fill(labels.sequence, { sequence: problem.sequence })
                        : `the exact sequence "${problem.sequence}" is missing or altered`;
                case 'count':
                    return labels.count ? fill(labels.count, { token: problem.token, found: problem.found, expected: problem.expected })
                        : `token ${problem.token} appears ${problem.found} time(s) instead of ${problem.expected}`;
                default:
                    return labels.invented ? fill(labels.invented, { token: problem.token })
                        : `token ${problem.token} does not exist in the source`;
            }
        },

        /**
         * How good a line is, as one number.
         *
         * 🔴 **The scale belongs to the socle** — `common/Merge.PriorityOf`, read by the mod and by
         * the Manager. PHP holds it too (`TranslationService::priorityOf`), and a test compares
         * that copy with this file line by line, because a barème that decides who wins a merge
         * must not be able to drift between two products.
         *
         * ⚠ **It takes the VALUE, not just the tag.** An `H` with nothing in it is a captured line
         * waiting for a translation — the floor, not the top. Ranking on the letter alone had a
         * blank capture on the Main outrank every real translation a contributor offered.
         *
         * ⚠ **`S` sits WITH `H`, not below it.** A refusal is a person ruling that the line must
         * not be translated; that is a reading, exactly as writing one is. It used to rank with the
         * machine, which let a contribution overwrite a Main's refusal without anybody asked.
         *
         * ⚠ `M` is the mod's own interface, not a line of the game: it is off the ladder entirely
         * and out of every arbitration. See `isGameLine`.
         */
        priorityOf(entry) {
            const tag = this.getTag(entry);
            if (tag === 'H' && !this.getValue(entry)) return 0;

            return { 'H': 3, 'S': 3, 'V': 2, 'A': 1 }[tag] ?? 1;
        },

        /** Is this a line OF THE GAME — the only kind a merge arbitrates? */
        isGameLine(entry) {
            return this.getTag(entry) !== 'M';
        },

        // ── Value / tag accessors ({v, t} objects or legacy strings) ─────

        getValue(entry) {
            if (entry === null || entry === undefined) return '';
            if (typeof entry === 'object') return entry.v || '';
            return String(entry);
        },

        getTag(entry) {
            if (entry === null || entry === undefined) return 'A';
            if (typeof entry === 'object') return entry.t || 'A';
            return 'A';
        },

        /**
         * Ordering index "i": capture order assigned by the mod. Entries
         * without one (legacy files, older mod versions) sort LAST in
         * both directions — they carry no chronological information.
         */
        getOrderIndex(entry) {
            if (entry && typeof entry === 'object' && Number.isInteger(entry.i) && entry.i > 0) {
                return entry.i;
            }
            return Infinity;
        },

        /** Cell text for the index column ('' for entries without one). */
        /**
         * The capture index of a row, wherever it is to be found — target first, then the sources.
         *
         * 🔴 **A row only a source carries still has one**, and the column exists to say in what
         * order the game met these lines. Reading the target alone left every added line blank in a
         * column whose whole job is ordering.
         *
         * ⚠ Target first, deliberately: when both sides hold the line, what the receiving file
         * already records is the one that stays after the merge.
         */
        orderIndexFor(key) {
            const own = this.getOrderIndex(this.targetEntry(key));
            if (own !== Infinity) return own;

            for (const id of this.sourceIds()) {
                const idx = this.getOrderIndex(this.entryOf(key, id));
                if (idx !== Infinity) return idx;
            }

            return Infinity;
        },

        /**
         * What the index column prints — the number, or nothing at all.
         *
         * ⚠ It was written three times, and two of them disagreed on the empty case: one tested
         * `Infinity`, the other `undefined`, so a row with no index showed a blank cell on one
         * screen and the word "undefined" on the other the day the helper changed.
         */
        indexCellText(key) {
            const idx = this.orderIndexFor(key);
            return idx === Infinity || idx === undefined ? '' : String(idx);
        },

        displayIndex(entry) {
            const idx = this.getOrderIndex(entry);
            return idx === Infinity ? '' : String(idx);
        },

        /**
         * Sort value for the index column. Index-less entries must sort LAST
         * in BOTH directions (they carry no chronological information, and in
         * descending order — "newest first" — a block of legacy rows on top
         * would bury the very entries the sort is for), so their sentinel
         * flips with the direction.
         */
        indexSortValue(idx) {
            if (idx !== Infinity && idx !== undefined) return idx;
            return this.sortDirection === 'desc' ? -Infinity : Infinity;
        },

        /**
         * ⚠ Per VIEW, not per editor. Showing the capture order is a way of reading a grid, and the
         * four grids do not hold the same columns — one answer for all of them was one answer too
         * few. It outlives the sitting all the same: it decides nothing, it only shows.
         */
        _indexPrefKey() {
            return 'ugt_editor_show_index_' + config.view;
        },

        toggleIndexColumn() {
            this.showIndexColumn = !this.showIndexColumn;
            try {
                localStorage.setItem(this._indexPrefKey(), this.showIndexColumn ? '1' : '0');
            } catch (e) { /* non-essential */ }
        },

        isEdited(key) {
            return this.editedValues[key] !== undefined;
        },

        hasTagChange(key) {
            return key in this.tagChanges;
        },

        /**
         * Tag the save will PRODUCE for a row — previewed live in the tag
         * cell, before anything is saved: an explicit tag change wins, a
         * pending manual edit shows H (unless the stored tag is M/S, which
         * every save endpoint preserves), otherwise the stored tag.
         * Pages layer their own rules on top (e.g. merge selections
         * promoting A → V).
         */
        displayTag(key, storedTag) {
            if (this.tagChanges[key]) return this.tagChanges[key].newTag;
            if (this.editIsHeld(key)) return this.tagOfEdit(key, storedTag);
            return storedTag;
        },

        /**
         * The tag a pending edit is written with — the socle's one rule (`LineEditing.TagOfWords`, person-tag.js): the AI's
         * proposal kept as it came is V (seen and accepted), anything else a person wrote H, and M / S stay what they are.
         * Asked by the preview of the tag cell and by the save, so the two cannot disagree.
         */
        tagOfEdit(key, storedTag) {
            return tagOfWords(storedTag ?? null, this.editedValues[key], this.aiProposals[key] ?? null);
        },

        /**
         * The AI's answer for a line, staged like something typed (the same Save governs it) and remembered as the proposal:
         * saved as it came it is V, retouched it is the person's.
         */
        proposeEdit(key, value, originalValue) {
            this.aiProposals[key] = value;
            this.stageEdit(key, value, originalValue);
        },

        // ── The tag a row is leaving, and the one it is going to ─────────
        //
        // 🔴 **One question asked in three vocabularies.** Each editor had its own
        // `mainTagCellClass` / `localTagCellClass` / `entryTagCellClass` and its own
        // `displayMainTag` / `displayLocalTag`, all computing the same two facts from the same
        // core. Three copies of a rule is three chances for it to drift, and the tag cell is
        // where a merge is read: the screens must not be able to disagree about it.
        //
        // A page supplies at most two things — where its rows live (`entryOnFile`) and any
        // projection of its own on top of the core's (`tagAfterSave`). Everything below is
        // derived, once. The live editor overrides neither: the defaults ARE its behaviour.

        /** Page hook: the entry as it sits on file, or undefined when the page holds no such row. */
        entryOnFile(key) { return this.data[key]; },

        /**
         * The tag on file, or null when there is no row to have one.
         *
         * ⚠ null rather than a tag: a row the page does not hold has nothing to change FROM, and
         * `getTag(undefined)` answers 'A', which would mark an absent line as machine-translated.
         */
        tagOnFile(key) {
            const entry = this.entryOnFile(key);
            return entry === undefined ? null : this.getTag(entry);
        },

        /** Page hook: the tag the save will store. Default = the core's projection, nothing more. */
        tagAfterSave(key) {
            const stored = this.tagOnFile(key);
            return stored === null ? null : this.displayTag(key, stored);
        },

        tagWillChange(key) {
            const stored = this.tagOnFile(key);
            return stored !== null && stored !== this.tagAfterSave(key);
        },

        /**
         * A row the page does not hold yet, and that a save would ADD.
         *
         * 🔴 **Its tag is an arrival, not a state, and the difference is the whole point.** Printed
         * on its own, `H` reads as "this line is hand-written" — but the line is not there at all
         * yet; what is true is that it WILL BE one. The cell says so the way it already says it
         * everywhere else, with an arrow, simply with nothing on the left of it: there is nothing
         * to leave.
         *
         * ⚠ Kept apart from `tagWillChange` rather than folded into it. That one answers "does the
         * stored tag change", which needs a stored tag to be about; this answers "is there a tag
         * arriving where there was none". Two questions, and the transition markup reads them
         * separately — one draws a chip and an arrow, the other an arrow alone.
         */
        tagArrives(key) {
            return this.tagOnFile(key) === null && this.tagAfterSave(key) != null;
        },

        /**
         * An arriving row taken exactly as it was offered — nobody has reworded it here.
         *
         * 🔴 **Two things arrive on this screen and they are not the same work.** A line taken from
         * a contribution as it stands, and a line somebody wrote themselves over what was offered.
         * Read side by side in a column of new keys, telling them apart is what says how much of
         * this page is yours — and the chip is where the eye already is.
         *
         * ⚠ Deliberately NOT isCaptureRow, whose faded chip means something else entirely: "an H
         * with nothing in it", a line the mod captured and nobody translated. That one was doing
         * this job by accident, because it read the value on file and found none — which also had
         * it call a contributor's real translation empty. One signal, one meaning.
         */
        tagArrivesUntouched(key) {
            return this.tagArrives(key) && !this.editIsHeld(key);
        },

        tagCellClass(key) {
            // Both mean "this cell is not what it will be saved as", which is what the frame says.
            return this.tagWillChange(key) || this.tagArrives(key) ? 'tag-changed-cell' : '';
        },

        /** Page hook: this row's tag cannot be opened (a row on its way out). */
        tagCellDisabled(key) { return false; },

        /** Page hook: extra classes for the resulting chip, for a page with something more to say. */
        tagChipExtraClass(key) { return ''; },

        /** Whether a tag's filter checkbox is on (filters are named tagH/tagV/...). */
        tagVisible(tag) {
            return this.filters['tag' + tag] === true;
        },

        // ── Quality progress (shared bar over the whole file) ─────────────

        /**
         * Page hook: the PROJECTED tag of a row for the quality bar, or
         * null when the row is not part of the page's saved file.
         */
        rowQualityTag(key) { return null; },

        _computeTagCounts() {
            const counts = { H: 0, V: 0, A: 0, S: 0, C: 0, total: 0, broken: 0, review: 0, terms: 0 };
            const cites = {};
            const termKeys = [];
            for (const key of this.allKeys) {
                if (this.isDeleted(key)) continue;
                // The glossary: the rows that are terms, and how many texts cite each (one pass, with the rest)
                const written = this.writtenLine(key);
                const held = written === null ? null : written[0];
                if (held !== null && typeof held === 'object') {
                    if (held.term === true) {
                        counts.terms++;
                        termKeys.push(key);
                    }
                    if (Array.isArray(held.links)) for (const to of new Set(held.links.map((link) => link.to))) cites[to] = (cites[to] ?? 0) + 1;
                }
                // Not a band — a line is H and broken at once — but the same pass: the banner over
                // the grid states the projected count, the way the server's card states the saved one.
                if (this.hasPlaceholderWarning(key)) counts.broken++;
                if (this.rowNeedsReview(key)) counts.review++;
                const tag = this.rowQualityTag(key);
                // M is the mod's own interface, not the game's text. The server keeps no counter
                // for it and neither the mod's bar nor the site's shows it, so counting it here
                // would make this bar disagree with the same file's card.
                if (!tag || counts[tag] === undefined) continue;
                // Captured-only entries (H + empty value, the mod's "collect texts without
                // translating" mode) are work IDENTIFIED, not work done. They used to be dropped
                // from both numerator and denominator, which made a file of two translated lines
                // and eleven captures read "100%" on a bar that was full and green — while the
                // game page called the same file 15% translated. They now hold their own band,
                // the same way the mod's bar and the site's composition bar count them: hiding
                // the untranslated share flatters the result.
                if (tag === 'H') {
                    const value = this.editIsHeld(key) ? this.editedValues[key] : this.storedValue(key);
                    if (value === '' || value === null || value === undefined) {
                        counts.C++;
                        counts.total++;
                        continue;
                    }
                }
                counts[tag]++;
                counts.total++;
            }
            this._citeCounts = cites;
            this._syncCiteKeys(termKeys);
            return counts;
        },

        // ── What a source cites ────────────────────────────────────────────
        //
        // The terms a KEY (the game's text) cites are in colour and open their window, like the ones a
        // translation writes (conception §4.1). Which terms a source cites is the socle's rule (rules/cites.js,
        // the table of word edges, the first letter in either case): nothing of the site's own. Format 1:
        // nothing here runs, neither the table nor the index is loaded.
        citeVersion: 0,

        /** The keys of the terms changed (a term made or gone): the index is built again, lazily. */
        _syncCiteKeys(keys) {
            const signature = keys.length + '\u0000' + keys.join('\u0001');
            if (signature === citing.signature) return;
            citing.signature = signature;
            citing.keys = keys;
            citing.index = null;
            citing.cache.clear();
            this.citeVersion++;
        },

        /** The table of word edges, once it is loaded. */
        _citeGlue() { return citing.glue; },

        _askForGlue() {
            if (citing.glueAsked !== null) return citing.glueAsked;
            citing.glueAsked = window.UGT.loadWordGlue().then((glue) => {
                citing.glue = glue;
                this.citeVersion++;
            });
            return citing.glueAsked;
        },

        /**
         * Where the source `key` cites a term, `[{term, start, end}]` in reading order — or nothing while the
         * tables are on their way, in a file of the format 1, or when the file holds no term. The places are
         * remembered per source (and per refused term) until the set of keys changes.
         */
        citationsOf(key) {
            void this.citeVersion;
            const side = this.writtenSide();
            if (side === null || this.termFormat(side) < 2 || citing.keys.length === 0) return [];
            if (citing.glue === null || !this._termCasingReady) {
                this._askForGlue();
                this._askForTermCasing();
                return [];
            }

            const line = this._lineOf(key);
            const refused = (line?.unlinked ?? []).map((item) => (typeof item === 'string' ? item : item.to));
            const memo = key + '\u0000' + refused.join('\u0001');
            let places = citing.cache.get(memo);
            if (places === undefined) {
                if (citing.index === null) citing.index = buildIndex(citing.keys, this.termCasing);
                places = cites(citing.index, key, refused, citing.glue);
                citing.cache.set(memo, places);
            }
            return places;
        },

        /**
         * The passages of a KEY: the whole key when the row is a term, else the terms it cites — in the
         * alert shape (`absent`) when the row has a translation that does not write them (and does not refuse
         * them): « Star Coin » is cited here and the translation never says it. Never by the hue alone.
         */
        _keyPassages(key) {
            const side = this.writtenSide();
            if (side === null || this.termFormat(side) < 2) return [];
            if (this.rowIsTerm(key)) return [{ start: 0, length: key.length, to: key, side }];

            const places = this.citationsOf(key);
            if (places.length === 0) return [];

            const line = this._lineOf(key);
            const translated = line !== undefined && typeof line === 'object' && String(line.v ?? '') !== '';
            const linked = new Set(Array.isArray(line?.links) ? line.links.map((link) => link.to) : []);
            return places.map((place) => ({
                start: place.start, length: place.end - place.start, to: place.term, side,
                absent: translated && !linked.has(place.term),
            }));
        },

        /**
         * Under the field of the edit window: the terms the source cites and the translation does not write,
         * as « Star Coin = Pièce d'étoile, not used here » (conception §4.1). What the person unlinked is not one.
         */
        get lineEditNotUsed() {
            if (this.lineEdit === null) return [];
            const places = this.citationsOf(this.editModal.key);
            if (places.length === 0) return [];

            const used = new Set(this.lineEditView.passages.map((passage) => passage.term));
            const refused = new Set(this.lineEdit.state.unlinked ?? []);
            const template = this.termLabels.notUsed ?? '';
            const said = [];
            for (const place of places) {
                if (used.has(place.term) || refused.has(place.term) || said.some((item) => item.term === place.term)) continue;
                const word = String(this._lineOf(place.term)?.v ?? '');
                said.push({ term: place.term, text: template.split(':term').join(place.term).split(':word').join(word) });
            }
            return said;
        },

        /** Is this row a term of the file being written? */
        rowIsTerm(key) {
            const written = this.writtenLine(key);
            return written !== null && typeof written[0] === 'object' && written[0].term === true;
        },

        /** How many texts cite this term (the glossary's count, kept with the tag counts). */
        termCiteCount(key) {
            void this._fkVersion;
            return this._citeCounts[key] ?? 0;
        },

        /**
         * Captured-only row: tag H with an empty (projected) value — typing a
         * translation immediately un-captures it. Used to render the H badge
         * differently so these rows don't read as human-translated.
         */
        isCaptureRow(key) {
            if (this.rowQualityTag(key) !== 'H') return false;

            // 🔴 **A row the page does not hold is an arrival, not a capture.** storedValue reads
            // the file, and on such a row it answers undefined — which the test below counted as
            // empty. Every hand-written line a contribution ADDS was therefore greyed out, reading
            // "nothing has been written here" beside a real translation somebody had typed.
            //
            // ⚠ What this gives up: a contribution offering a genuine capture — an H with nothing
            // in it — shows a full-strength chip. Rare, and the wrong way round is the one that
            // mislabels ordinary work.
            if (this.entryOnFile(key) === undefined && !this.editIsHeld(key)) return false;

            const value = this.editIsHeld(key) ? this.editedValues[key] : this.storedValue(key);
            return value === '' || value === null || value === undefined;
        },

        get tagCounts() {
            this._fkVersion;
            return this._tagCounts;
        },

        /** Width (%) of one tag's segment in the quality bar. */
        tagPercent(tag) {
            const counts = this.tagCounts;
            if (counts.total === 0) return 0;
            return (counts[tag] / counts.total) * 100;
        },

        /**
         * Share of human + validated lines over everything the file has MET, captures included.
         * Same denominator as the game page and as the mod's card, so one file cannot answer
         * this question two ways depending on which screen asks it.
         */
        get qualityPercent() {
            const counts = this.tagCounts;
            if (counts.total === 0) return 0;
            return Math.round(((counts.H + counts.V) / counts.total) * 100);
        },

        // ── Filters / sort / persistence ─────────────────────────────────

        toggleFilter(name) {
            this.filters[name] = !this.filters[name];
            this.persistUiState();
        },

        toggleSort(column) {
            if (this.sortColumn === column) {
                this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
            } else {
                this.sortColumn = column;
                this.sortDirection = 'asc';
            }
            this.persistUiState();
        },

        getSortIcon(column) {
            if (this.sortColumn !== column) {
                return 'fa-sort text-gray-600';
            }
            return this.sortDirection === 'asc' ? 'fa-sort-up text-purple-400' : 'fa-sort-down text-purple-400';
        },

        /**
         * Where column widths are remembered — see the table on editorCore.
         *
         * ⚠ **In localStorage, unlike everything else here.** A width is not part of a sitting: it
         * is how this document reads on this screen, and losing it every time the page is reopened
         * means dragging the same edge back every time.
         */
        _widthsKey() {
            return widthsKey;
        },

        /**
         * Drop the storage of sittings nobody is coming back to.
         *
         * ⚠ **Comes WITH the per-sitting keys, not as an extra.** Each one writes under a name of
         * its own, so without this they pile up for the life of the tab — and a draft of a 2500-line
         * merge is hundreds of kilobytes. Nothing warns when they stop fitting: a full quota is
         * swallowed on purpose (a draft is a convenience, never worth breaking the screen for), so
         * the failure would be a draft that silently stops being saved.
         *
         * ⚠ **By age, not "everything but mine".** Going back in history returns to the entry that
         * held a sitting, and its id comes back with it — so the reader expects their work to still
         * be there. Two hours leaves that intact while bounding what a long tab accumulates.
         */
        _forgetStaleSittings() {
            const cutoff = Date.now() - 2 * 60 * 60 * 1000;

            try {
                for (const name of Object.keys(sessionStorage)) {
                    if (!name.startsWith('ugt_work_')) continue;
                    if (name === persistKey || name === pendingKey) continue;

                    let at = 0;
                    try { at = JSON.parse(sessionStorage.getItem(name))?.at ?? 0; } catch (e) { /* unreadable */ }
                    if (at > cutoff) continue;

                    sessionStorage.removeItem(name);
                }
            } catch (e) { /* storage blocked: nothing to clean, nothing to report */ }
        },

        persistUiState() {
            try {
                sessionStorage.setItem(persistKey, JSON.stringify({
                    at: Date.now(),
                    searchQuery: this.searchQuery,
                    searchScope: this.searchScope,
                    filters: this.filters,
                    sortColumn: this.sortColumn,
                    sortDirection: this.sortDirection,
                    replaceOpen: this.replaceOpen,
                    replaceValue: this.replaceValue,
                    pinMain: this.pinMain
                }));
                localStorage.setItem(this._widthsKey(), JSON.stringify({
                    // Which columns these widths were measured against — see _restoreColumnWidths
                    columns: this._columnOrder().join('|'),
                    columnWidths: this.columnWidths,
                    columnsSized: this.columnsSized,
                    gridWidth: this.gridWidth,
                }));
            } catch (e) { /* storage full/blocked: non-essential */ }
        },

        restoreUiState() {
            try {
                const raw = sessionStorage.getItem(persistKey);
                const state = raw ? JSON.parse(raw) : null;

                // 🔴 **Widths are restored even when there is NO sitting to restore**, and this
                // `if` used to be a `return`. That was harmless while both lived in sessionStorage
                // and were written together — no sitting meant no widths either. Once widths moved
                // to localStorage to outlive the sitting, the early exit killed them on every
                // opening: dragged, refreshed, gone.
                if (state) {
                    if (typeof state.searchQuery === 'string') this.searchQuery = state.searchQuery;
                    if (['both', 'keys', 'values'].includes(state.searchScope)) this.searchScope = state.searchScope;
                    if (state.filters && typeof state.filters === 'object') {
                        for (const name of Object.keys(this.filters)) {
                            if (typeof state.filters[name] === 'boolean') {
                                this.filters[name] = state.filters[name];
                            }
                        }
                    }
                    if (typeof state.sortColumn === 'string') this.sortColumn = state.sortColumn;
                    if (['asc', 'desc'].includes(state.sortDirection)) this.sortDirection = state.sortDirection;
                    if (typeof state.replaceOpen === 'boolean') this.replaceOpen = state.replaceOpen;
                    if (typeof state.replaceValue === 'string') this.replaceValue = state.replaceValue;
                    if (typeof state.pinMain === 'boolean') this.pinMain = state.pinMain;
                }
            } catch (e) { /* corrupted state: keep defaults */ }

            // 🔴 **When the CONTENT is there, not a frame after init.** Two conditions have to hold
            // for a remembered layout to be judged: the box must have a width, and the columns must
            // be the ones it was measured on. A frame after init only satisfies the first — the
            // fetch has not returned, a merge view has no contribution columns yet, so the stored
            // layout never matched the current one and was dropped on every opening. Dragged,
            // refreshed, gone.
            //
            // ⚠ `loaded` is each page's own "the file is here" flag, and all three set it. Watching
            // it rather than calling from three places is what keeps the rule in one.
            // ⚠ `$nextTick` and THEN a frame: the flag turning true is what makes Alpine render the
            // columns, so a bare `requestAnimationFrame` still runs against the old header — the
            // same "too early" as before, one step further along. nextTick waits for the render,
            // the frame waits for the layout that gives the box its width.
            this.$watch('loaded', (ready) => {
                if (!ready) return;
                this.$nextTick(() => requestAnimationFrame(() => this._restoreColumnWidths()));
                // Establishes the mark to compare against later — see checkFreshness.
                this.checkFreshness();
            });
        },

        /**
         * Widths come back only if they still make sense HERE.
         *
         * A single column wider than the box on its own is not a preference anyone expressed: it
         * is a measurement taken on another document, or a drag that went too far. Restoring it
         * hides every column that follows and takes the grab edges off-screen with them, which
         * leaves the reader with no way back — the state that made a translation column simply
         * disappear. When in doubt the automatic layout is a perfectly good answer; a remembered
         * width is a convenience, never something worth breaking the screen for.
         */
        _restoreColumnWidths() {
            try {
                const raw = localStorage.getItem(this._widthsKey());
                if (!raw) return;
                const state = JSON.parse(raw);
                const box = (this.$refs.gridBox && this.$refs.gridBox.clientWidth) || 0;
                // No measurable box, no judgement: leaving the automatic layout in place is
                // always safe, restoring a width that cannot be checked is not.
                if (box === 0) return;

                // Widths belong to a COLUMN LAYOUT, not just to a document. Hiding every branch on
                // the merge view leaves a plain key/value grid, and replaying the widths measured
                // when three branches were shown made it overflow with nothing to scroll to —
                // the key alone kept a width that only made sense beside its neighbours. A
                // different set of columns is a different question, so the answer is dropped and
                // the automatic layout, which fills the box exactly, takes over.
                const columns = this._columnOrder().join('|');
                if (state.columns && state.columns !== columns) {
                    return;
                }

                const widths = {};
                if (state.columnWidths && typeof state.columnWidths === 'object') {
                    for (const [col, width] of Object.entries(state.columnWidths)) {
                        // Numbers only: a corrupted or hand-edited entry would otherwise reach
                        // the style attribute as "60undefinedpx" and collapse the column
                        if (typeof width !== 'number' || width <= 0) return;
                        if (box > 0 && width > box) return;
                        widths[col] = width;
                    }
                }

                Object.assign(this.columnWidths, widths);
                if (typeof state.columnsSized === 'boolean') this.columnsSized = state.columnsSized;
                if (typeof state.gridWidth === 'number' && state.gridWidth > 0) this.gridWidth = state.gridWidth;

                // 🔴 **Restoring is two acts, and only the first was done.** The numbers go back
                // into the map, and the map is written as a stylesheet — it is not bound in the
                // markup, so nothing happens until somebody says so. Left out, the widths came back
                // correctly and the columns still showed the browser's own layout: right in the
                // state, wrong on screen, which is the hardest kind to see.
                //
                // ⚠ And the pin measures its offsets FROM these widths, so it has to be told too
                // (onColumnsResized) — otherwise the frozen block stays at the old offset and
                // overlaps its neighbour.
                this.applyColumnWidths();
                this.onColumnsResized();
            } catch (e) { /* corrupted state: automatic layout */ }
        },

        // ── Edit modal ────────────────────────────────────────────────────

        /**
         * Open the edit box on a value.
         *
         * ⚠ <b>scope</b> says what is being edited, and it is not decoration. A merge screen holds
         * more than translated lines: the description a contribution proposes is edited with the
         * same gesture and the same box, but it must NOT land in the lines' edit map — that map
         * becomes a line selection on save, so a description staged there would be published as a
         * translated line named "notes". Anything other than 'line' is handed to the page.
         */
        editCell(key, currentValue, scope = 'line') {
            if (!this._enter(scope === 'line' ? 'line' : 'scope', key)) return;
            if (scope === 'line') this.focusRow(key);
            this.lineEdit = null;
            this.lineEditQuestion = null;
            this.lineEditProblem = '';
            this.termPicker = { open: false, query: '' };
            this.editModalValue = scope === 'line'
                ? (this.editedValues[key] ?? currentValue)
                : currentValue;
            this.editModal = {
                open: true,
                key: key,
                originalValue: currentValue,
                scope: scope
            };

            // A sentence of a file of the format 2 is edited IN CLEAR, with its terms (line-edit.js). The
            // case table must be here first: a link that asks for a case reads otherwise, and the first
            // reading would differ from the file's own. A file of the format 1 never gets here.
            if (scope === 'line') this.openLineEdit(key);

            this.$nextTick(() => {
                const textarea = document.getElementById('editModalTextarea');
                if (textarea) {
                    // The caret at the end of the text, and the START of the field in view: the source is read from its
                    // top, and focusing would scroll the panel down to the caret of a long text
                    textarea.focus({ preventScroll: true });
                    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
                }
            });
        },

        saveEditModal() {
            // The same refusal as the greyed button: Ctrl+Enter must not be a way around it.
            if (this.editModalBlocked) return;
            const { key, originalValue, scope } = this.editModal;
            if (this.lineEdit !== null && (scope === 'line' || scope === undefined)) {
                this.saveLineEdit();
                return;
            }
            if (scope === 'line' || scope === undefined) {
                this.stageEdit(key, this.editModalValue, originalValue);
            } else {
                this.stageScopedEdit(scope, key, this.editModalValue, originalValue);
            }
            this.closeEditModal();
        },

        /** Page hook: the same box was used on something that is not a translated line. */
        stageScopedEdit(scope, key, value, originalValue) {},

        /**
         * Stage an edit (shared by the modal and replace). Setting the
         * value back to the stored original removes the pending edit.
         */
        stageEdit(key, value, originalValue) {
            this._stackWritten(key);
            // Plain text written over the stored one: the fields it was edited with no longer describe it
            delete this.editedFields[key];
            this._rebuildTermOverlay();

            if (value !== originalValue) {
                this.editedValues[key] = value;
                // Editing a key cancels a pending deletion of it
                delete this.deletions[key];
                // ...and a tag somebody had set by hand: rewriting the line states a new answer,
                // whose tag is H. See forgetTagSetByHand.
                this.forgetTagSetByHand(key);
                this.onEditStaged(key);
            } else {
                delete this.editedValues[key];
                this.onEditUnstaged(key);
            }
            this.persistPendingState();
        },

        // ── Editing a sentence with its terms (rules/line-edit.js) ─────────────────────────────────
        //
        // The field stays a bare <textarea>, holding the sentence IN CLEAR. Every change of it is told to the
        // rule (`type`), and the preview beside it is drawn from the state the rule returns: the terms in
        // colour, the ones waiting for an answer, the ones lost and why. Saving asks the questions the rule
        // has (All texts / Only this text), then hands the LINES to stage: the sentence with its fields, and
        // each term that gained a written form — which travel in the same request as everything else.

        /** The open conversation, or null: a file of the format 1, a scope other than a line, or nothing open. */
        lineEdit: null,
        /** The question saving asks (`{entry, text, passages}`), or null. */
        lineEditQuestion: null,
        /** Why the text cannot be saved as it stands (a code), or ''. */
        lineEditProblem: '',
        /** The selection of the field, kept for `Link to term` (the field is a bare textarea). */
        lineEditSelection: { start: 0, end: 0 },
        /** The code of the refusal the file would make of the sentence (rules/line-writes.js), when `lineEditProblem` is `refused`. */
        lineEditRefusal: '',
        /** The list of terms `Link to term` offers. */
        termPicker: { open: false, query: '' },

        /** Page hook: the side whose file this screen writes — what a pending term edit applies to. */
        writtenSide() { return null; },

        /** The lines of the written file, as an object — what a term is looked up in and chosen from. */
        _writtenFile() {
            const side = this.writtenSide();
            return side === null ? null : this.termFile(side);
        },

        _lineEditEntryOf() {
            const side = this.writtenSide();
            const dictionary = side === null ? null : this._dictionaryOf(side);
            return (key) => {
                const line = dictionary ? dictionary(key) : undefined;
                return typeof line === 'string' ? { v: line } : (line ?? undefined);
            };
        },

        openLineEdit(key) {
            const written = this.writtenLine(key);
            if (written === null) return;
            const [entry, side] = written;
            if (this.termFormat(side) < 2) return; // the format 1: the window does what it always did

            const open = () => {
                // The window may have closed, or moved to another line, while the table arrived
                if (!this.editModal.open || this.editModal.key !== key || this.editModal.scope !== 'line') return;

                const entryOf = this._lineEditEntryOf();
                const pending = this.editedFields[key] === undefined ? null
                    : { ...(typeof entry === 'string' ? { v: entry } : entry), ...this.editedFields[key], v: this.editedValues[key] };
                const edit = lineEditing.openEdit({
                    key, line: typeof entry === 'string' ? { v: entry } : entry, current: pending,
                    fileFormat: 2, entryOf, casing: this.termCasing,
                });
                if (edit === null) return;

                this.lineEdit = edit;
                this.editModalValue = lineEditing.textOf(edit);
            };

            if (this._termCasingReady) open();
            else this._askForTermCasing().then(open);
        },

        /** The field changed: told to the rule, which says what the passages became. */
        onModalText(text) {
            if (this.lineEdit === null) return;
            this.lineEdit = lineEditing.type(this.lineEdit, text);
            this.lineEditQuestion = null;
            this.lineEditProblem = '';
        },

        /** What the preview draws: the passages and what they wait for, the lost ones with their reason. */
        get lineEditView() {
            return this.lineEdit === null ? null : lineEditing.preview(this.lineEdit, this._lineEditEntryOf(), this.termCasing);
        },

        /** The preview as HTML: the same spans as a cell, plus the ones waiting for an answer. */
        get lineEditHtml() {
            const shown = this.lineEditView;
            return shown === null ? '' : this._render(shown.text, false, shown.passages.map((p) => ({
                start: p.start, length: p.length, to: p.term, side: this.writtenSide(),
                needsReview: p.needsReview, pending: p.pending,
            })));
        },

        /** `Link to term` is offered only on a selection: a control that cannot act is not drawn. */
        get lineEditHasSelection() {
            return this.lineEdit !== null && this.lineEditSelection.end > this.lineEditSelection.start;
        },

        noteLineEditSelection(event) {
            const field = event.target;
            this.lineEditSelection = { start: field.selectionStart ?? 0, end: field.selectionEnd ?? 0 };
        },

        /** The terms of the written file matching what was typed in the picker. */
        get termPickerResults() {
            // The picker opens inside the edit window, which waits for the tables: before them there is nothing to list
            if (this.termFolding === null) return { items: [], total: 0 };
            return lineEditing.termChoices(this._writtenFile(), this.termPicker.query, this.termFolding);
        },

        openTermPicker() {
            this.termPicker = { open: true, query: '' };
        },

        closeTermPicker() {
            this.termPicker = { open: false, query: '' };
        },

        /** `Link to term`: the selection of the field becomes a passage of the chosen term. */
        pickTerm(termKey) {
            this.closeTermPicker();
            this._linkSelectionTo(termKey);
        },

        /** The selection of the sentence becomes a passage of this term. */
        _linkSelectionTo(termKey) {
            const { start, end } = this.lineEditSelection;
            const { edit, problem } = lineEditing.linkSelection(
                this.lineEdit, start, end - start, termKey, null, this._lineEditEntryOf(), this.termCasing);
            this.lineEditProblem = problem ?? '';
            this.lineEdit = edit;
            this.lineEditSelection = { start: 0, end: 0 };
            this.editModalValue = lineEditing.textOf(edit);
        },

        /** A pending row the person can open to read it again: the badge « Needs review » is a way in. */
        openToRead(key) {
            if (!this.canEdit(key)) return;
            this.editCell(key, this.storedValue(key));
        },

        unlinkLineEditPassage(index) {
            const { edit, problem } = lineEditing.unlinkPassage(this.lineEdit, index, this._lineEditEntryOf(), this.termCasing);
            this.lineEdit = edit;
            this.lineEditProblem = problem ?? '';
        },

        markLineEditRead() {
            const { edit, problem } = lineEditing.markRead(this.lineEdit, this._lineEditEntryOf(), this.termCasing);
            this.lineEdit = edit;
            this.lineEditProblem = problem ?? '';
        },

        /** Is there a passage to read again in the conversation? — the only time `Mark as read` is drawn. */
        /** The question saving asks, one translated sentence: the words and the term escaped, in bold. */
        get lineEditQuestionHtml() {
            const asked = this.lineEditQuestion;
            const template = this.termLabels.question ?? '';
            if (asked === null || template === '') return '';
            return template.split(/(:words|:term)/).map((piece) => {
                if (piece === ':words') return `<strong class="text-cyan-300">${this.escapeHtml(asked.text)}</strong>`;
                if (piece === ':term') return `<strong class="text-cyan-300">${this.escapeHtml(asked.entry)}</strong>`;
                return this.escapeHtml(piece);
            }).join('');
        },

        get lineEditHasReview() {
            const shown = this.lineEditView;
            return shown !== null && shown.passages.some((p) => p.needsReview && !p.pending);
        },

        answerLineEdit(choice) {
            this.lineEdit = lineEditing.answer(this.lineEdit, choice, this._lineEditEntryOf(), this.termCasing);
            this.lineEditQuestion = null;
            this.saveLineEdit();
        },

        /** Save: ask what is left to ask, then stage the lines (or say why not). */
        saveLineEdit() {
            const key = this.editModal.key;
            const entryOf = this._lineEditEntryOf();
            const result = lineEditing.finish(this.lineEdit, entryOf, this.termCasing, this._hasList());

            if (result.kind === 'question') {
                this.lineEdit = result.edit;
                this.lineEditQuestion = result.question;
                return;
            }
            if (result.kind === 'problem') {
                this.lineEditProblem = result.code;
                return;
            }
            if (result.kind === 'refused') {
                // The file would refuse these lines: said now, never by the server after the work
                this.lineEditProblem = 'refused';
                this.lineEditRefusal = result.code;
                return;
            }
            if (result.kind === 'nothing') {
                // Back to what the file holds: a pending edit of this row, if there was one, is withdrawn
                delete this.editedValues[key];
                delete this.editedFields[key];
                this.onEditUnstaged(key);
                this.persistPendingState();
                this.closeEditModal();
                return;
            }

            this.stageLineEdit(result.lines);
            this.closeEditModal();
        },

        /** A sentence staged with its fields as their WHOLE set: what the edit window and the term window both write. */
        _stageSentence(sentence) {
            this._stackWritten(sentence.key);
            this.editedValues[sentence.key] = sentence.value;
            this.editedFields[sentence.key] = sentence.fields;
            delete this.deletions[sentence.key];
            this.forgetTagSetByHand(sentence.key);
            this.onEditStaged(sentence.key);
        },

        /** The sentence (edited, with its fields) and each term that gained a form (tag and words untouched). */
        stageLineEdit(lines) {
            const [sentence, ...terms] = lines;

            this._stageSentence(sentence);

            for (const term of terms) {
                this._stackWritten(term.key);
                // The term keeps its words and its tag; a tag the person set by hand stays hers
                const held = this.tagChanges[term.key];
                this.tagChanges[term.key] = {
                    newTag: held?.newTag ?? term.tag, originalTag: held?.originalTag ?? term.tag, value: held?.value ?? term.value,
                };
                this.editedFields[term.key] = term.fields;
                delete this.deletions[term.key];
            }
            this._rebuildTermOverlay();
            this.persistPendingState();
        },

        /**
         * The pending edit of a row as a LINE (its words and fields as the person left them), or null when
         * the row was not edited with links in it.
         */
        editedLineOf(key) {
            const fields = this.editedFields[key];
            if (fields === undefined || this.editedValues[key] === undefined) return null;

            const written = this.writtenLine(key);
            const stored = written === null ? {} : (typeof written[0] === 'string' ? { v: written[0] } : written[0]);
            return { ...stored, ...fields, v: this.editedValues[key] };
        },

        /** What a pending edit shows, in clear (a plain pending text is itself). */
        editedText(key) {
            const line = this.editedLineOf(key);
            if (line === null) return this.editedValues[key];

            return this.pendingView(line)?.text ?? line.v;
        },

        /** A pending edit as the HTML of a cell, its terms in colour. */
        editedHtml(key) {
            const line = this.editedLineOf(key);
            const view = line === null ? null : this.pendingView(line);

            return view ? this._render(view.text, this.searchScope !== 'keys', view.passages)
                : this.highlightValue(this.editedValues[key]);
        },

        /** The reading of a pending line, against the written file with its pending term edits laid over it. */
        pendingView(line) {
            const side = this.writtenSide();
            if (side === null || this.termFormat(side) < 2) return null;

            const dictionary = this._dictionaryOf(side);
            const read = readLine(line, (term) => {
                const found = dictionary ? dictionary(term) : undefined;
                return typeof found === 'string' ? { v: found } : (found ?? undefined);
            }, { fileFormat: 2, casing: this.termCasing });

            return { ...read, passages: read.passages.map((passage) => ({ ...passage, side })) };
        },

        /** Page hooks: an edit was staged / reverted to the original value. */
        onEditStaged(key) {},
        onEditUnstaged(key) {},

        closeEditModal() {
            this._clearEdit();
            this._leave('edit');
        },

        /** The place of the edit window, emptied. */
        _clearEdit() {
            this.editModal = { open: false, key: '', originalValue: '', scope: 'line' };
            this.editModalValue = '';
            this.lineEdit = null;
            this.lineEditQuestion = null;
            this.lineEditProblem = '';
            this.termPicker = { open: false, query: '' };
            this.termKeySelection = '';
            this._hideSelectionTool();
        },

        // ── Tag dropdown (branches/sessions can only set Skip) ───────────

        /**
         * Open the tag menu under the cell that was clicked.
         *
         * 🔴 **The menu is `position: fixed`, so its coordinates are the viewport's — and the page
         * scroll must NOT be added to them.** It was, from the day the feature was written: the
         * menu drifted down by exactly how far the page had been scrolled, which on a long grid
         * put it below the screen entirely. Nothing looked broken; the menu simply did not appear.
         *
         * ⚠ `currentTarget`, not `target`: the button holds several elements (the tag on file, an
         * arrow, the resulting tag), so `target` is whichever one the pointer happened to be over
         * and the menu hung off a five-pixel arrow.
         */
        openTagDropdown(event, key, currentTag, value) {
            event.stopPropagation();

            const anchor = (event.currentTarget || event.target).getBoundingClientRect();
            this.tagDropdown = {
                open: true,
                key: key,
                currentTag: this.hasTagChange(key) ? this.tagChanges[key].newTag : currentTag,
                originalTag: currentTag,
                value: value,
                x: anchor.left,
                y: anchor.bottom + 4
            };

            // A menu anchored to a cell has nothing to say once that cell has moved. Capture, so a
            // scroll inside the grid counts as much as one on the page.
            this._closeTagOnScroll = () => this.closeTagDropdown();
            window.addEventListener('scroll', this._closeTagOnScroll, { capture: true, once: true });

            this.$nextTick(() => this._keepTagDropdownOnScreen(anchor));
        },

        /**
         * Bring the menu back inside the window once its real size is known.
         *
         * ⚠ Measured rather than estimated: it is as tall as the number of tags a screen offers,
         * plus a "cancel" entry that only exists on rows already changed. A row near the bottom
         * opens it upwards instead.
         */
        _keepTagDropdownOnScreen(anchor) {
            const menu = this.$refs.tagMenu;
            if (!menu || !this.tagDropdown.open) return;

            const box = menu.getBoundingClientRect();
            const margin = 8;
            let { x, y } = this.tagDropdown;

            if (x + box.width > window.innerWidth - margin) {
                x = Math.max(margin, window.innerWidth - box.width - margin);
            }

            if (y + box.height > window.innerHeight - margin) {
                const above = anchor.top - box.height - 4;
                y = above >= margin
                    ? above
                    : Math.max(margin, window.innerHeight - box.height - margin);
            }

            this.tagDropdown = Object.assign({}, this.tagDropdown, { x: x, y: y });
        },

        closeTagDropdown() {
            if (this._closeTagOnScroll) {
                window.removeEventListener('scroll', this._closeTagOnScroll, { capture: true });
                this._closeTagOnScroll = null;
            }
            this.tagDropdown = { open: false, key: '', currentTag: '', originalTag: '', value: '', x: 0, y: 0 };
        },

        /**
         * Explicit tag change: S (skip) everywhere, A (invalidate — send back
         * to AI) where the page offers it. Setting the original tag back
         * removes the pending change.
         *
         * 🔴 **Setting a tag IS answering the row**, not opening a second track beside the answer.
         * A row held by the screen's own proposal (dashed) becomes claimed, exactly as if its
         * column had been clicked — otherwise the screen writes `V` and says in the same breath that
         * nobody validated it, and the column stays clickable on top of a decision already made.
         *
         * ⚠ Same rule for every tag, `S` included. `S` is not "this line leaves the game": our own
         * ladder ranks it with `H`, above `V` (common/Merge.cs), and the review coverage counts it
         * with the human lines. Making it the one tag that clears the answer would drop the value
         * that was picked, in silence, and give one gesture two behaviours.
         */
        setTag(newTag) {
            const { key, originalTag, value } = this.tagDropdown;
            if (newTag === originalTag) {
                delete this.tagChanges[key];
            } else {
                this.tagChanges[key] = { newTag: newTag, originalTag: originalTag, value: value };
                this.onTagSet(key, newTag);
            }
            this.persistPendingState();
            this.closeTagDropdown();
        },

        /**
         * Page hook: a tag was set by hand, so the row's answer is claimed.
         *
         * ⚠ Not called when the original tag is set back — there is nothing to claim, and the row
         * has no memory of what its answer was before the first tag gesture. It keeps whatever it
         * holds; only the tag returns to the screen's own projection.
         */
        onTagSet(key, newTag) {},

        cancelTagChange(key) {
            delete this.tagChanges[key];
            this.persistPendingState();
        },

        cancelAndCloseTagDropdown(key) {
            this.cancelTagChange(key);
            this.closeTagDropdown();
        }
    };

    // The lines of the term window (see editor-term-lines.js). Not a spread: it has getters, which a spread
    // would evaluate now, before there is a term window to ask — the descriptors keep them getters.
    Object.defineProperties(core, Object.getOwnPropertyDescriptors(editorTermLines()));
    // The workspace: the levels opened from one another and the way back (see editor-workspace.js)
    return Object.defineProperties(core, Object.getOwnPropertyDescriptors(editorWorkspace()));
}

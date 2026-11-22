/**
 * The lines of the term window, drawn and driven (conception §4.2, §4.3): ONE window to see, change and make a
 * term, and every line whose source cites the term in it, in a state, with the gesture that settles it.
 *
 * The rules are `rules/term-lines.js` (what a line is, what Apply writes) over `rules/term-finder.js` (where
 * the term is written, over the socle's operation): nothing here decides anything, it draws what they answer
 * and hands them the person's gestures. The window of the three edit screens is ONE component
 * (views/components/editor/workspace.blade.php), this is its half of the core.
 *
 * The controller is immutable and big (a row per line): it lives in this closure, never in the reactive state,
 * and `termLinesVersion` is what the page watches.
 */
import * as termLines from '../rules/term-lines.js';
import * as termEditing from '../rules/term-edit.js';
import { makeFinder } from '../rules/term-finder.js';
import { buildIndex, cites } from '../rules/cites.js';
import { ALL_TEXTS, ONLY_THIS_TEXT } from '../rules/link-editing.js';

/** A section shows this many lines, and this many more at each « Show more » (a file of a hundred thousand lines is never drawn). */
export const WINDOW = 200;

const SECTION_LABELS = {
    linked: 'lineLinked', found: 'lineFound', several: 'lineSeveral', notfound: 'lineNotFound', empty: 'lineEmpty', refused: 'lineRefused',
};

export function editorTermLines() {
    const held = { ctrl: null, question: null, sections: null, sectionsKey: '', writes: null, writesVersion: -1 };

    const fill = (template, count) => String(template ?? '').split(':count').join(String(count));

    return {
        termLinesVersion: 0,
        termLinesOn: false,
        termLinesShown: {},
        termLinesQuestion: null,
        termLinesProblem: { key: '', code: '' },
        termLinesNotice: false,
        termLinesApplyProblem: '',

        // ── Opening ────────────────────────────────────────────────────

        /**
         * The lines of the window that just opened (its term state is in `termEdit`). The tables the finder
         * needs are asked for first; the lines appear when they are there. A file of the format 1 has none.
         */
        _termLinesOpen() {
            held.ctrl = null;
            held.question = null;
            held.sections = null;
            this.termLinesOn = false;
            this.termLinesShown = {};
            this.termLinesQuestion = null;
            this.termLinesProblem = { key: '', code: '' };
            this.termLinesNotice = false;
            this.termLinesApplyProblem = '';

            const side = this.writtenSide();
            const state = this.termEdit;
            if (state === null || side === null || this.termFormat(side) < 2) return;

            if (this._citeGlue() === null || !this._termCasingReady) {
                const key = state.key;
                Promise.all([this._askForGlue(), this._askForTermCasing()]).then(() => {
                    if (this.termWindow.open && this.termEdit !== null && this.termEdit.key === key && held.ctrl === null) this._termLinesOpen();
                });
                return;
            }

            const file = this._writtenFile();
            const key = state.key.trim();
            const stored = file !== null && Object.prototype.hasOwnProperty.call(file, key) ? file[key] : null;
            const original = stored === null ? {} : (typeof stored === 'string' ? { v: stored } : stored);

            const finder = makeFinder({
                casing: this.termCasing, glue: this._citeGlue(),
                othersCitedBy: (rowKey, termKey) => this._termsCitedBy(rowKey, termKey),
            });

            held.ctrl = termLines.open({
                term: state, original, rows: this._termLinesRows(key), fileFormat: 2, casing: this.termCasing,
                entryOf: this._lineEditEntryOf(), findPlaces: finder, hasList: this._hasList(),
            });
            this.termLinesOn = held.ctrl !== null;
            this.termLinesVersion++;
        },

        /** The key field was left (a new term): the lines are those of the NEW key. */
        reloadTermLines() {
            if (this.termEdit === null) return;
            this._termLinesOpen();
        },

        /** The terms, other than this one, a SOURCE cites: what the finder gives the longer words to. */
        _termsCitedBy(rowKey, termKey) {
            const seen = new Set();
            const others = [];
            for (const place of this.citationsOf(rowKey)) {
                if (place.term === termKey || seen.has(place.term)) continue;
                seen.add(place.term);
                const line = this._lineOf(place.term);
                if (line !== undefined) others.push({ key: place.term, v: line.v, forms: line.forms });
            }
            return others;
        },

        /**
         * The lines the window works on, in the file's order: the ones whose source cites the term (how many
         * times), and the ones already linked to it. The term's own line, the other terms and the sentence the
         * edit window holds open (its own conversation is the live one) are not among them.
         */
        _termLinesRows(termKey) {
            const file = this._writtenFile();
            if (file === null || file === undefined || termKey === '') return [];

            const index = buildIndex([termKey], this.termCasing);
            const glue = this._citeGlue();
            const holding = this.lineEdit !== null && this.editModal.open ? this.editModal.key : null;
            const rows = [];

            for (const rowKey of this.allKeys) {
                if (rowKey === termKey || rowKey === holding) continue;
                const raw = file[rowKey];
                if (raw === undefined || raw === null || Array.isArray(raw)) continue;
                const line = typeof raw === 'string' ? { v: raw } : raw;
                if (line.term === true) continue;

                const linked = Array.isArray(line.links) ? line.links.filter((link) => link.to === termKey).length : 0;
                const cited = Math.max(cites(index, rowKey, null, glue).length, linked);
                if (cited === 0) continue;

                rows.push({ key: rowKey, line, current: this._pendingOf(rowKey, line), cited });
            }
            return rows;
        },

        /** The line as it waits to be saved (its pending words and fields laid over the stored one), or null when nothing waits. */
        _pendingOf(key, line) {
            const waiting = this.editedFields[key] !== undefined || this.editedValues[key] !== undefined;
            return waiting ? { ...line, ...(this.editedFields[key] ?? {}), v: this.editedValues[key] ?? line.v } : null;
        },

        /** The word or a form of the term changed in the window: the lines are read again against it. */
        _termLinesSync() {
            if (held.ctrl === null || this.termEdit === null) return;
            held.ctrl = termLines.withTerm(held.ctrl, this.termEdit);
            held.question = null;
            this.termLinesQuestion = null;
            this._termLinesChanged();
        },

        _termLinesChanged() {
            held.sections = null;
            this.termLinesVersion++;
        },

        _termLinesShut() {
            held.ctrl = null;
            held.question = null;
            held.sections = null;
            this.termLinesOn = false;
            this.termLinesQuestion = null;
            this.termLinesNotice = false;
        },

        // ── What is drawn ──────────────────────────────────────────────

        /** The N of `Apply (N)`: the lines written, the term's own included. */
        get termApplyCount() {
            if (held.ctrl === null) return this.termEdit === null ? 0 : termEditing.count(this.termEdit);
            void this.termLinesVersion;
            if (held.writesVersion !== this.termLinesVersion) {
                held.writes = termLines.writes(held.ctrl);
                held.writesVersion = this.termLinesVersion;
            }
            return held.writes.n;
        },

        /** Gestures waiting in the list: closing says so rather than losing them. */
        get termLinesGestures() {
            void this.termLinesVersion;
            return held.ctrl === null ? 0 : termLines.gestures(held.ctrl);
        },

        get termLinesNoticeText() {
            return this.termLinesNotice ? fill(this.termLabels.gesturesWaiting, this.termLinesGestures) : '';
        },

        /** How many lines of the file the term concerns. */
        get termLinesTotal() {
            void this.termLinesVersion;
            return held.ctrl === null ? 0 : held.ctrl.order.length;
        },

        /** « Texts that now match: N », said before the person answers. */
        termMatchText(question) {
            return fill(this.termLabels.textsNowMatch, question.matches);
        },

        /** The sections, each with its first lines (a window of WINDOW, more on request). */
        get termLinesSections() {
            void this.termLinesVersion;
            if (held.ctrl === null) return [];

            const shown = this.termLinesShown;
            const signature = this.termLinesVersion + '|' + Object.entries(shown).map(([id, n]) => id + n).join(',')
                + '|' + this.termLinesProblem.key + this.termLinesProblem.code
                + '|' + (this.termLinesQuestion === null ? '' : this.termLinesQuestion.key + this.termLinesQuestion.matches);
            if (held.sections !== null && held.sectionsKey === signature) return held.sections;

            held.sectionsKey = signature;
            held.sections = termLines.sections(held.ctrl).map((section) => {
                const limit = shown[section.id] ?? WINDOW;
                const title = section.state === 'found' ? (section.writing ?? '') : (this.termLabels[SECTION_LABELS[section.state]] ?? section.state);
                const checkable = section.state === 'found' || section.state === 'several';
                return {
                    id: section.id,
                    state: section.state,
                    title,
                    total: section.total,
                    checkable,
                    all: checkable && section.checked === section.total,
                    some: checkable && section.checked > 0 && section.checked < section.total,
                    more: section.total > limit,
                    rows: section.keys.slice(0, limit).map((key) => this._termLineView(termLines.read(held.ctrl, key))),
                };
            });
            return held.sections;
        },

        showMoreTermLines(sectionId) {
            this.termLinesShown = { ...this.termLinesShown, [sectionId]: (this.termLinesShown[sectionId] ?? WINDOW) + WINDOW };
        },

        /** A line, ready to draw: what it says, what it is, and the acts it offers. */
        _termLineView(line) {
            const labels = this.termLabels;
            const state = line.state;
            const checkable = state === 'found' || state === 'several';
            const refusedBefore = (line.edit.original.unlinked ?? []).includes(held.ctrl.term.key);

            return {
                key: line.key,
                state,
                label: labels[SECTION_LABELS[state]] ?? state,
                html: this._termLineHtml(line),
                text: line.text,
                checkable,
                checked: line.checked,
                notWritten: checkable && !line.checked && !(state === 'several' && line.chosen.length === 0),
                // « Undo » takes back what was done in the window; a refusal the file holds is lifted by « Link »
                canUndo: line.row.history.length > 0,
                canUnlink: state === 'linked' || state === 'found',
                canLink: state === 'refused' && refusedBefore && line.row.gesture === null,
                canSelect: state === 'notfound' || state === 'found' || state === 'several',
                help: state === 'notfound' ? labels.notFoundHelp : (state === 'several' ? labels.severalHelp : ''),
                citedLine: line.cited > 1 ? fill(labels.citedTimes, line.cited) : '',
                choices: state === 'several' ? line.places.map((place, index) => ({
                    index, chosen: line.chosen.includes(index), text: line.text.slice(place.start, place.start + place.length), context: this._termLineContext(line.text, place),
                })) : [],
                problem: this.termLinesProblem.key === line.key ? this.termLinesProblem.code : '',
                question: this.termLinesQuestion !== null && this.termLinesQuestion.key === line.key ? this.termLinesQuestion : null,
            };
        },

        _termLineContext(text, place) {
            const from = Math.max(0, place.start - 14);
            const to = Math.min(text.length, place.start + place.length + 14);
            return (from > 0 ? '… ' : '') + text.slice(from, to) + (to < text.length ? ' …' : '');
        },

        /** The translation of the line, the places of the term in it marked (never by the colour alone: underlined, boxed). */
        _termLineHtml(line) {
            const termKey = held.ctrl.term.key;
            const marks = [];
            (line.edit.state.passages ?? []).forEach((passage, i) => {
                if (line.edit.state.links[i]?.to === termKey) marks.push({ start: passage.start, end: passage.start + passage.length, cls: 'text-cyan-300 font-medium underline decoration-solid' });
            });
            if (line.state === 'found' || line.state === 'several') {
                line.places.forEach((place, index) => {
                    const chosen = line.chosen.includes(index);
                    marks.push({
                        start: place.start, end: place.start + place.length,
                        cls: chosen ? 'bg-cyan-900/70 text-cyan-200 rounded px-0.5 underline decoration-solid' : 'text-amber-300 underline decoration-dotted',
                    });
                });
            }
            marks.sort((a, b) => a.start - b.start);

            let html = '';
            let at = 0;
            for (const mark of marks) {
                if (mark.start < at) continue;
                html += this.escapeHtml(line.text.slice(at, mark.start));
                html += `<span class="${mark.cls}">${this.escapeHtml(line.text.slice(mark.start, mark.end))}</span>`;
                at = mark.end;
            }
            return html + this.escapeHtml(line.text.slice(at));
        },

        // ── The gestures ───────────────────────────────────────────────

        _termLinesAct(next) {
            held.ctrl = next;
            this._termLinesChanged();
        },

        toggleTermLine(key) {
            if (held.ctrl === null) return;
            const line = termLines.read(held.ctrl, key);
            this._termLinesAct(termLines.check(held.ctrl, key, !line.checked));
        },

        /** The box of a section: ALL its lines, drawn or not. */
        toggleTermSection(id) {
            if (held.ctrl === null) return;
            const section = termLines.sections(held.ctrl).find((s) => s.id === id);
            if (section === undefined) return;
            this._termLinesAct(termLines.checkSection(held.ctrl, id, section.checked !== section.total));
        },

        /** `Select all` / `Clear all`: every line that can be checked. */
        checkAllTermLines(checked) {
            if (held.ctrl === null) return;
            let next = held.ctrl;
            for (const section of termLines.sections(next)) next = termLines.checkSection(next, section.id, checked);
            this._termLinesAct(next);
        },

        pickTermPlace(key, index) {
            if (held.ctrl === null) return;
            this._termLinesAct(termLines.choosePlace(held.ctrl, key, index));
        },

        unlinkTermLine(key) {
            if (held.ctrl === null) return;
            const done = termLines.unlinkLine(held.ctrl, key);
            this.termLinesProblem = { key: done.problem ? key : '', code: done.problem ?? '' };
            this._termLinesAct(done.ctrl);
        },

        linkTermLine(key) {
            if (held.ctrl === null) return;
            this._termLinesAct(termLines.reinstate(held.ctrl, key));
        },

        undoTermLine(key) {
            if (held.ctrl === null) return;
            if (held.question !== null && held.question.key === key) this._closeTermLineQuestion();
            let next = termLines.undo(held.ctrl, key);
            // Taking a writing back out of the term, when the undone act had made it a form
            this._termLinesAct(next);
        },

        // ── Selecting the words that stand for the term ────────────────

        /** The mouse is released in the translation of a line: the words selected become the term's place in it. */
        selectInTermLine(key, event) {
            if (held.ctrl === null || typeof window.getSelection !== 'function') return;
            if (!['notfound', 'found', 'several'].includes(termLines.read(held.ctrl, key).state)) return;
            const selection = window.getSelection();
            if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;

            const holder = event.currentTarget;
            const range = selection.getRangeAt(0);
            if (!holder.contains(range.startContainer) || !holder.contains(range.endContainer)) return;

            const before = document.createRange();
            before.selectNodeContents(holder);
            before.setEnd(range.startContainer, range.startOffset);
            const start = before.toString().length;
            const length = range.toString().length;
            selection.removeAllRanges();
            this.selectTermWords(key, start, length);
        },

        /** The selection as the rule takes it (also what a test or the keyboard hands over). */
        selectTermWords(key, start, length) {
            if (held.ctrl === null || length <= 0) return;
            // One question at a time: the one left open is taken back
            if (held.question !== null && held.question.key !== key) this._closeTermLineQuestion();

            const done = termLines.selectWords(held.ctrl, key, start, length);
            this.termLinesProblem = { key: done.problem ? key : '', code: done.problem ?? '' };
            if (done.problem) {
                this._termLinesChanged();
                return;
            }

            held.ctrl = done.ctrl;
            held.question = done.question === null ? null : { key, ...done.question };
            this.termLinesQuestion = done.question === null ? null : {
                key, words: done.question.text, entry: done.question.entry,
                matches: termLines.previewForm(held.ctrl, done.question.text).matches,
            };
            this._termLinesChanged();
        },

        /** `Form of the term` or `Only this text`. */
        answerTermLine(choice) {
            const asked = held.question;
            if (held.ctrl === null || asked === null) return;

            const { key, ...question } = asked;
            const { ctrl } = termLines.answerQuestion(held.ctrl, key, question, choice === 'form' ? ALL_TEXTS : ONLY_THIS_TEXT);
            held.ctrl = ctrl;
            held.question = null;
            this.termLinesQuestion = null;
            // The new writing is a form of the TERM: the window's own fields show it
            if (ctrl.term !== this.termEdit) {
                this.termEdit = ctrl.term;
                this._refreshTermEffect();
            }
            this._termLinesChanged();
        },

        /** The question is withdrawn with the selection that raised it. */
        _closeTermLineQuestion() {
            const asked = held.question;
            held.question = null;
            this.termLinesQuestion = null;
            if (asked !== null && held.ctrl !== null) held.ctrl = termLines.undo(held.ctrl, asked.key);
        },

        // ── Changing the translation of a line: its own edit window, stacked on this one ──

        /** `Edit` on a row: the whole edit window of that line (the one that knows how to give the true value, link, unlink, answer). */
        editTermLine(key) {
            this.openToRead(key);
        },

        /** The line written in its own window: its row is read again, and the gestures on the other rows stay. */
        _termLinesRefreshRows(keys) {
            if (held.ctrl === null) return;
            let next = held.ctrl;
            const file = this._writtenFile();
            for (const key of keys) {
                if (next.rows[key] === undefined || file === null || file === undefined || file[key] === undefined) continue;
                const raw = file[key];
                const line = typeof raw === 'string' ? { v: raw } : raw;
                next = termLines.refreshRow(next, key, { line, current: this._pendingOf(key, line) });
            }
            held.question = null;
            this.termLinesQuestion = null;
            this._termLinesAct(next);
        },

        /** What this level of the workspace holds, put aside while another term takes the window. */
        _termLinesDetach() {
            return {
                ctrl: held.ctrl, question: held.question, on: this.termLinesOn, shown: this.termLinesShown, questionView: this.termLinesQuestion,
                notice: this.termLinesNotice, problem: this.termLinesProblem, applyProblem: this.termLinesApplyProblem,
            };
        },

        _termLinesAttach(state) {
            held.ctrl = state.ctrl;
            held.question = state.question;
            held.sections = null;
            this.termLinesOn = state.on;
            this.termLinesShown = state.shown;
            this.termLinesQuestion = state.questionView;
            this.termLinesNotice = state.notice;
            this.termLinesProblem = state.problem;
            this.termLinesApplyProblem = state.applyProblem;
            this.termLinesVersion++;
        },

        // ── Keyboard: ↑ ↓ move between lines, Space checks, U undoes, Enter edits ────

        termLineKey(event, key) {
            if (event.target !== event.currentTarget) return;
            const row = event.currentTarget;
            const move = (from, step) => {
                const rows = [...row.closest('[data-term-lines]').querySelectorAll('[data-term-line]')];
                const next = rows[rows.indexOf(from) + step];
                if (next) next.focus();
            };

            if (event.key === 'ArrowDown') { event.preventDefault(); move(row, 1); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); move(row, -1); }
            else if (event.key === ' ') { event.preventDefault(); this.toggleTermLine(key); }
            else if (event.key === 'u' || event.key === 'U') { event.preventDefault(); this.undoTermLine(key); }
            else if (event.key === 'Enter') { event.preventDefault(); this.editTermLine(key); }
        },

        // ── Forms the lines already use ────────────────────────────────

        /** How many lines of the list use this written form of the term (its removal waits while they do). */
        termLinesFormUses(id) {
            void this.termLinesVersion;
            return held.ctrl === null ? 0 : termLines.formUses(held.ctrl, id);
        },

        // ── The AI, from the window of the term (the screens that have one) ───

        /** Why the AI cannot translate this term's word, or nothing when it can: a term made from a text the file does not hold has no line to translate. */
        get termTranslateReason() {
            const key = this.termEdit === null ? '' : this.termEdit.key.trim();
            const file = this._writtenFile();
            const isLine = key !== '' && file !== null && file !== undefined && Object.prototype.hasOwnProperty.call(file, key) && this._provisional[key] !== true;
            return isLine ? '' : 'no-line';
        },

        get termTranslating() {
            return this.termEdit !== null && this.retranslating?.[this.termEdit.key.trim()] !== undefined;
        },

        /** The page's per-line retranslation, asked for the term's own line: the answer lands in the window's word. */
        translateTerm() {
            if (this.termEdit === null || this.termTranslateReason !== '') return;
            this.requestRetranslate(this.termEdit.key.trim());
        },

        /** A retranslation of the open term came back: it is the word of the window, remembered as the AI's proposal (kept = V). */
        termWordTranslated(key, value) {
            if (!this.termWindow.open || this.termEdit === null || this.termEdit.key.trim() !== key) return false;
            this.proposeTermWord(String(value ?? ''));
            return true;
        },

        // ── What Apply sends ───────────────────────────────────────────

        /** The batch of Apply: the term's line and the lines written, or null when something stops it. */
        _termLinesPlan() {
            if (held.ctrl === null) return null;
            const plan = termLines.writes(held.ctrl);
            if (plan.problems.length > 0) {
                this.termLinesApplyProblem = plan.problems[0].split(': ').pop();
                return null;
            }
            this.termLinesApplyProblem = '';
            return plan;
        },
    };
}

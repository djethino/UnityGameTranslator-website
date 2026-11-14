/**
 * The editing workspace: the edit window of a line, the window of a term and the field of a description opened
 * from one another, and the way back (rules/edit-stack.js). The levels' own state stays where it always was —
 * `editModal…` for a line or a scope, `termWindow…` for a term: those are the TOP of their sort. This mixin
 * keeps the stack, puts a level aside when another of its sort takes its place, gives it back when that one
 * leaves, reads a level again when the one above it wrote, and gives the focus back.
 *
 * Every opening goes through `_enter`, every closing through `_leave`: a window that is not in the stack is a
 * window nobody can come back to (the user, 2026-11-14: « on devrait revenir sur l'écran précédent »).
 */
import * as stack from '../rules/edit-stack.js';
import { reread } from '../rules/line-reread.js';
import { glide } from '../ambient/ui-glide.js';

/** The least a field is given when the room is short: three lines of text. */
const FIELD_FLOOR_REM = 6.5;

export function editorWorkspace() {
    const held = { stack: stack.create(), written: new Set(), glide: null };

    return {
        workspaceVersion: 0,

        // ── What is drawn ──────────────────────────────────────────────

        get workspaceDepth() {
            void this.workspaceVersion;
            return stack.depth(held.stack);
        },

        /** The level on top: `{kind, slot, key}`, or null. */
        get workspaceTop() {
            void this.workspaceVersion;
            const top = stack.top(held.stack);
            return top === null ? null : { kind: top.kind, slot: top.slot, key: top.key };
        },

        /** The level under the top (drawn at its side when the width allows, the way back when it does not), or null. */
        get workspaceUnder() {
            void this.workspaceVersion;
            const under = stack.below(held.stack);
            return under === null ? null : { kind: under.kind, slot: under.slot, key: under.key };
        },

        get workspaceBackLabel() {
            void this.workspaceVersion;
            return stack.backLabel(held.stack);
        },

        /** Is a place of the page (`edit` or `term`) the top one? The panel of the top is on the left. */
        workspaceTopIs(slot) {
            const top = this.workspaceTop;
            return top !== null && top.slot === slot;
        },

        workspaceUnderIs(slot) {
            const under = this.workspaceUnder;
            return under !== null && under.slot === slot;
        },

        /**
         * The field of the translation is as tall as what is typed in it — to the room the panel leaves it. WIDE (two
         * columns, rules/edit-stack.js `layout`): what is under the field (the preview, the questions, the problems) is
         * always seen, so the field stops at what is left of the body and scrolls ALONE, at least 6,5 rem; the body does
         * not scroll for it. NARROW: the field takes its whole height and the body is the only thing that scrolls — never
         * two bars one in the other.
         *
         * Asked again by what changes the room, not by a delay: a keystroke, a level that opens or closes (the panel
         * becomes narrower or wider), a window resized, the preview or the problems that appear (`watchField`). A panel
         * not drawn measures nothing and is left as it is. When the field is stopped, the caret stays in view: at the end
         * of the text the field is scrolled to its end, elsewhere to where it was.
         */
        fitField(field) {
            if (!field) return;
            this.$nextTick(() => {
                if (field.offsetParent === null) return;

                const top = field.scrollTop;
                field.style.height = 'auto';
                const natural = field.scrollHeight + field.offsetHeight - field.clientHeight;
                const height = this._fieldCeiling(field, natural);
                field.style.height = `${height}px`;

                if (height < natural) field.scrollTop = field.selectionEnd >= field.value.length ? field.scrollHeight : top;
            });
        },

        /** The height the field may have: its own when it fits, what is left of the body when it does not (wide only). */
        _fieldCeiling(field, natural) {
            const body = field.closest('[data-panel-body]');
            const column = field.closest('[data-field-column]');
            if (!body || !column) return natural;

            const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
            if (!stack.layout(body.clientWidth, 1, rem).sideBySide) return natural;

            const grid = getComputedStyle(column.parentElement);
            const around = parseFloat(grid.paddingTop) + parseFloat(grid.paddingBottom);
            const below = column.offsetHeight - field.offsetHeight;
            return Math.min(natural, Math.max(body.clientHeight - around - below, FIELD_FLOOR_REM * rem));
        },

        /**
         * The room left to the field changes when the body is resized (the window, the term panel that opens beside
         * it) and when what is under it grows or shrinks: they are told by the browser, once, for this field.
         */
        watchField(field) {
            if (typeof ResizeObserver === 'undefined' || field._watched) return;
            field._watched = true;

            const observer = new ResizeObserver(() => this.fitField(field));
            observer.observe(field.closest('[data-panel-body]'));
            observer.observe(field.closest('[data-field-column]').querySelector('[data-field-rest]'));
        },

        // ── Movement (resources/css/ui-motion.css, ambient/ui-motion.js) ──

        /** Which side the next panel comes from, said to the stylesheet on the workspace itself. */
        _arriveFrom(from) {
            document.querySelector('[data-workspace]')?.setAttribute('data-from', from);
        },

        _panelOf(slot) {
            return document.querySelector(`[data-workspace] [data-panel="${slot}"]`);
        },

        /** Where each panel that is drawn stands now, to glide from when the layout changes. */
        _panelRects() {
            const rects = {};
            for (const slot of ['edit', 'term']) {
                const el = this._panelOf(slot);
                if (el && el.offsetParent !== null) rects[slot] = el.getBoundingClientRect();
            }
            return rects;
        },

        /**
         * The panel that stays glides once the one that leaves has gone: when ITS OWN opacity or transform transition
         * ends (a child's hover does not count). Only decoration waits on that event: the final state — the panels where
         * they belong, the one that left hidden — is set by the page and by the transition's own end, whether the event
         * comes or not (a tab in the background, a calm mode with nothing to play, a transition cancelled). A wait that
         * never ended is forgotten at the next opening or leaving, and when the transition is cancelled: it must not
         * fire later, for a movement that is no longer the one that was asked.
         */
        _glideAfter(leaving, before) {
            this._forgetGlide();
            if (!leaving) return;

            const done = () => this._forgetGlide();
            const ends = (event) => {
                if (event.target !== leaving || (event.propertyName !== 'opacity' && event.propertyName !== 'transform')) return;
                this._forgetGlide();
                this._glide(before);
            };
            leaving.addEventListener('transitionend', ends);
            leaving.addEventListener('transitioncancel', done);
            held.glide = { leaving, ends, done };
        },

        _forgetGlide() {
            if (held.glide === null) return;
            held.glide.leaving.removeEventListener('transitionend', held.glide.ends);
            held.glide.leaving.removeEventListener('transitioncancel', held.glide.done);
            held.glide = null;
        },

        /** The panels that were drawn and still are glide from where they were. */
        _glide(before) {
            for (const [slot, rect] of Object.entries(before)) {
                const el = this._panelOf(slot);
                if (el && el.offsetParent !== null) glide(el, rect);
            }
        },

        // ── Opening ────────────────────────────────────────────────────

        /**
         * A level is about to open. Returns true when it is new (the caller fills its place), false when the
         * stack already held it: the levels above it are left and it is back, nothing to open.
         */
        _enter(kind, key, side = null) {
            this._forgetGlide();
            const before = this._panelRects();
            const first = stack.depth(held.stack) === 0;
            const result = stack.push(held.stack, { kind, key, side }, {
                focus: this._focusToken(),
                snapshotOf: (entry) => this._snapshot(entry.slot),
            });

            if (result.reopened) {
                this._unwindTo(result.index);
                return false;
            }

            held.stack = result.stack;
            // The first panel comes from below; one opened from another comes from the END of the row, and the one
            // that was alone glides to make room
            this._arriveFrom(first ? 'below' : 'end');
            this._workspaceChanged();
            this.$nextTick(() => this._glide(before));
            return true;
        },

        // ── Leaving ────────────────────────────────────────────────────

        /** The place of the page (`edit` or `term`) was emptied by its own closing: leave its level. */
        _leave(slot) {
            const top = stack.top(held.stack);
            if (top === null || top.slot !== slot) return;

            const before = this._panelRects();
            const step = stack.pop(held.stack);
            held.stack = step.stack;
            this._arrive(step, before);
        },

        /** Leave every level above `index`, emptying the place of each. */
        _unwindTo(index) {
            const { stack: next, steps } = stack.popTo(held.stack, index);
            held.stack = next;
            for (const step of steps) {
                const before = this._panelRects();
                if (step.closed.slot === 'edit') this._clearEdit();
                else this._clearTerm();
                this._arrive(step, before);
            }
        },

        /** What leaving a level gives back: the level of its sort it had displaced, the one now on top, read again, with its focus. */
        _arrive(step, before) {
            if (step.restore !== null) this._restore(step.restore.slot, step.restore.snapshot);
            if (step.top !== null && step.refresh) this._read(step.top);
            if (stack.depth(held.stack) === 0) held.written.clear();

            // The panel that leaves goes back the way it came (the last one downwards, the others to the END of the
            // row) and the one that stays glides to its place once that one has gone — an event, not a wait
            this._arriveFrom(stack.depth(held.stack) === 0 ? 'below' : 'end');
            const leaving = this._panelOf(step.closed.slot);
            this._workspaceChanged();
            this._glideAfter(leaving, before);

            const token = step.focus;
            if (token) this.$nextTick(() => document.querySelector(token)?.focus?.());
        },

        /** Click on the level under the top (it is drawn at its side): the way back to it. */
        returnToUnder() {
            if (stack.depth(held.stack) < 2) return;
            this._unwindTo(stack.depth(held.stack) - 2);
        },

        // ── Escape: one listener, one level ────────────────────────────

        /** Escape leaves the top level, with what the window says before it leaves what waits in it. */
        escapeWorkspace(event) {
            if (stack.top(held.stack) === null || this.tagDropdown?.open) return;

            event.preventDefault?.();
            event.stopPropagation?.();
            this.closeWorkspaceTop();
        },

        /** Escape, the backdrop, the way back of a narrow screen: the top level is left, and never more than it. */
        closeWorkspaceTop() {
            const top = stack.top(held.stack);
            if (top === null) return;
            if (top.slot === 'term') this.closeTerm();
            else this.closeEditModal();
        },

        /** Tab stays inside the workspace: the last control leads to the first, and back. */
        workspaceTab(event, root) {
            if (event.key !== 'Tab' || !root) return;
            const controls = [...root.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')]
                .filter((el) => !el.disabled && el.tabIndex >= 0 && el.offsetParent !== null && !el.closest('[inert]'));
            if (controls.length === 0) return;

            const first = controls[0];
            const last = controls[controls.length - 1];
            const active = document.activeElement;
            if (event.shiftKey && (active === first || !root.contains(active))) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && (active === last || !root.contains(active))) {
                event.preventDefault();
                first.focus();
            }
        },

        /**
         * The sentences being edited (the open edit window and the ones put aside under it) that link to this form of a
         * term and that the file does not hold with that link yet: they need the form as much as a stored sentence does,
         * and the term window under or over them must not remove it from beneath them. `known` are the stored sentences
         * already counted.
         */
        _editsUsingForm(termKey, formId, known = []) {
            const edits = [];
            if (this.lineEdit !== null) edits.push(this.lineEdit);
            for (const entry of held.stack.entries) {
                if (entry.slot === 'edit' && !entry.live && entry.snapshot?.lineEdit) edits.push(entry.snapshot.lineEdit);
            }
            return edits.filter((edit) => !known.includes(edit.key)
                && (edit.state.links ?? []).some((link) => link.to === termKey && link.form === formId)).length;
        },

        // ── Something was written: the levels under read it again ──────

        /** A line was staged (a sentence, a term): the levels under the top read it again when they come back. */
        _stackWritten(key) {
            if (stack.depth(held.stack) < 2) return;
            held.written.add(key);
            held.stack = stack.markStale(held.stack);
        },

        _read(level) {
            if (level.slot === 'edit') {
                if (this.lineEdit !== null && this.editModal.open) {
                    this.lineEdit = reread(this.lineEdit, this._lineEditEntryOf(), this.termCasing);
                    this.editModalValue = this.lineEdit.state.text;
                    this.lineEditSelection = { start: 0, end: 0 };
                }
                return;
            }

            if (this.termEdit === null) return;
            const file = this._writtenFile();
            if (!this.termEdit.isNew && file) this._scopeOfTerm(this.termEdit.key, file);
            this._refreshTermEffect();
            this._termLinesRefreshRows([...held.written]);
        },

        // ── Putting a level aside, giving it back ──────────────────────

        _snapshot(slot) {
            if (slot === 'edit') {
                return {
                    editModal: this.editModal, editModalValue: this.editModalValue, lineEdit: this.lineEdit,
                    lineEditQuestion: this.lineEditQuestion, lineEditProblem: this.lineEditProblem, lineEditSelection: this.lineEditSelection,
                    termPicker: this.termPicker, termKeySelection: this.termKeySelection,
                };
            }
            return {
                termWindow: this.termWindow, termEdit: this.termEdit, termWindowData: this.termWindowData, termSimilar: this.termSimilar,
                termEffect: this.termEffect, termBlocked: this.termBlocked, termProblem: this.termProblem, termScope: this._termScope,
                lines: this._termLinesDetach(),
            };
        },

        _restore(slot, snapshot) {
            if (snapshot === null || snapshot === undefined) return;
            if (slot === 'edit') {
                this.editModal = snapshot.editModal;
                this.editModalValue = snapshot.editModalValue;
                this.lineEdit = snapshot.lineEdit;
                this.lineEditQuestion = snapshot.lineEditQuestion;
                this.lineEditProblem = snapshot.lineEditProblem;
                this.lineEditSelection = snapshot.lineEditSelection;
                this.termPicker = snapshot.termPicker;
                this.termKeySelection = snapshot.termKeySelection;
                return;
            }
            this.termWindow = snapshot.termWindow;
            this.termEdit = snapshot.termEdit;
            this.termWindowData = snapshot.termWindowData;
            this.termSimilar = snapshot.termSimilar;
            this.termEffect = snapshot.termEffect;
            this.termBlocked = snapshot.termBlocked;
            this.termProblem = snapshot.termProblem;
            this._termScope = snapshot.termScope;
            this._termLinesAttach(snapshot.lines);
        },

        /**
         * Where the focus goes back to when the level that is opened now is left. The control that had it, when it can be
         * found again after a redraw (an id, or a `data-focus` — a row of the list of a term); else the CONTROL OF THE
         * LEVEL IT IS OPENED FROM: its field (the translation, the word of the term). A click on the coloured word of a
         * preview, or on a button that takes no focus, leaves the focus on nothing, and the person was typing in the
         * field: it is the field that gets her cursor back, not the page.
         */
        _focusToken() {
            const active = typeof document !== 'undefined' ? document.activeElement : null;
            if (active && active !== document.body) {
                if (active.id) return `#${active.id}`;
                const named = active.closest?.('[data-focus]');
                if (named) return `[data-focus="${named.dataset.focus}"]`;
            }

            const top = stack.top(held.stack);
            if (top === null) return null;
            return top.slot === 'edit' ? '#editModalTextarea' : '#term-word';
        },

        _workspaceChanged() {
            this.workspaceVersion++;
            if (typeof document !== 'undefined' && document.body?.classList) {
                // The page under the workspace does not scroll while a level is open
                document.body.classList[stack.depth(held.stack) > 0 ? 'add' : 'remove']('overflow-hidden');
            }
        },
    };
}

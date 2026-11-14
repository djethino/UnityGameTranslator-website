@props(['translate' => null])
{{-- The editing workspace (translation-editor.js, editor-workspace.js, rules/edit-stack.js): ONE overlay for the
     edit window of a line, the window of a term and the field of a description, opened from one another. The
     levels are a stack; what is opened is drawn AFTER what it was opened from, in the reading direction of the
     page: at the RIGHT in a page that reads left to right, at the left in one that reads right to left (a flex
     row follows `dir`, so `order-last` is the end of the line in both). The level it was opened from stays at its
     other side, inert: a click on it goes back to it. Where the two do not fit, only the top is drawn and its
     header names the way back (rules/edit-stack.js `TOP_PANEL_AT`, held to this file by a test).

     🔴 The widths are the content's, not the screen's: a panel holds a readable line of text, 26 rem; two
     panels and the gap between them are 54 rem (rules/edit-stack.js `TWO_PANELS_REM`, held to this file by a
     test). The overlay is a container named `ws`; a panel is a container named `panel`: whatever is wider
     than 54 rem of its panel puts the source and the translation of a line next to each other.

     🔴 A panel is as TALL as what it holds, up to the height there is (`max-h-full`, centred when alone, aligned at
     the TOP beside another so that the eye does not jump from one top to the other; the margin below is the margin
     above, safe areas included): a line of three words
     is not a box the height of the screen. Its body scrolls on its own when the content is taller (`min-h-0` is what
     lets a flex child shrink below its content); the header and the footer stay. It is as WIDE as its content can be
     read: 64 rem for a line, 72 rem for a term, never the whole screen. The field of the translation grows with
     what is typed in it (`fitField`) and the source, beside it or above it, has the very same letters and line
     height, so the two read line against line.

     Each panel has a fixed header and footer. `$translate`, given by the screen that has the game's AI, is the label
     of the button that asks it for a term's word. The three edit screens draw this one component. --}}
<div x-show="workspaceDepth > 0" x-cloak data-workspace @pop('fade')
     class="fixed inset-0 z-50 bg-black/70 px-2 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-[calc(1.5rem+env(safe-area-inset-top,0px))] sm:px-4 @container/ws"
     role="dialog" aria-modal="true"
     @click.self="closeWorkspaceTop()"
     @keydown="workspaceTab($event, $el)">
    <div class="pointer-events-none mx-auto flex h-full w-full max-w-[96rem] items-center justify-center gap-4"
         :class="workspaceDepth > 1 ? '@min-[54rem]/ws:items-start' : ''">

        {{-- ── A term ─────────────────────────────────────────────────── --}}
        <section x-show="termWindow.open" x-cloak data-panel="term" @pop('pane')
                 :inert="!workspaceTopIs('term')"
                 :class="workspaceTopIs('term') ? 'order-last flex' : (workspaceUnderIs('term') ? 'order-first hidden @min-[54rem]/ws:flex' : 'hidden')"
                 class="pointer-events-auto relative max-h-full w-full min-w-0 max-w-[72rem] flex-col overflow-hidden rounded-lg border border-gray-700 bg-gray-800 shadow-xl">
            <button type="button" x-show="!workspaceTopIs('term')" x-cloak @click="returnToUnder()" aria-label="{{ __('common.back') }}"
                    class="absolute inset-0 z-10 cursor-pointer bg-gray-900/40 hover:bg-gray-900/20"></button>
            <div class="shrink-0 border-b border-gray-700 px-4 py-3 sm:px-6 sm:py-4">
                <button type="button" x-show="workspaceDepth > 1 && workspaceTopIs('term')" x-cloak @click="closeTerm()"
                        class="mb-2 flex max-w-full items-center gap-2 text-sm text-gray-300 hover:text-white @min-[54rem]/ws:hidden">
                    <i class="fas fa-arrow-left shrink-0"></i><span class="shrink-0">{{ __('common.back') }}</span><span class="truncate text-gray-400" dir="auto" x-text="workspaceBackLabel"></span>
                </button>
            <h3 class="text-lg font-semibold text-cyan-300">{{ __('editor.term') }}</h3>
            <p class="text-sm text-gray-400 font-mono mt-1 break-words whitespace-pre-wrap" dir="auto" x-text="termWindow.key"></p>
            <p class="text-white mt-2 break-words whitespace-pre-wrap" dir="auto" x-show="termWindowData.exists && termEdit === null" x-text="termWindowData.translation"></p>
            <p class="text-sm text-amber-300 mt-2" x-show="!termWindowData.exists">{{ __('editor.term_gone') }}</p>
            </div>
            <div class="editor-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 @container/panel">
            {{-- The term is editable here: its word, then its forms --}}
            <template x-if="termEdit !== null">
                <div class="mb-4">
                    {{-- A term made from a selection: the words of the SOURCE are its key, said and correctable here --}}
                    <template x-if="termEdit.isNew">
                        <div class="mb-4">
                            {{-- The text is already in the file: it is not made twice, it becomes a term --}}
                            <p class="mb-2 text-sm text-cyan-300" x-show="termEdit.becomes" x-cloak>{{ __('editor.term_becomes') }}</p>
                            <label class="block text-xs uppercase tracking-wide text-gray-400 mb-1" for="term-key">{{ __('editor.term_key') }}</label>
                            <input id="term-key" type="text" dir="auto" autocomplete="off"
                                   :value="termEdit.key" @input="setTermKey($event.target.value)" @change="reloadTermLines()"
                                   class="w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white font-mono text-sm focus:outline-none focus:border-cyan-500">
                        </div>
                    </template>
                    <label class="block text-xs uppercase tracking-wide text-gray-400 mb-1" for="term-word">{{ __('editor.term_word') }}</label>
                    <div class="flex items-center gap-2">
                        <input id="term-word" type="text" dir="auto" autocomplete="off"
                               :value="termEdit.word" @input="setTermWord($event.target.value)"
                               class="flex-1 min-w-0 bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white focus:outline-none focus:border-cyan-500">
                        @if ($translate !== null)
                            {{-- The game's AI, for the word: the line of the term, translated through the mod like any line --}}
                            <button type="button" x-show="aiAvailable" x-cloak @click="translateTerm()"
                                    :disabled="termTranslateReason !== '' || termTranslating"
                                    title="{{ $translate }}" aria-label="{{ $translate }}"
                                    class="px-3 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded transition shrink-0 disabled:opacity-50 disabled:cursor-not-allowed">
                                <i class="fas" :class="termTranslating ? 'fa-spinner fa-spin' : 'fa-wand-magic-sparkles'"></i>
                            </button>
                        @endif
                    </div>
                    @if ($translate !== null)
                        <p class="mt-1 text-xs text-gray-400" x-show="aiAvailable && termTranslateReason !== ''" x-cloak x-text="termLabels.translateAiNoLine"></p>
                    @endif
                    {{-- What is wrong with the word, said under it: a marker, a placeholder the key does not have or the word lost --}}
                    <ul class="mt-1 space-y-0.5" x-show="termFieldProblems.word.length > 0" x-cloak>
                        <template x-for="text in termFieldProblems.word">
                            <li class="text-xs text-red-400" x-text="text"></li>
                        </template>
                    </ul>

                    <h4 class="text-xs uppercase tracking-wide text-gray-400 mt-4 mb-1">{{ __('editor.term_forms') }}</h4>
                    <ul class="space-y-2">
                        <template x-for="form in termFormRows" :key="form.id">
                            <li>
                                <div class="flex items-center gap-2">
                                    <span class="font-mono text-xs text-gray-500 w-8 shrink-0" x-text="form.id"></span>
                                    <input type="text" dir="auto" autocomplete="off"
                                           :value="form.text" @input="setTermForm(form.id, $event.target.value)"
                                           class="flex-1 min-w-0 bg-gray-900 border border-gray-600 rounded px-3 py-1.5 text-sm text-white focus:outline-none focus:border-cyan-500">
                                    <span x-show="form.redo" x-cloak class="text-amber-300 shrink-0" title="{{ __('editor.form_to_redo') }}"><i class="fas fa-rotate"></i></span>
                                    <button type="button" x-show="!form.blocked" @click="removeTermForm(form.id)"
                                            class="px-2 py-1 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition shrink-0">{{ __('editor.remove') }}</button>
                                </div>
                                <ul class="mt-1 ml-10 space-y-0.5" x-show="form.problems.length > 0" x-cloak>
                                    <template x-for="text in form.problems">
                                        <li class="text-xs text-red-400" x-text="text"></li>
                                    </template>
                                </ul>
                                {{-- Said before the click: the button is not there, and this is why --}}
                                <p x-show="form.blocked" x-cloak class="text-xs text-gray-400 mt-1 ml-10" x-text="termFormCitedLine(form)"></p>
                            </li>
                        </template>
                    </ul>
                    <button type="button" @click="addTermForm()"
                            class="mt-2 px-3 py-1.5 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition">{{ __('editor.add_form') }}</button>

                    {{-- A new term whose words an existing term already has: said, not refused --}}
                    <p class="mt-3 text-sm text-amber-300" x-show="termEdit.isNew && termSimilar.length > 0" x-cloak>
                        {{ __('editor.new_term_exists') }} <span class="font-mono" dir="auto" x-text="termSimilar.join(', ')"></span>
                    </p>
                    {{-- Applied, not saved: the same words as everywhere an edit waits for the page's Save --}}
                    <p class="mt-3 text-sm text-cyan-300" x-show="termHasPending" x-cloak>{{ __('editor.pending_hint') }}</p>

                    {{-- What the change does, written before Apply --}}
                    <div class="mt-4 text-sm" x-show="termTextsLine !== '' || termReviewLine !== ''" x-cloak>
                        <p class="text-white" x-show="termTextsLine !== ''" x-text="termTextsLine"></p>
                        <p class="text-cyan-300" x-show="termReviewLine !== ''" x-text="termReviewLine"></p>
                    </div>
                    <p class="mt-3 text-sm text-red-300" x-show="termProblem !== ''" x-cloak>
                        <span x-show="termProblem === 'empty-word'">{{ __('editor.problem_empty_word') }}</span>
                        <span x-show="termProblem === 'empty-form'">{{ __('editor.problem_empty_form') }}</span>
                        <span x-show="termProblem === 'empty-key'">{{ __('editor.problem_empty_key') }}</span>
                        <span x-show="termProblem === 'key-is-term'">{{ __('editor.problem_key_is_term') }}</span>
                        <span x-show="termProblem === 'cites'">{{ __('editor.problem_cites') }}</span>
                        <span x-show="termProblem === 'bad-key'">{{ __('editor.problem_bad_key') }}</span>
                    </p>
                    <p class="mt-3 text-sm text-red-300" x-show="termLinesApplyProblem === 'answer-first'" x-cloak>{{ __('editor.problem_answer_first') }}</p>
                    <p class="mt-3 text-sm text-red-300" x-show="termLinesApplyProblem !== '' && termLinesApplyProblem !== 'answer-first'" x-cloak>{{ __('editor.problem_refused') }} <code class="font-mono" x-text="termLinesApplyProblem"></code></p>
                </div>
            </template>

            {{-- Read only: somebody else's column, or the format 1 --}}
            <div x-show="termEdit === null && termWindowData.forms.length > 0" class="mb-4">
                <h4 class="text-xs uppercase tracking-wide text-gray-400 mb-1">{{ __('editor.term_forms') }}</h4>
                <ul class="space-y-1">
                    <template x-for="form in termWindowData.forms" :key="form.id">
                        <li class="text-sm text-white break-words"><span class="font-mono text-xs text-gray-500 mr-2" x-text="form.id"></span><span dir="auto" x-text="form.text"></span></li>
                    </template>
                </ul>
            </div>
            <div x-show="termEdit === null && termWindowData.uses.length > 0">
                <h4 class="text-xs uppercase tracking-wide text-gray-400 mb-1">
                    {{ __('editor.term_used_in') }}
                    (<span x-text="termWindowData.uses.length"></span>)
                    <span x-show="termUsesToRead > 0" x-cloak class="ml-2 normal-case text-cyan-300">
                        <i class="fas fa-rotate mr-1"></i>{{ __('editor.review_badge') }} (<span x-text="termUsesToRead"></span>)
                    </span>
                </h4>
                <ul class="space-y-2">
                    <template x-for="use in termWindowData.uses" :key="use.key">
                        <li class="text-sm break-words">
                            {{-- A text opens to be read again: the way from the term to its sentences --}}
                            <button type="button" @click="openUse(use.key)" class="block w-full text-left rounded hover:bg-gray-700/60 px-1 -mx-1">
                                <span class="block text-gray-500 font-mono text-xs whitespace-pre-wrap" dir="auto" x-text="use.key"></span>
                                <span class="block text-white whitespace-pre-wrap" dir="auto" x-text="use.text"></span>
                                <span x-show="rowNeedsReview(use.key)" x-cloak class="inline-block mt-0.5 px-1.5 py-0.5 rounded border border-dashed border-cyan-300 text-cyan-300 text-xs">
                                    <i class="fas fa-rotate mr-1"></i>{{ __('editor.review_badge') }}
                                </span>
                            </button>
                        </li>
                    </template>
                </ul>
            </div>

            {{-- The lines whose source cites the term, by what was found in their translation. Nothing in the format 1. --}}
            <div x-show="termLinesOn" x-cloak data-term-lines class="border-t border-gray-700 pt-4">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h4 class="text-xs uppercase tracking-wide text-gray-400">
                        {{ __('editor.term_cited_by') }} (<span x-text="termLinesTotal"></span>)
                    </h4>
                    <div class="flex gap-2">
                        <button type="button" @click="checkAllTermLines(true)"
                                class="px-2 py-1 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition">{{ __('editor.check_all') }}</button>
                        <button type="button" @click="checkAllTermLines(false)"
                                class="px-2 py-1 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition">{{ __('editor.uncheck_all') }}</button>
                    </div>
                </div>

                <template x-for="section in termLinesSections" :key="section.id">
                    <section class="mb-5">
                        <div class="flex items-center gap-2 mb-2">
                            <button type="button" x-show="section.checkable" role="checkbox" @click="toggleTermSection(section.id)"
                                    :aria-checked="section.all ? 'true' : (section.some ? 'mixed' : 'false')"
                                    class="w-5 h-5 shrink-0 rounded border border-gray-500 bg-gray-900 text-cyan-300 flex items-center justify-center text-xs leading-none focus:outline-none focus:border-cyan-500">
                                <i class="fas fa-check" x-show="section.all"></i><i class="fas fa-minus" x-show="section.some"></i>
                            </button>
                            <h5 class="text-sm font-semibold text-white break-words min-w-0" dir="auto" x-text="section.title"></h5>
                            <span class="text-xs text-gray-400" x-text="section.total"></span>
                        </div>

                        <ul class="space-y-2">
                            <template x-for="row in section.rows" :key="row.key">
                                <li tabindex="0" data-term-line :data-focus="'term-line:' + row.key" @keydown="termLineKey($event, row.key)"
                                    class="rounded border border-gray-700 bg-gray-900/40 p-2 focus:outline-none focus:border-cyan-500">
                                    <div class="flex items-start gap-2">
                                        <button type="button" x-show="row.checkable" role="checkbox" @click="toggleTermLine(row.key)"
                                                :aria-checked="row.checked ? 'true' : 'false'"
                                                class="mt-0.5 w-5 h-5 shrink-0 rounded border border-gray-500 bg-gray-900 text-cyan-300 flex items-center justify-center text-xs leading-none focus:outline-none focus:border-cyan-500">
                                            <i class="fas fa-check" x-show="row.checked"></i>
                                        </button>
                                        <div class="flex-1 min-w-0">
                                            {{-- The source is the REFERENCE: the same letters and line height as the translation beside it,
                                                 only a quieter colour; two columns of equal width, aligned at the top --}}
                                            <div class="grid items-start gap-x-3 gap-y-1 text-sm leading-5 @min-[34rem]/panel:grid-cols-2">
                                                <p class="min-w-0 break-words whitespace-pre-wrap text-gray-300" dir="auto" x-text="row.key"></p>
                                                <div dir="auto" class="min-w-0 break-words whitespace-pre-wrap text-white"
                                                     x-safe-html="row.html" @mouseup="selectInTermLine(row.key, $event)"></div>
                                            </div>

                                            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs">
                                                <span class="px-1.5 py-0.5 rounded bg-gray-700 text-gray-200" x-text="row.label"></span>
                                                <span x-show="row.citedLine !== ''" x-cloak class="text-gray-400" x-text="row.citedLine"></span>
                                                <span x-show="row.notWritten" x-cloak class="text-amber-300">{{ __('editor.line_not_written') }}</span>
                                            </div>
                                            <p class="mt-1 text-xs text-gray-400" x-show="row.help !== ''" x-cloak x-text="row.help"></p>

                                            {{-- Several places: the term is cited as many times as the source says, and the person chooses --}}
                                            <ul class="mt-1 flex flex-wrap gap-1" x-show="row.choices.length > 0" x-cloak>
                                                <template x-for="choice in row.choices" :key="choice.index">
                                                    <li>
                                                        <button type="button" @click="pickTermPlace(row.key, choice.index)" :aria-pressed="choice.chosen ? 'true' : 'false'"
                                                                class="px-2 py-0.5 rounded border text-xs text-left"
                                                                :class="choice.chosen ? 'border-cyan-400 bg-cyan-900/60 text-cyan-100' : 'border-gray-600 bg-gray-800 text-gray-200 hover:bg-gray-700'">
                                                            <span class="font-semibold" dir="auto" x-text="choice.text"></span> <span class="text-gray-400" dir="auto" x-text="choice.context"></span>
                                                        </button>
                                                    </li>
                                                </template>
                                            </ul>

                                            {{-- The words selected are not a writing the term knows: a form of it, or this text's own --}}
                                            <template x-if="row.question !== null">
                                                <div class="mt-2 rounded border border-cyan-700 bg-gray-800 p-2">
                                                    <p class="text-sm text-white"><strong class="text-cyan-300" dir="auto" x-text="row.question.words"></strong></p>
                                                    <div class="flex flex-wrap gap-2 mt-1">
                                                        <button type="button" @click="answerTermLine('form')"
                                                                class="px-3 py-1 text-xs bg-cyan-600 hover:bg-cyan-500 text-white rounded transition">{{ __('editor.form_of_term') }}</button>
                                                        <button type="button" @click="answerTermLine('only')"
                                                                class="px-3 py-1 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition">{{ __('editor.only_this_text') }}</button>
                                                    </div>
                                                    <p class="mt-1 text-xs text-cyan-300" x-text="termMatchText(row.question)"></p>
                                                </div>
                                            </template>

                                            <p class="mt-1 text-xs text-red-400" x-show="row.problem !== ''" x-cloak>
                                                <span x-show="row.problem === 'bad-selection'">{{ __('editor.problem_bad_selection') }}</span>
                                                <span x-show="row.problem === 'already-a-term'">{{ __('editor.problem_already_a_term') }}</span>
                                                <span x-show="row.problem === 'text-has-link-marker'">{{ __('editor.problem_marker') }}</span>
                                                <span x-show="row.problem === 'answer-first'">{{ __('editor.problem_answer_first') }}</span>
                                            </p>
                                        </div>

                                        <div class="flex flex-col items-end gap-1 shrink-0">
                                            <button type="button" x-show="row.canUndo" x-cloak @click="undoTermLine(row.key)"
                                                    class="px-2 py-0.5 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition">{{ __('editor.undo') }}</button>
                                            <button type="button" x-show="row.canLink" x-cloak @click="linkTermLine(row.key)"
                                                    class="px-2 py-0.5 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition">{{ __('editor.link_to_term') }}</button>
                                            <button type="button" x-show="row.canUnlink" x-cloak @click="unlinkTermLine(row.key)"
                                                    class="px-2 py-0.5 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition">{{ __('editor.unlink') }}</button>
                                            <button type="button" x-show="row.state !== 'empty'" x-cloak @click="editTermLine(row.key)"
                                                    class="px-2 py-0.5 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition">{{ __('common.edit') }}</button>
                                        </div>
                                    </div>
                                </li>
                            </template>
                        </ul>
                        <button type="button" x-show="section.more" x-cloak @click="showMoreTermLines(section.id)"
                                class="mt-2 px-3 py-1 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition">{{ __('editor.show_more') }}</button>
                    </section>
                </template>
            </div>
            </div>
            <div class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-gray-700 px-4 py-3 sm:px-6 sm:py-4">
            <p class="mr-auto text-sm text-amber-300" x-show="termLinesNotice" x-cloak x-text="termLinesNoticeText"></p>
            <button type="button" @click="closeTerm()"
                    class="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg transition">
                <span x-show="termEdit === null">{{ __('editor.close') }}</span><span x-show="termEdit !== null" x-cloak>{{ __('common.cancel') }}</span>
            </button>
            <button type="button" x-show="termEdit !== null" x-cloak @click="applyTerm()" :disabled="termApplyCount === 0 || termFieldProblems.count > 0"
                    class="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg transition disabled:opacity-50 disabled:cursor-not-allowed">
                <span>{{ __('editor.apply') }}</span><span x-show="termApplyCount > 0"> (<span x-text="termApplyCount"></span>)</span>
            </button>
            </div>
        </section>

        {{-- ── A line, or a field that is not a line (a description) ───── --}}
        <section x-show="editModal.open" x-cloak data-panel="edit" @pop('pane')
                 :inert="!workspaceTopIs('edit')"
                 :class="workspaceTopIs('edit') ? 'order-last flex' : (workspaceUnderIs('edit') ? 'order-first hidden @min-[54rem]/ws:flex' : 'hidden')"
                 class="pointer-events-auto relative max-h-full w-full min-w-0 max-w-[64rem] flex-col overflow-hidden rounded-lg border border-gray-700 bg-gray-800 shadow-xl"
                 @keydown.ctrl.enter="saveEditModal()">
            <button type="button" x-show="!workspaceTopIs('edit')" x-cloak @click="returnToUnder()" aria-label="{{ __('common.back') }}"
                    class="absolute inset-0 z-10 cursor-pointer bg-gray-900/40 hover:bg-gray-900/20"></button>
            <div class="shrink-0 border-b border-gray-700 px-4 py-3 sm:px-6 sm:py-4">
                <button type="button" x-show="workspaceDepth > 1 && workspaceTopIs('edit')" x-cloak @click="closeEditModal()"
                        class="mb-2 flex max-w-full items-center gap-2 text-sm text-gray-300 hover:text-white @min-[54rem]/ws:hidden">
                    <i class="fas fa-arrow-left shrink-0"></i><span class="shrink-0">{{ __('common.back') }}</span><span class="truncate text-gray-400" dir="auto" x-text="workspaceBackLabel"></span>
                </button>
                <h3 class="text-lg font-semibold text-white">{{ __('merge.edit_translation') }}</h3>
            </div>
            <div class="editor-scroll min-h-0 flex-1 overflow-y-auto @container/panel" data-panel-body>
                <div class="grid items-start gap-4 px-4 py-4 sm:px-6 @min-[54rem]/panel:grid-cols-2">
                    {{-- The source, WHOLE and with its line breaks, never subject to the display switch: this is the
                         reference you match while typing, and a translation is expected to keep the original's
                         breaks. It scrolls with the panel, so a long text is never cut. --}}
                    <p class="break-words whitespace-pre-wrap rounded-lg border border-transparent bg-gray-900/40 px-4 py-3 text-base leading-6 text-gray-200"
                       x-safe-html="lineHtml(editModal.key)"
                       @mouseup="noteSelection($event, 'modal-key')" @keyup="noteSelection($event, 'modal-key')"></p>
                    <div class="min-w-0" data-field-column>
                        {{-- x-model must target a TOP-LEVEL property: the Alpine CSP build prohibits property
                             assignments (editModal.value = x) --}}
                        <textarea
                            id="editModalTextarea" x-ref="editField"
                            x-model="editModalValue"
                            x-init="watchField($el)"
                            x-effect="fitField($refs.editField, editModalValue, workspaceVersion)"
                            @resize.window="fitField($refs.editField)"
                            @select="noteLineEditSelection($event)" @keyup="noteLineEditSelection($event)" @mouseup="noteLineEditSelection($event)"
                            :dir="textDirection(editModalValue)"
                            class="editor-scroll block min-h-[6.5rem] w-full resize-none overflow-y-auto rounded-lg border border-gray-600 bg-gray-900 px-4 py-3 text-base leading-6 text-white placeholder-gray-500 focus:border-purple-500 focus:ring-1 focus:ring-purple-500"
                            placeholder="{{ __('merge.enter_translation') }}"
                        ></textarea>
                        {{-- What is under the field: the room it leaves is what the field may take (editor-workspace.js `fitField`) --}}
                        <div data-field-rest>
                        <x-editor.line-edit />
                        {{-- 🔴 The placeholder gate, live: the same rule the mod refuses on (resources/js/rules/placeholders.js),
                             compared to the source key. While a problem stands the Save below is greyed and each problem is
                             named here, so the fix happens while the edit is still open — never as a server error after
                             the work is gone (decision of 2026-09-08). --}}
                        <template x-for="problem in editModalProblems">
                            <p class="mt-2 text-xs text-red-400">
                                <i class="fas fa-exclamation-triangle mr-1"></i><span x-text="placeholderProblemText(problem)"></span>
                            </p>
                        </template>
                        </div>
                    </div>
                </div>
            </div>
            <div class="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t border-gray-700 px-4 py-3 sm:px-6 sm:py-4">
                <p class="mr-auto text-xs text-gray-500">
                    <kbd class="rounded bg-gray-700 px-1.5 py-0.5 text-gray-300">Ctrl+Enter</kbd> {{ __('merge.save_shortcut') }} &bull;
                    <kbd class="rounded bg-gray-700 px-1.5 py-0.5 text-gray-300">Esc</kbd> {{ __('merge.cancel_shortcut') }}
                </p>
                <button type="button" @click="closeEditModal()"
                        class="px-4 py-2 text-gray-400 transition hover:text-white">{{ __('common.cancel') }}</button>
                <button type="button" @click="saveEditModal()" :disabled="editModalBlocked" :title="editModalSaveTitle()"
                        class="rounded-lg bg-purple-600 px-4 py-2 text-white transition hover:bg-purple-700 disabled:cursor-not-allowed disabled:bg-gray-600">
                    <i class="fas fa-check mr-1"></i> {{ __('common.save') }}
                </button>
            </div>
        </section>
    </div>
</div>

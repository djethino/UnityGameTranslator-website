@props(['translate' => null])
{{-- The term window (translation-editor.js `openTerm`, editor-term-lines.js): a term's word, its forms and the
     lines whose source cites it. ONE window to see, change and make a term. Opened by a click on the words of
     a term in a cell, on a term row's chip, or by `New term` on a selection; it stands OVER the edit window
     (z above its 50) and Escape closes it alone.

     On the file being WRITTEN, in a file of the format 2, the word and each form are fields, and every line
     whose source cites the term is listed in a section by what was found in its translation. The window says
     what the change does BEFORE it is applied (how many texts change, how many to read again), refuses before
     the click to remove a form a sentence needs, and writes through ONE act — `Apply (N)`, N being the lines
     written, the term's own included. Cancel and Escape write nothing (gestures waiting are said once).
     Anywhere else (a column that is somebody else's, a term that is gone, the format 1) it only reads. The
     three edit screens draw this one component; `$translate`, given by the screen that has the game's AI, is
     the label of the button that asks it for the word. --}}
<div x-show="termWindow.open" x-cloak
     class="fixed inset-0 z-[60] flex items-center justify-center bg-black/70"
     role="dialog" aria-modal="true"
     @click.self="closeTerm()"
     @keydown.escape.window="closeTermOnEscape($event)">
    <div class="bg-gray-800 rounded-lg shadow-xl border border-gray-700 w-full max-w-3xl mx-4 max-h-[88vh] flex flex-col">
        <div class="px-6 py-4 border-b border-gray-700">
            <h3 class="text-lg font-semibold text-cyan-300">{{ __('editor.term') }}</h3>
            <p class="text-sm text-gray-400 font-mono mt-1 break-words whitespace-pre-wrap" x-text="termWindow.key"></p>
            <p class="text-white mt-2 break-words whitespace-pre-wrap" x-show="termWindowData.exists && termEdit === null" x-text="termWindowData.translation"></p>
            <p class="text-sm text-amber-300 mt-2" x-show="!termWindowData.exists">{{ __('editor.term_gone') }}</p>
        </div>
        <div class="px-6 py-4 overflow-y-auto">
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
                                {{-- Said before the click: the button is not there, and this is why --}}
                                <p x-show="form.blocked" x-cloak class="text-xs text-gray-400 mt-1 ml-10" x-text="termFormCitedLine(form)"></p>
                            </li>
                        </template>
                    </ul>
                    <button type="button" @click="addTermForm()"
                            class="mt-2 px-3 py-1.5 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded transition">{{ __('editor.add_form') }}</button>

                    {{-- A new term whose words an existing term already has: said, not refused --}}
                    <p class="mt-3 text-sm text-amber-300" x-show="termEdit.isNew && termSimilar.length > 0" x-cloak>
                        {{ __('editor.new_term_exists') }} <span class="font-mono" x-text="termSimilar.join(', ')"></span>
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
                </div>
            </template>

            {{-- Read only: somebody else's column, or the format 1 --}}
            <div x-show="termEdit === null && termWindowData.forms.length > 0" class="mb-4">
                <h4 class="text-xs uppercase tracking-wide text-gray-400 mb-1">{{ __('editor.term_forms') }}</h4>
                <ul class="space-y-1">
                    <template x-for="form in termWindowData.forms" :key="form.id">
                        <li class="text-sm text-white break-words"><span class="font-mono text-xs text-gray-500 mr-2" x-text="form.id"></span><span x-text="form.text"></span></li>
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
                                <span class="block text-gray-500 font-mono text-xs whitespace-pre-wrap" x-text="use.key"></span>
                                <span class="block text-white whitespace-pre-wrap" x-text="use.text"></span>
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
                                <li tabindex="0" data-term-line @keydown="termLineKey($event, row.key)"
                                    class="rounded border border-gray-700 bg-gray-900/40 p-2 focus:outline-none focus:border-cyan-500">
                                    <div class="flex items-start gap-2">
                                        <button type="button" x-show="row.checkable" role="checkbox" @click="toggleTermLine(row.key)"
                                                :aria-checked="row.checked ? 'true' : 'false'"
                                                class="mt-0.5 w-5 h-5 shrink-0 rounded border border-gray-500 bg-gray-900 text-cyan-300 flex items-center justify-center text-xs leading-none focus:outline-none focus:border-cyan-500">
                                            <i class="fas fa-check" x-show="row.checked"></i>
                                        </button>
                                        <div class="flex-1 min-w-0">
                                            <p class="font-mono text-xs text-gray-500 break-words whitespace-pre-wrap" x-text="row.key"></p>
                                            <div x-show="!row.editing" dir="auto" class="text-white break-words whitespace-pre-wrap"
                                                 x-safe-html="row.html" @mouseup="selectInTermLine(row.key, $event)"></div>
                                            <textarea x-show="row.editing" x-cloak dir="auto" rows="2" :value="termLineText(row.key)" @input="typeTermLine(row.key, $event.target.value)"
                                                      class="w-full bg-gray-900 border border-gray-600 rounded px-2 py-1 text-sm text-white focus:outline-none focus:border-cyan-500"></textarea>

                                            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs">
                                                <span class="px-1.5 py-0.5 rounded bg-gray-700 text-gray-200" x-text="row.label"></span>
                                                <span x-show="row.edited" x-cloak class="px-1.5 py-0.5 rounded border border-dashed border-cyan-300 text-cyan-300" x-text="termLabels.lineEdited"></span>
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
                                                            <span class="font-semibold" x-text="choice.text"></span> <span class="text-gray-400" x-text="choice.context"></span>
                                                        </button>
                                                    </li>
                                                </template>
                                            </ul>

                                            {{-- The words selected are not a writing the term knows: a form of it, or this text's own --}}
                                            <template x-if="row.question !== null">
                                                <div class="mt-2 rounded border border-cyan-700 bg-gray-800 p-2">
                                                    <p class="text-sm text-white"><strong class="text-cyan-300" x-text="row.question.words"></strong></p>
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
        <div class="px-6 py-4 border-t border-gray-700 flex items-center justify-end gap-2">
            <p class="mr-auto text-sm text-amber-300" x-show="termLinesNotice" x-cloak x-text="termLinesNoticeText"></p>
            <button type="button" @click="closeTerm()"
                    class="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg transition">
                <span x-show="termEdit === null">{{ __('editor.close') }}</span><span x-show="termEdit !== null" x-cloak>{{ __('common.cancel') }}</span>
            </button>
            <button type="button" x-show="termEdit !== null" x-cloak @click="applyTerm()" :disabled="termApplyCount === 0"
                    class="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg transition disabled:opacity-50 disabled:cursor-not-allowed">
                <span>{{ __('editor.apply') }}</span><span x-show="termApplyCount > 0"> (<span x-text="termApplyCount"></span>)</span>
            </button>
        </div>
    </div>
</div>

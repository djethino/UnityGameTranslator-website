{{-- The term window (translation-editor.js `openTerm`): a term's word, its forms and the sentences that
     cite it. Opened by a click on the words of a term in a cell, or on a term row's chip; it stands OVER
     the edit window (z above its 50) and Escape closes it alone.

     On the file being WRITTEN, in a file of the format 2, the word and each form are fields: the window
     says what the change does BEFORE it is applied (how many texts change, how many to read again),
     refuses before the click to remove a form a sentence needs, and writes through ONE act — `Apply (N)`,
     N being what changed in it. Cancel and Escape write nothing. Anywhere else (a column that is somebody
     else's, a term that is gone) it only reads. The three edit screens draw this one component. --}}
<div x-show="termWindow.open" x-cloak
     class="fixed inset-0 z-[60] flex items-center justify-center bg-black/70"
     role="dialog" aria-modal="true"
     @click.self="closeTerm()"
     @keydown.escape.window="closeTermOnEscape($event)">
    <div class="bg-gray-800 rounded-lg shadow-xl border border-gray-700 w-full max-w-xl mx-4 max-h-[85vh] flex flex-col">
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
                                   :value="termEdit.key" @input="setTermKey($event.target.value)" @change="refreshTermTexts()"
                                   class="w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white font-mono text-sm focus:outline-none focus:border-cyan-500">
                        </div>
                    </template>
                    <label class="block text-xs uppercase tracking-wide text-gray-400 mb-1" for="term-word">{{ __('editor.term_word') }}</label>
                    <input id="term-word" type="text" dir="auto" autocomplete="off"
                           :value="termEdit.word" @input="setTermWord($event.target.value)"
                           class="w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white focus:outline-none focus:border-cyan-500">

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
            <div x-show="termWindowData.uses.length > 0">
                <h4 class="text-xs uppercase tracking-wide text-gray-400 mb-1">
                    <span x-show="termEdit === null || !termEdit.isNew">{{ __('editor.term_used_in') }}</span>
                    <span x-show="termEdit !== null && termEdit.isNew" x-cloak>{{ __('editor.term_cited_by') }}</span>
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
        </div>
        <div class="px-6 py-4 border-t border-gray-700 flex justify-end gap-2">
            <button type="button" @click="closeTerm()"
                    class="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg transition">
                <span x-show="termEdit === null">{{ __('editor.close') }}</span><span x-show="termEdit !== null" x-cloak>{{ __('common.cancel') }}</span>
            </button>
            <button type="button" x-show="termEdit !== null" x-cloak @click="applyTerm()" :disabled="termEditCount === 0"
                    class="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg transition disabled:opacity-50 disabled:cursor-not-allowed">
                <span>{{ __('editor.apply') }}</span><span x-show="termEditCount > 0"> (<span x-text="termEditCount"></span>)</span>
            </button>
        </div>
    </div>
</div>

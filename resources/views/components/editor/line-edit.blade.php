{{-- What the edit window adds for a sentence of a file of the format 2 (translation-editor.js, rules/line-edit.js).
     Drawn only while the conversation is open: a file of the format 1 never shows any of it. The field above
     stays a bare textarea holding the sentence in clear; this is the preview beside it — the terms in colour,
     the ones waiting for an answer, the ones lost and why — and the acts a person has on them. A control that
     cannot act is not drawn. --}}
<div x-show="lineEdit !== null" x-cloak class="mt-3 space-y-2">
    <div class="rounded-lg border border-gray-700 bg-gray-900/60 px-3 py-2">
        <p class="text-xs uppercase tracking-wide text-gray-400 mb-1">{{ __('editor.preview') }}</p>
        <p class="text-white break-words whitespace-pre-wrap editor-text" x-safe-html="lineEditHtml"></p>

        <ul class="mt-2 space-y-1" x-show="lineEditView !== null && lineEditView.passages.length > 0">
            <template x-for="passage in (lineEditView === null ? [] : lineEditView.passages)" :key="passage.index">
                <li class="flex items-center gap-2 text-xs">
                    <span class="text-cyan-300 font-semibold break-words" x-text="passage.term"></span>
                    <button type="button" @click="unlinkLineEditPassage(passage.index)"
                            class="ml-auto shrink-0 px-2 py-0.5 rounded bg-gray-700 hover:bg-gray-600 text-gray-200 transition">{{ __('editor.unlink') }}</button>
                </li>
            </template>
        </ul>

        <p class="mt-2 text-xs text-cyan-300" x-show="lineEditView !== null && lineEditView.pending">{{ __('editor.pending_hint') }}</p>

        <ul class="mt-2 space-y-1" x-show="lineEditView !== null && lineEditView.lost.length > 0">
            <template x-for="lost in (lineEditView === null ? [] : lineEditView.lost)" :key="lost.words + lost.reason">
                <li class="text-xs text-amber-300 break-words">
                    <span class="font-semibold" x-text="lost.words"></span>
                    <span x-show="lost.reason === 'Deleted'">— {{ __('editor.lost_deleted') }}</span>
                    <span x-show="lost.reason === 'Straddled'">— {{ __('editor.lost_straddled') }}</span>
                    <span x-show="lost.reason === 'EntryGone'">— {{ __('editor.lost_entry_gone') }}</span>
                </li>
            </template>
        </ul>
    </div>

    {{-- Terms the source cites and this text does not write (conception §4.1), said under the field --}}
    <ul class="space-y-0.5" x-show="lineEditNotUsed.length > 0" x-cloak>
        <template x-for="item in lineEditNotUsed" :key="item.term">
            <li class="text-xs text-amber-300 break-words"><i class="fas fa-triangle-exclamation mr-1"></i><span x-text="item.text"></span></li>
        </template>
    </ul>

    <div class="flex flex-wrap items-center gap-2" x-show="lineEditHasSelection || lineEditHasReview" x-cloak>
        <button type="button" x-show="lineEditHasSelection" @click="openTermPicker()"
                class="px-3 py-1 text-xs rounded bg-cyan-700 hover:bg-cyan-600 text-white transition">{{ __('editor.link_to_term') }}</button>
        <button type="button" x-show="lineEditHasSelection" @click="openNewTerm()"
                class="px-3 py-1 text-xs rounded bg-gray-700 hover:bg-gray-600 text-white transition">{{ __('editor.new_term') }}</button>
        <button type="button" x-show="lineEditHasReview" @click="markLineEditRead()"
                class="px-3 py-1 text-xs rounded bg-gray-700 hover:bg-gray-600 text-gray-200 transition">{{ __('editor.mark_as_read') }}</button>
    </div>

    <div x-show="termPicker.open" x-cloak class="rounded-lg border border-cyan-700 bg-gray-900 p-2">
        <input type="text" x-model="termPicker.query" :dir="textDirection(termPicker.query)"
               placeholder="{{ __('editor.term_search') }}"
               class="w-full px-3 py-1.5 bg-gray-800 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:border-cyan-500">
        <ul class="editor-scroll mt-2 max-h-40 overflow-y-auto space-y-1">
            <template x-for="term in termPickerResults.items" :key="term.key">
                <li>
                    <button type="button" @click="pickTerm(term.key)"
                            class="w-full text-left px-2 py-1 rounded hover:bg-gray-800 text-sm text-white break-words">
                        <span class="text-cyan-300" x-text="term.key"></span>
                        <span class="text-gray-400" x-text="term.text"></span>
                    </button>
                </li>
            </template>
        </ul>
        <p class="mt-1 text-xs text-gray-500" x-show="termPickerResults.total > termPickerResults.items.length">
            {{ __('editor.term_search_more') }} (<span x-text="termPickerResults.total"></span>)
        </p>
        <p class="mt-1 text-xs text-gray-500" x-show="termPickerResults.total === 0">{{ __('editor.term_search_none') }}</p>
        <button type="button" @click="closeTermPicker()" class="mt-2 text-xs text-gray-400 hover:text-white">{{ __('editor.term_search_close') }}</button>
    </div>

    <p class="text-xs text-red-400" x-show="lineEditProblem !== ''" x-cloak>
        <i class="fas fa-exclamation-triangle mr-1"></i>
        <span x-show="lineEditProblem === 'text-has-link-marker'">{{ __('editor.problem_marker') }}</span>
        <span x-show="lineEditProblem === 'already-a-term'">{{ __('editor.problem_already_a_term') }}</span>
        <span x-show="lineEditProblem === 'bad-selection'">{{ __('editor.problem_bad_selection') }}</span>
        <span x-show="lineEditProblem === 'answer-first'">{{ __('editor.problem_answer_first') }}</span>
        <span x-show="lineEditProblem === 'nothing-to-read'">{{ __('editor.problem_nothing_to_read') }}</span>
        <span x-show="lineEditProblem === 'refused' && lineEditRefusalIsSlot">{{ __('editor.problem_slot_marker') }}</span>
        <span x-show="lineEditProblem === 'refused' && !lineEditRefusalIsSlot">{{ __('editor.problem_refused') }} <code class="font-mono" x-text="lineEditRefusal"></code></span>
    </p>

    {{-- The question saving asks: the changed words are no written form of the term. One at a time. --}}
    <div x-show="lineEditQuestion !== null" x-cloak class="rounded-lg border border-cyan-500 bg-cyan-950/40 p-3">
        <p class="text-sm text-white" x-safe-html="lineEditQuestionHtml"></p>
        <div class="mt-2 flex flex-wrap gap-2">
            <button type="button" @click="answerLineEdit('AllTexts')"
                    class="px-3 py-1.5 text-sm rounded bg-cyan-700 hover:bg-cyan-600 text-white transition">{{ __('editor.all_texts') }}</button>
            <button type="button" @click="answerLineEdit('OnlyThisText')"
                    class="px-3 py-1.5 text-sm rounded bg-gray-700 hover:bg-gray-600 text-white transition">{{ __('editor.only_this_text') }}</button>
        </div>
    </div>
</div>

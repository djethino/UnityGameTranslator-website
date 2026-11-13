{{-- The term window, READ ONLY: a term's translation, its forms and the sentences that cite it
     (translation-editor.js `openTerm`). Opened by a click on the words of a term in a cell; it stands
     OVER the edit window (z above its 50) and Escape closes it alone. No act in it: nothing here writes. --}}
<div x-show="termWindow.open" x-cloak
     class="fixed inset-0 z-[60] flex items-center justify-center bg-black/70"
     role="dialog" aria-modal="true"
     @click.self="closeTerm()"
     @keydown.escape.window="closeTermOnEscape($event)">
    <div class="bg-gray-800 rounded-lg shadow-xl border border-gray-700 w-full max-w-xl mx-4 max-h-[85vh] flex flex-col">
        <div class="px-6 py-4 border-b border-gray-700">
            <h3 class="text-lg font-semibold text-cyan-300">{{ __('editor.term') }}</h3>
            <p class="text-sm text-gray-400 font-mono mt-1 break-words whitespace-pre-wrap" x-text="termWindow.key"></p>
            <p class="text-white mt-2 break-words whitespace-pre-wrap" x-show="termWindowData.exists" x-text="termWindowData.translation"></p>
            <p class="text-sm text-amber-300 mt-2" x-show="!termWindowData.exists">{{ __('editor.term_gone') }}</p>
        </div>
        <div class="px-6 py-4 overflow-y-auto">
            <div x-show="termWindowData.forms.length > 0" class="mb-4">
                <h4 class="text-xs uppercase tracking-wide text-gray-400 mb-1">{{ __('editor.term_forms') }}</h4>
                <ul class="space-y-1">
                    <template x-for="form in termWindowData.forms" :key="form.id">
                        <li class="text-sm text-white break-words"><span class="font-mono text-xs text-gray-500 mr-2" x-text="form.id"></span><span x-text="form.text"></span></li>
                    </template>
                </ul>
            </div>
            <div x-show="termWindowData.uses.length > 0">
                <h4 class="text-xs uppercase tracking-wide text-gray-400 mb-1">
                    {{ __('editor.term_used_in') }} (<span x-text="termWindowData.uses.length"></span>)
                </h4>
                <ul class="space-y-2">
                    <template x-for="use in termWindowData.uses" :key="use.key">
                        <li class="text-sm break-words">
                            <span class="block text-gray-500 font-mono text-xs whitespace-pre-wrap" x-text="use.key"></span>
                            <span class="block text-white whitespace-pre-wrap" x-text="use.text"></span>
                        </li>
                    </template>
                </ul>
            </div>
        </div>
        <div class="px-6 py-4 border-t border-gray-700 flex justify-end">
            <button type="button" @click="closeTerm()"
                    class="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg transition">{{ __('editor.close') }}</button>
        </div>
    </div>
</div>

{{-- A row that is a TERM of the file being written: a chip with how many texts cite it, which opens its
     window (translation-editor.js `rowIsTerm`, `termCiteCount`, `openTermOf`). On the cell of the file
     being written, beside « Needs review ». --}}
<button type="button" x-show="rowIsTerm(key)" x-cloak @click.stop="openTermOf(key)"
        class="inline-block mb-1 px-1.5 py-0.5 rounded border border-cyan-500 text-cyan-300 text-xs hover:bg-cyan-900/40"
        title="{{ __('editor.term_used_in') }}">
    <i class="fas fa-book mr-1"></i>{{ __('editor.term') }} <span class="tabular-nums" x-text="termCiteCount(key)"></span>
</button>

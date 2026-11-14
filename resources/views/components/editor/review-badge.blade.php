{{-- « Needs review »: a term of this row changed after its sentence was written. Beside the placeholder
     warning, on the cell of the file being written. The same words as the filter, and the same
     amber-free shape: an outlined chip with an icon, so it reads without the hue
     (translation-editor.js `rowNeedsReview`). --}}
<button type="button" x-show="rowNeedsReview(key)" x-cloak @click.stop="openToRead(key)"
      class="inline-block mb-1 px-1.5 py-0.5 rounded border border-dashed border-cyan-300 text-cyan-300 text-xs hover:bg-cyan-900/40"
      title="{{ __('editor.review_tooltip') }}">
    <i class="fas fa-rotate mr-1"></i>{{ __('editor.review_badge') }}
</button>

@props(['side'])
{{-- The same words and the same tag as the target, and other links or forms behind them: nothing to
     underline in the words, so the cell says it (translation-editor.js `fieldsDifferKind`). A dashed grey
     chip — no hue, so it is not taken for « Needs review ». `side` is the JS expression naming the column. --}}
<span x-show="fieldsDifferText(key, {!! $side !!}) !== ''" x-cloak
      class="inline-block mb-1 px-1.5 py-0.5 rounded border border-dashed border-gray-400 text-gray-300 text-xs"
      :title="termLabels.differsHint"
      x-text="fieldsDifferText(key, {!! $side !!})"></span>

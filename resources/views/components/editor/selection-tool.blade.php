{{-- The button that appears by a selection in a KEY (the game's text): « New term », or « Open term » when
     the words already are one (translation-editor.js `noteSelection`, rules/selection-action.js). One
     component, drawn once on each of the three screens. `mousedown` is held back so that the click neither
     takes the focus nor undoes the selection; the key T does the same, said in the tooltip. Above the edit
     window (z 50), under the term window (z 60). --}}
<div x-show="selectionTool.visible" x-cloak class="fixed z-[55]" :style="selectionToolStyle">
    <button type="button" @mousedown.prevent @click="useSelectionTool()" :title="selectionToolTip"
            class="px-2.5 py-1 text-xs rounded shadow-lg bg-cyan-700 hover:bg-cyan-600 text-white border border-cyan-500 transition">
        <span x-show="selectionTool.action === 'new-term'">{{ __('editor.new_term') }}</span>
        <span x-show="selectionTool.action === 'open-term'" x-cloak>{{ __('editor.open_term') }}</span>
    </button>
</div>

{{-- The end of the road of « Needs review »: the filter is on and nothing is left to read again. Said in the
     place the rows were, so that an empty grid reads as done and not as broken. --}}
<p class="mt-2 text-cyan-300" x-show="filters.reviewOnly && tagCounts.review === 0" x-cloak>
    <i class="fas fa-check mr-1"></i>{{ __('editor.review_done') }}
</p>

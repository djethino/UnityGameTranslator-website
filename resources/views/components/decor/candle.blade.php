@props(['number'])
{{-- A birthday candle in the shape of the year, in place of the banner's megaphone. --}}
<svg class="shrink-0 w-auto h-10" viewBox="0 0 {{ 10 + 16 * strlen((string) $number) }} 44" aria-hidden="true">
    @php $middle = 5 + 8 * strlen((string) $number); @endphp
    <circle cx="{{ $middle }}" cy="8" r="8" fill="#fbbf24" opacity="0.22"/>
    <path class="candle-flame" d="M{{ $middle }} 0 C{{ $middle + 5 }} 5 {{ $middle + 4 }} 12 {{ $middle }} 12 C{{ $middle - 4 }} 12 {{ $middle - 5 }} 5 {{ $middle }} 0 Z" fill="#fbbf24"/>
    <path d="M{{ $middle }} 11 V16" stroke="#e9d5ff" stroke-width="1.6" stroke-linecap="round"/>
    <text x="{{ $middle }}" y="42" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="34"
          fill="#f3e8ff" stroke="#fbbf24" stroke-width="1.4" paint-order="stroke">{{ $number }}</text>
</svg>

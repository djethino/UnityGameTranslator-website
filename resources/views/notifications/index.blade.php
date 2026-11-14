@extends('layouts.app')

@section('title', __('notif.page_title') . ' - UnityGameTranslator')

@section('content')
<div class="max-w-3xl mx-auto">
    <div class="flex items-center justify-between mb-6">
        <h1 class="text-2xl font-bold text-white">
            <i class="fas fa-bell mr-2 text-purple-400"></i>{{ __('notif.page_title') }}
        </h1>
        @if($notifications->total() > 0)
        <form method="POST" action="{{ route('notifications.read-all') }}">
            @csrf
            <button type="submit" class="text-sm text-gray-400 hover:text-white transition">
                <i class="fas fa-check-double mr-1"></i>{{ __('notif.mark_all_read') }}
            </button>
        </form>
        @endif
    </div>

    @if($notifications->isEmpty())
        <div class="bg-gray-800 rounded-lg p-8 border border-gray-700 text-center text-gray-400">
            <i class="fas fa-bell-slash text-3xl mb-3 block"></i>
            {{ __('notif.empty') }}
        </div>
    @else
        <div class="space-y-3">
            @foreach($notifications as $notification)
                @php
                    $data = $notification->data;
                    $type = $data['type'] ?? '';
                    $isUnread = is_null($notification->read_at);
                @endphp
                <div class="bg-gray-800 rounded-lg p-4 border {{ $isUnread ? 'border-purple-500/60' : 'border-gray-700' }} flex items-start gap-3">
                    <div class="mt-1">
                        @if($type === 'branch_submitted')
                            <i class="fas fa-code-branch text-blue-400"></i>
                        @elseif($type === 'branch_merged')
                            <i class="fas fa-code-merge text-green-400"></i>
                        @elseif($type === 'branch_orphaned')
                            <i class="fas fa-unlink text-red-400"></i>
                        @elseif($type === 'branches_closed')
                            <i class="fas fa-lock text-amber-400"></i>
                        @elseif($type === 'main_moved_game')
                            <i class="fas fa-exchange-alt text-amber-400"></i>
                        @elseif($type === 'translation_delisted' || $type === 'main_delisted')
                            <i class="fas fa-eye-slash text-amber-400"></i>
                        @elseif($type === 'announcement')
                            <i class="fas fa-bullhorn text-purple-400"></i>
                        @else
                            <i class="fas fa-bell text-gray-400"></i>
                        @endif
                    </div>
                    <div class="flex-1 min-w-0">
                        <p class="text-gray-200 text-sm">
                            @if($type === 'branch_submitted')
                                {{ trans_choice('notif.branch_submitted', $data['count'] ?? 1, [
                                    'count' => $data['count'] ?? 1,
                                    'game' => $data['game_name'] ?? '?',
                                    'lang' => $data['target_language'] ?? '?',
                                    'user' => $data['last_contributor'] ?? '?',
                                ]) }}
                            @elseif($type === 'branch_merged')
                                {{ trans_choice('notif.branch_merged', $data['merged_count'] ?? 1, [
                                    'count' => $data['merged_count'] ?? 1,
                                    'game' => $data['game_name'] ?? '?',
                                    'lang' => $data['target_language'] ?? '?',
                                    'owner' => $data['owner_username'] ?? '?',
                                ]) }}
                                {{-- The terms among those lines, told on a second line when there are some.
                                     Absent on a notification sent before it existed: nothing is shown. --}}
                                @if(($data['merged_terms'] ?? 0) > 0)
                                    <span class="mt-0.5 block text-xs text-gray-400">{{ __('notif.merged_terms', ['count' => $data['merged_terms']]) }}</span>
                                @endif
                            @elseif($type === 'branch_orphaned')
                                {{ __('notif.branch_orphaned', [
                                    'game' => $data['game_name'] ?? '?',
                                    'lang' => $data['target_language'] ?? '?',
                                ]) }}
                            @elseif($type === 'branches_closed')
                                {{ __('notif.branches_closed', [
                                    'game' => $data['game_name'] ?? '?',
                                    'lang' => $data['target_language'] ?? '?',
                                    'owner' => $data['owner_username'] ?? '?',
                                ]) }}
                            @elseif($type === 'main_moved_game')
                                {{ __('notif.main_moved_game', [
                                    'owner' => $data['owner_username'] ?? '?',
                                    'lang' => $data['target_language'] ?? '?',
                                    'from' => $data['from_game'] ?? '?',
                                    'to' => $data['game_name'] ?? '?',
                                ]) }}
                            @elseif($type === 'translation_delisted')
                                {{ __('notif.translation_delisted', [
                                    'game' => $data['game_name'] ?? '?',
                                    'lang' => $data['target_language'] ?? '?',
                                ]) }}
                                @if(($data['waiting_branches'] ?? 0) > 0)
                                    {{ trans_choice('notif.delisted_waiting', $data['waiting_branches'], [
                                        'count' => $data['waiting_branches'],
                                    ]) }}
                                @endif
                            @elseif($type === 'main_delisted')
                                {{ __('notif.main_delisted', [
                                    'game' => $data['game_name'] ?? '?',
                                    'lang' => $data['target_language'] ?? '?',
                                ]) }}
                            @elseif($type === 'announcement')
                                {{-- Same reading as the site-wide banner in layouts/app.blade.php:
                                     the message is typed in a textarea, so the line breaks are the
                                     author's and HTML would collapse them. One announcement, two
                                     places, one shape. --}}
                                <span class="font-semibold">{{ $data['title'] ?? '' }}</span><br>
                                <span class="text-gray-300 whitespace-pre-line">{{ $data['body'] ?? '' }}</span>
                            @else
                                {{ $data['message'] ?? '' }}
                            @endif
                        </p>
                        <div class="flex items-center gap-4 mt-2 text-xs">
                            <span class="text-gray-500">{{ $notification->created_at->diffForHumans() }}</span>
                            @if($type === 'branch_submitted' && !empty($data['uuid']))
                                <a href="{{ route('translations.merge', $data['uuid']) }}" class="text-purple-400 hover:text-purple-300">
                                    {{ __('notif.review_now') }} →
                                </a>
                            @elseif($type === 'branch_merged' && !empty($data['game_slug']))
                                <a href="{{ route('games.show', $data['game_slug']) }}" class="text-purple-400 hover:text-purple-300">
                                    {{ __('notif.see_translation') }} →
                                </a>
                            @elseif($type === 'translation_delisted' && !empty($data['translation_id']))
                                <a href="{{ route('translations.dashboard', $data['translation_id']) }}" class="text-purple-400 hover:text-purple-300">
                                    {{ __('notif.see_translation') }} →
                                </a>
                            @elseif($type === 'branch_orphaned' && !empty($data['translation_id']))
                                {{-- Straight to the dashboard: that is where "become independent"
                                     lives, with its warning and its confirmation. --}}
                                <a href="{{ route('translations.dashboard', $data['translation_id']) }}" class="text-purple-400 hover:text-purple-300">
                                    {{ __('notif.take_it_over') }} →
                                </a>
                            @elseif($type === 'announcement' && !empty($data['link']))
                                <a href="{{ $data['link'] }}" class="text-purple-400 hover:text-purple-300" rel="noopener">
                                    {{ __('notif.learn_more') }} →
                                </a>
                            @endif
                        </div>
                    </div>
                    {{-- ⚠ The two acts sit together, in the order they are used: read it, then be
                         done with it. Both are icon-only like everything else on this row, and the
                         second is the quieter of the two — removing is the rarer intent. --}}
                    <div class="flex items-center gap-2">
                        @if($isUnread)
                        <form method="POST" action="{{ route('notifications.read', $notification->id) }}">
                            @csrf
                            <button type="submit" class="text-gray-500 hover:text-white transition" title="{{ __('notif.mark_read') }}">
                                <i class="fas fa-check"></i>
                            </button>
                        </form>
                        @endif
                        {{-- Confirmed, because it cannot be undone and the message is the only copy.
                             Through the delegated data-confirm listener, like every other
                             irreversible act on this site — no script of its own, no nonce. --}}
                        <form method="POST" action="{{ route('notifications.destroy', $notification->id) }}"
                              data-confirm="{{ __('notif.delete_confirm') }}">
                            @csrf
                            @method('DELETE')
                            <button type="submit" class="text-gray-600 hover:text-red-400 transition" title="{{ __('notif.delete') }}">
                                <i class="fas fa-xmark"></i>
                            </button>
                        </form>
                    </div>
                </div>
            @endforeach
        </div>

        <div class="mt-6">
            {{ $notifications->links() }}
        </div>
    @endif
</div>
@endsection

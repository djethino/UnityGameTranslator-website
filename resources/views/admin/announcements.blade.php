@extends('layouts.app')

@section('title', 'Announcements - Admin')

@php
    use App\Models\Announcement;

    $field = 'w-full bg-gray-700 border border-gray-600 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-purple-500';
    $box = 'rounded bg-gray-700 border-gray-600 text-purple-600 focus:ring-purple-500';
    $stateColours = [
        Announcement::DRAFT => 'text-gray-300',
        Announcement::SCHEDULED => 'text-blue-300',
        Announcement::ACTIVE => 'text-green-400',
        Announcement::ENDED => 'text-gray-500',
    ];
    // After a refused form, an unticked box is an answer and not a missing one
    $ticked = fn (string $name, bool $saved) => old('_token') !== null ? (bool) old($name) : $saved;
@endphp

@section('content')
<div class="max-w-5xl mx-auto">
    <h1 class="text-2xl font-bold text-white mb-6">
        <i class="fas fa-bullhorn mr-2 text-purple-400"></i>Announcements
    </h1>

    <div class="bg-gray-800 rounded-lg p-6 border border-gray-700 mb-8">
        <h2 class="text-lg font-semibold text-white mb-4">
            {{ $editing ? 'Edit announcement' : 'New announcement' }}
            @if($editing)
                <span class="text-sm font-normal ml-2 {{ $stateColours[$editing->state()] }}">{{ $editing->state() }}</span>
            @endif
        </h2>

        <form method="POST" action="{{ $editing ? route('admin.announcements.update', $editing) : route('admin.announcements.store') }}" class="space-y-4">
            @csrf
            @if($editing) @method('PUT') @endif
            <div>
                <label class="block text-sm text-gray-300 mb-1" for="ann-title">Title</label>
                <input id="ann-title" name="title" type="text" required maxlength="150" value="{{ old('title', $editing?->title) }}" class="{{ $field }}">
                <p class="text-gray-500 text-xs mt-1">The mod's window shows only the title and the link.</p>
                @error('title')<p class="text-red-400 text-sm mt-1">{{ $message }}</p>@enderror
            </div>
            <div>
                <label class="block text-sm text-gray-300 mb-1" for="ann-body">Message</label>
                <textarea id="ann-body" name="body" required maxlength="2000" rows="4" class="{{ $field }}">{{ old('body', $editing?->body) }}</textarea>
                @error('body')<p class="text-red-400 text-sm mt-1">{{ $message }}</p>@enderror
            </div>
            <div>
                <label class="block text-sm text-gray-300 mb-1" for="ann-link">Link (optional)</label>
                <input id="ann-link" name="link" type="url" maxlength="500" value="{{ old('link', $editing?->link) }}" placeholder="https://..." class="{{ $field }}">
                @error('link')<p class="text-red-400 text-sm mt-1">{{ $message }}</p>@enderror
            </div>

            {{-- Shown in the admin's own time zone, sent as an instant: components/local-dates.js --}}
            <div class="grid sm:grid-cols-2 gap-4">
                @foreach([['starts_at', 'Start (optional)', $editing?->published_at], ['ends_at', 'End (optional)', $editing?->expires_at]] as [$name, $label, $saved])
                <div>
                    <label class="block text-sm text-gray-300 mb-1" for="ann-{{ $name }}">{{ $label }}</label>
                    <input id="ann-{{ $name }}" type="datetime-local" data-local-date="{{ $name }}" class="{{ $field }} [color-scheme:dark]">
                    <input type="hidden" name="{{ $name }}" value="{{ old($name, $saved?->toIso8601ZuluString()) }}">
                    @error($name)<p class="text-red-400 text-sm mt-1">{{ $message }}</p>@enderror
                </div>
                @endforeach
                <p class="sm:col-span-2 text-gray-500 text-xs -mt-2">
                    Time zone: <span data-local-zone>UTC</span>. No end: the announcement stays active until you deactivate it.
                </p>
            </div>

            <label class="flex items-center gap-2 text-sm text-gray-300">
                <input type="checkbox" name="show_banner" value="1" @checked($ticked('show_banner', $editing?->show_banner ?? true)) class="{{ $box }}">
                Show a banner on the site, for visitors too
            </label>
            <div class="flex flex-wrap items-center gap-3 text-sm text-gray-300">
                <label for="ann-decor">Decor, with the banner</label>
                <select id="ann-decor" name="decor" class="bg-gray-700 border border-gray-600 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-purple-500">
                    <option value="">None</option>
                    @foreach(Announcement::DECORS as $value => $name)
                        <option value="{{ $value }}" @selected(old('decor', $editing?->decor) === $value)>{{ $name }}</option>
                    @endforeach
                </select>
            </div>
            @if($editing?->notified_at)
                <p class="text-sm text-gray-400">
                    <i class="fas fa-check mr-1 text-green-400"></i>Users notified on
                    <time datetime="{{ $editing->notified_at->toIso8601ZuluString() }}" data-local-time>{{ $editing->notified_at->format('Y-m-d H:i') }} UTC</time>.
                    Changes are not sent again.
                </p>
            @else
                <label class="flex items-center gap-2 text-sm text-gray-300">
                    <input type="checkbox" name="notify" value="1" @checked($ticked('notify', $editing?->notify ?? true)) class="{{ $box }}">
                    Notify all users, on the site and in the mod. Sent once, when the announcement starts.
                </label>
            @endif

            <div class="flex flex-wrap items-center gap-3 pt-2">
                <button type="submit" class="bg-purple-600 hover:bg-purple-700 text-white font-semibold px-6 py-2 rounded-lg transition">
                    {{ $editing ? 'Save' : 'Save draft' }}
                </button>
                <button type="submit" name="then" value="preview" class="bg-gray-700 hover:bg-gray-600 text-white px-6 py-2 rounded-lg transition">
                    Save and preview
                </button>
                @if($editing)
                    <a href="{{ route('admin.announcements') }}" class="text-gray-400 hover:text-white text-sm">Cancel</a>
                @endif
            </div>
        </form>
    </div>

    <div class="bg-gray-800 rounded-lg border border-gray-700 overflow-x-auto">
        <table class="w-full text-sm">
            <thead class="bg-gray-700 text-left text-gray-300">
                <tr>
                    <th class="px-4 py-3">Title</th>
                    <th class="px-4 py-3">Status</th>
                    <th class="px-4 py-3">Start and end</th>
                    <th class="px-4 py-3">Banner</th>
                    <th class="px-4 py-3">Notified</th>
                    <th class="px-4 py-3"></th>
                </tr>
            </thead>
            <tbody class="text-gray-300">
                @forelse($announcements as $announcement)
                @php $state = $announcement->state(); @endphp
                <tr class="border-t border-gray-700 align-top">
                    <td class="px-4 py-3 min-w-56">
                        <span class="font-medium text-white">{{ $announcement->title }}</span>
                        <p class="text-gray-400 text-xs mt-1 line-clamp-2">{{ $announcement->body }}</p>
                    </td>
                    <td class="px-4 py-3 whitespace-nowrap {{ $stateColours[$state] }}">
                        {{ $state }}
                        @if($state === Announcement::ACTIVE && $announcement->show_banner && $showing && ! $showing->is($announcement))
                            <p class="text-xs text-amber-300 mt-1 whitespace-normal">Hidden by a more recent banner</p>
                        @endif
                    </td>
                    <td class="px-4 py-3 whitespace-nowrap">
                        @foreach([$announcement->published_at, $announcement->expires_at] as $date)
                            <p>
                                @if($date)
                                    <time datetime="{{ $date->toIso8601ZuluString() }}" data-local-time>{{ $date->format('Y-m-d H:i') }} UTC</time>
                                @else
                                    —
                                @endif
                            </p>
                        @endforeach
                    </td>
                    <td class="px-4 py-3">
                        {{ $announcement->show_banner ? 'Yes' : 'No' }}
                        @if($announcement->decor)<p class="text-xs text-gray-400 mt-1">{{ Announcement::DECORS[$announcement->decor] ?? $announcement->decor }}</p>@endif
                    </td>
                    <td class="px-4 py-3">{{ $announcement->notified_at ? 'Yes' : ($announcement->notify ? 'When it starts' : 'No') }}</td>
                    <td class="px-4 py-3">
                        <div class="flex justify-end items-center gap-3 text-xs whitespace-nowrap">
                            @if($state === Announcement::DRAFT)
                                @if($announcement->startsLater())
                                <form method="POST" action="{{ route('admin.announcements.schedule', $announcement) }}">
                                    @csrf
                                    <button type="submit" class="text-blue-300 hover:text-blue-200" title="Starts by itself at its start date">Schedule</button>
                                </form>
                                @endif
                            @endif
                            @if($state === Announcement::DRAFT || $state === Announcement::SCHEDULED)
                                @if($announcement->hasEnded())
                                    <span class="text-gray-500" title="The end date has passed. Change it first.">Activate</span>
                                @else
                                <form method="POST" action="{{ route('admin.announcements.activate', $announcement) }}"
                                      @if($announcement->notify && ! $announcement->notified_at) data-confirm="Activate now? All users are notified." @endif>
                                    @csrf
                                    <button type="submit" class="text-green-400 hover:text-green-300" title="Starts now">Activate</button>
                                </form>
                                @endif
                            @endif
                            @if($state === Announcement::ACTIVE || $state === Announcement::SCHEDULED)
                                <form method="POST" action="{{ route('admin.announcements.deactivate', $announcement) }}">
                                    @csrf
                                    <button type="submit" class="text-amber-300 hover:text-amber-200" title="Back to draft. Notifications already sent remain.">Deactivate</button>
                                </form>
                            @endif
                            @if($announcement->show_banner)
                                <a href="{{ route('admin.announcements.preview', $announcement) }}" class="text-purple-400 hover:text-purple-300">Preview</a>
                            @endif
                            <a href="{{ route('admin.announcements.edit', $announcement) }}" class="text-purple-400 hover:text-purple-300">Edit</a>
                            @if($state === Announcement::DRAFT)
                                <form method="POST" action="{{ route('admin.announcements.delete', $announcement) }}" data-confirm="Delete this draft?">
                                    @csrf @method('DELETE')
                                    <button type="submit" class="text-red-400 hover:text-red-300">Delete</button>
                                </form>
                            @endif
                        </div>
                    </td>
                </tr>
                @empty
                <tr><td colspan="6" class="px-4 py-6 text-center text-gray-500">No announcements yet.</td></tr>
                @endforelse
            </tbody>
        </table>
    </div>

    <div class="mt-4">{{ $announcements->links() }}</div>
</div>
@endsection

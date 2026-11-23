@props(['class' => 'mb-4'])

{{--
    What a paid online service costs — said at EVERY place of the documentation where an AI service, Google or DeepL can be chosen
    (user, 2026-11-23: « on le met à chaque fois, on veut pas être responsable si un utilisateur perd de l'argent en utilisant des api
    online payantes »). One component, one key: the sentence is the socle's (common/Endpoints.OnlineCost), which the mod and UGT Manager
    show word for word; docs.online_cost_warning is its translation, never a second wording.
--}}
<div {{ $attributes->merge(['class' => 'callout callout-warning ' . $class]) }}>
    <p class="text-sm text-gray-300">
        <i class="fas fa-coins text-yellow-400 mr-2"></i>
        <strong>{{ __('docs.online_cost_title') }}</strong><br>
        {{ __('docs.online_cost_warning') }}
    </p>
</div>

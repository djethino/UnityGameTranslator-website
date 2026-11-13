<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MergePreviewToken;
use App\Models\Translation;
use App\Services\SsePublisher;
use App\Support\TranslationFormat;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class MergePreviewController extends Controller
{
    /**
     * Initialize a merge preview session from the mod.
     *
     * POST /api/v1/merge-preview/init
     * Body: { "translation_id": 123, "local_content": {...} }
     *
     * Returns a token that the mod can use to open the merge preview page in browser.
     */
    public function init(Request $request): JsonResponse
    {
        $request->validate([
            'translation_id' => 'required|integer|exists:translations,id',
            'local_content' => 'required|array',
            'destination' => 'sometimes|in:server,local',
        ]);

        $user = $request->user();
        $translation = Translation::findOrFail($request->translation_id);
        $destination = $request->input('destination', MergePreviewToken::DESTINATION_SERVER);

        // Ownership is what publishing requires — not what comparing requires. A comparison
        // whose result only goes back to the mod writes nothing here, so it is allowed against
        // any translation the caller could already download; that is how a branch gets to
        // compare itself with its Main, which ownership made impossible.
        if ($destination === MergePreviewToken::DESTINATION_LOCAL) {
            if (!$translation->isReadableBy($user)) {
                return response()->json([
                    'error' => 'This translation is not available for comparison.',
                ], 403);
            }
        } elseif ((int) $translation->user_id !== (int) $user->id) {
            return response()->json([
                'error' => 'You can only merge preview your own translations.',
            ], 403);
        }

        // 🔴 **Never a translation the client cannot read** — the wall of the download, which this
        // route went around: the comparison hands lines of this translation back to the mod
        // (`apply-local`), or lays the player's own over it (`apply`), and a mod released before
        // the format 2 would read a marker as text and write the file back as format 1. Refused
        // BEFORE a token exists, for both destinations (App\Support\TranslationFormat).
        if (!TranslationFormat::reads(TranslationFormat::of($request), $translation->format_version)) {
            return response()->json([
                'error' => 'FormatTooNew',
                'message' => TranslationFormat::TOO_NEW,
                'format_version' => $translation->format_version,
            ], 409);
        }

        // Create the token with local content
        $token = MergePreviewToken::createForUser(
            $user->id,
            $translation->id,
            $request->local_content,
            $destination
        );

        return response()->json([
            'token' => $token->token,
            'url' => route('translations.merge-preview', [
                'translation' => $translation->id,
                'token' => $token->token,
            ]),
            'expires_at' => $token->expires_at->toIso8601String(),
        ]);
    }

    /**
     * Let go of a comparison, from the mod.
     *
     * DELETE /api/v1/merge-preview/{token}
     *
     * 🔴 A comparison describes two exact files. When the mod loads a different translation the
     * question it was asking no longer has a subject — but the page opened in the browser has no
     * way to know that, so it stays there for as long as the tab does, offering to apply a
     * decision to a file nobody holds any more. Measured 2026-09-09: twenty minutes and several
     * translation switches later, the tab was still live.
     *
     * ⚠ The token is checked against the caller, like every other route here: holding a leaked
     * token must not be enough to end somebody's comparison.
     *
     * Idempotent — an already-gone comparison is a success for the caller.
     */
    public function destroy(Request $request, string $token): JsonResponse
    {
        $mergeToken = MergePreviewToken::findForResult($token);

        if ($mergeToken && (int) $mergeToken->user_id === (int) $request->user()->id) {
            SsePublisher::mergePreviewEnded($mergeToken->token);
            $mergeToken->deleteWithFile();
        }

        return response()->json(['ended' => true]);
    }

    /**
     * Hand the arbitrated result back to the mod.
     *
     * GET /api/v1/merge-preview/{token}/result
     *
     * Only exists for comparisons that end in the game: a published one is read back through the
     * ordinary download, since it became the online version. Here nothing was published, so the
     * result lives in the token's own file and this is the only way to it.
     *
     * The token is not a credential on its own — it is checked against the authenticated caller,
     * so holding a leaked token is not enough to read someone's file.
     */
    public function result(Request $request, string $token): JsonResponse
    {
        $mergeToken = MergePreviewToken::findForResult($token);

        if (!$mergeToken || (int) $mergeToken->user_id !== (int) $request->user()->id) {
            return response()->json(['error' => 'Merge result not found or expired.'], 404);
        }

        if (!$mergeToken->isLocalDestination()) {
            return response()->json([
                'error' => 'This comparison was published; download the translation instead.',
            ], 409);
        }

        $path = $mergeToken->getContentFilePath();
        if (!$path) {
            return response()->json(['error' => 'Merge result not found or expired.'], 404);
        }

        return response()->json([
            'translation_id' => $mergeToken->translation_id,
            'content' => json_decode(file_get_contents($path), true),
        ]);
    }
}

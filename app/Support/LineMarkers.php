<?php

namespace App\Support;

/**
 * The markers the format 2 adds to the text of a line, and what they look like — nothing about
 * what they mean (LinkReading) or what a writer owes them (LineWrites).
 *
 * 🔴 A port of `common/LineMarkers.cs`, held to the same cases:
 * resources/corpus/rules/line_markers.json (tests/Unit/LineRulesCorpusTest.php). The three
 * patterns are the `x-markers` of resources/spec/translation-file/schema.json, written once; a
 * marker is never recognised by a looser rule (« [!note] » in a game's text is the game's).
 *
 * N is a canonical decimal number of at most nine digits: no sign, no leading zero.
 */
final class LineMarkers
{
    private const NUMBER = '(0|[1-9][0-9]{0,8})';

    private const NAME = '([^\]\[:=*]+)';

    /** The patterns without delimiter, for a rule that holds them inside a larger one (Placeholders). */
    public const LINK_PATTERN = '\[!g\*' . self::NUMBER . '\]';
    public const CLOSED_SLOT_PATTERN = '\[!L\*' . self::NAME . '(\*)?(?:=' . self::NAME . ')?\]';
    public const OPEN_SLOT_PATTERN = '\[!T\*' . self::NUMBER . '\]';

    /** `[!g*N]` — the text of the link `links[N]` of the same line. */
    public const LINK = '/' . self::LINK_PATTERN . '/u';

    /** `[!L*name]`, `[!L*name*]`, `[!L*name=other]`. */
    public const CLOSED_SLOT = '/' . self::CLOSED_SLOT_PATTERN . '/u';

    /** `[!T*N]` — an open slot. */
    public const OPEN_SLOT = '/' . self::OPEN_SLOT_PATTERN . '/u';

    /**
     * The N of every `[!g*N]`, in reading order, a repeated one repeated.
     *
     * @return list<int>
     */
    public static function linkNumbers(?string $text): array
    {
        return self::numbers(self::LINK, $text);
    }

    /**
     * Every closed slot of the text, in reading order.
     *
     * @return list<array{list: string, repeated: bool, agrees: ?string}>
     */
    public static function closedSlots(?string $text): array
    {
        if ($text === null || $text === '') {
            return [];
        }
        preg_match_all(self::CLOSED_SLOT, $text, $found, PREG_SET_ORDER | PREG_UNMATCHED_AS_NULL);

        return array_map(fn (array $m) => [
            'list' => $m[1],
            'repeated' => ($m[2] ?? null) !== null,
            'agrees' => $m[3] ?? null,
        ], $found);
    }

    /**
     * The N of every `[!T*N]`, in reading order.
     *
     * @return list<int>
     */
    public static function openSlots(?string $text): array
    {
        return self::numbers(self::OPEN_SLOT, $text);
    }

    /**
     * The N of an open-slot reference — what a slot's `agrees` holds when it agrees with an open
     * slot (`T0` gives 0) — or -1 when the text names a list.
     */
    public static function openSlotRef(?string $agrees): int
    {
        if ($agrees !== null && preg_match('/^T' . self::NUMBER . '$/D', $agrees, $m) === 1) {
            return (int) $m[1];
        }

        return -1;
    }

    /** @return list<int> */
    private static function numbers(string $pattern, ?string $text): array
    {
        if ($text === null || $text === '') {
            return [];
        }
        preg_match_all($pattern, $text, $found);

        return array_map('intval', $found[1]);
    }
}

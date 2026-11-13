<?php

namespace App\Support;

/**
 * Do two lines say the same thing? — the question « identical or different » of every count and every
 * column on the site.
 *
 * 🔴 A port of `common/Merge.Same`, held to the `same` and `same_formats` cases of
 * resources/corpus/rules/merge.json (tests/Unit/MergeRulesCorpusTest.php). Not the words alone: the
 * words, the tag AND the fields of the format 2. Two lines with the same words and the same tag but
 * another link are two DIFFERENT lines, settled like two different words.
 *
 * Fields are compared in the canonical form the fingerprint writes (LineFields::held): empty is
 * absent, maps in key order, the refused entries as a set, links in the line's own order.
 */
final class MergeRules
{
    /** @return array{v: mixed, t: string, fields: string} */
    private static function reading(mixed $entry): array
    {
        $line = is_string($entry) ? ['v' => $entry, 't' => 'A'] : (is_array($entry) ? $entry : ['v' => '', 't' => 'A']);
        $tag = $line['t'] ?? null;

        return [
            'v' => $line['v'] ?? null,
            't' => $tag === null || $tag === '' ? 'A' : $tag,
            'fields' => json_encode(LineFields::held($line), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        ];
    }

    /** Same words, same tag (a missing tag reads as A), same fields. */
    public static function same(mixed $a, mixed $b): bool
    {
        $x = self::reading($a);
        $y = self::reading($b);

        return $x['v'] === $y['v'] && $x['t'] === $y['t'] && $x['fields'] === $y['fields'];
    }

    /**
     * The same, for two lines of two live files each of its own format: the words and the tag always,
     * the fields only when BOTH files are of the format 2 (a format 1 file has no opinion about them).
     */
    public static function sameFormats(mixed $a, int $aFormat, mixed $b, int $bFormat): bool
    {
        $x = self::reading($a);
        $y = self::reading($b);

        return $x['v'] === $y['v'] && $x['t'] === $y['t']
            && ($aFormat < 2 || $bFormat < 2 || $x['fields'] === $y['fields']);
    }
}

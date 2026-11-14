<?php

namespace App\Support;

/**
 * The order of the keys of the canonical document a content hash is taken of — written once.
 *
 * 🔴 **UTF-16 code units, as text** (`x-hash-key-order` in resources/spec/translation-file/schema.json;
 * held by the `keys-*` vectors of resources/corpus/rules/sync.json): the order of C#
 * `StringComparer.Ordinal`, with which every published hash was computed. NOT the order of UTF-8 bytes
 * (`SORT_STRING`), of code points, of a culture, and never numeric: PHP turns a key of digits into an
 * integer and its default sort then reads 9 before 10 ("1e3" and "007" are numbers to it too). UTF-8
 * bytes and UTF-16 units differ as soon as one key starts beyond the basic plane (an emoji: D83D…) and
 * another in U+E000–U+FFFF (full-width forms, private use): the first sorts BEFORE in units, AFTER in
 * bytes.
 *
 * Done by comparing the UTF-16BE form of each key bytewise: big-endian makes the byte order of that form
 * the order of its units. Each key is converted ONCE, then sorted natively: a hundred thousand lines.
 *
 * ⚠ A text that is not valid UTF-8 never reaches this (json_decode refuses it); were it to, mbstring
 * reads each bad byte as "?" — the order stays total, nothing raises, no key is lost.
 */
final class KeyOrder
{
    /** What is compared: the key as UTF-16 code units, big-endian. */
    public static function units(string|int $key): string
    {
        return mb_convert_encoding((string) $key, 'UTF-16BE', 'UTF-8');
    }

    /**
     * The map with its keys in the socle's order, values untouched (integer keys stay integer: they
     * are PHP's reading of a text of digits, written back as that text).
     *
     * @param array<int|string, mixed> $map
     * @return array<int|string, mixed>
     */
    public static function sorted(array $map): array
    {
        $keys = array_keys($map);
        $units = array_map([self::class, 'units'], $keys);
        array_multisort($units, SORT_STRING, $keys);

        $out = [];
        foreach ($keys as $key) {
            $out[$key] = $map[$key];
        }

        return $out;
    }

    /**
     * Texts in the socle's order (the `to` of the refused entries of a line).
     *
     * @param list<string> $texts
     * @return list<string>
     */
    public static function sortedTexts(array $texts): array
    {
        $units = array_map([self::class, 'units'], $texts);
        array_multisort($units, SORT_STRING, $texts);

        return array_values($texts);
    }
}

<?php

namespace App\Support;

/**
 * The fields of the format 2 a line can hold beside `v` and `t`, as the fingerprint of a file
 * writes them.
 *
 * 🔴 A port of `Sync.cs` `ContentHash.WriteFormat2`, held to the same vectors: the `v2-*` cases of
 * resources/corpus/rules/sync.json (tests/Unit/CorpusTest.php). The order below is the contract,
 * and it is the FIXED order, never the file's own:
 *
 *   1. `term`    — `true`, only when true.
 *   2. `forms`   — an object, ids in the socle's key order (KeyOrder).
 *   3. `use`     — an object, template ids in the socle's key order (KeyOrder); a value is a form, a form per class
 *                  (an object, classes in that order) or null when it holds nothing.
 *   4. `class`   — an object, template ids in the socle's key order (KeyOrder).
 *   5. `oracle`  — a string, only when not empty.
 *   6. `links`   — an array in the line's own order (the position is the N of `[!g*N]`); each
 *                  link writes `to`, `form`, `case`, `by`, `was`, `own` in that order, only those held
 *                  (`own`: the writing of THIS sentence alone, when a person kept the link but wrote the
 *                  term otherwise here).
 *   7. `unlinked`— an array of `{"to": …}` in the socle's key order on `to`.
 *
 * Nothing here knows what an id looks like: they are opaque strings the corpus gives, so a change
 * of their shape in the socle moves the vectors and not this class.
 *
 * ⚠ **PHP traps this class exists to step around**, each one caught by a vector:
 *  - an object whose keys look like integers (`"1"`, `"10"`) is decoded into an array with INTEGER
 *    keys: re-encoded as is it can become a list, and `ksort` sorts it numerically. Sorted here
 *    with SORT_STRING (byte order) and cast to an object so it stays one;
 *  - « empty » is never `empty()`: `"0"` is empty in PHP and is a form;
 *  - an empty object and an empty list both decode to `[]`, and both mean « not held ».
 *
 * ⚠ **A field is held only when its whole shape conforms**, as the other readers do (the mod's
 * reader of the format 1 ignores what it does not know, and a field of the wrong type is not a
 * field). What is not held is not written. This class does not REFUSE anything: that is the
 * business of the gate that validates a file at upload, which must stop a field of the wrong shape
 * before it gets here, so that « not held » never hides a defect.
 */
final class LineFields
{
    /** The format-2 field names, in the order they are written. */
    public const ORDER = ['term', 'forms', 'use', 'class', 'oracle', 'links', 'unlinked'];

    /** The members of a link, in the order they are written. */
    private const LINK_MEMBERS = ['to', 'form', 'case', 'by', 'was', 'own'];

    /**
     * The held fields of a decoded line, in writing order, ready to be appended after `v` and `t`
     * of the same entry. Empty for a line of the format 1.
     *
     * @param array<string, mixed> $line a decoded line (json_decode(…, true))
     * @return array<string, mixed>
     */
    public static function held(array $line): array
    {
        $out = [];

        if (($line['term'] ?? null) === true) {
            $out['term'] = true;
        }

        $forms = self::stringMap($line['forms'] ?? null);
        if ($forms !== null && $forms !== []) {
            $out['forms'] = self::asObject($forms);
        }

        $use = self::useMap($line['use'] ?? null);
        if ($use !== null && $use !== []) {
            $out['use'] = self::asObject($use);
        }

        $class = self::stringMap($line['class'] ?? null);
        if ($class !== null && $class !== []) {
            $out['class'] = self::asObject($class);
        }

        $oracle = $line['oracle'] ?? null;
        if (is_string($oracle) && $oracle !== '') {
            $out['oracle'] = $oracle;
        }

        $links = self::linkList($line['links'] ?? null);
        if ($links !== null && $links !== []) {
            $out['links'] = $links;
        }

        $unlinked = self::unlinkedList($line['unlinked'] ?? null);
        if ($unlinked !== null && $unlinked !== []) {
            $out['unlinked'] = $unlinked;
        }

        return $out;
    }

    /** Does this decoded line hold any field of the format 2? */
    public static function hasAny(array $line): bool
    {
        return self::held($line) !== [];
    }

    /**
     * An object of strings, keys in the socle's order; null when it is not one. `[]` is the empty
     * object (and the empty list): held as nothing.
     *
     * @return array<string, string>|null
     */
    private static function stringMap(mixed $value): ?array
    {
        if (!is_array($value)) {
            return null;
        }
        foreach ($value as $inner) {
            if (!is_string($inner)) {
                return null;
            }
        }

        return self::byteSorted($value);
    }

    /**
     * `use`: template id → one form (a string), a form per class (an object of strings) or null.
     *
     * @return array<string, mixed>|null
     */
    private static function useMap(mixed $value): ?array
    {
        if (!is_array($value)) {
            return null;
        }
        $out = [];
        foreach ($value as $id => $inner) {
            if ($inner === null || is_string($inner)) {
                $out[$id] = $inner;

                continue;
            }
            $byClass = self::stringMap($inner);
            if ($byClass === null) {
                return null;
            }
            // A value that holds nothing is written null — whether it arrived as `{}` or as `[]`.
            $out[$id] = $byClass === [] ? null : self::asObject($byClass);
        }

        return self::byteSorted($out);
    }

    /**
     * @return list<array<string, string>>|null
     */
    private static function linkList(mixed $value): ?array
    {
        if (!is_array($value) || !array_is_list($value)) {
            return $value === [] ? [] : null;
        }
        $out = [];
        foreach ($value as $link) {
            if (!is_array($link) || !is_string($link['to'] ?? null)) {
                return null;
            }
            $written = [];
            foreach (self::LINK_MEMBERS as $member) {
                $held = $link[$member] ?? null;
                if ($held === null) {
                    continue;
                }
                if (!is_string($held)) {
                    return null;
                }
                $written[$member] = $held;
            }
            $out[] = $written;
        }

        return $out;
    }

    /**
     * @return list<array<string, string>>|null
     */
    private static function unlinkedList(mixed $value): ?array
    {
        if (!is_array($value) || !array_is_list($value)) {
            return $value === [] ? [] : null;
        }
        $keys = [];
        foreach ($value as $item) {
            if (!is_array($item) || !is_string($item['to'] ?? null)) {
                return null;
            }
            $keys[] = $item['to'];
        }
        return array_map(fn (string $to) => ['to' => $to], KeyOrder::sortedTexts($keys));
    }

    /**
     * @param array<int|string, mixed> $map
     * @return array<int|string, mixed>
     */
    private static function byteSorted(array $map): array
    {
        // As text, by UTF-16 code unit — "1" < "10" < "2", never 1 < 2 < 10 (App\Support\KeyOrder).
        return KeyOrder::sorted($map);
    }

    /** Keeps an object an object once encoded, whatever its keys look like. */
    private static function asObject(array $map): \stdClass
    {
        return (object) $map;
    }
}

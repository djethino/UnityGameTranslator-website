<?php

namespace App\Support;

/**
 * The identifier of a template, DERIVED from its key: `t` and the first 12 hexadecimal digits
 * (lower case) of the SHA-256 of the key in UTF-8.
 *
 * 🔴 A port of `common/TemplateIds.cs`, held to resources/corpus/rules/template_ids.json
 * (tests/Unit/CorpusTest.php). It starts with a letter on purpose: twelve digits alone would,
 * about once in three hundred, be an integer-looking key, and PHP turns those into numbers.
 * A template is a line whose KEY holds a closed slot.
 */
final class TemplateIds
{
    public static function of(string $key): string
    {
        return 't' . substr(hash('sha256', $key), 0, 12);
    }

    /**
     * Two different templates of one file with the same id: the refusal code, never a silent
     * pick. Null when there is none. Only keys holding a closed slot count; a key listed twice is
     * one template.
     *
     * @param iterable<string> $keys
     * @param (callable(string): string)|null $idOf the id function — this class's own, unless a check wants a small id space
     */
    public static function collision(iterable $keys, ?callable $idOf = null): ?array
    {
        $idOf ??= self::of(...);
        $seen = [];
        foreach ($keys as $key) {
            $key = (string) $key;
            if (LineMarkers::closedSlots($key) === []) {
                continue;
            }
            $id = $idOf($key);
            if (array_key_exists($id, $seen)) {
                if ($seen[$id] === $key) {
                    continue;
                }

                return [
                    'code' => LineWrites::TEMPLATE_ID_COLLISION,
                    'words' => "The templates \"{$seen[$id]}\" and \"$key\" have the same identifier $id: one of them must be written differently.",
                ];
            }
            $seen[$id] = $key;
        }

        return null;
    }
}

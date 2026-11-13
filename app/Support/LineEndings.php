<?php

namespace App\Support;

/**
 * The rule for line endings, written once: every text of a translation file is LF only, and every
 * reader makes it so BEFORE anything else — before keys are compared, before a line is counted,
 * before the content hash. Nobody normalises afterwards.
 *
 * 🔴 A port of `common/LineEndings.cs`, held to resources/corpus/rules/line_endings.json
 * (tests/Unit/CorpusTest.php). CRLF becomes LF, then a lone CR becomes LF. Nothing else is a line
 * ending: NEL, U+2028 and U+2029 are characters of the game's text and stay as they are.
 *
 * A file that comes from elsewhere holding a CR in any text of the format 2 is NORMALISED, never
 * refused; a writer of this site never PRODUCES one (LineWrites::CARRIAGE_RETURN).
 */
final class LineEndings
{
    public static function toLf(?string $text): ?string
    {
        if ($text === null || !str_contains($text, "\r")) {
            return $text;
        }

        return str_replace("\r", "\n", str_replace("\r\n", "\n", $text));
    }

    /**
     * A decoded line with LF alone in EVERY text it holds: its translation, and the texts of the
     * format 2 (written forms, the `to`, `was` and `own` of its links, the refused entries). Keys,
     * ids and every other field are returned as they are.
     *
     * @param array<string, mixed> $line
     * @return array<string, mixed>
     */
    public static function ofLine(array $line): array
    {
        if (is_string($line['v'] ?? null)) {
            $line['v'] = self::toLf($line['v']);
        }
        if (is_array($line['forms'] ?? null)) {
            foreach ($line['forms'] as $id => $form) {
                if (is_string($form)) {
                    $line['forms'][$id] = self::toLf($form);
                }
            }
        }
        if (is_array($line['links'] ?? null)) {
            foreach ($line['links'] as $i => $link) {
                if (!is_array($link)) {
                    continue;
                }
                foreach (['to', 'was', 'own'] as $member) {
                    if (is_string($link[$member] ?? null)) {
                        $line['links'][$i][$member] = self::toLf($link[$member]);
                    }
                }
            }
        }
        if (is_array($line['unlinked'] ?? null)) {
            foreach ($line['unlinked'] as $i => $item) {
                if (is_array($item) && is_string($item['to'] ?? null)) {
                    $line['unlinked'][$i]['to'] = self::toLf($item['to']);
                }
            }
        }

        return $line;
    }
}

<?php

namespace App\Support;

/**
 * What a game will accept back from a person typing in an editor — the placeholder rule.
 *
 * 🔴 A port of `common/Placeholders.cs`, held to the same cases: resources/corpus/rules/
 * placeholders.json, answered by the C# (mod, Manager), by this class (tests/Unit/CorpusTest.php)
 * and by the editor's JavaScript (resources/js/rules/placeholders.js). Until 2026-09-11 the site
 * only warned about a broken placeholder, on one token family, compared to the wrong reference;
 * the mod refused. Three implementations, one file of cases, is what keeps them from drifting
 * again.
 *
 * A game's text carries technical placeholders — [!v*0] for a value, [!t*0] for a tag,
 * [!STR*0] for a nested string, [!nl] for a line break. The game substitutes them at runtime, so
 * one lost, duplicated or invented token is a line that breaks, whoever wrote it.
 */
final class Placeholders
{
    /**
     * Every frozen token: [!v*N], [!t*N], [!STR*N], [!nl] — and the three markers of the format 2,
     * whose patterns are LineMarkers' own: [!g*N] (a link), [!L*name…] (a closed slot), [!T*N] (an
     * open slot). One pattern, written once; a marker in a model's reply or in a text a person
     * types is a token the source never had, so « invented ». Port of `common/Placeholders.cs`.
     */
    private const TOKEN = '/(?:\[!(?:v\*[0-9]+|t\*[0-9]+|STR\*[0-9]+|nl)\]|'
        . LineMarkers::LINK_PATTERN . '|' . LineMarkers::CLOSED_SLOT_PATTERN . '|' . LineMarkers::OPEN_SLOT_PATTERN . ')/';

    /** Every placeholder in a text, in order, repeats included.
     * @return list<string> */
    public static function tokens(string $text): array
    {
        if ($text === '') {
            return [];
        }
        preg_match_all(self::TOKEN, $text, $matches);

        return $matches[0];
    }

    /** How many times each placeholder appears.
     * @return array<string, int> */
    public static function tally(string $text): array
    {
        $counts = [];
        foreach (self::tokens($text) as $token) {
            $counts[$token] = ($counts[$token] ?? 0) + 1;
        }

        return $counts;
    }

    /**
     * Each placeholder together with the delimiters the game wrapped around it, e.g. "({[!v*0]})",
     * once each, in order of first appearance. Expanding left over opening characters only and
     * right over closing ones cannot swallow a neighbour, since every token starts with '[' and
     * ends with ']'.
     * @return list<string>
     */
    public static function frozenSequences(string $source): array
    {
        $sequences = [];
        if ($source === '') {
            return $sequences;
        }
        preg_match_all(self::TOKEN, $source, $matches, PREG_OFFSET_CAPTURE);
        $length = strlen($source);
        foreach ($matches[0] as [$token, $offset]) {
            $start = $offset;
            $end = $offset + strlen($token);
            // Outward one PAIR at a time: a bracket the game wrapped around the token sits on
            // both sides of it — "({[!v*0]})". A bracket on one side only belongs to the
            // sentence: "boltcutters ([!v*0] off)" wraps a phrase, which moves with the language.
            while ($start > 0 && $end < $length && self::wraps($source[$start - 1], $source[$end])) {
                $start--;
                $end++;
            }
            $sequence = substr($source, $start, $end - $start);
            if (!in_array($sequence, $sequences, true)) {
                $sequences[] = $sequence;
            }
        }

        return $sequences;
    }

    /** An opening bracket and the closing one that answers it. */
    private static function wraps(string $before, string $after): bool
    {
        return ($before === '(' && $after === ')')
            || ($before === '{' && $after === '}')
            || ($before === '[' && $after === ']');
    }

    /**
     * The tokens an answer carries that its source never had, once each. Asked where the strict
     * gate is not: a source with no placeholder has nothing to keep, so nothing else checks it.
     * @return list<string>
     */
    public static function invented(string $source, ?string $translation): array
    {
        $found = [];
        if ($translation === null || $translation === '') {
            return $found;
        }
        $inSource = self::tally($source);
        foreach (self::tokens($translation) as $token) {
            if (array_key_exists($token, $inSource)) {
                continue;
            }
            if (!in_array($token, $found, true)) {
                $found[] = $token;
            }
        }

        return $found;
    }

    /** Non-overlapping occurrences, like the C#'s IndexOf loop. */
    private static function occurrences(string $text, string $sequence): int
    {
        return $sequence === '' ? 0 : substr_count($text, $sequence);
    }

    /**
     * What is wrong with a person's edit, as FACTS a screen words in its own language — the socle's `EditFaults`:
     * a frozen sequence missing or altered (`sequence`), a token that does not appear as often as in the source
     * (`count`, with `found` and `expected`), a token the source never had (`invented`). Empty for an empty edit:
     * it is a capture, not a translation — the game shows its source and substitutes nothing, so there is no
     * placeholder to keep.
     *
     * ⚠ One check a MODEL is held to and a person is not: the count of brackets over the whole text. Applied to a
     * person it would refuse "Save" → "Save [F5]", which is theirs to make.
     *
     * @return list<array{kind: string, sequence?: string, token?: string, found?: int, expected?: int}>
     */
    public static function editFaults(string $source, string $edited): array
    {
        if ($edited === '') {
            return [];
        }

        $faults = [];

        foreach (self::frozenSequences($source) as $sequence) {
            if (self::occurrences($edited, $sequence) < self::occurrences($source, $sequence)) {
                $faults[] = ['kind' => 'sequence', 'sequence' => $sequence];
            }
        }

        $inAnswer = self::tally($edited);
        foreach (self::tally($source) as $token => $expected) {
            $found = $inAnswer[$token] ?? 0;
            if ($found !== $expected) {
                $faults[] = ['kind' => 'count', 'token' => $token, 'found' => $found, 'expected' => $expected];
            }
        }

        foreach (self::invented($source, $edited) as $token) {
            $faults[] = ['kind' => 'invented', 'token' => $token];
        }

        return $faults;
    }

    /**
     * Whether a game would accept a translation somebody typed here: the frozen sequences
     * verbatim, then the tokens as the same multiset — nothing missing, duplicated or invented.
     *
     * @return array{accepted: bool, errors: list<string>} the lines are the corpus's, verbatim — the faults of
     *         `editFaults`, said in the English the mod and the Manager send to a model.
     */
    public static function acceptsEdit(string $source, string $edited): array
    {
        $errors = array_map(fn (array $fault) => match ($fault['kind']) {
            'sequence' => "the exact sequence \"{$fault['sequence']}\" is missing or altered",
            'count' => "token {$fault['token']} appears {$fault['found']} time(s) instead of {$fault['expected']}",
            default => "token {$fault['token']} does not exist in the source",
        }, self::editFaults($source, $edited));

        return ['accepted' => $errors === [], 'errors' => $errors];
    }
}

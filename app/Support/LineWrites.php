<?php

namespace App\Support;

/**
 * What a writer owes a file before a line of it is written: the guarantees that keep every
 * reader from meeting a marker with nothing behind it.
 *
 * 🔴 A port of `common/LineWrites.cs`, held to resources/corpus/rules/line_writes.json
 * (tests/Unit/LineRulesCorpusTest.php). The first reason found is the answer, in the order of
 * `refusal` below — the order is part of the contract, because a port that answered another one
 * first would say something else about the same line. The CODE is what the corpus freezes; the
 * sentence is the C#'s wording, English like every API message.
 *
 * ⚠ « Written » is not « read »: a file already on disk that breaks one of these is still read
 * (the reader shows `was`); only a NEW write is refused.
 *
 * Lines are decoded arrays (json_decode(…, true)): `forms`, `class` and `use` are maps, `links`
 * a list of `{to, form, case, by, was}`, `unlinked` a list of `{to}`.
 */
final class LineWrites
{
    public const FORMAT_TOO_OLD = 'format-2-field-in-format-1';
    public const CARRIAGE_RETURN = 'carriage-return-in-text';
    public const MARKER_WITHOUT_LINK = 'marker-without-link';
    public const LINK_WITHOUT_MARKER = 'link-without-marker';
    public const LINK_ENTRY_MISSING = 'link-entry-missing';
    public const LINK_FORM_MISSING = 'link-form-missing';
    public const ENTRY_HAS_LINK_MARKER = 'entry-has-link-marker';
    public const TEMPLATE_ID_COLLISION = 'template-id-collision';
    public const SLOT_LIST_MISSING = 'slot-list-missing';
    public const SLOT_OPEN_MISSING = 'slot-open-missing';
    public const USE_FORM_MISSING = 'use-form-missing';
    public const MACHINE_CHANGED_PERSON_LINE = 'machine-changed-person-line';
    public const MACHINE_WROTE_PERSON_LINK = 'machine-wrote-person-link';
    public const MACHINE_WROTE_UNLINKED = 'machine-wrote-unlinked';

    /** The own form of an entry — its `v` — in a link's `form`. */
    public const OWN_FORM = '0';

    /** `by` of a link a machine wrote / a person wrote. */
    public const BY_MACHINE = 'A';
    public const BY_PERSON = 'H';

    /**
     * Why this line may not be written, or null when it may.
     *
     * @param string $key the line's key — the game's text, where a template holds its slots
     * @param array<string, mixed> $line the line to write
     * @param int $fileFormat the file's format (TranslationFormat::ofFile)
     * @param callable(string): ?array $entryOf the line of an entry by its key, as the file will hold it; null when there is none
     * @param callable(string): bool $hasList does the file's `_lists` hold a list of that name?
     * @param bool $byMachine the writer is the machine — a person's decisions are then protected
     * @param array<string, mixed>|null $previous the line as it was, when it exists
     * @return array{code: string, words: string}|null
     */
    public static function refusal(
        string $key,
        array $line,
        int $fileFormat,
        callable $entryOf,
        callable $hasList,
        bool $byMachine,
        ?array $previous
    ): ?array {
        if ($fileFormat < 2 && LineFields::hasAny($line)) {
            return self::say(self::FORMAT_TOO_OLD,
                "The line \"$key\" holds fields of the format 2, and this file is written in the format $fileFormat.");
        }

        // ⚠ Everything below is the format 2's. A line of a format 1 file holds the game's text
        // as it always did: a « [!g*0] » or a « [!L*x] » written there is text, not a marker.
        if ($fileFormat < 2) {
            return null;
        }

        $carriage = self::carriageReturnIn($line);
        if ($carriage !== null) {
            return self::say(self::CARRIAGE_RETURN,
                "The line \"$key\" holds a carriage return in $carriage: the texts of the format 2 use LF alone.");
        }

        $value = self::text($line['v'] ?? null);
        $links = self::links($line);
        $markers = LineMarkers::linkNumbers($value);

        foreach ($markers as $n) {
            if ($n >= count($links)) {
                return self::say(self::MARKER_WITHOUT_LINK,
                    "The line \"$key\" shows the link marker [!g*$n] but holds no link number $n.");
            }
        }

        for ($i = 0; $i < count($links); $i++) {
            if (!in_array($i, $markers, true)) {
                return self::say(self::LINK_WITHOUT_MARKER,
                    "The line \"$key\" holds link number $i but its text has no [!g*$i] to show it.");
            }
        }

        foreach ($links as $i => $link) {
            $to = $link['to'] ?? null;
            $entry = ($to === null || $to === '') ? null : $entryOf($to);

            if ($entry === null) {
                return self::say(self::LINK_ENTRY_MISSING,
                    "Link number $i of the line \"$key\" points at \"$to\", which is not a line of this file.");
            }

            if (self::hasLinkMarker($entry)) {
                return self::say(self::ENTRY_HAS_LINK_MARKER,
                    "Link number $i of the line \"$key\" points at \"$to\", whose own text shows a link marker: a term does not cite another term.");
            }

            $form = $link['form'] ?? null;
            if ($form !== null && $form !== '' && $form !== self::OWN_FORM && !self::hasForm($entry, $form)) {
                return self::say(self::LINK_FORM_MISSING,
                    "Link number $i of the line \"$key\" asks for form $form of \"$to\", which has no such form.");
            }
        }

        if (($line['term'] ?? null) === true && self::hasLinkMarker($line)) {
            return self::say(self::ENTRY_HAS_LINK_MARKER,
                "The line \"$key\" is a term and its own text shows a link marker: a term does not cite another term.");
        }

        // The key holds the slots of a template; its translation repeats them. Both are checked.
        $openInKey = LineMarkers::openSlots($key);
        foreach ([$key, $value ?? ''] as $text) {
            foreach (LineMarkers::closedSlots($text) as $slot) {
                if (!$hasList($slot['list'])) {
                    return self::say(self::SLOT_LIST_MISSING,
                        "The line \"$key\" has a slot for the list \"{$slot['list']}\", which this file does not hold.");
                }

                if ($slot['agrees'] !== null) {
                    $open = LineMarkers::openSlotRef($slot['agrees']);
                    $known = $hasList($slot['agrees']) || ($open >= 0 && in_array($open, $openInKey, true));
                    if (!$known) {
                        return self::say(self::SLOT_LIST_MISSING,
                            "The slot of \"{$slot['list']}\" in the line \"$key\" agrees with \"{$slot['agrees']}\", which is neither a list of this file nor an open slot of the key.");
                    }
                }
            }
        }

        foreach (LineMarkers::openSlots($value) as $open) {
            if (!in_array($open, $openInKey, true)) {
                return self::say(self::SLOT_OPEN_MISSING,
                    "The line \"$key\" shows the open slot [!T*$open], which its key does not hold.");
            }
        }

        $use = is_array($line['use'] ?? null) ? $line['use'] : [];
        foreach ($use as $templateId => $taken) {
            // What a template takes in the slots of ONE list: `ID:LIST`, and the list is the file's (the first `:` splits)
            $at = strpos((string) $templateId, ':');
            if ($at !== false && !$hasList(substr((string) $templateId, $at + 1))) {
                return self::say(self::SLOT_LIST_MISSING,
                    "The line \"$key\" says what template " . substr((string) $templateId, 0, $at) . " takes for the list \"" . substr((string) $templateId, $at + 1) . "\", which this file does not hold.");
            }
            if (is_string($taken) && !self::formExists($line, $taken)) {
                return self::say(self::USE_FORM_MISSING,
                    "The line \"$key\" says template $templateId takes form $taken, which this line does not hold.");
            }
            if (is_array($taken)) {
                foreach ($taken as $class => $form) {
                    if (!is_string($form) || !self::formExists($line, $form)) {
                        return self::say(self::USE_FORM_MISSING,
                            "The line \"$key\" says template $templateId takes form " . (is_string($form) ? $form : '') . " for class $class, which this line does not hold.");
                    }
                }
            }
        }

        if ($byMachine) {
            if ($previous !== null) {
                $person = in_array($previous['t'] ?? null, ['H', 'V'], true);
                if ($person && (($line['v'] ?? null) !== ($previous['v'] ?? null)
                        || !self::sameMap($line['forms'] ?? null, $previous['forms'] ?? null)
                        || !self::sameMap($line['class'] ?? null, $previous['class'] ?? null))) {
                    return self::say(self::MACHINE_CHANGED_PERSON_LINE,
                        "The line \"$key\" was written or validated by a person: the machine does not change its text, forms or classes.");
                }
            }

            foreach ($links as $link) {
                if (($link['by'] ?? null) === self::BY_PERSON && !self::heldBefore($previous, $link)) {
                    return self::say(self::MACHINE_WROTE_PERSON_LINK,
                        "The line \"$key\" has a link set by a person that it did not have: only a person writes one.");
                }
            }

            $unlinked = self::unlinkedKeys($line);
            if ($unlinked !== [] && !self::sameSet($unlinked, $previous === null ? [] : self::unlinkedKeys($previous))) {
                return self::say(self::MACHINE_WROTE_UNLINKED,
                    "The line \"$key\" says some words are not terms: only a person says that.");
            }
        }

        return null;
    }

    /** @return array{code: string, words: string} */
    private static function say(string $code, string $words): array
    {
        return ['code' => $code, 'words' => $words];
    }

    private static function text(mixed $value): ?string
    {
        return is_string($value) ? $value : null;
    }

    /** @return list<array<string, mixed>> */
    private static function links(array $line): array
    {
        $links = $line['links'] ?? null;

        return is_array($links) && array_is_list($links)
            ? array_values(array_filter($links, 'is_array'))
            : [];
    }

    /** @return list<string> */
    private static function unlinkedKeys(array $line): array
    {
        $out = [];
        foreach (is_array($line['unlinked'] ?? null) ? $line['unlinked'] : [] as $item) {
            if (is_array($item) && is_string($item['to'] ?? null)) {
                $out[] = $item['to'];
            }
        }

        return $out;
    }

    /** Which text of the line holds a « \r », or null. */
    private static function carriageReturnIn(array $line): ?string
    {
        foreach (is_array($line['forms'] ?? null) ? $line['forms'] : [] as $id => $form) {
            if (is_string($form) && str_contains($form, "\r")) {
                return "its form $id";
            }
        }
        foreach (self::links($line) as $i => $link) {
            if (is_string($link['was'] ?? null) && str_contains($link['was'], "\r")) {
                return "the `was` of link $i";
            }
            if (is_string($link['own'] ?? null) && str_contains($link['own'], "\r")) {
                return "the own writing of link $i";
            }
            if (is_string($link['to'] ?? null) && str_contains($link['to'], "\r")) {
                return "the target of link $i";
            }
        }
        foreach (self::unlinkedKeys($line) as $to) {
            if (str_contains($to, "\r")) {
                return 'a refused entry';
            }
        }

        return null;
    }

    /** The line's own text, or one of its written forms, shows a `[!g*N]`. */
    private static function hasLinkMarker(array $line): bool
    {
        if (LineMarkers::linkNumbers(self::text($line['v'] ?? null)) !== []) {
            return true;
        }
        foreach (is_array($line['forms'] ?? null) ? $line['forms'] : [] as $form) {
            if (LineMarkers::linkNumbers(self::text($form)) !== []) {
                return true;
            }
        }

        return false;
    }

    private static function hasForm(array $entry, string $form): bool
    {
        return is_array($entry['forms'] ?? null) && array_key_exists($form, $entry['forms']);
    }

    private static function formExists(array $line, string $form): bool
    {
        return $form === self::OWN_FORM || self::hasForm($line, $form);
    }

    private static function heldBefore(?array $previous, array $link): bool
    {
        foreach ($previous === null ? [] : self::links($previous) as $old) {
            if (($old['to'] ?? null) === ($link['to'] ?? null) && ($old['form'] ?? null) === ($link['form'] ?? null)
                && ($old['case'] ?? null) === ($link['case'] ?? null) && ($old['by'] ?? null) === ($link['by'] ?? null)
                && ($old['was'] ?? null) === ($link['was'] ?? null) && ($old['own'] ?? null) === ($link['own'] ?? null)) {
                return true;
            }
        }

        return false;
    }

    private static function sameMap(mixed $a, mixed $b): bool
    {
        $a = is_array($a) ? $a : [];
        $b = is_array($b) ? $b : [];
        if (count($a) !== count($b)) {
            return false;
        }
        foreach ($a as $key => $value) {
            if (!array_key_exists($key, $b) || $b[$key] !== $value) {
                return false;
            }
        }

        return true;
    }

    /**
     * @param list<string> $a
     * @param list<string> $b
     */
    private static function sameSet(array $a, array $b): bool
    {
        if ($b === []) {
            return false;
        }
        foreach ($a as $x) {
            if (!in_array($x, $b, true)) {
                return false;
            }
        }
        foreach ($b as $x) {
            if (!in_array($x, $a, true)) {
                return false;
            }
        }

        return true;
    }
}

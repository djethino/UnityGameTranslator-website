<?php

namespace App\Support;

/**
 * The SHAPE of a line's fields of the format 2, as resources/spec/translation-file/schema.json
 * writes it (`$defs.lineV2`, `link`, `formId`, `formRef`, `templateId`, `name`) — what the site's
 * door refuses before it asks what a writer owes (LineWrites).
 *
 * 🔴 Held to the `translation-file/format2/*` cases whose `upload` is `refused` for a shape and not
 * for a guarantee (tests/Unit/TranslationFileSpecTest.php). The patterns are the schema's, written
 * once here; an id that does not fit one is not an id.
 *
 * ⚠ It judges TEXT AFTER line endings were made LF (LineEndings::ofLine): a file from elsewhere
 * holding a CR is normalised by the readers, never refused.
 *
 * ⚠ And it is what makes LineFields::held safe: held() ignores a field of the wrong shape, so the
 * door must have refused it first, or « not held » would hide a defect.
 */
final class LineShape
{
    public const FORM_ID = '/^f[1-9][0-9]{0,8}$/D';
    public const FORM_REF = '/^(0|f[1-9][0-9]{0,8})$/D';
    public const TEMPLATE_ID = '/^t[0-9a-f]{12}$/D';
    /** A key of `use`: a template's id, or the id and `:` and the name of a list (what the template takes in the slots of THAT list). */
    public const USE_KEY = '/^t[0-9a-f]{12}(:[^\]\[:=*]+)?$/D';
    public const NAME = '/^[A-Za-z][A-Za-z0-9_-]{0,31}$/D';

    private const ORACLES = ['accepted', 'refused', 'line', 'repeated-name'];
    private const LINK_MEMBERS = ['to', 'form', 'case', 'by', 'was', 'own'];

    /**
     * What is wrong with the format 2 fields of this line, or null.
     *
     * @param array<string, mixed> $line a decoded line, its texts already LF
     * @param bool $knownMembersOnly true for a file of the format 2: a member other than `v`, `t`,
     *        `i` and the seven fields is a newer writer's, which this site does not hold (schema
     *        `additionalProperties: false`). A file of the format 1 keeps the old tolerance.
     */
    public static function problem(array $line, bool $knownMembersOnly): ?string
    {
        if ($knownMembersOnly) {
            foreach (array_keys($line) as $member) {
                if (!in_array($member, ['v', 't', 'i', ...LineFields::ORDER], true)) {
                    return "unknown member `$member`";
                }
            }
        }

        if (array_key_exists('term', $line) && $line['term'] !== true) {
            return '`term` is true or absent, never false';
        }
        if (array_key_exists('forms', $line)) {
            $problem = self::map($line['forms'], 'forms', self::FORM_ID, fn ($text) => is_string($text), 'a text');
            if ($problem !== null) {
                return $problem;
            }
        }
        if (array_key_exists('use', $line)) {
            $problem = self::use($line['use']);
            if ($problem !== null) {
                return $problem;
            }
        }
        if (array_key_exists('class', $line)) {
            $problem = self::map($line['class'], 'class', self::TEMPLATE_ID, fn ($name) => is_string($name) && preg_match(self::NAME, $name) === 1, 'a class name');
            if ($problem !== null) {
                return $problem;
            }
        }
        if (array_key_exists('oracle', $line) && !in_array($line['oracle'], self::ORACLES, true)) {
            return '`oracle` is not one this site knows';
        }
        if (array_key_exists('links', $line)) {
            $problem = self::links($line['links']);
            if ($problem !== null) {
                return $problem;
            }
        }
        if (array_key_exists('unlinked', $line)) {
            return self::unlinked($line['unlinked']);
        }

        return null;
    }

    /**
     * A non-empty object whose every key fits `$keyPattern` and every value `$valueOk`.
     */
    private static function map(mixed $value, string $field, string $keyPattern, callable $valueOk, string $what): ?string
    {
        if (!is_array($value) || $value === []) {
            return "`$field` holds something or is absent";
        }
        foreach ($value as $key => $inner) {
            // An integer-looking key is turned into an int by PHP: it never fits a pattern that starts with a letter
            if (preg_match($keyPattern, (string) $key) !== 1 || is_int($key)) {
                return "`$field` has an identifier that is not of the right form: `$key`";
            }
            if (!$valueOk($inner)) {
                return "`$field` `$key` is not $what";
            }
        }

        return null;
    }

    private static function use(mixed $value): ?string
    {
        return self::map($value, 'use', self::USE_KEY, function ($taken) {
            if (is_string($taken)) {
                return preg_match(self::FORM_REF, $taken) === 1;
            }
            if (!is_array($taken) || $taken === []) {
                return false;
            }
            foreach ($taken as $class => $form) {
                if (is_int($class) || preg_match(self::NAME, (string) $class) !== 1
                    || !is_string($form) || preg_match(self::FORM_REF, $form) !== 1) {
                    return false;
                }
            }

            return true;
        }, 'a form or a form per class');
    }

    private static function links(mixed $links): ?string
    {
        if (!is_array($links) || $links === [] || !array_is_list($links)) {
            return '`links` is a list with something in it, or absent';
        }
        foreach ($links as $i => $link) {
            if (!is_array($link)) {
                return "link $i is not an object";
            }
            foreach (array_keys($link) as $member) {
                if (!in_array($member, self::LINK_MEMBERS, true)) {
                    return "link $i has an unknown member `$member`";
                }
            }
            foreach (['to', 'by', 'was'] as $required) {
                if (!is_string($link[$required] ?? null)) {
                    return "link $i has no `$required`";
                }
            }
            if ($link['to'] === '') {
                return "link $i points at nothing";
            }
            if (!in_array($link['by'], ['A', 'H'], true)) {
                return "link $i is set by a writer this site does not know";
            }
            if (array_key_exists('case', $link) && !in_array($link['case'], ['upper-first', 'lower-first'], true)) {
                return "link $i asks for a case this site does not know";
            }
            if (array_key_exists('form', $link) && (!is_string($link['form']) || preg_match(self::FORM_REF, $link['form']) !== 1)) {
                return "link $i names a form that is not of the right form";
            }
            if (array_key_exists('own', $link) && (!is_string($link['own']) || $link['own'] === '')) {
                return "link $i has an empty own writing";
            }
        }

        return null;
    }

    private static function unlinked(mixed $items): ?string
    {
        if (!is_array($items) || $items === [] || !array_is_list($items)) {
            return '`unlinked` is a list with something in it, or absent';
        }
        foreach ($items as $i => $item) {
            if (!is_array($item) || array_keys($item) !== ['to'] || !is_string($item['to']) || $item['to'] === '') {
                return "refused entry $i is not `{to}`";
            }
        }

        return null;
    }
}

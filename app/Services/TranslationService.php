<?php

namespace App\Services;

use App\Exceptions\FormatRefused;
use App\Models\Translation;
use App\Support\KeyOrder;
use App\Support\LineEndings;
use App\Support\LineFields;
use App\Support\LineMarkers;
use App\Support\LineShape;
use App\Support\LineWrites;
use App\Support\MergeRules;
use App\Support\TemplateIds;
use App\Support\TranslationFileKeys;
use App\Support\TranslationFlows;
use App\Support\TranslationFormat;
use Illuminate\Support\Facades\Storage;

class TranslationService
{
    private const VALID_TAGS = ['H', 'V', 'A', 'M', 'S'];

    /** Max value for the optional per-entry ordering index "i" (JS Number.MAX_SAFE_INTEGER). */
    public const MAX_ORDER_INDEX = 9007199254740991;

    /** How many entries of each settings section are previewed in the summary. */
    public const SETTINGS_PREVIEW_LIMIT = 40;

    /** Max length of a single label stored in the settings summary. */
    public const SETTINGS_LABEL_MAX_LENGTH = 120;

    /**
     * Normalize line endings to Unix format (\n).
     * Converts \r\n (Windows) and \r (old Mac) to \n.
     * This ensures consistent keys across platforms.
     */
    public function normalizeLineEndings(string $text): string
    {
        return self::toLf($text);
    }

    public static function toLf(string $text): string
    {
        return (string) LineEndings::toLf($text);
    }

    /**
     * Normalize content by converting line endings to Unix format.
     * Alias for normalizeLineEndings for backward compatibility.
     */
    public function normalizeContent(string $content): string
    {
        return $this->normalizeLineEndings($content);
    }

    /**
     * Parse and validate JSON content.
     * Returns parsed data with metadata or throws exception.
     *
     * @return array{json: array, uuid: string, line_count: int, tag_counts: array, file_hash: string, content_hash: string}
     * @throws \InvalidArgumentException with error details
     */
    public function parseAndValidate(string $content): array
    {
        // Normalize line endings first
        $content = $this->normalizeContent($content);

        // Parse JSON (depth 6: max actual depth is 4, +2 margin for future nested structures)
        $json = json_decode($content, true, 6);

        if (json_last_error() !== JSON_ERROR_NONE) {
            throw new \InvalidArgumentException('Invalid JSON content: ' . json_last_error_msg());
        }

        if (!is_array($json)) {
            throw new \InvalidArgumentException('Content must be a JSON object');
        }

        // UUID is required
        if (!isset($json['_uuid']) || !is_string($json['_uuid'])) {
            throw new \InvalidArgumentException('Missing _uuid in translation file');
        }

        // 🔴 **And it has a shape, because of where it goes.** The uuid names the stored file, fills
        // a char(36) column and keys the Redis channels of a live session — and it was accepted as
        // any string at all. `../` was normalised away by the filesystem layer but still chose a
        // folder; anything past 36 characters was a 500 after the file had been written; and an
        // EMPTY uuid made whoever published it the Main of the lineage "", every later one its
        // branch. The mod writes a GUID and refuses anything else on download; the site now
        // refuses at the door what the mod could never read back.
        //
        // ⚠ Letters, digits and dashes, up to 36 — the shape, not the GUID grammar: every real
        // lineage is a lowercase GUID, and the grammar can be tightened once nothing else is
        // written into this field by the tests either.
        if (!preg_match('/^[A-Za-z0-9-]{1,36}$/D', $json['_uuid'])) {
            throw new \InvalidArgumentException(
                '_uuid must be an identifier of letters, digits and dashes, 36 characters at most'
            );
        }

        // 🔴 **A file past what this site keeps is refused FIRST** (decided 2026-11-15): it cannot
        // be stored, hashed nor served back whole, and the rules below are those of the formats
        // it knows — a file of a newer one would be judged by them and refused for the wrong reason.
        $stamped = Translation::formatOf($json);
        if ($stamped > TranslationFormat::KEEPS) {
            throw new FormatRefused(
                FormatRefused::NotKept,
                'This server keeps format ' . TranslationFormat::KEEPS . ' at most. This file is marked format ' . $stamped . '.'
            );
        }

        // Validate translation entries format
        $errors = $this->validateEntries($json);
        if (!empty($errors)) {
            $errorCount = count($errors);
            $sample = array_slice($errors, 0, 10);
            throw new \InvalidArgumentException(json_encode([
                'error' => "Invalid translation format: {$errorCount} entries have errors",
                'details' => $sample,
                'hint' => 'Each entry must be: {"key": {"v": "value" or null, "t": "H|V|A|M|S", "i": optional positive integer}}',
            ]));
        }

        // 🔴 What the format 2 adds is refused at the door when it is not whole — see refusalOfFormat2.
        $refusal = $this->refusalOfFormat2($json);
        if ($refusal !== null) {
            throw new \InvalidArgumentException("Invalid translation format: {$refusal['words']}");
        }

        // 🔴 **What the file holds, against what it says it is** (decided 2026-11-15). Stored under a
        // stamp of the format 1, content of the format 2 would be served to a client that reads the 1
        // and cannot read it. The question is the socle's (`TranslationFormat::ofContent`, held to its
        // cases), asked of the lines and of the game's lists: not a second detection. The fields of a
        // line are already refused above with their own words; this is what the lists (and anything
        // the format 2 adds later) leave through.
        $lines = [];
        foreach ($json as $key => $value) {
            if (TranslationFileKeys::isLineEntry($key, $value)) {
                $lines[] = $value;
            }
        }
        $holds = TranslationFormat::ofContent(is_array($json['_lists'] ?? null), $lines);
        if ($holds > $stamped) {
            throw new FormatRefused(
                FormatRefused::Stamp,
                "This file holds format $holds content but is marked format $stamped. Save it again with a current UGT Mod."
            );
        }

        // 🔴 A file with no entry at all is refused here, for every caller at once.
        //
        // Until this, `{"_uuid": …, "_game": …}` passed: valid JSON, a uuid, and validateEntries
        // skips every key starting with an underscore, so there was nothing left to be wrong. A
        // game set up a minute ago holds exactly that file, and both the mod and the Manager
        // offered Publish on it — a catalogue row, a stored file and a lineage, for content that
        // does not exist.
        //
        // ⚠ NOT the same question as the capture warning in the web upload, and it must not
        // swallow it: that one is about a file whose lines are all UNTRANSLATED, which is a real
        // starting point only its author can judge, and which the grace period already handles.
        // countLines counts every non-metadata key, captures included — so a capture file still
        // passes here and still gets asked the other question.
        //
        // ⚠ Refused rather than asked, because there is nobody to ask: with no line at all, no
        // answer makes the upload worth keeping.
        $lineCount = $this->countLines($json);
        if ($lineCount === 0) {
            throw new \InvalidArgumentException(
                'This file has no translation line yet — there is nothing to publish.'
            );
        }

        return [
            'json' => $json,
            'uuid' => $json['_uuid'],
            'line_count' => $lineCount,
            'tag_counts' => Translation::extractTagCounts($json),
            'file_hash' => $this->computeHash($json),
            'content_hash' => $this->computeContentHash($json),
            // The format its lines are written in (App\Support\TranslationFormat).
            'format_version' => Translation::formatOf($json),

            // 🔴 **Where a branch stood against its Main when it was sent** — `_source.main_hash`,
            // written by the mod at every merge from the Main and carried inside the file, so no
            // field had to be added to the upload for the site to read it. It is what tells a
            // contributor their work was built before the Main moved on, which the game and the
            // Manager both say and this site could not (2026-09-18).
            //
            // ⚠ Null on a Main, on a branch that never merged, and on a file written by a mod
            // older than the field. Unknown is not "behind": nothing is said on a null.
            'merged_main_hash' => is_array($json['_source'] ?? null)
                && is_string($json['_source']['main_hash'] ?? null)
                && preg_match('/^[0-9a-f]{64}$/D', $json['_source']['main_hash'])
                    ? $json['_source']['main_hash']
                    : null,
            'font_config' => $this->extractFontConfig($json),
            'settings_summary' => $this->extractSettingsSummary($json),
            'normalized_content' => $content,
        ];
    }

    /**
     * What this site would be writing wrongly: the lines it just rebuilt, asked what any writer owes.
     *
     * 🔴 Every path of the site that rewrites a line (live edit, merge, comparison) asks this BEFORE
     * it writes, so that a file of the format 2 never leaves one of them with a marker and no link,
     * a link to nothing, or a field in a file that says it is format 1 — the same refusals as the
     * door (refusalOfFormat2), for what the site produces instead of what it receives.
     * Only the lines in `$keys` are asked: a file already on disk that breaks a rule is still read.
     *
     * ⚠ A writer that TAKES a line of the format 2 into a file of the format 1 stamps the file first
     * (`stampedAsItHolds`): the merge raises the format (decided by the user, 2026-11-22: « le main
     * peut monter de version » — a mod that reads only the format 1 is told to update, and that is
     * its owner's call). A field left in a file still stamped 1 is refused here
     * (format-2-field-in-format-1): it would be served to a client that cannot read it.
     *
     * @param array<string, mixed> $content the file as it is about to be written
     * @param list<string> $keys the keys of the lines the write touched
     * @return array{code: string, words: string}|null
     */
    /**
     * The file stamped (`_engine_version`) with the format of what it now HOLDS, when that is more than its stamp says.
     *
     * The same question as the door (`TranslationFormat::ofContent`, the socle's), asked by a site writer after it rebuilt
     * its lines: a merge or a comparison that took a line with a field of the format 2 into a file of the format 1 raises
     * the file to the format 2 instead of being refused (decided by the user, 2026-11-22). Never lowers a stamp.
     *
     * @param array<string, mixed> $content
     * @return array<string, mixed>
     */
    public static function stampedAsItHolds(array $content): array
    {
        $lines = [];
        foreach ($content as $key => $value) {
            if (TranslationFileKeys::isLineEntry($key, $value)) {
                $lines[] = $value;
            }
        }
        $holds = TranslationFormat::ofContent(is_array($content['_lists'] ?? null), $lines);
        if ($holds > Translation::formatOf($content)) {
            $content['_engine_version'] = $holds;
        }

        return $content;
    }

    public function refusalOfWrite(array $content, array $keys, ?array $before = null): ?array
    {
        $fileFormat = Translation::formatOf($content);
        $lines = $this->linesForWriteRules($content);
        $lists = is_array($content['_lists']['lists'] ?? null) ? $content['_lists']['lists'] : [];

        $template = false;
        foreach ($keys as $key) {
            if (!isset($lines[$key])) {
                continue;
            }
            $refusal = $this->refusalOfLine($lines, $lists, $fileFormat, $key);
            if ($refusal !== null) {
                return $refusal;
            }
            $template = $template || LineMarkers::closedSlots($key) !== [];
        }

        // 🔴 **A write may break ANOTHER line.** A term that loses a written form a sentence cites, or
        // is turned into something a link cannot point at, leaves that sentence with a link that reads
        // nothing: the line that breaks is not one of those written. So the sentences that link to a
        // line written here are asked too — but only for what THIS write broke: one that already
        // failed the same way before is not this write's fault, and must not stop an unrelated edit.
        $touched = array_flip(array_map('strval', $keys));
        $before = $before === null ? null : $this->linesForWriteRules($before);
        foreach ($lines as $key => $line) {
            $key = (string) $key;
            if (isset($touched[$key]) || !is_array($line['links'] ?? null)) {
                continue;
            }
            $cites = false;
            foreach ($line['links'] as $link) {
                if (is_array($link) && isset($touched[(string) ($link['to'] ?? '')])) {
                    $cites = true;
                    break;
                }
            }
            if (!$cites) {
                continue;
            }

            $now = $this->refusalOfLine($lines, $lists, $fileFormat, $key);
            if ($now === null) {
                continue;
            }
            $was = $before === null ? null : $this->refusalOfLine($before, $lists, $fileFormat, $key);
            if ($was !== null && $was['code'] === $now['code']) {
                continue;
            }

            return ['code' => $now['code'], 'words' => $now['words'] . ' (this change would break it.)'];
        }

        return $template && $fileFormat >= 2 ? TemplateIds::collision(array_keys($lines)) : null;
    }

    /** The lines of a decoded file as the write rules read them: LF alone, line entries only. @return array<string, array> */
    private function linesForWriteRules(array $content): array
    {
        $lines = [];
        foreach ($content as $key => $value) {
            if (TranslationFileKeys::isLineEntry($key, $value) && is_array($value)) {
                $lines[(string) $key] = LineEndings::ofLine($value);
            }
        }

        return $lines;
    }

    /** What any writer owes the file for one line: its shape (format 2) and the rules of LineWrites. */
    private function refusalOfLine(array $lines, array $lists, int $fileFormat, string $key): ?array
    {
        if ($fileFormat >= 2) {
            $problem = LineShape::problem($lines[$key], knownMembersOnly: true);
            if ($problem !== null) {
                return ['code' => 'line-shape', 'words' => "The line \"$key\": $problem."];
            }
        }

        return LineWrites::refusal(
            $key,
            $lines[$key],
            $fileFormat,
            fn (string $other) => $lines[$other] ?? null,
            fn (string $name) => array_key_exists($name, $lists),
            false,
            null
        );
    }

    /**
     * Why a file's format 2 fields may not be taken — a code and a sentence — or null.
     * The code is a LineWrites one, or `line-shape` when a field is not of the shape the schema gives.
     *
     * 🔴 The door asks what any writer owes (LineWrites::refusal, the first reason found) and
     * whether every field is of the shape the schema gives (LineShape) — held to the `upload`
     * verdicts of resources/spec/translation-file/cases.json. A file of the format 1 is asked only
     * « do you hold a field of the format 2 »: its text is the game's, a `[!g*0]` in it is text.
     *
     * ⚠ A CR in a text of the format 2 is NOT refused: a file from elsewhere is normalised like
     * every reader does (LineEndings::ofLine), and the hash is taken over the normalised form.
     * LineWrites::CARRIAGE_RETURN is for what a writer of ours produces.
     *
     * ⚠ The site is a door and not a writer: `by_machine` is false and nothing is « previous ».
     * What a machine may not change on a person's line is the business of the one writing it.
     *
     * @param array<string, mixed> $json the decoded file
     */
    public function refusalOfFormat2(array $json): ?array
    {
        $fileFormat = Translation::formatOf($json);

        $lines = [];
        foreach ($json as $key => $value) {
            if (TranslationFileKeys::isLineEntry($key, $value) && is_array($value)) {
                $lines[self::toLf((string) $key)] = LineEndings::ofLine($value);
            }
        }

        $lists = is_array($json['_lists']['lists'] ?? null) ? $json['_lists']['lists'] : [];
        $hasList = fn (string $name) => array_key_exists($name, $lists);
        $entryOf = fn (string $key) => $lines[$key] ?? null;

        foreach ($lines as $key => $line) {
            $key = (string) $key;
            if ($fileFormat >= 2) {
                $problem = LineShape::problem($line, knownMembersOnly: true);
                if ($problem !== null) {
                    return ['code' => 'line-shape', 'words' => "The line \"$key\": $problem."];
                }
            }
            $refusal = LineWrites::refusal($key, $line, $fileFormat, $entryOf, $hasList, false, null);
            if ($refusal !== null) {
                return $refusal;
            }
        }

        if ($fileFormat >= 2) {
            $collision = TemplateIds::collision(array_map('strval', array_keys($lines)));
            if ($collision !== null) {
                return $collision;
            }
        }

        return null;
    }

    /**
     * Validate translation entries format: {v: string, t: H|V|A|M|S}
     *
     * @return array List of validation errors (empty if valid)
     */
    public function validateEntries(array $json): array
    {
        $errors = [];

        foreach ($json as $key => $value) {
            // Skip what is not a line: metadata, and a newer writer's metadata (TranslationFileKeys)
            if (!TranslationFileKeys::isLineEntry($key, $value)) {
                continue;
            }

            // Must be {v: string, t: tag}
            if (!is_array($value)) {
                $errors[] = "Key '$key': expected {v, t} object, got " . gettype($value);
                continue;
            }

            if (!array_key_exists('v', $value)) {
                $errors[] = "Key '$key': missing 'v' (value) field";
                continue;
            }

            if (!array_key_exists('t', $value)) {
                $errors[] = "Key '$key': missing 't' (tag) field";
                continue;
            }

            // 'v' can be string (including empty) or null
            if (!is_string($value['v']) && $value['v'] !== null) {
                $errors[] = "Key '$key': 'v' must be a string or null, got " . gettype($value['v']);
            }

            if (!is_string($value['t']) || !in_array($value['t'], self::VALID_TAGS, true)) {
                $errors[] = "Key '$key': 't' must be one of H, V, A, M, S, got '{$value['t']}'";
            }

            // 'i' (ordering index) is optional; when present it must be a
            // positive integer within JavaScript's safe range — the web
            // editor is the consumer. Larger values decode as float in PHP
            // and fail is_int, which is intended.
            if (array_key_exists('i', $value)
                && (!is_int($value['i']) || $value['i'] < 1 || $value['i'] > self::MAX_ORDER_INDEX)) {
                $errors[] = "Key '$key': 'i' must be a positive integer <= 2^53-1 when present";
            }
        }

        return $errors;
    }

    /**
     * Count translation lines (excluding metadata keys).
     */
    public function countLines(array $json): int
    {
        return count(TranslationFileKeys::lineKeys($json));
    }

    /**
     * Extract font configuration from _fonts metadata.
     * Returns null if no font config present, or an associative array of font settings.
     */
    public function extractFontConfig(array $json): ?array
    {
        if (!isset($json['_fonts']) || !is_array($json['_fonts'])) {
            return null;
        }

        $config = [];
        foreach ($json['_fonts'] as $fontName => $settings) {
            if (!is_array($settings)) {
                continue;
            }
            $config[$fontName] = [
                'enabled' => $settings['enabled'] ?? true,
                'fallback' => $settings['fallback'] ?? null,
                'type' => $settings['type'] ?? null,
                'scale' => $settings['scale'] ?? 1.0,
            ];
            // Carried only when the file has them: Translation::isDeliberateFontSetting reads this
            // column, and without these it judged size and RTL choices on a copy that had dropped
            // them — an automatic scale counted as a choice, a "keep" alignment as nothing.
            foreach (['size_percent', 'scale_auto', 'rtl_alignment'] as $field) {
                if (array_key_exists($field, $settings)) {
                    $config[$fontName][$field] = $settings[$field];
                }
            }
        }

        return !empty($config) ? $config : null;
    }

    /**
     * An RTL alignment choice as the mod spells it — "mirror" or "keep" — or null for anything
     * else, which the mod itself reads as the default. A page must not show a value the game
     * would not act on.
     */
    public static function rtlAlignment(mixed $value): ?string
    {
        if (!is_string($value)) {
            return null;
        }
        $value = strtolower(trim($value));

        return in_array($value, ['mirror', 'keep'], true) ? $value : null;
    }

    /**
     * Summarize the translation settings that travel in the file alongside the
     * lines but are NOT lines: font overrides, image replacements, exclusions,
     * variables and game settings. Fonts have their own column (font_config).
     *
     * Why store a summary instead of reading the file on demand: a game page
     * renders every translation of the game, and opening each file to count its
     * exclusions would turn one page view into dozens of disk reads.
     *
     * The preview list is bounded (count is always exact): these lists can hold
     * thousands of entries and the page only needs enough to say what the file
     * carries. The full detail stays in the downloadable file.
     *
     * @return array|null null when the file carries no settings at all
     */
    public function extractSettingsSummary(array $json): ?array
    {
        $summary = [];

        $overrides = $this->summarizeList($json['_font_overrides'] ?? null, function ($rule) {
            if (!is_array($rule)) {
                return null;
            }
            $match = $this->asLabel($rule['match'] ?? null);
            if ($match === null) {
                return null;
            }

            return [
                'match' => $match,
                'replacement' => $this->asLabel($rule['replacement'] ?? null),
                'size_multiplier' => isset($rule['size_multiplier']) && is_numeric($rule['size_multiplier'])
                    ? (float) $rule['size_multiplier']
                    : null,
                // Absent means enabled: the mod only writes the key when false
                'enabled' => ($rule['enabled'] ?? true) == true,
                // Absent means "inherit from the font"; the mod writes mirror or keep
                'rtl_alignment' => self::rtlAlignment($rule['rtl_alignment'] ?? null),
            ];
        });
        if ($overrides) {
            $summary['font_overrides'] = $overrides;
        }

        $images = $this->summarizeList($json['_image_replacements'] ?? null, function ($entry) {
            if (!is_array($entry)) {
                return null;
            }
            $name = $this->asLabel($entry['sprite_name'] ?? null);
            if ($name === null) {
                return null;
            }

            return [
                'name' => $name,
                'width' => is_numeric($entry['original_width'] ?? null) ? (int) $entry['original_width'] : null,
                'height' => is_numeric($entry['original_height'] ?? null) ? (int) $entry['original_height'] : null,
            ];
        });
        if ($images) {
            $summary['image_replacements'] = $images;
        }

        $exclusions = $this->summarizeList($json['_exclusions'] ?? null, function ($pattern) {
            if (!is_string($pattern) || $pattern === '') {
                return null;
            }

            return $this->shortenLabel($pattern);
        });
        if ($exclusions) {
            $summary['exclusions'] = $exclusions;
        }

        $variables = $this->summarizeList($json['_variables'] ?? null, function ($def) {
            if (!is_array($def)) {
                return null;
            }

            $source = trim(($this->asLabel($def['class'] ?? null) ?? '')
                . '.' . ($this->asLabel($def['path'] ?? null) ?? ''), '.');

            return [
                'name' => $this->asLabel($def['name'] ?? null) ?? '',
                'source' => $source !== '' ? $this->shortenLabel($source) : null,
            ];
        });
        if ($variables) {
            $summary['variables'] = $variables;
        }

        // Game settings are a flat object the mod writes only when non-default,
        // so its mere presence is the information. Values are copied as-is but
        // filtered to the keys we know: an unknown key would render as raw text.
        if (isset($json['_settings']) && is_array($json['_settings'])) {
            $known = array_intersect_key($json['_settings'], array_flip([
                'disable_eventsystem_override',
                'typewriting_detection',
                'concat_detection',
                'return_original_text',
                'ui_font',
            ]));
            if (isset($known['ui_font'])) {
                $uiFont = $this->asLabel($known['ui_font']);
                if ($uiFont === null) {
                    unset($known['ui_font']);
                } else {
                    $known['ui_font'] = $uiFont;
                }
            }
            if (!empty($known)) {
                $summary['game_settings'] = $known;
            }
        }

        return !empty($summary) ? $summary : null;
    }

    /**
     * The settings of a file as COMPARABLE entries, keyed by a stable id.
     *
     * The editors could already say that a section differed; they could not say which font, or
     * which exclusion, so nothing could be picked one by one the way translation lines are. This
     * turns each setting into one row: a key that identifies it across two files, and a text
     * value that shows what it is set to.
     *
     * Section names are Translation::SETTINGS_SECTIONS — the same six names, in the same order,
     * as the mod's SettingsSection. Do not invent a third naming here.
     *
     * @return array<string, array{section: string, label: string, value: string}>
     */
    public function extractComparableSettings(array $json): array
    {
        $entries = [];

        // Fonts: DELIBERATE ones only. _fonts doubles as an inventory — the mod records every
        // font it meets in game — so comparing it whole would report a difference between two
        // players of the same translation purely because they walked through different screens.
        foreach (($json['_fonts'] ?? []) as $name => $settings) {
            $label = $this->asLabel($name);
            if ($label === null || !is_array($settings)) {
                continue;
            }
            if (!Translation::isDeliberateFontSetting($settings)) {
                continue;
            }

            $parts = [];
            if (($settings['enabled'] ?? true) === false) {
                $parts[] = 'not translated';
            }
            $fallback = $this->asLabel($settings['fallback'] ?? null);
            if ($fallback !== null) {
                $parts[] = 'fallback: ' . $fallback;
            }
            $scale = $settings['scale'] ?? 1.0;
            if (is_numeric($scale) && abs((float) $scale - 1.0) > 0.001) {
                $parts[] = 'size: ' . round((float) $scale * 100) . '%';
            }
            $rtl = $this->asLabel($settings['rtl_alignment'] ?? null);
            if ($rtl !== null) {
                $parts[] = 'RTL alignment: ' . $rtl;
            }

            $entries['fonts:' . $label] = [
                'section' => 'fonts',
                'label' => $label,
                'value' => implode(' · ', $parts),
            ];
        }

        // Font rules are matched first-wins, so their POSITION is part of the setting. Keyed by
        // the pattern rather than by index: an index would shift when a rule is inserted above,
        // and every rule below would read as changed. The position travels in the value instead,
        // so moving a rule shows up as a difference on that rule alone.
        $position = 0;
        foreach (($json['_font_overrides'] ?? []) as $rule) {
            if (!is_array($rule)) {
                continue;
            }
            $match = $this->asLabel($rule['match'] ?? null);
            if ($match === null) {
                continue;
            }
            $position++;

            $parts = ['#' . $position];
            $replacement = $this->asLabel($rule['replacement'] ?? null);
            if ($replacement !== null) {
                $parts[] = '→ ' . $replacement;
            }
            if (isset($rule['size_multiplier']) && is_numeric($rule['size_multiplier'])
                && abs((float) $rule['size_multiplier'] - 1.0) > 0.001) {
                $parts[] = 'size: ' . round((float) $rule['size_multiplier'] * 100) . '%';
            }
            if (($rule['enabled'] ?? true) == false) {
                $parts[] = 'disabled';
            }
            $rtl = $this->asLabel($rule['rtl_alignment'] ?? null);
            if ($rtl !== null) {
                $parts[] = 'RTL alignment: ' . $rtl;
            }

            $entries['font_rules:' . $match] = [
                'section' => 'font_rules',
                'label' => $match,
                'value' => implode(' ', $parts),
            ];
        }

        foreach (($json['_image_replacements'] ?? []) as $entry) {
            if (!is_array($entry)) {
                continue;
            }
            $name = $this->asLabel($entry['sprite_name'] ?? null);
            if ($name === null) {
                continue;
            }

            $size = is_numeric($entry['original_width'] ?? null) && is_numeric($entry['original_height'] ?? null)
                ? ((int) $entry['original_width']) . '×' . ((int) $entry['original_height'])
                : '';

            $entries['images:' . $name] = [
                'section' => 'images',
                'label' => $name,
                'value' => $size,
            ];
        }

        // An exclusion IS its pattern: presence or absence is the whole setting
        foreach (($json['_exclusions'] ?? []) as $pattern) {
            $label = $this->asLabel($pattern);
            if ($label === null) {
                continue;
            }

            $entries['exclusions:' . $label] = [
                'section' => 'exclusions',
                'label' => $label,
                'value' => 'excluded',
            ];
        }

        foreach (($json['_variables'] ?? []) as $def) {
            if (!is_array($def)) {
                continue;
            }
            $name = $this->asLabel($def['name'] ?? null);
            if ($name === null) {
                continue;
            }

            $source = trim(($this->asLabel($def['class'] ?? null) ?? '')
                . '.' . ($this->asLabel($def['path'] ?? null) ?? ''), '.');

            $entries['variables:' . $name] = [
                'section' => 'variables',
                'label' => $name,
                'value' => $source,
            ];
        }

        // One row per option rather than one for the whole block: they are independent, and a
        // single row would force an all-or-nothing choice on unrelated settings.
        foreach (($json['_settings'] ?? []) as $key => $value) {
            $label = $this->asLabel($key);
            if ($label === null || is_array($value)) {
                continue;
            }

            $entries['game_settings:' . $label] = [
                'section' => 'game_settings',
                'label' => $label,
                'value' => is_bool($value) ? ($value ? 'on' : 'off') : (string) $value,
            ];
        }

        return $entries;
    }

    /**
     * The tag a merged line ends up carrying, given the tag shown and how it was picked.
     *
     * Three rules, and each exists for a reason worth stating:
     * - an explicit tag change is written AS-IS, because promoting it would undo the very
     *   thing the user just asked for (marking an AI line back as unreviewed);
     * - M and S are never rewritten: they are states, not translation quality;
     * - a hand edit becomes H, and picking a line tagged A becomes V — a human just read it,
     *   which is exactly what V means.
     *
     * Written out at every merge endpoint until now: three copies of the same paragraph, which
     * is three chances for them to stop agreeing on what a validated line is.
     *
     * The live edit session deliberately does NOT use this: there, ticking a line is editing,
     * not reviewing a merge, so an A stays an A.
     */
    /**
     * The file settings of a translation, as rows that can be compared one by one.
     *
     * 🔴 Here rather than on a controller because more than one screen asks it. It lived on the
     * merge controller, so the reading screen — the one place somebody decides whether to
     * DOWNLOAD a translation — could not tell them which fonts or exclusions it carries, and the
     * only way to find out was to take the file and open it.
     *
     * Returns an empty list for a file that has gone: a translation whose file is missing is a
     * page that shows nothing, never an exception.
     */
    public function comparableSettingsOf(Translation $translation): array
    {
        $path = $translation->getSafeFilePath();
        if (!$path || !file_exists($path)) {
            return [];
        }

        $json = json_decode($this->normalizeContent(file_get_contents($path)), true);

        return is_array($json) ? $this->extractComparableSettings($json) : [];
    }

    /**
     * The tag a picked line is stored with.
     *
     * 🔴 **Picking promotes A to V, because picking means "I read this".** That is the rule these
     * screens turn on — the commonest contribution of all moves no text, and taking it has to
     * record that somebody stood behind the words.
     *
     * @param  bool  $claimed
     *   False for a row the screen answered on its own. Every contested row arrives answered so the
     *   contribution is not left hanging, but an answer nobody made may not claim a reading: on a
     *   real lineage, 18 machine lines would have been marked human-checked by opening the page and
     *   pressing Merge. Such a row keeps its tag until somebody clicks its column, which is the one
     *   gesture that says it deliberately.
     */
    public static function resolveMergedTag(string $tag, string $source, bool $claimed = true): string
    {
        if ($source === 'tagchange' || $tag === 'M' || $tag === 'S') {
            return $tag;
        }

        if ($source === 'manual') {
            return 'H';
        }

        return $tag === 'A' && $claimed ? 'V' : $tag;
    }

    /**
     * Is this a line OF THE GAME — the only kind a merge arbitrates and a count counts?
     *
     * 🔴 `M` is the mod's own interface. It travels in the same file today and will get one of its
     * own; until then it is carried, never weighed. Counting it would inflate every measure of what
     * a translation covers, and arbitrating it would have contributors trading each other's menus.
     */
    public static function isGameLine(?string $tag): bool
    {
        return $tag !== 'M';
    }

    /**
     * How good a line is, as one number.
     *
     * 🔴 **The scale belongs to the socle** — `common/Merge.PriorityOf`, read by the mod and the
     * Manager. This is its PHP reading, and the JS editors hold a third
     * (`translation-editor.js::priorityOf`). `MergeLadderTest` compares all three, because a barème
     * that decides who wins a merge must not be able to drift between two products.
     *
     * ⚠ Takes the VALUE too: an `H` with nothing in it is a captured line waiting for a
     * translation — the floor, not the top.
     *
     * ⚠ `S` sits WITH `H`. A refusal is a person ruling the line must not be translated, which is a
     * reading exactly as writing one is. Ranking it with the machine let a contribution overwrite a
     * Main's refusal with nobody asked.
     */
    public static function priorityOf(?string $tag, ?string $value): int
    {
        if ($tag === 'H' && ($value === null || $value === '')) {
            return 0;
        }

        return match ($tag) {
            'V' => 2,
            'H', 'S' => 3,
            // Includes a line with no tag at all: the older file format wrote none and meant this.
            default => 1,
        };
    }

    /**
     * Does a contribution offer a Main something it does not already have?
     *
     * 🔴 **Not a three-way merge, and the difference is the point.** A merge settles two versions of
     * one person's file with an ancestor to say who moved. This settles somebody else's proposal
     * against a published translation: no ancestor, and the sides are not equal — **the Main keeps
     * its own on any tie**. Ties are the common case, not the exception: H against H, H against S
     * and S against H all land here.
     *
     * ⚠ **A contribution can be a TAG and not a word.** Reading the Main's machine line and marking
     * it validated changes no text and is precisely the work this site asks for. Comparing values
     * alone drops every one of them — seventeen on the lineage this was first measured against.
     *
     * @param  array{v?: string, t?: string}|string|null  $main          null when the Main has no such key
     * @param  array{v?: string, t?: string}|string|null  $contribution
     */
    public static function contributionWins($main, $contribution): bool
    {
        $cValue = self::entryValue($contribution);
        $cTag = self::entryTag($contribution);

        if (!self::isGameLine($cTag)) {
            return false;
        }

        if ($contribution === null) {
            return false;
        }

        // The case with no question in it, and the only one won without outranking anything.
        if ($main === null) {
            return true;
        }

        $mValue = self::entryValue($main);
        $mTag = self::entryTag($main);

        if (!self::isGameLine($mTag)) {
            return false;
        }

        // Same words AND same tag: nothing changed hands.
        if ($mValue === $cValue && $mTag === $cTag) {
            return false;
        }

        return self::priorityOf($cTag, $cValue) > self::priorityOf($mTag, $mValue);
    }

    /**
     * Where a contributed line stands relative to the Main — the FIRST of the two axes a review
     * screen counts on, and the one this service could not answer.
     *
     * 🔴 **"38 lines" and "56 rows" are two true measures of one lineage**, and the two screens
     * that show them were built from different questions: the merge view counts what needs a
     * decision (new + differing), this service counted what would be TAKEN. Neither is wrong and
     * neither can be derived from the other — on the lineage they were first measured against, 56
     * rows to decide and 38 worth taking, the 18 in between being machine translations that
     * differ, where the Main keeps its own.
     *
     * Crossed with the contribution's TAG (see {@see contributionsWaiting}), this is what tells a
     * Main whether an evening of review is worth it: 21 new lines all written by hand is a very
     * different proposition from 21 the machine produced.
     *
     * @param  array{v?: string, t?: string}|string|null  $main          null when the Main has no such key
     * @param  array{v?: string, t?: string}|string|null  $contribution
     * @return 'new'|'differing'|null                     null when the two agree, or it is not a game line
     */
    public static function lineKind($main, $contribution): ?string
    {
        $cTag = self::entryTag($contribution);

        if ($contribution === null || !self::isGameLine($cTag)) {
            return null;
        }

        if ($main === null) {
            return 'new';
        }

        $mTag = self::entryTag($main);

        if (!self::isGameLine($mTag)) {
            return null;
        }

        // ⚠ Tag included, never the words alone: a contribution that only validated a line has
        // genuinely diverged from the Main, and that is the whole work this site asks for. And the
        // FIELDS of the format 2 (a link, a form) are part of the line: `same` is the socle's rule
        // (App\Support\MergeRules), the one the merge itself settles by.
        return MergeRules::same($main, $contribution) ? null : 'differing';
    }

    /**
     * The keys one contribution offers a Main — the ones it would actually win.
     *
     * ⚠ Keys, not a tally: two contributions offering the same line are one line to recover, and
     * adding their counts would promise twice the work that exists.
     *
     * @param  array<string, mixed>  $main    the Main's file, decoded
     * @param  array<string, mixed>  $branch  the contribution's file, decoded
     * @return array<string, true>            the keys this contribution wins, as a set
     */
    public static function keysOfferedTo(array $main, array $branch): array
    {
        $offered = [];

        foreach ($branch as $key => $entry) {
            // Metadata (_uuid, _game, _fonts…), not translated lines.
            if (!TranslationFileKeys::isLineEntry($key, $entry)) {
                continue;
            }

            if (self::contributionWins($main[$key] ?? null, $entry)) {
                $offered[$key] = true;
            }
        }

        return $offered;
    }

    /**
     * What is waiting on a Main: contributions it has NOT yet looked at, that are actually holding
     * something it could take.
     *
     * 🔴 **Two filters, and dropping either one produces noise.**
     *   · *not reviewed* alone counts a fresh contribution that offers nothing — the Main opens the
     *     merge screen and finds rows both sides already agree on;
     *   · *holding something* alone counts work already arbitrated and refused, which comes back
     *     every time and teaches the reader that the number means nothing.
     *
     * A counter that cries wolf is worse than no counter: it hides the times there IS something to
     * do. So this answers one question — *is there work here I have not seen* — and the screens
     * show it as such.
     *
     * ⚠ Weighed with the rule the merge screen pre-selects with, so the number on the button and
     * the rows behind it cannot disagree.
     *
     * ⚠ **Cached on the state, not on a clock.** The key carries the Main's hash and every
     * branch's, so it changes the moment any of them does — including when one is reviewed — and
     * stays valid the rest of the time. A timed cache would answer with yesterday's number for no
     * reason, and an invalidation hook would be one more thing to remember when a file is written.
     *
     * ⚠ Frozen branches are counted: closing a lineage stops NEW contributions, it does not throw
     * away the ones already received, and their Main may still merge them.
     *
     * 🔴 **Two measures, both true, and neither derivable from the other.** `lines` is what would
     * be TAKEN; `review` is what needs a decision — new lines plus lines both sides hold
     * differently, including those where the Main keeps its own. On the lineage this was measured
     * against: 56 to review, 38 to take, the 18 in between being two machine translations that
     * differ. A screen showing only one of them cannot answer both "is there work here for me" and
     * "how long will this take".
     *
     * ⚠ `lines` keeps its meaning to the byte: a published mod prints it as "N lines to take", and
     * handing it the larger figure would have every installed client lie in the same direction.
     *
     * Each of the two is broken down by the contribution's TAG, which is what says whether it is
     * worth an evening: 21 new lines all written by hand is not the same proposition as 21 the
     * machine produced. `new` and `differing` sum to `review`.
     *
     * @return array{branches: int, lines: int, review: int, new: array<string,int>, differing: array<string,int>}
     */
    public function contributionsWaiting(Translation $main): array
    {
        $branches = Translation::where('file_uuid', $main->file_uuid)
            ->branches()
            ->get(['id', 'file_path', 'file_hash', 'reviewed_hash'])
            // Never reviewed, or changed since it was: pushing new work to a contribution the Main
            // has already been through puts it back in front of them, which is the point.
            ->filter(fn (Translation $b) => !$b->reviewed_hash || $b->file_hash !== $b->reviewed_hash)
            ->values();

        if ($branches->isEmpty()) {
            return self::noContributionsWaiting();
        }

        $signature = $branches
            ->map(fn (Translation $b) => $b->id . ':' . ($b->file_hash ?? '') . ':' . ($b->reviewed_hash ?? ''))
            ->sort()
            ->implode('|');

        // ⚠ The version suffix is not decoration: entries cached before this answer carried three
        // more keys are still valid for a day, and a screen reading `['new']` off one of them would
        // read null and print a zero. Bumped whenever the SHAPE changes, never when the rule does —
        // a changed rule already changes the hashes it is keyed on.
        $cacheKey = 'contrib-waiting:v3:' . $main->file_uuid
            . ':' . ($main->file_hash ?? '')
            . ':' . md5($signature);

        return \Illuminate\Support\Facades\Cache::remember($cacheKey, now()->addDay(), function () use ($main, $branches) {
            $mainContent = $main->decodeFileContent() ?? [];

            $withWork = 0;
            $lines = [];

            // One pass over every contribution, two questions per line. Reading the files twice —
            // once for what is taken, once for what is reviewed — would double the cost of the one
            // expensive thing here for an answer already in hand.
            //
            // Per key: the kind (new or differing) and the BEST tag any contribution offers for it.
            // Best rather than first, because "two contributions offering the same line are one
            // line to recover" has to hold for the breakdown too, and reading a set of keys in file
            // order is not a decision anybody took.
            $kindOf = [];
            $tagOf = [];
            $rankOf = [];

            foreach ($branches as $branch) {
                $content = $branch->decodeFileContent();

                // ⚠ Not counted, and SAID. A contribution whose file cannot be read offers its
                // Main nothing — the merge screen would show an empty column — so counting it
                // would promise work that is not there. But a missing file is a storage fault,
                // not an empty contribution, and passing over it in silence is how one stays
                // unnoticed for months.
                if ($content === null) {
                    \Illuminate\Support\Facades\Log::warning(
                        'Contribution file unreadable, left out of the waiting count',
                        ['translation_id' => $branch->id, 'lineage' => $main->file_uuid]
                    );
                    continue;
                }

                foreach ($content as $key => $entry) {
                    if (!TranslationFileKeys::isLineEntry($key, $entry)) {
                        continue;
                    }

                    $kind = self::lineKind($mainContent[$key] ?? null, $entry);

                    if ($kind === null) {
                        continue;
                    }

                    // ⚠ The rank is kept beside the letter, never recomputed from it: a captured
                    // line is an `H` with nothing in it and sits at the FLOOR of the ladder, so
                    // asking priorityOf() for a letter alone would rank it above every real
                    // translation a contributor offered.
                    $tag = self::entryTag($entry) ?? 'A';
                    $rank = self::priorityOf($tag, self::entryValue($entry));

                    $kindOf[$key] = $kind;

                    if (!isset($rankOf[$key]) || $rank > $rankOf[$key]) {
                        $tagOf[$key] = $tag;
                        $rankOf[$key] = $rank;
                    }
                }

                $offered = self::keysOfferedTo($mainContent, $content);
                if ($offered === []) {
                    continue;
                }

                $withWork++;
                $lines += $offered;
            }

            $tally = ['new' => [], 'differing' => []];

            foreach ($kindOf as $key => $kind) {
                $tag = $tagOf[$key];
                $tally[$kind][$tag] = ($tally[$kind][$tag] ?? 0) + 1;
            }

            return [
                'branches' => $withWork,
                'lines' => count($lines),
                'review' => count($kindOf),
                'new' => $tally['new'],
                'differing' => $tally['differing'],
            ];
        });
    }

    /**
     * The shape of "nothing is waiting", in one place.
     *
     * ⚠ Written out rather than left to callers: five keys, and a caller that forgets one produces
     * a screen reading a null as a zero — which is the one thing this answer must never do.
     *
     * @return array{branches: int, lines: int, review: int, new: array<string,int>, differing: array<string,int>}
     */
    public static function noContributionsWaiting(): array
    {
        return ['branches' => 0, 'lines' => 0, 'review' => 0, 'new' => [], 'differing' => []];
    }

    /**
     * The other direction: what THIS contribution is holding for its Main.
     *
     * ⚠ Its own question, and its own answer. A contributor needs to know whether their work has
     * anything left to give — not what the other contributions are doing, which is none of their
     * business and which `isReadableBy` keeps out of their reach anyway.
     */
    public function linesOfferedToMain(Translation $branch, ?Translation $main): int
    {
        if ($main === null) {
            return 0;
        }

        $cacheKey = 'contrib-offered:v2:' . $branch->id
            . ':' . ($branch->file_hash ?? '')
            . ':' . ($main->file_hash ?? '');

        return \Illuminate\Support\Facades\Cache::remember($cacheKey, now()->addDay(), function () use ($branch, $main) {
            $branchContent = $branch->decodeFileContent();
            if ($branchContent === null) {
                return 0;
            }

            return count(self::keysOfferedTo($main->decodeFileContent() ?? [], $branchContent));
        });
    }

    /** The text of an entry, in either file format ({v,t} object or a bare string). */
    private static function entryValue($entry): string
    {
        if ($entry === null) {
            return '';
        }

        return is_array($entry) ? (string) ($entry['v'] ?? '') : (string) $entry;
    }

    /** The tag of an entry. A missing one reads as A, which is what the older format meant. */
    private static function entryTag($entry): string
    {
        if (is_array($entry) && isset($entry['t']) && $entry['t'] !== '') {
            return (string) $entry['t'];
        }

        return 'A';
    }

    /** Where each comparable section lives in the file. */
    private const SETTING_SECTION_KEYS = [
        'fonts' => '_fonts',
        'font_rules' => '_font_overrides',
        'images' => '_image_replacements',
        'exclusions' => '_exclusions',
        'variables' => '_variables',
        'game_settings' => '_settings',
    ];

    /** Sections stored as an object keyed by name; the others are ordered lists. */
    private const SETTING_OBJECT_SECTIONS = ['fonts', 'game_settings'];

    /**
     * The key a section uses inside the translation file, or null for a name that is not one.
     *
     * The same table as the socle's `SettingsSections.JsonKey`, held to it by the corpus
     * (`settings/json_key`, tests/Unit/CorpusTest.php): two products naming the same six things
     * differently is the defect that table exists to prevent.
     */
    public static function sectionKey(string $section): ?string
    {
        return self::SETTING_SECTION_KEYS[$section] ?? null;
    }

    /** The way back: the section a file key belongs to, or null for anything else the file carries. */
    public static function sectionOf(string $jsonKey): ?string
    {
        $section = array_search($jsonKey, self::SETTING_SECTION_KEYS, true);

        return $section === false ? null : $section;
    }

    /**
     * Apply per-setting choices, taking each winning entry FROM ITS SOURCE FILE.
     *
     * The entries are copied, never rebuilt: what the browser displayed is a readable summary
     * ("fallback: NotoSans · size 140%") that has dropped fields it does not show — type, origin,
     * scale_auto. Reconstructing from it would quietly strip them. So the caller hands over both
     * decoded files and only the DECISIONS travel from the browser, which is also why nothing the
     * client sends can dictate what gets written.
     *
     * A choice on an entry only one side has means "keep it" or "drop it": picking the side that
     * does not have it removes it, exactly as choosing an empty side does for a translation line.
     *
     * @param array $target Destination content (modified copy is returned)
     * @param array $local The other side's content, as decoded from its own file
     * @param array $selections ['fonts:Title' => 'local'|'online', ...]
     */
    public function applySettingSelections(array $target, array $local, array $selections): array
    {
        foreach (self::SETTING_SECTION_KEYS as $section => $jsonKey) {
            $sectionChoices = [];
            foreach ($selections as $key => $side) {
                if (str_starts_with((string) $key, $section . ':')) {
                    $sectionChoices[substr((string) $key, strlen($section) + 1)] = $side;
                }
            }

            if (empty($sectionChoices)) {
                continue;
            }

            $target[$jsonKey] = in_array($section, self::SETTING_OBJECT_SECTIONS, true)
                ? $this->mergeSettingObject($section, $target[$jsonKey] ?? [], $local[$jsonKey] ?? [], $sectionChoices)
                : $this->mergeSettingList($section, $target[$jsonKey] ?? [], $local[$jsonKey] ?? [], $sectionChoices);

            if ($target[$jsonKey] === [] || $target[$jsonKey] === null) {
                unset($target[$jsonKey]);
            }
        }

        return $target;
    }

    /**
     * Sections stored as an object (fonts, game settings). Untouched keys survive: _fonts doubles
     * as an inventory of every font met in game, and rebuilding it from the choices alone would
     * erase everything the two players simply never configured.
     */
    private function mergeSettingObject(string $section, mixed $target, mixed $local, array $choices): array
    {
        $result = is_array($target) ? $target : [];
        $local = is_array($local) ? $local : [];

        foreach ($choices as $id => $side) {
            if ($side === 'local') {
                if (array_key_exists($id, $local)) {
                    $result[$id] = $local[$id];
                } else {
                    unset($result[$id]);
                }
            } elseif (!array_key_exists($id, $target ?: [])) {
                // Online was chosen but does not have it: the entry goes away
                unset($result[$id]);
            }
        }

        return $result;
    }

    /**
     * Sections stored as an ordered list.
     *
     * Order matters for font rules — the first one that matches wins, which is how a specific
     * rule is made to take precedence over a general one. So the result is not concatenated at
     * random: it follows the ONLINE order, and entries kept from the local side are re-inserted
     * behind the neighbour they followed locally. Deterministic, and it preserves the
     * "specific before general" intent on both sides.
     */
    private function mergeSettingList(string $section, mixed $target, mixed $local, array $choices): array
    {
        $target = is_array($target) ? array_values($target) : [];
        $local = is_array($local) ? array_values($local) : [];

        $byIdOnline = $this->indexSettingEntries($section, $target);
        $byIdLocal = $this->indexSettingEntries($section, $local);

        // What survives, and where its content comes from
        $kept = [];
        foreach ($choices as $id => $side) {
            $source = $side === 'local' ? $byIdLocal : $byIdOnline;
            if (array_key_exists($id, $source)) {
                $kept[$id] = $source[$id];
            }
        }
        // Entries nobody had to arbitrate (identical on both sides) stay as they are
        foreach ($byIdOnline as $id => $entry) {
            if (!array_key_exists($id, $choices)) {
                $kept[$id] = $entry;
            }
        }

        $result = [];
        $placed = [];
        foreach (array_keys($byIdOnline) as $id) {
            if (array_key_exists($id, $kept)) {
                $result[] = $kept[$id];
                $placed[$id] = true;
            }
        }

        // Local-only survivors, anchored after the entry they followed locally
        foreach (array_keys($byIdLocal) as $position => $id) {
            if (!array_key_exists($id, $kept) || isset($placed[$id])) {
                continue;
            }

            $anchor = null;
            for ($i = $position - 1; $i >= 0; $i--) {
                $previous = array_keys($byIdLocal)[$i];
                if (isset($placed[$previous])) {
                    $anchor = $previous;
                    break;
                }
            }

            $at = 0;
            if ($anchor !== null) {
                foreach ($result as $index => $entry) {
                    if ($this->settingIdentifier($section, $entry, $index) === $anchor) {
                        $at = $index + 1;
                        break;
                    }
                }
            }

            array_splice($result, $at, 0, [$kept[$id]]);
            $placed[$id] = true;
        }

        return $result;
    }

    /** Entries of a list section, keyed by the identifier used in the comparison. */
    private function indexSettingEntries(string $section, array $entries): array
    {
        $indexed = [];
        foreach ($entries as $index => $entry) {
            $id = $this->settingIdentifier($section, $entry, $index);
            if ($id !== null) {
                $indexed[$id] = $entry;
            }
        }

        return $indexed;
    }

    /**
     * What identifies an entry across two files. Must agree with the keys built by
     * extractComparableSettings — they name the same things on both ends of the round trip.
     */
    private function settingIdentifier(string $section, mixed $entry, int|string $index): ?string
    {
        if ($section === 'exclusions') {
            return $this->asLabel($entry);
        }

        if (!is_array($entry)) {
            return null;
        }

        return match ($section) {
            'font_rules' => $this->asLabel($entry['match'] ?? null),
            'images' => $this->asLabel($entry['sprite_name'] ?? null),
            'variables' => $this->asLabel($entry['name'] ?? null),
            default => null,
        };
    }

    /**
     * Turn a raw metadata list into {count, items} with a bounded preview.
     * The mapper returns null for malformed entries, which are skipped but
     * still counted: the count reflects the file, not what we could read.
     */
    private function summarizeList(mixed $list, callable $mapper): ?array
    {
        if (!is_array($list) || empty($list)) {
            return null;
        }

        $items = [];
        foreach ($list as $raw) {
            if (count($items) >= self::SETTINGS_PREVIEW_LIMIT) {
                break;
            }
            $mapped = $mapper($raw);
            if ($mapped !== null) {
                $items[] = $mapped;
            }
        }

        return ['count' => count($list), 'items' => $items];
    }

    /**
     * A displayable label, or null when the value is not one.
     *
     * The file is user-editable and can be hand-written, so a field the mod
     * always fills with a string may arrive as an array. This summary is
     * decoration: a malformed entry must be skipped, never turn a perfectly
     * valid translation upload into a 500.
     */
    private function asLabel(mixed $value): ?string
    {
        // Scalars coerce cleanly (ints, floats); arrays and objects do not
        if (!is_scalar($value)) {
            return null;
        }

        $label = $this->shortenLabel((string) $value);

        return $label === '' ? null : $label;
    }

    /**
     * Exclusion patterns and sprite names come from game text and can be long.
     * Truncation happens at storage time so the column never grows unbounded.
     */
    private function shortenLabel(string $label): string
    {
        $label = $this->normalizeLineEndings(trim($label));
        // A pattern spanning lines would break the single-line rows it renders in
        $label = str_replace("\n", ' ', $label);

        return mb_strlen($label) > self::SETTINGS_LABEL_MAX_LENGTH
            ? mb_substr($label, 0, self::SETTINGS_LABEL_MAX_LENGTH) . '…'
            : $label;
    }

    /**
     * Reduce a translation entry to its content fields (v/t) for hashing.
     * Presentation metadata like the ordering index "i" must NOT affect the
     * content hash: mods compare hashes to detect real content changes, and
     * "i" legitimately differs across devices for identical content.
     * Must match C# ComputeContentHash(), which hashes {"v", "t"} only.
     * Strictly neutral for entries without extra fields (order preserved).
     *
     * 🔴 **The fields of the format 2 are content**, written after v and t in the fixed order of
     * App\Support\LineFields — the port of `Sync.ContentHash`, held to the `v2-*` vectors. A line
     * that holds none of them returns exactly what it always returned: a published translation
     * must not change fingerprint, or every player would see it « modified ».
     */
    public static function hashableEntry(mixed $value): mixed
    {
        if (is_array($value)) {
            return array_intersect_key($value, ['v' => true, 't' => true]) + LineFields::held($value);
        }

        return $value;
    }

    /**
     * The ONE place a line is rebuilt when somebody changes it (live edit, merge, comparison).
     *
     * 🔴 **It keeps what it does not understand.** It used to build `{v, t}` plus the ordering
     * index "i" and nothing else, so every edit erased the terms, forms and links of the line it
     * touched — and any field a newer writer had added. The line is now the PREVIOUS one with its
     * `v` and `t` replaced, whatever else it holds staying where it was.
     *
     * "i" is kept in every case: the mod assigns it at capture time and the editors use it to sort
     * entries chronologically, and it belongs to the file being written, never to the line a
     * value was taken from.
     *
     * @param mixed $previous the line as the file holds it (an array, a bare string, or null when new)
     * @param array<string, mixed>|null $fields 🔴 null = the person changed the line itself: its
     *        fields stay. An array (possibly empty) = the line was TAKEN from another file, and
     *        these are all the fields it holds there: they REPLACE the target's, so that the text
     *        of a sentence and the links it shows never come from two different files.
     */
    public static function rebuildEntry(mixed $previous, ?string $value, string $tag, ?array $fields = null): array
    {
        $entry = ['v' => $value, 't' => $tag];
        if (is_array($previous) && isset($previous['i'])) {
            $entry['i'] = $previous['i'];
        }

        $held = $fields ?? (is_array($previous) ? $previous : []);
        foreach ($held as $name => $field) {
            if ($name === 'v' || $name === 't' || $name === 'i') {
                continue;
            }
            $entry[$name] = $field;
        }

        return $entry;
    }

    /**
     * Would this selection write an EMPTY value over what the line holds — said by a person?
     *
     * 🔴 A line is never saved empty by hand (decided to keep, 2026-11-13: whether an empty
     * translation may exist is the user's call). But an empty value also travels with a gesture that
     * writes no text at all: setting the tag of a CAPTURED line (« skip » it) sends the line's own
     * value, which is empty. Refusing that left a captured line impossible to ignore.
     *
     * So: an empty value is refused when it is written by hand, and when it would empty a line that
     * holds text or add one from nothing; it passes when the line is ALREADY empty in the file being
     * written, because then nothing is being emptied.
     *
     * @param array<string, mixed> $selection one entry of `selections`
     * @param array<int|string, mixed> $content the file being written
     * @param string $key the line's key, as the file holds it
     */
    public static function emptiesALine(array $selection, array $content, string $key): bool
    {
        if (($selection['value'] ?? null) !== '') {
            return false;
        }
        if (($selection['source'] ?? null) === 'manual' || !array_key_exists($key, $content)) {
            return true;
        }
        $held = is_array($content[$key]) ? ($content[$key]['v'] ?? '') : $content[$key];

        return !($held === '' || $held === null);
    }

    /**
     * The fields of a line as a page sent them with the selection — null when it sent none (a line
     * changed in place by an older page, which then keeps the fields it holds).
     *
     * Sent for a line TAKEN from a side (`local`, `online`, `branch_N`: the fields it came with), and
     * for a line the person EDITED with links in it (`manual`: the line as she left it) or whose term
     * gained a written form (`tagchange`: the same words and tag, one field more). Whatever the
     * source, they are the line's WHOLE set of fields and replace the ones it held; what they say is
     * asked of the file before anything is written (refusalOfWrite). A malformed value is refused,
     * never ignored.
     *
     * @param array<string, mixed> $selection one entry of `selections`
     * @return array<string, mixed>|null
     * @throws \InvalidArgumentException
     */
    public static function takenFields(array $selection): ?array
    {
        $raw = $selection['fields'] ?? $selection['fields_json'] ?? null;
        if ($raw === null) {
            return null;
        }
        if (is_string($raw)) {
            $raw = json_decode($raw, true, 12);
            if (json_last_error() !== JSON_ERROR_NONE) {
                throw new \InvalidArgumentException('The fields of a taken line are not valid JSON.');
            }
        }
        if (!is_array($raw) || ($raw !== [] && array_is_list($raw))) {
            throw new \InvalidArgumentException('The fields of a taken line must be an object.');
        }

        return $raw;
    }

    /**
     * Compute normalized SHA256 hash for a translation file.
     * Used to detect changes between versions.
     * Keys and values are normalized for cross-platform consistency.
     */
    public function computeHash(array $json): string
    {
        return $this->hashDocument($json, (string) ($json['_uuid'] ?? ''));
    }

    /**
     * The whole of what somebody made, fingerprinted so that two accounts holding it can be told
     * apart from two accounts holding the same thing.
     *
     * 🔴 **Answers a different question from computeHash**: not "did MY translation move" but "is
     * this file somebody else's". Two differences follow from that, and neither is cosmetic.
     *
     * ⚠ **The uuid is out.** A fork takes a new one, so file_hash sees two identical files as
     * different from the instant of the fork — which is precisely the case worth catching.
     *
     * ⚠ **The settings sections are IN** — fonts, font rules, image replacements, exclusions,
     * variables, game settings. Somebody who is not a translator can take a translation that
     * refuses contributions and rework its fonts and its images: that is work, and a file carrying
     * replacements the original never had is not the same file. Leaving them out would refuse that
     * person; it would also have been the thinner rule to argue for, since a check that ignores
     * half the file calls "identical" two things that are not.
     *
     * ⚠ **Sync and provenance metadata stay out** — `_source`, `_forked_from`, `_local_changes`,
     * `_game`. They differ between two people holding the very same file, so including them would
     * make the fingerprint unequal always, and the check would never fire on anything.
     *
     * ⚠ **Never compared to the mod's own fingerprint, and never issued as a file_hash.** Each side
     * compares its values only to its own, which is why neither has to serialise floats, key order
     * or unicode the way the other does — a cross-language byte agreement this would not survive
     * (a size multiplier of 1.0 alone breaks it).
     */
    public function computeContentHash(array $json): string
    {
        return $this->hashDocument($json, '', withSettings: true);
    }

    /**
     * How the fingerprint's JSON is written — the ONE place, read by both hashing paths.
     *
     * 🔴 **U+2028 and U+2029 stay literal** (decided 2026-11-13): PHP escapes them even under
     * JSON_UNESCAPED_UNICODE unless told not to, while `Sync.ContentHash` writes them as
     * themselves, as every mod and Manager in the field does. Before this, a text holding one had
     * a different fingerprint here and in the game, and read as modified for ever. Moving the
     * fingerprint of published files: see `translations:recalculate-hashes --changed-only`.
     */
    public const HASH_JSON_FLAGS = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_LINE_TERMINATORS;

    /** Where the settings that travel inside the file live. Same six as SETTING_SECTION_KEYS. */
    public const HASHED_SETTINGS_KEYS = [
        '_fonts', '_font_overrides', '_image_replacements',
        '_exclusions', '_variables', '_settings',
    ];

    /**
     * Sort every nested object so that key order cannot change a hash.
     *
     * ⚠ Lists keep their order: a font rule list is applied in sequence, so two files holding the
     * same rules in a different order are genuinely two different files. Only an object is sorted.
     */
    private function canonicalize(mixed $value): mixed
    {
        if (!is_array($value)) {
            return $value;
        }

        $out = [];
        foreach ($value as $key => $inner) {
            $out[$key] = $this->canonicalize($inner);
        }
        // A list keeps its order; an object is sorted by its keys as strings (see digest())
        if (!array_is_list($out)) {
            $out = KeyOrder::sorted($out);
        }

        return $out;
    }

    /**
     * The lines of a decoded file as the fingerprint sees them: only the game's text, keys and
     * values with line endings as LF, each entry reduced to what is content (hashableEntry).
     *
     * 🔴 **The ONE place both fingerprints take their lines from** — the upload's
     * (hashDocument) and the stored file's (Translation::hashFile, the file_hash issued). The
     * contract says it: « line endings are LF only, in keys and values: every reader normalises
     * CRLF before anything else, and the hash is computed on the normalised form »
     * (resources/spec/translation-file/schema.json). The mod hashes what it loaded, and it
     * normalised on loading (TranslationFileEntries, TranslationStore.LoadCache). Hashing the
     * stored file without this made a CRLF in a published file hash here as CR+LF and in the game
     * as LF: out of sync for ever.
     *
     * @return array<string, mixed>
     */
    public static function hashedLines(array $json): array
    {
        $lines = [];
        foreach ($json as $key => $value) {
            if (!TranslationFileKeys::isLineEntry($key, $value)) {
                continue;
            }
            // Every text of the line, the format 2's included (LineEndings::ofLine)
            if (is_array($value)) {
                $value = LineEndings::ofLine($value);
            } elseif (is_string($value)) {
                $value = self::toLf($value);
            }
            $lines[self::toLf((string) $key)] = self::hashableEntry($value);
        }

        return $lines;
    }

    private function hashDocument(array $json, string $uuid, bool $withSettings = false): string
    {
        $hashData = self::hashedLines($json);

        // Written after the loop, so that the uuid this call was given is the one hashed — and so
        // that a file carrying no _uuid at all hashes like one carrying an empty string, rather
        // than producing a shorter document.
        $hashData['_uuid'] = $uuid;

        if ($withSettings) {
            foreach (self::HASHED_SETTINGS_KEYS as $key) {
                // Absent and empty must hash alike: the mod stops writing a section once its last
                // entry is removed, so a file that had fonts and no longer does would otherwise
                // read as different from one that never had any.
                $section = $json[$key] ?? null;
                if ($section === null || $section === [] || $section === (object) []) {
                    continue;
                }

                $hashData[$key] = $this->canonicalize($section);
            }
        }

        return self::digest($hashData);
    }

    /**
     * The sha-256 of an already-built document: sorted keys, the shared JSON flags. The
     * SERIALISER alone — no normalisation, no filtering. Public for one reason: the corpus
     * vectors marked `reachable: false` (a carriage return, which no reader lets through) are
     * replayed here, not through computeHash.
     *
     * @param array<string, mixed> $hashData
     */
    public static function digest(array $hashData): string
    {
        // 🔴 Keys in the socle's order — UTF-16 code units, as text (App\Support\KeyOrder): a plain ksort
        // read 9 before 10 and, with SORT_STRING, the bytes of UTF-8: the same file hashed differently here
        // and in the game. Encoded as an object so that keys 0..n cannot turn the file into a list.
        $hashData = KeyOrder::sorted($hashData);

        return hash('sha256', json_encode((object) $hashData, self::HASH_JSON_FLAGS));
    }

    /**
     * Store translation file to disk with normalized content.
     *
     * @return string The file path
     */
    public function storeFile(string $content, string $uuid): string
    {
        $normalized = $this->normalizeContent($content);
        $fileName = 'translations/' . uniqid() . '_' . $uuid . '.json';
        Storage::disk('local')->put($fileName, $normalized);

        return $fileName;
    }

    /**
     * Remove a translation: its row and the file behind it.
     *
     * 🔴 **One entry point, because four callers had written this out for themselves and one of
     * them got it wrong.** Handling a report deleted the row and left the JSON on disk — for ever,
     * on the one path where the content is being removed *because somebody complained about it*.
     * The others each rebuilt the same two lines, so the mistake was invisible: nothing to compare
     * against.
     *
     * ⚠ File first. A row without its file is a page that shows nothing; a file without its row is
     * bytes nobody can reach and nobody will ever remove. If one of the two has to fail, it must be
     * the one that leaves the site consistent.
     *
     * ⚠ Branches keep their own rows and their own files. `parent_id` is "on delete set null", so
     * removing a Main orphans its contributions rather than destroying work that is not ours.
     *
     * 🔴 **Traced, and the caller must say how** (2026-09-23). A translation vanished from the site
     * and nothing could tell whether its author, an admin, a report or an account deletion had
     * removed it: no deletion was ever logged, though `AuditLog::ACTION_TRANSLATION_DELETE` had
     * existed from the start. `$how` is required so that a caller added later cannot delete
     * without saying which of these it is. The row is logged BEFORE it goes: afterwards there is
     * nothing left to describe.
     *
     * @param string $how one of the DELETED_BY_* constants
     */
    public function deleteTranslation(Translation $translation, string $how): void
    {
        // Game, languages and visibility come with the event (TranslationFlows::context). The
        // creation date is kept so the Flows screen can tell how long the translation lived.
        TranslationFlows::log(TranslationFlows::DELETED, $translation, [
            'how' => $how,
            'owner_id' => $translation->user_id,
            'file_uuid' => $translation->file_uuid,
            'line_count' => $translation->line_count,
            'created_at' => $translation->created_at?->toIso8601String(),
        ]);

        $this->deleteFile($translation->file_path);
        $translation->delete();
    }

    /** Its author, from its page on the site. */
    public const DELETED_BY_AUTHOR = 'author';

    /** An admin, from the translation's page or the admin list. */
    public const DELETED_BY_ADMIN = 'admin';

    /** An admin, handling a report on it. */
    public const DELETED_BY_REPORT = 'report';

    /** Its author deleted their account and asked for their translations to go with it. */
    public const DELETED_WITH_ACCOUNT = 'account_deleted';

    /**
     * Delete translation file from disk.
     */
    public function deleteFile(?string $filePath): bool
    {
        if ($filePath && Storage::disk('local')->exists($filePath)) {
            return Storage::disk('local')->delete($filePath);
        }

        return false;
    }

    /**
     * Find existing translation for this user with the same UUID.
     */
    public function findUserTranslation(string $uuid, int $userId): ?Translation
    {
        return Translation::where('file_uuid', $uuid)
            ->where('user_id', $userId)
            ->first();
    }

    /**
     * Find the original (Main) translation for a UUID.
     */
    public function findMainTranslation(string $uuid): ?Translation
    {
        return Translation::where('file_uuid', $uuid)
            ->where('visibility', 'public')
            ->orderBy('created_at', 'asc')
            ->first();
    }

    /**
     * Determine visibility and parent based on UUID ownership.
     *
     * @return array{visibility: string, parent_id: int|null, original: Translation|null}
     */
    public function determineOwnership(string $uuid, int $userId): array
    {
        $original = $this->findMainTranslation($uuid);

        if (!$original) {
            // 🔴 **"No Main" is two different situations, and only one of them is a new
            // translation.** A uuid nobody has ever published is somebody starting out. A uuid whose
            // Main has been deleted is a lineage that has lost its head — and until 2026-08-26 the
            // next upload silently took it over, inheriting a following it never earned and leaving
            // the other contributors as branches of a stranger.
            //
            // The branches ARE the trace: they carry the same uuid and outlive the Main, whose
            // removal only nulls their parent_id.
            //
            // ⚠ A deleted Main with no branches leaves no trace at all, and that is deliberate:
            // nobody else was in that lineage, the sender holds the file, and refusing would kill a
            // uuid for no one's benefit.
            if (Translation::where('file_uuid', $uuid)->exists()) {
                return [
                    'visibility' => null,
                    'parent_id' => null,
                    'original' => null,
                    'refused' => self::MAIN_GONE,
                    // ⚠ A code beside the sentence, because the two have different readers. The
                    // sentence is for the mod, which is translated into nothing and shows it
                    // as-is; the site is translated into twenty languages and must pick its own
                    // wording. Sending the English text to a Blade view would put untranslated
                    // prose on a translated page.
                    'refused_code' => 'main_gone',
                ];
            }

            // New translation - user becomes Main owner
            return [
                'visibility' => 'public',
                'parent_id' => null,
                'original' => null,
            ];
        }

        if ($original->user_id === $userId) {
            // Same user owns Main - this is an update scenario
            return [
                'visibility' => 'public',
                'parent_id' => null,
                'original' => $original,
            ];
        }

        // 🔴 **A Main whose owner is gone takes nothing, however willing it looks.**
        //
        // Erasing an account keeps the translations — the work stays published, which is the point
        // — so the Main is still there, still downloadable, and still says it accepts branches. But
        // there is nobody left to read one, and a contribution nobody can ever merge is worse than
        // a refusal: it is a refusal that takes months to notice.
        //
        // ⚠ Deleted, NOT banned. A ban is a decision that can be undone and the account is still
        // somebody's; only an erasure is final.
        if ($original->user?->isDeletedAccount()) {
            return [
                'visibility' => null,
                'parent_id' => null,
                'original' => $original,
                'refused' => self::MAIN_ABANDONED,
                'refused_code' => 'main_abandoned',
            ];
        }

        // 🔴 A branch, but only if the Main takes them.
        //
        // Refused here rather than in a controller, because determineOwnership is called from TWO
        // of them — Api\TranslationController and TranslationController — and a check placed in
        // one leaves the other wide open.
        //
        // ⚠ **A refusal is a refusal, never a quiet substitution.** Turning this into a fork would
        // be the tempting answer and the wrong one: a fork takes a NEW uuid, so the file on
        // somebody's disk would stop matching what the site holds, decided by a server that cannot
        // see that file. The client offers the fork; we only ever say no.
        if (!$original->accepts_branches) {
            return [
                'visibility' => null,
                'parent_id' => null,
                'original' => $original,
                'refused' => self::BRANCHES_REFUSED,
                'refused_code' => 'branches_refused',
            ];
        }

        return [
            'visibility' => 'branch',
            'parent_id' => $original->id,
            'original' => $original,
        ];
    }

    /**
     * Why an upload was refused, in words a mod that predates this feature can show as-is.
     *
     * ⚠ **This sentence is the whole interface for those versions.** The website goes live before
     * any release of the mod, so an older mod will read is_owner:false, announce a contribution,
     * and only meet this on the click.
     *
     * 🔴 **It points at Fork, in the mod — not at the website.** Forking is something the mod does:
     * it is where the file lives and where the button is, and it has had one for a long time, so
     * even the versions this text exists for can act on it. The site can promote a branch too, but
     * that is not the road anybody is on when they read this — they are in a game, having just
     * pressed publish.
     */
    public const BRANCHES_REFUSED =
        'This translation does not accept contributions. Your lines are safe: use Fork in the mod '
        . 'to publish your own version of it instead.';

    /**
     * The Main is still here; the account that owned it is not.
     *
     * ⚠ Says what became of the work before saying no. Somebody reading this has just been refused
     * on a translation they can still see and download, and the first question is whether it is
     * still safe to use — it is, nothing was withdrawn.
     */
    public const MAIN_ABANDONED =
        'The account that owned this translation has been deleted, so contributions can no longer '
        . 'be reviewed. The translation itself stays available. Your lines are safe: use Fork in '
        . 'the mod to publish them as your own version.';

    /**
     * The Main itself is gone, and its contributors are still holding branches of it.
     *
     * ⚠ Same ending as above and a different beginning, because what somebody has to understand is
     * not the same: here the translation they were contributing to no longer exists at all, so
     * "still available" would be a lie and their own copy is now the only one they have.
     */
    public const MAIN_GONE =
        'The translation this contributes to has been removed by its author, so there is nothing '
        . 'left to contribute to. Your own copy is untouched, and it is now the only one: use Fork '
        . 'in the mod to publish it as your own version.';

    /**
     * Resolve final languages based on operation type.
     * - UPDATE: Keep existing translation's languages
     * - BRANCH: Use Main's languages
     * - NEW: Use provided languages (validated)
     *
     * @param string $sourceLanguage Requested source language
     * @param string $targetLanguage Requested target language
     * @param Translation|null $existingTranslation User's existing translation (UPDATE case)
     * @param Translation|null $originalTranslation Main translation (BRANCH case)
     * @return array{source: string, target: string}
     * @throws \InvalidArgumentException if NEW translation has invalid languages
     */
    public function resolveLanguages(
        string $sourceLanguage,
        string $targetLanguage,
        ?Translation $existingTranslation,
        ?Translation $originalTranslation
    ): array {
        if ($existingTranslation) {
            // UPDATE: Use existing languages (ignore request)
            return [
                'source' => $existingTranslation->source_language,
                'target' => $existingTranslation->target_language,
            ];
        }

        if ($originalTranslation) {
            // BRANCH: Use Main's languages (ignore request)
            return [
                'source' => $originalTranslation->source_language,
                'target' => $originalTranslation->target_language,
            ];
        }

        // NEW: Validate languages
        if (strtolower($sourceLanguage) === 'auto' || strtolower($targetLanguage) === 'auto') {
            throw new \InvalidArgumentException('Language cannot be "auto" for new translations. Please select specific languages.');
        }

        if ($sourceLanguage === $targetLanguage) {
            throw new \InvalidArgumentException('Source and target languages must be different.');
        }

        return [
            'source' => $sourceLanguage,
            'target' => $targetLanguage,
        ];
    }

    /**
     * Get the role name for a translation based on visibility.
     */
    public function getRole(string $visibility): string
    {
        return $visibility === 'public' ? 'main' : 'branch';
    }
}

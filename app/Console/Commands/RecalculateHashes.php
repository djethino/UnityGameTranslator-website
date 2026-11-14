<?php

namespace App\Console\Commands;

use App\Models\Translation;
use App\Services\TranslationService;
use App\Support\KeyOrder;
use Illuminate\Console\Command;

class RecalculateHashes extends Command
{
    protected $signature = 'translations:recalculate-hashes
        {--dry-run : List the rows whose fingerprints would change, write nothing}
        {--changed-only : Write only the rows whose fingerprints change}';

    protected $description = 'Recalculate file and content hashes for all translations using normalized JSON (sorted keys)';

    /**
     * What, in a stored file, the rules that moved can have changed the fingerprint of — so that the
     * list of a dry run says WHY a row would change, not only that it would. A reading of the file's
     * bytes, never of its content: nothing but the names below is printed.
     *
     * @return list<string>
     */
    public static function reasonsFor(string $path): array
    {
        $raw = (string) @file_get_contents($path);
        $why = [];

        $json = json_decode($raw, true);
        foreach (is_array($json) ? array_keys($json) : [] as $key) {
            if (is_numeric($key)) { // PHP read such a key as a number, and sorted it as one
                $why[] = 'a key made of digits';
                break;
            }
        }
        if (is_array($json) && self::settingsOrderMoved($json)) {
            $why[] = 'setting keys that sort differently';
        }
        if (is_array($json) && self::unitOrderDiffersFromByteOrder($json)) {
            $why[] = 'keys that sort differently by UTF-16 unit';
        }
        if (preg_match('/\x{2028}|\x{2029}|\\\\u202[89]/u', $raw) === 1) {
            $why[] = 'U+2028 or U+2029';
        }
        if (str_contains($raw, "\r") || str_contains($raw, '\\r')) {
            $why[] = 'a carriage return';
        }

        return $why;
    }

    /**
     * Whether an object inside a settings section (fonts, sprites, variables…) lists its keys in an
     * order other than the one the fingerprint used before 2026-11-14 (PHP's plain ksort: digits as
     * numbers). Only content_hash reads the settings, so such a file moves that one alone.
     */
    private static function settingsOrderMoved(array $json): bool
    {
        $moved = function (mixed $value) use (&$moved): bool {
            if (!is_array($value)) {
                return false;
            }
            if (!array_is_list($value)) {
                $before = $value;
                ksort($before);
                if (array_keys($before) !== array_keys(KeyOrder::sorted($value))) {
                    return true;
                }
            }
            foreach ($value as $inner) {
                if ($moved($inner)) {
                    return true;
                }
            }

            return false;
        };

        foreach (TranslationService::HASHED_SETTINGS_KEYS as $section) {
            if ($moved($json[$section] ?? null)) {
                return true;
            }
        }

        return false;
    }

    /** Whether, anywhere in the file, ordering keys by UTF-16 unit gives another order than by UTF-8 byte. */
    private static function unitOrderDiffersFromByteOrder(array $value): bool
    {
        if (!array_is_list($value)) {
            $keys = array_map('strval', array_keys($value));
            $byBytes = $keys;
            sort($byBytes, SORT_STRING);
            $byUnits = array_map('strval', array_keys(KeyOrder::sorted(array_flip($keys))));
            if ($byBytes !== $byUnits) {
                return true;
            }
        }
        foreach ($value as $inner) {
            if (is_array($inner) && self::unitOrderDiffersFromByteOrder($inner)) {
                return true;
            }
        }

        return false;
    }

    public function handle(): int
    {
        $translations = Translation::all();
        $count = $translations->count();

        $this->info("Recalculating hashes for {$count} translations...");

        $bar = $this->output->createProgressBar($count);
        $bar->start();

        $updated = 0;
        $failed = 0;

        foreach ($translations as $translation) {
            $oldHash = $translation->file_hash;

            // Debug info
            $safePath = $translation->getSafeFilePath();
            if (!$safePath) {
                $this->newLine();
                $this->error("  #{$translation->id}: file_path is empty or invalid: '{$translation->file_path}'");
                $failed++;
                $bar->advance();
                continue;
            }

            if (!file_exists($safePath)) {
                $this->newLine();
                $this->error("  #{$translation->id}: file does not exist: {$safePath}");
                $failed++;
                $bar->advance();
                continue;
            }

            $newHash = $translation->computeHash();

            // 🔴 Maintenance never moves a date and, asked to, never writes at all. The two options
            // exist for a fingerprint RULE that moved (2026-11-13: U+2028/2029 written literally):
            // look first with --dry-run, then rewrite only the rows concerned with --changed-only.
            // updateHash below already keeps updated_at and the events out of it.
            if ($newHash !== null && ($this->option('dry-run') || $this->option('changed-only'))) {
                $newContent = $translation->computeContentHash();
                if ($newHash === $oldHash && $newContent === $translation->content_hash) {
                    $bar->advance();
                    continue;
                }
                if ($this->option('dry-run')) {
                    $this->newLine();
                    $moved = array_filter([
                        $newHash !== $oldHash ? 'file_hash' : null,
                        $newContent !== $translation->content_hash ? 'content_hash' : null,
                    ]);
                    $why = self::reasonsFor($safePath);
                    $this->line("  #{$translation->id}: would change " . implode(' and ', $moved)
                        . ($why === [] ? '' : ' — the file holds: ' . implode(', ', $why)));
                    $updated++;
                    $bar->advance();
                    continue;
                }
            }

            // ⚠ **This is what fills content_hash on everything published before it existed.** The
            // duplicate check skips a row whose fingerprint is null — unknown is not "no duplicate"
            // — so until this has run over the table, the check has a hole exactly the size of the
            // history. Run it once after migrating.
            if ($newHash === null) {
                $this->newLine();
                $this->warn("  #{$translation->id}: Failed to parse JSON or compute hash");
                $failed++;
            } else {
                // ⚠ Through updateHash, which carries the guards: a repair must not move
                // updated_at nor ping the search engines. Written out here, this command was a
                // second copy of that write — and the copy without them.
                $oldContent = $translation->content_hash;
                $translation->updateHash($newHash);

                if ($oldHash !== $newHash || $oldContent !== $translation->content_hash) {
                    $updated++;
                }
            }

            $bar->advance();
        }

        $bar->finish();
        $this->newLine(2);

        $this->info("Done! Updated: {$updated}, Failed: {$failed}");

        return Command::SUCCESS;
    }
}

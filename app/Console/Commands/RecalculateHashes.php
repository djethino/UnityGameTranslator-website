<?php

namespace App\Console\Commands;

use App\Models\Translation;
use Illuminate\Console\Command;

class RecalculateHashes extends Command
{
    protected $signature = 'translations:recalculate-hashes
        {--dry-run : List the rows whose fingerprints would change, write nothing}
        {--changed-only : Write only the rows whose fingerprints change}';

    protected $description = 'Recalculate file and content hashes for all translations using normalized JSON (sorted keys)';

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
                    $this->line("  #{$translation->id}: would change " . implode(' and ', $moved));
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

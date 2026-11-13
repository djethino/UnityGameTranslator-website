<?php

namespace Tests\Feature;

use App\Models\Translation;
use App\Services\TranslationService;
use App\Support\LineFields;
use Tests\TestCase;

/**
 * The fingerprint of a file of the format 2, on the two paths that compute it.
 *
 * The shared vectors (`v2-*` of corpus/rules/sync.json, CorpusTest) pin the BYTES the service
 * produces. This pins what the vectors cannot: that the row's own reading of its stored file
 * (Translation::computeHash, the value issued as file_hash) says the same as the upload's, and
 * the shapes a field must have to be held at all.
 */
class FormatTwoHashTest extends TestCase
{
    private ?string $stored = null;

    protected function tearDown(): void
    {
        if ($this->stored !== null && is_file($this->stored)) {
            unlink($this->stored);
        }
        parent::tearDown();
    }

    /** A file holding every field of the format 2, beside a plain line and a pre-tag one. */
    private static function document(): array
    {
        return [
            '_uuid' => 'abc-123',
            '_engine_version' => 2,
            'Star Coin' => ['v' => 'Pièce', 't' => 'V', 'i' => 4, 'term' => true,
                'forms' => ['2' => 'b', '10' => 'c', '1' => 'a'], 'class' => ['k1' => 'c0'], 'use' => ['k2' => ['c0' => '1']]],
            'Not enough!' => ['v' => 'Pas assez de [!g*0] !', 't' => 'A',
                'links' => [['to' => 'Star Coin', 'was' => 'pièces', 'by' => 'A', 'form' => '1']]],
            'Key' => ['v' => 'Touche', 't' => 'H', 'unlinked' => [['to' => 'b'], ['to' => 'a']]],
            'Play' => ['v' => 'Jouer', 't' => 'A'],
            'legacy' => 'ancien',
        ];
    }

    public function test_the_row_reads_its_stored_file_to_the_same_hash_as_the_upload(): void
    {
        $document = self::document();
        $relative = 'translations/format2-hash-test-' . uniqid() . '.json';
        $this->stored = storage_path('app/private/' . $relative);
        if (!is_dir(dirname($this->stored))) {
            mkdir(dirname($this->stored), 0777, true);
        }
        file_put_contents($this->stored, json_encode($document, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));

        $row = new Translation(['file_path' => $relative]);

        $this->assertSame((new TranslationService())->computeHash($document), $row->computeHash());
    }

    public function test_every_field_moves_the_hash(): void
    {
        $service = new TranslationService();
        $base = $service->computeHash(self::document());

        $changes = [
            'term' => function (array $d) { $d['Star Coin']['term'] = false; return $d; },
            'forms' => function (array $d) { $d['Star Coin']['forms']['1'] = 'z'; return $d; },
            'use' => function (array $d) { $d['Star Coin']['use']['k2']['c0'] = '2'; return $d; },
            'class' => function (array $d) { $d['Star Coin']['class']['k1'] = 'c1'; return $d; },
            'links' => function (array $d) { $d['Not enough!']['links'][0]['was'] = 'autre'; return $d; },
            'unlinked' => function (array $d) { $d['Key']['unlinked'][] = ['to' => 'c']; return $d; },
        ];
        foreach ($changes as $field => $change) {
            $this->assertNotSame($base, $service->computeHash($change(self::document())), "changing `$field` must change the hash");
        }
    }

    public function test_the_ordering_index_and_the_order_of_a_set_do_not_move_the_hash(): void
    {
        $service = new TranslationService();
        $base = $service->computeHash(self::document());

        $other = self::document();
        $other['Star Coin']['i'] = 99;
        $other['Key']['unlinked'] = [['to' => 'a'], ['to' => 'b']];
        $other['Star Coin']['forms'] = ['1' => 'a', '10' => 'c', '2' => 'b'];

        $this->assertSame($base, $service->computeHash($other));
    }

    public function test_a_line_of_the_format_1_holds_no_field_and_a_field_of_the_wrong_shape_is_not_held(): void
    {
        $this->assertSame([], LineFields::held(['v' => 'a', 't' => 'A', 'i' => 3]));

        foreach ([
            ['term' => 'yes'], ['term' => 1], ['forms' => 'x'], ['forms' => ['1' => 2]], ['use' => ['k' => 5]],
            ['class' => ['k' => null]], ['oracle' => ['x']], ['links' => ['x']], ['links' => [['form' => '1']]],
            ['links' => [['to' => 'a', 'by' => 1]]], ['unlinked' => ['a']],
        ] as $wrong) {
            $this->assertSame([], LineFields::held(['v' => 'a', 't' => 'A'] + $wrong), 'held: ' . json_encode($wrong));
        }
    }

    public function test_the_line_separators_are_written_as_themselves_like_the_mods_do(): void
    {
        // Built by hand, not by json_encode: the document the mods hash, U+2028 and U+2029 literal.
        $expected = hash('sha256', '{"_uuid":"u","a":{"v":"x' . "\u{2028}" . 'y' . "\u{2029}" . '","t":"A"},"b' . "\u{2028}" . '":{"v":"z","t":"H"}}');
        $document = ['_uuid' => 'u', 'a' => ['v' => "x\u{2028}y\u{2029}", 't' => 'A'], "b\u{2028}" => ['v' => 'z', 't' => 'H']];

        $this->assertSame($expected, (new TranslationService())->computeHash($document));

        $relative = 'translations/format2-hash-test-' . uniqid() . '.json';
        $this->stored = storage_path('app/private/' . $relative);
        if (!is_dir(dirname($this->stored))) {
            mkdir(dirname($this->stored), 0777, true);
        }
        file_put_contents($this->stored, json_encode($document, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_LINE_TERMINATORS));
        $this->assertSame($expected, (new Translation(['file_path' => $relative]))->computeHash());
    }

    /**
     * 🔴 The contract (schema.json): line endings are LF only, in keys and values, and the hash is
     * computed on the normalised form — the mod normalises on loading and hashes that. So the
     * same content written with CRLF, with a bare CR or with LF has ONE file_hash, whichever
     * path computes it: the upload, the stored file (the value issued), the recalculation.
     */
    public function test_crlf_cr_and_lf_give_one_file_hash_on_every_path(): void
    {
        $service = new TranslationService();
        $with = fn (string $eol) => [
            '_uuid' => 'u',
            "Line one{$eol}Line two" => ['v' => "Ligne un{$eol}Ligne deux", 't' => 'A'],
            'plain' => "old{$eol}style",
        ];
        $expected = $service->computeHash($with("\n"));
        $expectedTagged = $service->computeHash(array_diff_key($with("\n"), ['plain' => 1]));

        foreach (["\r\n", "\r"] as $eol) {
            $document = $with($eol);
            $label = json_encode($eol);

            $this->assertSame($expected, $service->computeHash($document), "upload fingerprint, $label");

            // The door refuses the pre-tag bare string, so it is asked without it.
            $tagged = array_diff_key($document, ['plain' => 1]);
            $parsed = $service->parseAndValidate(json_encode($tagged, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
            $this->assertSame($expectedTagged, $parsed['file_hash'], "parseAndValidate, $label");

            $relative = 'translations/format2-hash-test-' . uniqid() . '.json';
            if ($this->stored !== null && is_file($this->stored)) {
                unlink($this->stored);
            }
            $this->stored = storage_path('app/private/' . $relative);
            if (!is_dir(dirname($this->stored))) {
                mkdir(dirname($this->stored), 0777, true);
            }
            file_put_contents($this->stored, json_encode($document, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
            $this->assertSame($expected, (new Translation(['file_path' => $relative]))->computeHash(), "stored file, $label");
        }
    }

    public function test_zero_is_a_value_not_an_empty_one(): void
    {
        $held = LineFields::held(['forms' => ['1' => '0'], 'oracle' => '0']);

        $this->assertSame(['forms', 'oracle'], array_keys($held));
    }
}

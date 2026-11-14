<?php

namespace Tests\Unit;

use App\Services\TranslationService;
use App\Support\LineMarkers;
use App\Support\LineShape;
use PHPUnit\Framework\TestCase;

/**
 * In PCRE, `$` also matches BEFORE a final line feed: "abc\n" passes `/^[a-z]+$/`. The patterns of the
 * socle's rules end at the end of the text (the `D` flag), so a value with a line feed at its end —
 * which a client can send — is refused or unread, never taken as the one without.
 */
class FinalLineFeedTest extends TestCase
{
    public function test_a_lineage_with_a_final_line_feed_is_refused_at_the_door(): void
    {
        $this->expectException(\InvalidArgumentException::class);

        (new TranslationService())->parseAndValidate(json_encode(['_uuid' => "abc-123\n", 'Hello' => ['v' => 'Bonjour', 't' => 'H']]));
    }

    public function test_a_lineage_is_letters_digits_and_dashes_and_nothing_else(): void
    {
        $door = fn (string $uuid) => (new TranslationService())->parseAndValidate(json_encode(['_uuid' => $uuid, 'Hello' => ['v' => 'Bonjour', 't' => 'H']]))['uuid'];

        $this->assertSame('abc-123', $door('abc-123'));
        $this->assertSame(str_repeat('a', 36), $door(str_repeat('a', 36)));

        foreach (["abc\n", "abc\n\n", "a\nb", "\nabc", "abc\r\n", "abc\r", "abc\0", 'abc ', 'abc.json', 'a/b', '../x', 'abc%0A',
            str_repeat('a', 36) . "\n", str_repeat('a', 37), "abc\x0B", "abc\x0C", "\u{FF21}bc", "abc\u{2028}", ''] as $refused) {
            try {
                $door($refused);
                $this->fail('the door took ' . json_encode($refused));
            } catch (\InvalidArgumentException) {
                $this->addToAssertionCount(1);
            }
        }
    }

    public function test_a_main_hash_with_a_final_line_feed_is_no_hash(): void
    {
        $hash = str_repeat('a', 64);
        $parse = fn (string $h) => (new TranslationService())->parseAndValidate(json_encode([
            '_uuid' => 'abc-123', '_source' => ['main_hash' => $h], 'Hello' => ['v' => 'Bonjour', 't' => 'H'],
        ]))['merged_main_hash'];

        $this->assertSame($hash, $parse($hash));
        $this->assertNull($parse($hash . "\n"));
    }

    public function test_a_form_a_class_and_a_template_id_with_a_final_line_feed_are_refused(): void
    {
        $this->assertNull(LineShape::problem(['v' => 'x', 't' => 'A', 'forms' => ['f1' => 'a']], knownMembersOnly: true));
        $this->assertNotNull(LineShape::problem(['v' => 'x', 't' => 'A', 'forms' => ["f1\n" => 'a']], knownMembersOnly: true), 'form id');
        $this->assertNotNull(LineShape::problem(['v' => 'x', 't' => 'A', 'use' => ['t0123456789ab' => "f1\n"]], knownMembersOnly: true), 'form reference');
        $this->assertNotNull(LineShape::problem(['v' => 'x', 't' => 'A', 'use' => ["t0123456789ab\n" => 'f1'], 'forms' => ['f1' => 'a']], knownMembersOnly: true), 'template id');
        $this->assertNotNull(LineShape::problem(['v' => 'x', 't' => 'A', 'class' => ['t0123456789ab' => "noun\n"]], knownMembersOnly: true), 'class name');
    }

    public function test_an_open_slot_reference_with_a_final_line_feed_names_no_slot(): void
    {
        $this->assertSame(0, LineMarkers::openSlotRef('T0'));
        $this->assertSame(-1, LineMarkers::openSlotRef("T0\n"));
    }
}

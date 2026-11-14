<?php

namespace Tests\Feature;

use App\Models\EditSessionToken;
use App\Services\TranslationService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * What the site does with a KEY it reads and writes back — never a rule of the key's shape (the mod
 * and the Manager make keys), but what PHP's arrays could do to them in transit:
 *
 * - a key sent by a form arrives with its line ends as the browser wrote them, and finds the line;
 * - a key made of digits ("123") is an integer to PHP: it must still be found, written back as the
 *   string it was, in the place it held, and hashed in the order the mod hashes (UTF-8 bytes of the
 *   key AS A STRING — "10" before "9", both before "a").
 *
 * The hashes below were produced by the socle's own reference (common/tools/format2-hash-reference.py,
 * written from the specification, keys sorted by their UTF-8 bytes).
 */
class KeyTransportTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
    }

    private function openLiveSession(array $content): EditSessionToken
    {
        $this->postJson('/api/v1/edit-session/init', ['content' => $content, 'game_name' => 'G',
            'source_language' => 'English', 'target_language' => 'French'])->assertOk();
        $session = EditSessionToken::first();
        $this->get('/edit-session/' . $session->token);
        $this->withCookie('ugt_edit_session', $session->token);
        $this->withCredentials();

        return $session;
    }

    private function written(EditSessionToken $session): string
    {
        return file_get_contents($session->getContentFilePath());
    }

    /** A file as it comes off the wire: decoded the way every site path decodes it. */
    private static function decoded(string $json): array
    {
        return json_decode($json, true, 512, JSON_THROW_ON_ERROR);
    }

    // ── line ends of a key ──

    public function test_a_key_sent_with_carriage_returns_finds_its_line_in_the_live_editor(): void
    {
        $session = $this->openLiveSession(['_uuid' => 'u', "Two\nlines" => ['v' => 'Deux', 't' => 'A', 'i' => 1], 'Other' => ['v' => 'Autre', 't' => 'A', 'i' => 2]]);

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => "Two\r\nlines", 'value' => 'Deux lignes', 'tag' => 'H', 'source' => 'manual'],
        ]])->assertOk();
        $this->assertSame('Deux lignes', self::decoded($this->written($session))["Two\nlines"]['v']);

        $this->postJson('/edit-session-save', ['selections' => [], 'deletions' => ["Two\r\nlines"]])->assertOk();
        $this->assertArrayNotHasKey("Two\nlines", self::decoded($this->written($session)));
    }

    // ── a key of digits ──

    private const NUMERIC_FILE = '{"_uuid":"u1","9":{"v":"neuf","t":"H"},"10":{"v":"dix","t":"H"},"2a":{"v":"deux a","t":"H"},"a":{"v":"a","t":"H"}}';

    private const MIXED_FILE = '{"_uuid":"u2","9":{"v":"neuf","t":"H"},"10":{"v":"dix","t":"H"},"2a":{"v":"deux a","t":"H"},"a":{"v":"a","t":"H"},'
        . '"007":{"v":"sept","t":"H"},"1e3":{"v":"mille","t":"H"},"1.0":{"v":"un","t":"H"},"-5":{"v":"moins","t":"H"},"0":{"v":"zero","t":"H"},"1":{"v":"un","t":"H"}}';

    public function test_the_hash_orders_digit_keys_as_strings_like_the_mod_does(): void
    {
        $service = new TranslationService();

        $this->assertSame('89ddb6825271440758de8451ac336f10c536050593e6766ae744a564426180d3',
            $service->computeHash(self::decoded(self::NUMERIC_FILE)), '"10" < "2a" < "9" < "_uuid" < "a"');
        $this->assertSame('fe51c93ec284c9110b8a3f79944332532aa3f9649d431da2ba16c1432baa4dc2',
            $service->computeHash(self::decoded(self::MIXED_FILE)), 'numeric-looking keys of every shape');
    }

    /**
     * The order is UTF-16 CODE UNITS (C# StringComparer.Ordinal — `x-hash-key-order` in the socle's
     * schema), not UTF-8 bytes: they differ when a key starts beyond the basic plane (an emoji, D83D…)
     * and another in U+E000–U+FFFF (private use, full-width "！"): the emoji comes FIRST in code units,
     * LAST in bytes. Hashes from the socle's reference script (common/tools/format2-hash-reference.py).
     */
    public function test_the_hash_orders_keys_by_utf16_code_unit_like_the_mod_does(): void
    {
        $file = ['_uuid' => 'u4', 'A' => ['v' => 'a', 't' => 'H'], "\u{1F600}" => ['v' => 'e', 't' => 'H'],
            "\u{FF01}" => ['v' => 'f', 't' => 'H'], "\u{E000}" => ['v' => 'p', 't' => 'H']];

        $this->assertSame('28b2bed3c8362d952835f99e2925c9fdaa735fac7220ecd1d741c1a56f6da8d6', (new TranslationService())->computeHash($file));
    }

    public function test_the_inner_levels_of_a_line_follow_the_same_order(): void
    {
        // forms, use (and its per-class object), class and unlinked, each written in the order bytes would give
        $file = ['_uuid' => 'u5', 'Word' => ['v' => 'Mot', 't' => 'H', 'term' => true,
            'forms' => ["\u{FF01}" => 'ff', "\u{1F600}" => 'em', 'f1' => 'x'],
            'use' => ["\u{FF01}" => 'a', "\u{1F600}" => ["\u{E000}" => 'p', 'q' => 'q']],
            'class' => ["\u{FF01}" => 'n', "\u{1F600}" => 'm'],
            'unlinked' => [['to' => "\u{FF01}"], ['to' => "\u{1F600}"], ['to' => 'Z']]]];

        $this->assertSame('ad08075181f9e79af7369a2c91e6f6a1be76b43ccc4cf762eda8f91c57493500', (new TranslationService())->computeHash($file));
    }

    public function test_the_order_of_a_text_that_is_not_valid_utf8_is_defined_and_raises_nothing(): void
    {
        // json_decode never hands such a key over; the order is total all the same (a bad byte reads as "?")
        $sorted = \App\Support\KeyOrder::sorted(['b' => 1, "\xC3\x28" => 2, "\xC3" => 3, 'a' => 4]);

        $this->assertCount(4, $sorted, 'no key is lost');
        $this->assertSame(['a', 'b'], array_values(array_filter(array_keys($sorted), fn ($k) => in_array($k, ['a', 'b'], true))));
    }


    public function test_a_file_of_digit_keys_is_written_back_as_it_came_in_the_same_order(): void
    {
        $session = $this->openLiveSession(self::decoded(self::MIXED_FILE));

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => 'a', 'value' => 'A!', 'tag' => 'H', 'source' => 'manual'],
        ]])->assertOk();

        $after = $this->written($session);
        $this->assertSame(
            ['_uuid', '9', '10', '2a', 'a', '007', '1e3', '1.0', '-5', '0', '1'],
            array_map('strval', array_keys(self::decoded($after))),
            'same keys, same places'
        );
        $this->assertSame('{', substr(ltrim($after), 0, 1), 'an object, never a list');
    }

    public function test_a_digit_key_sent_by_the_page_finds_its_line_and_is_deleted(): void
    {
        $session = $this->openLiveSession(self::decoded(self::MIXED_FILE));

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => '10', 'value' => 'DIX', 'tag' => 'H', 'source' => 'manual'],
            ['key' => '-5', 'value' => 'MOINS', 'tag' => 'H', 'source' => 'manual'],
            ['key' => '007', 'value' => 'SEPT', 'tag' => 'H', 'source' => 'manual'],
        ], 'deletions' => ['9', '1e3']])->assertOk();

        $after = self::decoded($this->written($session));
        $this->assertSame('DIX', $after['10']['v']);
        $this->assertSame('MOINS', $after['-5']['v']);
        $this->assertSame('SEPT', $after['007']['v']);
        $this->assertArrayNotHasKey('9', $after);
        $this->assertArrayNotHasKey('1e3', $after);
        $this->assertSame(9, count($after), 'the other lines stay (ten lines and the lineage, two deleted, none added)');
    }

    public function test_a_file_whose_lines_are_all_numbered_stays_an_object(): void
    {
        // Every line key is an integer 0..n-1: with the lineage beside them the file is still an object
        $session = $this->openLiveSession(['_uuid' => 'u', '0' => ['v' => 'zero', 't' => 'H'], '1' => ['v' => 'un', 't' => 'H']]);

        $this->postJson('/edit-session-save', ['selections' => [
            ['key' => '1', 'value' => 'UN', 'tag' => 'H', 'source' => 'manual'],
        ]])->assertOk();

        $this->assertStringStartsWith('{', ltrim($this->written($session)));
        $this->assertSame('UN', self::decoded($this->written($session))['1']['v']);
    }
}

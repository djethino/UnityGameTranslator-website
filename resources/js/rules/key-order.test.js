/**
 * The browser sorts strings by UTF-16 code unit (`<`, default `sort()`): the order of the socle's content
 * hash (`x-hash-key-order`), so nothing in the editors has to re-order a key for it. Same four keys as
 * the vector `keys-sort-by-utf16-unit`: the emoji comes BEFORE the private-use and full-width ones,
 * where UTF-8 bytes would put it last.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

test('the default string order is the socle key order', () => {
    const emoji = '\u{1F600}';
    assert.deepEqual(['！', 'A', '', emoji].sort(), ['A', emoji, '', '！']);
    assert.ok(emoji < '！');
    assert.ok('10' < '9' && '9' < 'a');
});

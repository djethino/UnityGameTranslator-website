/**
 * What the editors draw for a sentence that holds links: its clear text with the words of each term as
 * a span — never a marker — and, for a line with no link, exactly what was drawn before.
 *
 * Runs the shared core's own methods (`entryHtml`, `differenceHtml`, `_render`) with the few globals
 * the factory touches stubbed: no browser, so what is checked is the HTML (balanced, escaped, the
 * right words in the right spans), not how it LOOKS — colours, the right-to-left order of a sentence
 * and the underline of « needs review » are for a browser (analyse/smart-suivi-site.md, « À voir au
 * navigateur »).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCasing } from './casing.js';
import { makeNamesFold } from './names-fold.js';
import { editProblems as editProblemsOf } from './placeholders.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const table = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'first-letter.json'), 'utf8'));

let casingRequests = 0;
globalThis.window = {
    location: { search: '' },
    history: { state: { ugtWork: 'testsitting' }, replaceState() {} },
    crypto: globalThis.crypto,
    UGT: {
        loadCasing: () => { casingRequests++; return Promise.resolve(makeCasing(table)); },
        loadNamesFold: () => Promise.resolve(makeNamesFold(JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'corpus', 'data', 'simple-capital.json'), 'utf8')))),
    },
};

// No page here: nothing to measure, nothing to tell which side a panel comes from
globalThis.document = { querySelector: () => null, getElementById: () => null, addEventListener() {}, body: { classList: { add() {}, remove() {} } } };

const { editorCore } = await import('../components/translation-editor.js');

const terms = {
    'Star Coin': { v: "Pièce d'étoile", t: 'V', term: true, forms: { f1: "pièces d'étoile" } },
    Key: { v: 'Touche', t: 'V' },
};

function editor({ labels = {}, dictionary = (key) => terms[key], format = 2 } = {}) {
    const core = editorCore({ view: 'test', termLabels: labels });
    const asked = [];
    core.termDictionary = (side) => { asked.push(side); return dictionary; };
    core.termFormat = () => format;
    core.$nextTick = () => {}; // no DOM here: what is drawn is the HTML
    core.asked = asked;
    core._debouncedQuery = '';
    return core;
}

/** The text a reader sees: the HTML with its tags removed and its entities decoded. */
const textOf = (html) => html.replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');

/** Every tag closed by the right one, in order. */
function balanced(html) {
    const stack = [];
    for (const match of html.matchAll(/<(\/?)([a-z]+)[^>]*>/g)) {
        if (match[1] === '') stack.push(match[2]);
        else if (stack.pop() !== match[2]) return false;
    }
    return stack.length === 0;
}

const sentence = (links = [{ to: 'Star Coin', form: 'f1', by: 'A', was: "pièces d'étoile" }], v = 'Pas assez de [!g*0] !') => ({ v, t: 'A', links });

test('a sentence is drawn in clear, its term in a span, and no marker is left', () => {
    const core = editor();
    const html = core.entryHtml(sentence(), 'file');

    assert.equal(textOf(html), "Pas assez de pièces d'étoile !");
    assert.ok(html.includes('<span class="term-passage text-cyan-300" role="button" tabindex="0" data-term="Star Coin" data-side="file">pièces d&#039;étoile</span>'), html);
    assert.ok(!html.includes('[!g'));
    assert.equal(balanced(html), true);
});

test('a line with no link takes the old path and does no work: the dictionary is never asked, nor the case table', () => {
    const core = editor();
    casingRequests = 0;
    const lines = [
        { v: 'Jouer', t: 'A', term: true },             // a format 2 line with no link and no marker
        { v: 'Jouer', t: 'A', links: [] },
        'a bare string of an old file',
        { v: null, t: 'H' },
    ];

    for (const line of lines) {
        assert.equal(core.entryHtml(line, 'file'), core.highlightValue(core.getValue(line)));
        assert.equal(core.entryText(line, 'file'), core.getValue(line));
    }
    assert.deepEqual(core.asked, [], 'no dictionary was looked up');
    assert.equal(casingRequests, 0, 'the case table was not fetched');
});

test('a term that changed after the sentence was written is marked, by a class and a tooltip, not by hue alone', () => {
    const core = editor({ labels: { reviewTooltip: 'A term changed after this text was written.' } });
    const moved = sentence([{ to: 'Star Coin', form: 'f1', by: 'A', was: 'anciennes pièces' }]);
    const html = core.entryHtml(moved, 'file');

    assert.ok(html.includes('class="term-passage text-cyan-300 term-review"'), html);
    assert.ok(html.includes('title="A term changed after this text was written."'));
    assert.ok(!core.entryHtml(sentence(), 'file').includes('term-review'));
    assert.ok(!core.entryHtml(moved, 'file').includes('title=""'));
});

test('what is in the term is escaped, in the text and in the attribute', () => {
    const odd = { 'A "<b>" & co': { v: '<i>x</i> & "y"', t: 'V' } };
    const core = editor({ dictionary: (key) => odd[key] });
    const html = core.entryHtml({ v: '[!g*0]', t: 'A', links: [{ to: 'A "<b>" & co', by: 'A', was: '<i>x</i> & "y"' }] }, 'file');

    assert.ok(!html.includes('<i>'), html);
    assert.ok(html.includes('data-term="A &quot;&lt;b&gt;&quot; &amp; co"'), html);
    assert.equal(textOf(html), '<i>x</i> & "y"');
    assert.equal(balanced(html), true);
});

test('a search match inside a term stays inside it, and a mark across its edge splits cleanly', () => {
    const core = editor();
    core._debouncedQuery = "s d'é";
    const html = core.entryHtml(sentence(), 'file');

    assert.equal(textOf(html), "Pas assez de pièces d'étoile !");
    assert.equal(balanced(html), true);
    assert.ok(html.includes('<mark class="search-mark">'));

    core._debouncedQuery = 'pièces';
    const inside = core.entryHtml(sentence(), 'file');
    assert.ok(inside.includes('<span class="term-passage text-cyan-300" role="button" tabindex="0" data-term="Star Coin" data-side="file"><mark class="search-mark">pièces</mark>'), inside);
});

test('a placeholder inside a term keeps its left-to-right island, and the nesting stays whole', () => {
    const marked = { Tag: { v: 'a [!v*0] b', t: 'V' } };
    const core = editor({ dictionary: (key) => marked[key] });
    const html = core.entryHtml({ v: 'x [!g*0] y', t: 'A', links: [{ to: 'Tag', by: 'A', was: 'a [!v*0] b' }] }, 'file');

    assert.equal(textOf(html), 'x a [!v*0] b y');
    assert.equal(balanced(html), true);
    assert.ok(html.includes('<bdi dir="ltr">'));
});

test('a right-to-left sentence keeps its words in logical order: the spans cut exactly the words of the term', () => {
    const arabic = { Coin: { v: 'عملة', t: 'V', forms: { f1: 'عملات' } } };
    const core = editor({ dictionary: (key) => arabic[key] });
    const line = { v: 'لا توجد [!g*0] كافية', t: 'A', links: [{ to: 'Coin', form: 'f1', by: 'A', was: 'عملات' }] };
    const html = core.entryHtml(line, 'file');

    assert.equal(textOf(html), 'لا توجد عملات كافية');
    assert.ok(html.includes('data-term="Coin" data-side="file">عملات</span>'), html);
    assert.equal(balanced(html), true);
    // What cannot be proved here: how a browser orders the runs — it is a browser's to look at
});

test('the difference is found on the clear texts, and the terms survive being cut into segments', () => {
    const core = editor();
    const mine = sentence();
    const theirs = { v: 'Pas assez de pièces !', t: 'A' };
    const html = core.differenceHtml(mine, 'branch', theirs, 'main');

    assert.equal(textOf(html), "Pas assez de pièces d'étoile !");
    assert.equal(balanced(html), true);
    assert.ok(html.includes('diff-word'));
    assert.ok(html.includes('data-term="Star Coin"'));
    assert.ok(!html.includes('[!g'));

    // Two lines that read the same in clear are the same: a term moving form is not a difference by itself
    const same = core.differenceHtml(mine, 'branch', { v: "Pas assez de pièces d'étoile !", t: 'A' }, 'main');
    assert.ok(!same.includes('diff-word'));
});

test('the dictionary asked is the one of the SIDE the line is shown on', () => {
    const core = editor();
    core.entryHtml(sentence(), 'branch_7');
    core.entryHtml(sentence(), 'main');

    assert.deepEqual(core.asked, ['branch_7', 'main']);
});

test('a link whose term is not in the dictionary still shows what it read when it was set', () => {
    const core = editor({ dictionary: () => undefined });
    const html = core.entryHtml(sentence(), 'file');

    assert.equal(textOf(html), "Pas assez de pièces d'étoile !");
    assert.ok(html.includes('term-review'), 'and it is to read again: the term is gone');
});

// ── « Needs review » ────────────────────────────────────────────────────────────────────────────

function reviewEditor(lines, dictionary) {
    const core = editor({ dictionary });
    core.data = lines;
    core.allKeys = Object.keys(lines);
    core.writtenLine = (key) => (core.data[key] === undefined ? null : [core.data[key], 'file']);
    core.rowPassesFilters = () => true;
    core.rowMatchesSearch = () => true;
    core.rowSortValue = () => 0;
    return core;
}

const stale = () => sentence([{ to: 'Star Coin', form: 'f1', by: 'A', was: 'anciennes pièces' }]);

test('a row needs review when a term moved under its sentence, and not otherwise', async () => {
    const core = reviewEditor({ fresh: sentence(), old: stale(), plain: { v: 'Jouer', t: 'A' } }, (key) => terms[key]);
    await Promise.resolve(); // the case table arrives

    assert.equal(core.rowNeedsReview('fresh'), false);
    assert.equal(core.rowNeedsReview('old'), true);
    assert.equal(core.rowNeedsReview('plain'), false);
});

test('the verdict is remembered, and read again when the term it depends on changes', async () => {
    let lookups = 0;
    let moved = false;
    const core = reviewEditor({ s: sentence() }, (key) => {
        lookups++;
        return moved ? { ...terms[key], forms: { f1: 'pièces stellaires' } } : terms[key];
    });
    await Promise.resolve();

    assert.equal(core.rowNeedsReview('s'), false);
    const once = lookups;
    core.rowNeedsReview('s');
    core.rowNeedsReview('s');
    // One lookup per link to check the memo's key, none to read the line again
    assert.equal(lookups - once, 2);

    moved = true; // a live push replaced the term's line
    assert.equal(core.rowNeedsReview('s'), true, 'the term moved: read again');
});

test('a line with no link costs the count one property read: no dictionary, no case table', () => {
    casingRequests = 0;
    const lines = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`k${i}`, { v: `texte ${i}`, t: 'A' }]));
    const core = reviewEditor(lines, (key) => terms[key]);
    core.asked.length = 0;

    for (const key of core.allKeys) core.rowNeedsReview(key);

    assert.deepEqual(core.asked, []);
    assert.equal(casingRequests, 0);
});

test('while the case table is on its way, a link that asks for a case gives no verdict rather than a false one', async () => {
    const cased = sentence([{ to: 'Key', case: 'lower-first', by: 'A', was: 'touche' }], '[!g*0]');
    const core = reviewEditor({ s: cased }, (key) => terms[key]);

    assert.equal(core.rowNeedsReview('s'), false, 'before the table: unknown, not « changed »');
    await new Promise((resolve) => setTimeout(resolve, 0)); // the two tables arrive together
    assert.equal(core.rowNeedsReview('s'), false, 'after: « Touche » lowered is « touche », as confirmed');

    const other = reviewEditor({ s: sentence([{ to: 'Key', case: 'lower-first', by: 'A', was: 'autre' }], '[!g*0]') }, (key) => terms[key]);
    assert.equal(other.rowNeedsReview('s'), false, 'before the table: no verdict');
    await new Promise((resolve) => setTimeout(resolve, 0)); // the two tables arrive together
    assert.equal(other.rowNeedsReview('s'), true, 'after: it really changed');
});

test('the filter keeps the rows that need review, on top of the other filters', async () => {
    const core = reviewEditor({ fresh: sentence(), old: stale(), plain: { v: 'Jouer', t: 'A' } }, (key) => terms[key]);
    await Promise.resolve();

    core.filters.reviewOnly = false;
    assert.deepEqual([...core._computeFilteredKeys()].sort(), ['fresh', 'old', 'plain']);

    core.filters.reviewOnly = true;
    assert.deepEqual(core._computeFilteredKeys(), ['old']);

    core.rowPassesFilters = (key) => key !== 'old';
    assert.deepEqual(core._computeFilteredKeys(), [], 'a row another filter hides stays hidden');
});

test('a row being reworded is not asked: the person is reading it', () => {
    const core = reviewEditor({ old: stale() }, (key) => terms[key]);
    core.isEdited = () => true;

    assert.equal(core.rowNeedsReview('old'), false);
});

// ── The term window (read only) ────────────────────────────────────────────────────────────────

test('opening a term gives its translation, its forms and the sentences that cite it, found in one pass', () => {
    const file = {
        'Star Coin': terms['Star Coin'],
        'Not enough Star Coins!': sentence(),
        'Two coins': { v: '[!g*0] et [!g*1]', t: 'A', links: [{ to: 'Star Coin', by: 'A', was: "Pièce d'étoile" }, { to: 'Key', by: 'A', was: 'Touche' }] },
        Other: { v: 'Autre', t: 'A', links: [{ to: 'Key', by: 'A', was: 'Touche' }] },
        Key: terms.Key,
    };
    const core = editor({ dictionary: (key) => file[key] });
    core.termFile = () => file;

    core.openTerm('Star Coin', 'file');

    assert.deepEqual(core.termWindow, { open: true, key: 'Star Coin', side: 'file' });
    assert.equal(core.termWindowData.exists, true);
    assert.equal(core.termWindowData.translation, "Pièce d'étoile");
    assert.deepEqual(core.termWindowData.forms, [{ id: 'f1', text: "pièces d'étoile" }]);
    assert.deepEqual(core.termWindowData.uses.map((use) => use.key), ['Not enough Star Coins!', 'Two coins']);
    assert.equal(core.termWindowData.uses[1].text, "Pièce d'étoile et Touche", 'each sentence in clear, never a marker');

    core.closeTerm();
    assert.equal(core.termWindow.open, false);
});

test('a term that no longer exists is said so, and still lists what cites it', () => {
    const file = { 'Not enough Star Coins!': sentence() };
    const core = editor({ dictionary: (key) => file[key] });
    core.termFile = () => file;

    core.openTerm('Star Coin', 'file');

    assert.equal(core.termWindowData.exists, false);
    assert.deepEqual(core.termWindowData.forms, []);
    assert.deepEqual(core.termWindowData.uses.map((use) => use.key), ['Not enough Star Coins!']);
});

test('the window reads the file of the SIDE the click came from', () => {
    const left = { 'Star Coin': terms['Star Coin'], S: sentence() };
    const right = { 'Star Coin': { v: 'Autre pièce', t: 'V' } };
    const core = editor();
    core.termFile = (side) => (side === 'left' ? left : right);
    core.termDictionary = (side) => { const file = core.termFile(side); return (key) => file[key]; };

    core.openTerm('Star Coin', 'right');
    assert.equal(core.termWindowData.translation, 'Autre pièce');
    assert.deepEqual(core.termWindowData.uses, []);

    core.openTerm('Star Coin', 'left');
    assert.equal(core.termWindowData.uses.length, 1);
});

test('Escape closes the term window alone, once, and does nothing when it is shut', () => {
    const core = editor();
    core.termFile = () => ({});
    let stopped = 0;
    const event = { key: 'Escape', preventDefault() {}, stopPropagation: () => { stopped++; } };

    core.escapeWorkspace(event);
    assert.equal(stopped, 0, 'shut: the key is left to the page');

    core.openTerm('Star Coin', 'file');
    core.escapeWorkspace(event);
    assert.equal(core.termWindow.open, false);
    assert.equal(stopped, 1, 'open: the key stops here, the level under it stays');
});

test('every passage carries the side it was drawn on, so a click knows where to read the term', () => {
    const core = editor();

    assert.ok(core.entryHtml(sentence(), 'branch_7').includes('data-side="branch_7"'));
});

test('the cost on a file of 100 000 lines: lines with no link are one read each, and a term is searched once when it opens', () => {
    const lines = {};
    for (let i = 0; i < 100000; i++) {
        lines[`k${i}`] = i % 50 === 0
            ? { v: '[!g*0] ici', t: 'A', links: [{ to: 'Star Coin', by: 'A', was: "Pièce d'étoile" }] }
            : { v: `texte ${i}`, t: 'A' };
    }
    lines['Star Coin'] = terms['Star Coin'];
    const core = reviewEditor(lines, (key) => lines[key]);
    core.termFile = () => lines;

    const started = performance.now();
    for (const key of core.allKeys) core.rowNeedsReview(key);
    const counted = performance.now() - started;

    const opened = performance.now();
    core.openTerm('Star Coin', 'file');
    const open = performance.now() - opened;

    assert.equal(core.termWindowData.uses.length, 2000);
    // Not a benchmark: a ceiling that only a per-cell rescan would cross, generous for a slow machine
    assert.ok(counted < 5000, `counting 100 000 rows took ${counted} ms`);
    assert.ok(open < 5000, `opening a term over 100 000 lines took ${open} ms`);
    console.log(`# 100 000 lines: review count ${counted.toFixed(0)} ms, term opened in ${open.toFixed(0)} ms`);
});

// ── What is searched and sorted is what is read ──────────────────────────────────────────────────

test('a file of the format 1 is never read: a game text that spells a marker stays as it is, whatever its fields', () => {
    const core = editor({ format: 1 });
    casingRequests = 0;
    const odd = { v: 'Hello [!g*0]', t: 'H', links: [{ to: 'Star Coin', by: 'A', was: 'x' }] };

    assert.equal(core.entryText(odd, 'file'), 'Hello [!g*0]');
    assert.equal(core.lineViewOf(odd, 'file'), null);
    assert.equal(core.rowNeedsReview ? core.needsReview(odd, 'file') : false, false);
    assert.deepEqual(core.asked, []);
    assert.equal(casingRequests, 0);
});

test('a damaged line of the format 2 shows nothing where its marker was, like the game', () => {
    const core = editor();
    const damaged = { v: 'Pas assez de [!g*0] !', t: 'A' };

    assert.equal(core.entryText(damaged, 'file'), 'Pas assez de  !');
    assert.ok(!core.entryHtml(damaged, 'file').includes('[!g'));
    // and a text of the game that has no marker is not even looked at
    assert.equal(core.lineViewOf({ v: 'Jouer', t: 'A' }, 'file'), null);
});

test('search and sort read the sentence in clear: a word of the term finds it, a letter of a marker does not', () => {
    const core = reviewEditor({ s: sentence(), plain: { v: 'Jouer', t: 'A' } }, (key) => terms[key]);
    const matches = (query) => core.allKeys.filter((key) => core.entryText(core.data[key], 'file').toLowerCase().includes(query));

    assert.deepEqual(matches('pièces'), ['s']);
    assert.deepEqual(matches('g*'), [], 'nobody sees a marker, nobody finds one');
    assert.deepEqual(matches('!g'), []);
});

test('the highlight of a search falls on the text drawn, passages included', () => {
    const core = editor();
    core._debouncedQuery = "étoile";
    const html = core.entryHtml(sentence(), 'file');

    assert.equal(textOf(html), "Pas assez de pièces d'étoile !");
    assert.ok(html.includes('<mark class="search-mark">étoile</mark>'), html);
    assert.equal(balanced(html), true);
});

test('the clear text is remembered per line and read again when its term changes: what the search asks costs one reading', () => {
    let lookups = 0;
    let moved = false;
    const core = editor({ dictionary: (key) => { lookups++; return moved ? { ...terms[key], forms: { f1: 'autres pièces' } } : terms[key]; } });
    const line = sentence();

    assert.equal(core.entryText(line, 'file'), "Pas assez de pièces d'étoile !");
    const first = lookups;
    for (let i = 0; i < 50; i++) core.entryText(line, 'file');
    assert.equal(lookups - first, 50, 'one lookup per link to check the memo, no reading again');

    moved = true;
    assert.equal(core.entryText(line, 'file'), 'Pas assez de autres pièces !');
});

test('a line with no link is its own string for the search: nothing allocated, nothing asked', () => {
    const core = editor();
    const line = { v: 'texte simple', t: 'A' };

    assert.equal(core.entryText(line, 'file'), 'texte simple');
    assert.deepEqual(core.asked, []);
});

test('on 100 000 lines the search over the clear text costs what the old one did, plus one reading per sentence with a link', () => {
    const lines = {};
    for (let i = 0; i < 100000; i++) {
        lines[`k${i}`] = i % 50 === 0
            ? { v: '[!g*0] ici', t: 'A', links: [{ to: 'Star Coin', by: 'A', was: "Pièce d'étoile" }] }
            : { v: `texte ${i}`, t: 'A' };
    }
    lines['Star Coin'] = terms['Star Coin'];
    const core = reviewEditor(lines, (key) => lines[key]);

    const search = (query) => core.allKeys.filter((key) => core.entryText(core.data[key], 'file').toLowerCase().includes(query));
    const cold = performance.now();
    const first = search('pièce');
    const coldMs = performance.now() - cold;
    const warm = performance.now();
    search('étoile');
    const warmMs = performance.now() - warm;

    assert.equal(first.length, 2001, 'the 2000 sentences and the term itself');
    assert.ok(coldMs < 5000 && warmMs < 5000);
    console.log(`# 100 000 lines, search in clear: first ${coldMs.toFixed(0)} ms (reads each sentence once), next ${warmMs.toFixed(0)} ms`);
});

// ── The placeholder gate is given the sentence in clear ─────────────────────────────────────────

test('a sentence with a link is not « broken » for holding its marker: the gate reads it in clear', () => {
    const key = 'Not enough Star Coins!';
    const core = reviewEditor({ [key]: sentence() }, (k) => terms[k]);
    core.entryOnFile = (k) => core.data[k];
    core.storedValue = (k) => core.getValue(core.data[k]);

    assert.deepEqual(core.placeholderProblemsOf(key), [], 'its [!g*0] is the link, not a token the source never had');
    assert.equal(core.hasPlaceholderWarning(key), false);

    // A marker TYPED into the text a person edits is refused, as the rule says (a token the source never had)
    core.editedValues = { [key]: 'Pas assez de [!g*0] !' };
    core.editIsHeld = () => true;
    assert.equal(core.hasPlaceholderWarning(key), true);

    // and the stored text with its marker, given to the gate as it is, WOULD have been flagged
    assert.ok(editProblemsOf(key, sentence().v).length > 0);
});

// ── « Identical » is the socle's `same`: the words, the tag and the fields ─────────────────────────

test('two sides with the same words and tag but another link are different; a format 1 side has no opinion', () => {
    const core = editor();
    const a = sentence([{ to: 'Star Coin', form: 'f1', by: 'A', was: "pièces d'étoile" }]);
    const b = sentence([{ to: 'Star Coin', form: 'f2', by: 'A', was: "pièces d'étoile" }]);

    assert.equal(core.linesAgree(a, 'main', a, 'branch_1'), true);
    assert.equal(core.linesAgree(a, 'main', b, 'branch_1'), false, 'the same words in clear, another link: not the same line');
    assert.equal(core.linesAgree(a, 'main', { v: a.v, t: 'A' }, 'branch_1'), false, 'a link added is a change');

    core.termFormat = (side) => (side === 'branch_1' ? 1 : 2);
    assert.equal(core.linesAgree(a, 'main', { v: a.v, t: 'A' }, 'branch_1'), true, 'a format 1 side holds no field and says nothing about them');
});

// ── Replace says what it could not do ───────────────────────────────────────────────────────────

test('Replace on a row whose match is in the words of a term leaves it, and says how many and why', () => {
    const key = 'Not enough Star Coins!';
    const core = reviewEditor({ [key]: sentence(), other: { v: 'texte étoile', t: 'A' } }, (k) => terms[k]);
    core.termLabels.replaceLeft = ':count line(s) left: their words belong to a term.';
    let moved = 0;
    core.nextMatch = () => { moved++; };
    // (getters on the real core; what is asked here is the skip)
    Object.defineProperty(core, 'matchKeys', { get: () => [key], configurable: true });
    Object.defineProperty(core, 'safeMatchIndex', { get: () => 0, configurable: true });
    core.storedValue = (k) => core.getValue(core.data[k]);
    core._debouncedQuery = 'pièces';
    Object.defineProperty(core, 'replaceDisabled', { get: () => false, configurable: true });
    core.isDeleted = () => false;

    core.replaceCurrent();

    assert.deepEqual(core.replaceLeftKeys, [key]);
    assert.equal(core.replaceLeftText, '1 line(s) left: their words belong to a term.');
    assert.equal(moved, 1, 'it still moves on');

    core.replaceCurrent(); // the same row again: counted once
    assert.deepEqual(core.replaceLeftKeys, [key]);
});

test('nothing is said when no row was left', () => {
    const core = editor();
    core.termLabels.replaceLeft = ':count left';

    assert.equal(core.replaceLeftText, '');
});

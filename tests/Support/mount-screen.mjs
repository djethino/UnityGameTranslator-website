/**
 * Mounts the Alpine component of one of the three editing screens, as the server rendered it, with the files the
 * screen was given — and evaluates, for every row, every expression its template binds. The first thing that
 * throws is a fault a person meets as a mute column or a greyed screen.
 *
 * Run by tests/Feature/EditorScreensMountTest.php: `node mount-screen.mjs <bundle.json>`, answers one JSON line.
 *
 * What it does NOT do: draw anything, or run Alpine itself (its reactivity, its CSP parser). It runs OUR code —
 * the page's script, the shared core, the rules — on stand-ins for the browser's objects, and evaluates the
 * expressions of the page's HTML as plain JavaScript over the component. A fault that only Alpine's own parser
 * would find (a syntax the CSP build refuses) is not seen here.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const bundle = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));

// ── the browser, as much as the page's code touches ─────────────────────────
const memory = () => {
    const map = new Map();
    return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), clear: () => map.clear() };
};
const element = () => new Proxy({ style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, dataset: {}, value: '', children: [], offsetHeight: 0, scrollTop: 0, scrollLeft: 0,
    getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }), addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
    setAttribute() {}, focus() {}, setSelectionRange() {}, select() {}, contains: () => false, closest: () => null, appendChild() {}, remove() {} }, { get: (t, p) => (p in t ? t[p] : undefined) });

const handlers = {};
globalThis.window = globalThis;
globalThis.location = { search: '', pathname: '/', href: 'http://localhost/', origin: 'http://localhost', hash: '' };
globalThis.history = { state: { ugtWork: 'mount' }, replaceState() {}, pushState() {} };
globalThis.localStorage = memory();
globalThis.sessionStorage = memory();
globalThis.innerWidth = 1400;
globalThis.innerHeight = 900;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
globalThis.IntersectionObserver = class { observe() {} disconnect() {} };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
globalThis.getSelection = () => null;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.document = {
    addEventListener: (type, fn) => { handlers[type] = fn; },
    removeEventListener() {},
    getElementById: () => element(),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => element(),
    body: element(),
    documentElement: element(),
    readyState: 'complete',
    hidden: false,
};

const registry = {};
const effects = [];
globalThis.Alpine = {
    data: (name, factory) => { registry[name] = factory; },
    effect: (fn) => { effects.push(fn); fn(); },
    store: () => ({}),
    raw: (x) => x,
};

const asJson = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
globalThis.fetch = async (url) => {
    const target = String(url);
    if (bundle.data && target.includes(bundle.dataMarker)) return asJson(bundle.data);
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

// ── the page's own modules, as app.js exposes them ──────────────────────────
const rules = (name) => import(pathToFileURL(path.join(root, 'resources/js/rules', name)).href);
const { composeEditor, normalizeLineEndings } = await import(pathToFileURL(path.join(root, 'resources/js/components/translation-editor.js')).href);
const { isLineEntry, lineFields, takenLine } = await rules('translation-file.js');
const { rowModified } = await rules('row-answer.js');
const { makeCasing } = await rules('casing.js');
const { makeNamesFold } = await rules('names-fold.js');
const { makeWordGlue } = await rules('word-glue.js');
const corpus = (name) => JSON.parse(fs.readFileSync(path.join(root, 'resources/corpus/data', name), 'utf8'));

let loads = { casing: 0, glue: 0 };
globalThis.UGT = {
    composeEditor, normalizeLineEndings, isLineEntry, lineFields, takenLine, rowModified,
    loadCasing: () => { loads.casing++; return Promise.resolve(makeCasing(corpus('first-letter.json'))); },
    loadNamesFold: () => Promise.resolve(makeNamesFold(corpus('simple-capital.json'))),
    loadWordGlue: () => { loads.glue++; return Promise.resolve(makeWordGlue(corpus('word-glue.json'))); },
    // The live editor reads its file through a worker: here, the lines of the file as the worker answers them
    createLiveSync: () => ({
        fetch: async () => ({ format: bundle.format, full: Object.fromEntries(Object.entries(bundle.data.content).filter(([k, v]) => isLineEntry(k, v))) }),
    }),
};

// ── the screen's script, then its component ─────────────────────────────────
const html = bundle.html;
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((code) => code.includes('Alpine.data('));
if (scripts.length === 0) throw new Error('no Alpine component in the page');
for (const code of scripts) vm.runInThisContext(code);
handlers['alpine:init']();

const name = Object.keys(registry)[0];
const component = registry[name]();
component.$watch = () => {};
component.$nextTick = (fn) => queueMicrotask(fn);
component.$refs = {};
component.$el = element();
component.$dispatch = () => {};
// Given by the component of the page's chrome that wraps the merge table (merge-table.js)
component.workSession ??= 'mount';
// The live session polls the game, and reads its settings: neither is the subject here
if (bundle.screen === 'live') {
    component.startLiveSync = () => {};
    component.loadSettings = () => {};
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
component.init();
for (let i = 0; i < 25 && component.loaded !== true; i++) await settle();
await settle();
await settle();
// Every row is read, not only the ones the screen lists by default (the differences)
for (const name of Object.keys(component.filters ?? {})) if (/^cat/.test(name)) component.filters[name] = true;
// Alpine runs an effect again when what it read changes: here, once more, now that the file is loaded
for (const effect of effects) effect();

const errors = [];
if (component.loaded !== true) errors.push({ expr: '(init)', scope: '', message: 'the screen never finished loading' });
if (component.error) errors.push({ expr: '(init)', scope: '', message: 'the screen shows an error: ' + component.error });

// ── every expression the page's HTML binds ──────────────────────────────────
const decode = (text) => text.replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const body = html.replace(/<script\b[\s\S]*?<\/script>/g, '').replace(/<style\b[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '');
const tag = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s=>"'\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*(\/?)>/g;
const attr = /([^\s=>"'\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;
const VOID = new Set(['input', 'br', 'img', 'hr', 'meta', 'link', 'source', 'col']);
const forPattern = /^\s*\(?\s*([\w$]+)\s*(?:,\s*([\w$]+))?\s*\)?\s+(?:in|of)\s+([\s\S]+)$/;

const found = []; // {expr, chain, handler}
const stack = []; // open templates: {kind: 'for'|'if'|'plain', ...}
const open = [];  // every open element: {name, template: boolean, scope: boolean}
let skipping = 0; // depth of an element with an x-data of its own (the site's menus, dropdowns): another component's scope
for (const match of body.matchAll(tag)) {
    const [, closing, tagName, attrs, selfClose] = match;
    const lower = tagName.toLowerCase();
    if (closing) {
        // close the nearest open element of that name
        for (let i = open.length - 1; i >= 0; i--) {
            if (open[i].name !== lower) continue;
            const [closed] = open.splice(i);
            if (closed.scope) skipping--;
            if (closed.template) stack.pop();
            break;
        }
        continue;
    }

    const own = { name: lower, template: false, scope: false };
    const data = /(?:^|\s)x-data\s*=\s*"([^"]*)"/.exec(attrs);
    // A bare name is a component of the page's chrome that WRAPS ours (the merge table): its subtree is read,
    // against ours. An inline object (`{ open: false }`) is a menu or a dropdown with a scope of its own.
    if (data && decode(data[1]).trim() !== name && !/^[A-Za-z_$][\w$]*$/.test(decode(data[1]).trim())) {
        // The page's own component is the one registered under `name`; any other x-data is somebody else's scope
        own.scope = true;
        skipping++;
    }

    if (skipping === 0 || own.scope) {
        // nothing: attributes of another component's root are not ours either
    }
    let pushed = null;
    if (skipping === 0) {
        const chain = stack.slice();
        for (const a of attrs.matchAll(attr)) {
            const attrName = a[1];
            const value = decode(a[2] ?? a[3] ?? a[4] ?? '');
            if (attrName === 'x-for' && lower === 'template') {
                const parsed = forPattern.exec(value);
                if (parsed) pushed = { kind: 'for', item: parsed[1], index: parsed[2] ?? null, list: parsed[3] };
                continue;
            }
            if (attrName === 'x-if' && lower === 'template') {
                pushed = { kind: 'if', cond: value };
                found.push({ expr: value, chain, handler: false });
                continue;
            }
            // `:key` of an x-for template belongs to the loop it opens
            if (attrName === ':key' || attrName === 'x-bind:key') continue;
            if (/^(x-show|x-text|x-safe-html|x-html|:[\w:.-]+|x-bind:[\w:.-]+)$/.test(attrName)) found.push({ expr: value, chain, handler: false });
            else if (/^(@[\w:.-]+|x-on:[\w:.-]+)$/.test(attrName)) found.push({ expr: value, chain, handler: true });
        }
    }
    if (lower === 'template') {
        stack.push(pushed ?? { kind: 'plain' });
        own.template = true;
    }
    if (selfClose || VOID.has(lower)) {
        if (own.scope) skipping--;
        if (own.template) stack.pop();
        continue;
    }
    open.push(own);
}

const run = (expr, scope) => {
    // eslint-disable-next-line no-new-func
    const fn = new Function('__c', '__s', 'with (__c) { with (__s) { return (' + expr + '\n); } }');
    return fn(component, scope);
};

let evaluated = 0;
const seen = new Set();
const fail = (expr, scope, error) => {
    const message = error instanceof Error ? error.message : String(error);
    const key = expr + '|' + message;
    if (seen.has(key)) return;
    seen.add(key);
    errors.push({ expr, scope: Object.keys(scope).join(','), message });
};

const expand = (entry, chain, scope) => {
    if (chain.length === 0) {
        if (entry.handler) {
            // An event handler is not run (it acts); the methods it calls must exist
            for (const call of entry.expr.matchAll(/(?<![\w$.])([A-Za-z_][\w$]*)\s*\(/g)) {
                const callee = call[1];
                if (['if', 'for', 'while', 'function', 'return', 'typeof', 'void', 'new', 'catch', 'switch'].includes(callee)) continue;
                if (!(callee in component) && !(callee in scope) && !(callee in globalThis)) fail(entry.expr, scope, new Error(`${callee} is not defined on the component`));
            }
            return;
        }
        if (/\$(el|event|refs|dispatch|store|nextTick|watch|root|data|id)\b/.test(entry.expr)) return;
        try {
            run(entry.expr, scope);
            evaluated++;
        } catch (error) {
            fail(entry.expr, scope, error);
        }
        return;
    }

    const [head, ...rest] = chain;
    if (head.kind === 'plain') return expand(entry, rest, scope);
    try {
        if (head.kind === 'if') {
            if (run(head.cond, scope)) expand(entry, rest, scope);
            return;
        }
        const list = run(head.list, scope);
        const items = Array.isArray(list) ? list : (list && typeof list === 'object' ? Object.values(list) : []);
        items.slice(0, 300).forEach((item, i) => expand(entry, rest, { ...scope, [head.item]: item, ...(head.index ? { [head.index]: i } : {}) }));
    } catch (error) {
        fail(head.kind === 'if' ? head.cond : head.list, scope, error);
    }
};

const pass = () => { for (const entry of found) expand(entry, entry.chain, {}); };
pass();

// ── the term window, in the states a person puts it in ──────────────────────
// The window is part of every screen's template and shows nothing until it is opened: so it is opened, on a term
// that is in the file, then with a question waiting in one of its lines, then on a new term — and every binding
// is evaluated again each time, for every line it lists (the same reason as the rows above).
let termWindows = 0;
let termLines = 0;
const side = typeof component.writtenSide === 'function' ? component.writtenSide() : null;
if (side !== null && typeof component.termFormat === 'function' && component.termFormat(side) >= 2) {
    const linesShown = () => (component.termLinesSections ?? []).flatMap((section) => section.rows).length;
    const file = component.termFile(side) ?? {};
    const termKey = Object.keys(file).find((key) => file[key] !== null && typeof file[key] === 'object' && file[key].term === true);

    if (termKey !== undefined) {
        component.openTerm(termKey, side);
        for (let i = 0; i < 5; i++) await settle();
        termWindows++;
        termLines = Math.max(termLines, linesShown());
        pass();

        const open = (component.termLinesSections ?? []).flatMap((section) => section.rows).find((row) => row.canSelect && row.text.length > 2);
        if (open !== undefined) {
            component.selectTermWords(open.key, 0, Math.min(3, open.text.length));
            pass();
            component.toggleTermLine(open.key);
            component.undoTermLine(open.key);
            component.editTermLine(open.key);
            pass();
        }
        component.setTermWord('mount');
        pass();
        component.closeTerm();
        pass();
        component.closeTerm();
    }

    const plain = component.allKeys.find((key) => !(file[key] && file[key].term === true) && !(file[key] && Array.isArray(file[key].links)));
    if (plain !== undefined) {
        component.openNewTermFor(plain);
        for (let i = 0; i < 5; i++) await settle();
        component.setTermWord('mount');
        termWindows++;
        termLines = Math.max(termLines, linesShown());
        pass();
        component.closeTerm();
        component.closeTerm();
    }
}

// ── the workspace, one level, then two, then three ──────────────────────────
// A line opened from the grid; a term opened from it; a line of that term opened over it: every binding of the
// page is evaluated at each depth, then the levels are left one Escape at a time, and again at each. A fault that
// only shows with a stack (a panel reading what the level above emptied) is a mute panel in a browser.
let maxDepth = 0;
let leftBy = 0;
if (side !== null && typeof component.workspaceDepth === 'number' && typeof component.canEdit === 'function') {
    const file = component.termFile(side) ?? {};
    const isTerm = (key) => file[key] && file[key].term === true;
    const linked = Object.keys(file).find((key) => !isTerm(key) && Array.isArray(file[key]?.links) && component.canEdit(key));
    const termKey = Object.keys(file).find(isTerm);
    const seeDepth = async () => { for (let i = 0; i < 3; i++) await settle(); maxDepth = Math.max(maxDepth, component.workspaceDepth); pass(); };

    if (linked !== undefined && termKey !== undefined) {
        component.editCell(linked, component.storedValue(linked));
        await seeDepth();
        component.openTerm(termKey, side);
        await seeDepth();
        const row = (component.termLinesSections ?? []).flatMap((section) => section.rows).find((r) => r.key !== linked && component.canEdit(r.key));
        if (row !== undefined) {
            component.editTermLine(row.key);
            await seeDepth();
        }
        for (let i = 0; i < 12 && component.workspaceDepth > 0; i++) {
            component.escapeWorkspace({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
            leftBy++;
            await seeDepth();
        }
    }
}

// ── the merge counter, on the one answer a person can give to a row that differs only by its fields ──────
// Same words, same tag, another form or link: the grid says « Forms differ », and taking that column writes the
// whole line. If the counter does not count it, Save stays disabled and the contribution cannot be taken.
let fieldsOnlyCounted = null;
if (typeof component.select === 'function' && Array.isArray(component.branches) && component.branches.length > 0 && typeof component.totalChanges === 'number') {
    const branch = component.branches[0];
    const fieldsOf = (entry) => JSON.stringify(Object.fromEntries(Object.entries(entry ?? {}).filter(([k]) => !['v', 't', 'i'].includes(k))));
    const key = Object.keys(branch.content).find((k) => {
        const own = component.mainData[k];
        const theirs = branch.content[k];
        return own && typeof own === 'object' && typeof theirs === 'object' && own.v === theirs.v && (own.t || 'A') === (theirs.t || 'A') && fieldsOf(own) !== fieldsOf(theirs);
    });
    if (key !== undefined) {
        for (const k of Object.keys(component.selections)) delete component.selections[k];
        for (const k of Object.keys(component.tagChanges)) delete component.tagChanges[k];
        const before = component.totalChanges;
        component.select(key, 'branch_' + branch.id);
        fieldsOnlyCounted = { key, before, after: component.totalChanges, modified: component.isRowModified(key) };
    }
}

console.log(JSON.stringify({ fieldsOnlyCounted, screen: bundle.screen, name, loaded: component.loaded === true, rows: (component.filteredKeys ?? []).length, keys: (component.allKeys ?? []).length, filters: component.filters, expressions: found.length, evaluated, errors, loads, termWindows, termLines, maxDepth, leftBy, depthAtEnd: component.workspaceDepth }));
// The page sets timers of its own (polling, debounce): the answer is given, the process ends
process.exit(0);

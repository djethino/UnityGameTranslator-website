/**
 * Off-main-thread loader for the live edit session.
 *
 * Fetching + JSON-parsing the whole translation file (MBs on big RPGs)
 * froze the page's main thread for ~200 ms on every mod push — cursor
 * and clicks stalled every ~10 s while the game translates. This worker
 * owns the fetch, the parse, the normalization and the diff against the
 * previously seen content; the page only ever receives the handful of
 * entries that actually changed (or the full content on first load).
 */

import { isLineEntry } from '../rules/translation-file.js';

let cache = null;

function normalizeLineEndings(text) {
    if (typeof text !== 'string') return text;
    return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function getValue(entry) {
    if (entry === null || entry === undefined) return '';
    if (typeof entry === 'object') return entry.v || '';
    return String(entry);
}

function getTag(entry) {
    if (entry === null || entry === undefined) return 'A';
    if (typeof entry === 'object') return entry.t || 'A';
    return 'A';
}

self.onmessage = async (event) => {
    const { id, url } = event.data;
    try {
        const response = await fetch(url, { headers: { 'Accept': 'application/json' } });
        if (!response.ok) {
            throw new Error(response.status === 410 ? 'expired' : 'load_failed');
        }
        const payload = await response.json();

        // The format the file says it is written in (`_engine_version`, 1 when absent): the page reads
        // links only in a file of the format 2 — metadata is stripped below, so it is said here
        const version = Number(payload.content?._engine_version);
        const format = Number.isFinite(version) && version >= 2 ? version : 1;

        // Normalize + strip metadata keys, same rules as the page had
        const fresh = {};
        for (const [key, value] of Object.entries(payload.content || {})) {
            if (!isLineEntry(key, value)) continue;
            const normalizedKey = normalizeLineEndings(key);
            let normalizedValue = value;
            if (typeof value === 'object' && value !== null && 'v' in value) {
                normalizedValue = { ...value, v: normalizeLineEndings(value.v) };
            } else if (typeof value === 'string') {
                normalizedValue = normalizeLineEndings(value);
            }
            fresh[normalizedKey] = normalizedValue;
        }

        if (cache === null) {
            cache = fresh;
            self.postMessage({ id, full: fresh, format });
            return;
        }

        const changed = {};
        const removed = [];
        for (const key of Object.keys(fresh)) {
            const previous = cache[key];
            if (previous === undefined
                || getValue(previous) !== getValue(fresh[key])
                || getTag(previous) !== getTag(fresh[key])) {
                changed[key] = fresh[key];
            }
        }
        for (const key of Object.keys(cache)) {
            if (!(key in fresh)) removed.push(key);
        }
        cache = fresh;

        self.postMessage({ id, changed, removed, format });
    } catch (error) {
        self.postMessage({ id, error: error.message });
    }
};

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { formatDateTime } from '../js/utils.js';
import * as store from '../js/store.js';

const source = readFileSync(new URL('../js/tabs/explorer.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace('export function renderExplorerTab(data)', 'function renderExplorerTab(data)');

function entry(name, date, hour, extra = {}) {
    return {
        trackName: name, artistName: 'Artist', albumName: 'Album', date,
        ts: new Date(`${date}T${String(hour).padStart(2, '0')}:00:00`), hour,
        platform: 'Desktop', country: 'ES', durationMin: 2, skipped: false, ...extra
    };
}

function explorer(data) {
    let blob;
    const link = { click() {} };
    const context = {
        Blob, formatDateTime, store,
        URL: { createObjectURL(value) { blob = value; return 'blob:test'; }, revokeObjectURL() {} },
        document: { createElement: () => link }
    };
    vm.runInNewContext(`${source}
        function setTestState(data, filters, query, sort, type) {
            explorerData = data;
            currentFilters = { platform: '', country: '', dateFrom: '', dateTo: '', hourFrom: '', hourTo: '', artist: '', track: '', album: '', minMinutes: '', maxMinutes: '', ...filters };
            currentQuery = query;
            currentSort = sort;
            currentTypeFilter = type;
            filteredCache = null;
        }`, context);
    return {
        set: (filters = {}, query = '', sort = 'date-desc', type = 'all') => context.setTestState(data, filters, query, sort, type),
        rows: () => Array.from(context.getFilteredSorted(), row => row.trackName),
        export: async () => { context.exportCSV(); return blob.text(); }
    };
}

test('combines text, status, country, duration, dates and overnight hour filters', () => {
    const e = explorer([
        entry('One', '2025-01-02', 23, { artistName: 'North', skipped: true, durationMin: 1.5 }),
        entry('Two', '2025-01-03', 1, { artistName: 'North', skipped: true, durationMin: 3 }),
        entry('Three', '2025-01-03', 2, { artistName: 'North', skipped: true, country: 'FR' }),
        entry('Four', '2025-01-03', 12, { artistName: 'North', skipped: true }),
        entry('Five', '2025-01-03', 1, { artistName: 'North' })
    ]);
    e.set({ artist: 'north', country: 'ES', minMinutes: '1', maxMinutes: '2', dateFrom: '2025-01-02', dateTo: '2025-01-03', hourFrom: '22', hourTo: '2' }, '', 'date-desc', 'skipped');
    assert.deepEqual(e.rows(), ['One']);
    e.set({ country: 'FR' }, 'three');
    assert.deepEqual(e.rows(), ['Three']);
});

test('column sorts handle both directions and ties, and export includes all filtered rows in order', async () => {
    const e = explorer([
        entry('Z, "song"', '2025-01-01', 12, { durationMin: 3 }),
        entry('A', '2025-01-02', 12, { durationMin: 1, country: 'FR' }),
        entry('B', '2025-01-03', 12, { durationMin: 1 })
    ]);
    e.set({}, '', 'minutes-asc');
    assert.deepEqual(e.rows(), ['B', 'A', 'Z, "song"']);
    e.set({}, '', 'track-desc');
    assert.deepEqual(e.rows(), ['Z, "song"', 'B', 'A']);
    e.set({ country: 'ES' }, '', 'track-asc');
    const csv = await e.export();
    assert.match(csv, /^Date,Track,Artist,Album,Minutes,Platform,Skipped,Country\n/);
    assert.match(csv, /"Z, ""song"""/);
    assert.equal(csv.trim().split('\n').length, 3);
    assert.ok(csv.indexOf('"B"') < csv.indexOf('"Z, ""song"""'));
});

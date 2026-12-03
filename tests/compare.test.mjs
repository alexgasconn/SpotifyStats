import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as store from '../js/store.js';
import { esc, formatDate } from '../js/utils.js';

const source = readFileSync(new URL('../js/tabs/compare.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace('export function renderCompareTab()', 'function renderCompareTab()');

class Element {
    constructor(id) {
        this.id = id;
        this.listeners = {};
        this.value = '';
        this.open = false;
        this.checked = false;
        this.dataset = {};
    }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    fire(type) { this.listeners[type]?.({ target: this }); }
}

function entry(artistName, date, durationMin, skipped = false) {
    const ts = new Date(`${date}T12:00:00`);
    return { artistName, date, ts, year: ts.getFullYear(), month: ts.getMonth(), weekday: (ts.getDay() + 6) % 7, hour: 12, timeOfDay: 'afternoon', trackName: 'Track', albumName: 'Album', durationMin, skipped };
}

function setup(data, full = data) {
    const container = new Element('compare-content');
    let elements = new Map();
    let weights = [];
    Object.defineProperty(container, 'innerHTML', {
        get: () => container.markup,
        set(markup) {
            container.markup = markup;
            elements = new Map();
            for (const match of markup.matchAll(/<(\w+)\b[^>]*id="([^"]+)"([^>]*)>/g)) {
                const element = new Element(match[2]);
                element.open = /\bopen\b/.test(match[3]);
                elements.set(match[2], element);
            }
            weights = [...markup.matchAll(/data-weight-key="([^"]+)" value="([^"]+)"/g)].map(([, key, value]) => {
                const element = new Element('');
                element.dataset.weightKey = key;
                element.value = value;
                return element;
            });
        }
    });
    container.querySelector = selector => elements.get(selector.slice(1));
    container.querySelectorAll = selector => selector === '[data-weight-key]' ? weights :
        ['compare-verdict', 'compare-profiles', 'compare-weekly', 'compare-more', 'compare-customize'].map(id => elements.get(id));
    const chartCalls = [];
    const charts = {
        destroyCharts: ids => chartCalls.push(['destroy', ...ids]),
        renderCompareRaceChart: (...args) => chartCalls.push(['race', ...args]),
        renderCompareGroupedBar: (...args) => chartCalls.push(['profile', ...args])
    };
    const context = { store, charts, esc, formatDate, document: { getElementById: () => container }, window: { spotifyData: { filtered: data, full } } };
    vm.runInNewContext(source, context);
    context.renderCompareTab();
    return { container, chartCalls, get: id => elements.get(id), weights: () => weights };
}

test('overview compares filtered values and keeps charts and detailed sections collapsed until opened', () => {
    const app = setup([entry('A', '2025-01-01', 10), entry('A', '2025-01-02', 20, true), entry('B', '2025-01-03', 10)]);
    assert.match(app.container.markup, /Listening time/);
    assert.match(app.container.markup, /30 min/);
    assert.match(app.container.markup, /10 min/);
    assert.match(app.container.markup, /50%/);
    assert.equal(app.get('compare-verdict').open, false);
    assert.equal(app.chartCalls.filter(call => call[0] === 'profile').length, 0);
    const details = app.get('compare-profiles');
    details.open = true;
    details.fire('toggle');
    assert.equal(app.chartCalls.filter(call => call[0] === 'profile').length, 4);
    app.get('compare-swap-btn').fire('click');
    assert.equal(app.get('compare-profiles').open, true);
    assert.equal(app.chartCalls.filter(call => call[0] === 'profile').length, 8);
    assert.match(app.container.markup, /compare-key-a">B/);
});

test('song and album comparisons keep artist-qualified identities and fill calendar gaps', () => {
    const data = [
        entry('A', '2025-01-01', 2), entry('A', '2025-03-01', 3),
        entry('B', '2025-03-02', 10), { ...entry('A', '2025-01-01', 100), isPodcast: true }
    ];
    for (const type of ['track', 'album']) {
        const options = store.getComparisonOptions(data, type);
        assert.equal(options.length, 2);
        assert.notEqual(options[0].key, options[1].key);
        const a = options.find(row => row.artistName === 'A'), b = options.find(row => row.artistName === 'B');
        const cmp = store.calculateEntityComparison(data, type, a.key, b.key);
        assert.deepEqual(cmp.labels, ['2025-01-01', '2025-02-01', '2025-03-01']);
        assert.equal(cmp.summaryA.totalPlays, 2);
        assert.equal(cmp.summaryA.totalMinutes, 5);
        assert.equal(cmp.summaryB.totalMinutes, 10);
        assert.deepEqual(cmp.seriesA.plays.monthly, [1, 0, 1]);
        assert.deepEqual(cmp.seriesA.minutes.cumulative, [2, 2, 5]);
        assert.equal(cmp.sharedTracks, 0);
        assert.equal(store.calculateEntityComparison(data, type, a.key, a.key), null);
    }
});

test('year comparisons align January through December without merging artists or mutating calendar dates', () => {
    const data = [
        entry('A', '2024-01-01', 0.6), entry('A', '2024-02-29', 0.6),
        entry('B', '2025-02-28', 10), entry('A', '2025-12-31', 5)
    ];
    const original = data.map(row => row.ts.getTime());
    const cmp = store.calculateEntityComparison(data, 'year', '2024', '2025');
    assert.equal(cmp.labels.length, 12);
    assert.deepEqual(cmp.labels.slice(0, 2), ['Jan', 'Feb']);
    assert.deepEqual(cmp.seriesA.plays.monthly.slice(0, 3), [1, 1, 0]);
    assert.deepEqual(cmp.seriesB.plays.monthly.slice(0, 3), [0, 1, 0]);
    assert.equal(cmp.seriesA.minutes.cumulative.at(-1), cmp.summaryA.totalMinutes);
    assert.equal(cmp.seriesB.minutes.cumulative.at(-1), 15);
    assert.equal(cmp.sharedTracks, 1);
    assert.equal(cmp.summaryA.uniqueTracks, 1);
    assert.equal(cmp.summaryB.uniqueTracks, 2);
    assert.deepEqual(data.map(row => row.ts.getTime()), original);
    assert.equal(store.calculateEntityComparison(data, 'year', '2000', '2025'), null);
    assert.throws(() => store.getComparisonOptions(data, 'invalid'), /Unsupported comparison type/);
});

test('Compare switches modes, years use full history, and artist scoring remains available', () => {
    const filtered = [entry('A', '2025-01-01', 10), entry('B', '2025-01-01', 5)];
    const app = setup(filtered, [...filtered, entry('C', '2024-02-29', 20)]);
    const changeType = type => { app.get('compare-type').value = type; app.get('compare-type').fire('change'); };
    for (const type of ['track', 'album']) {
        changeType(type);
        assert.match(app.container.markup, /distinguished by artist/);
        assert.match(app.container.markup, /Track - A|Album - A/);
        assert.match(app.container.markup, /Track - B|Album - B/);
        const before = app.get('compare-entity-a').value;
        app.get('compare-entity-swap').fire('click');
        assert.notEqual(app.get('compare-entity-a').value, before);
        app.get('compare-entity-metric').value = 'minutes';
        app.get('compare-entity-metric').fire('change');
        assert.equal(app.chartCalls.at(-1).at(-1), 'Minutes');
    }
    changeType('year');
    assert.match(app.container.markup, /all dashboard filters are ignored/);
    assert.match(app.container.markup, /2024/);
    assert.equal(app.chartCalls.at(-1)[2].length, 12);
    changeType('artist');
    assert.ok(app.get('compare-verdict'));
    assert.ok(app.get('compare-random-btn'));
});

test('comparison type can be changed even when the current filters contain fewer than two entities', () => {
    const app = setup([], [entry('A', '2024-01-01', 1), entry('A', '2025-01-01', 1)]);
    assert.match(app.container.markup, /No music data/);
    app.get('compare-type').value = 'year';
    app.get('compare-type').fire('change');
    assert.ok(app.get('compare-entity-a'));
    app.get('compare-type').value = 'album';
    app.get('compare-type').fire('change');
    assert.match(app.container.markup, /Need at least two albums/);
    assert.ok(app.get('compare-type'));
});

test('score settings stay open on changes and zero values do not produce colored bars', () => {
    const app = setup([entry('A', '2025-01-01', 0), entry('B', '2025-01-02', 0)]);
    assert.match(app.container.markup, /compare-metric-a" style="width:0%"><\/span><span class="compare-metric-b" style="width:0%"/);
    for (const id of ['compare-verdict', 'compare-customize']) {
        app.get(id).open = true;
        app.get(id).fire('toggle');
    }
    const weight = app.weights().find(item => item.dataset.weightKey === 'plays');
    weight.value = '4';
    weight.fire('change');
    assert.equal(app.get('compare-verdict').open, true);
    assert.equal(app.get('compare-customize').open, true);
    assert.equal(app.weights().find(item => item.dataset.weightKey === 'plays').value, '4');
});

test('artist selection includes artists beyond the first 300', () => {
    const app = setup(Array.from({ length: 305 }, (_, i) => entry(`Artist ${i}`, '2025-01-01', 1)));
    assert.match(app.container.markup, /<option value="Artist 304">Artist 304<\/option>/);
});

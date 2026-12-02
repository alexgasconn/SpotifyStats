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

function setup(data) {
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
    const context = { store, charts, esc, formatDate, document: { getElementById: () => container }, window: { spotifyData: { filtered: data } } };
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as store from '../js/store.js';
import { esc, escAttr, formatDate } from '../js/utils.js';

function entry(date, trackName = 'Song', durationMin = 2, extra = {}) {
    const ts = new Date(`${date}T12:00:00`);
    return {
        ts, date, year: ts.getFullYear(), month: ts.getMonth(), hour: 12,
        weekday: (ts.getDay() + 6) % 7, artistName: 'Artist', albumName: 'Album',
        trackName, durationMin, skipped: false, ...extra
    };
}

test('timeline plays count all listening and default minutes preserve existing aggregation and local week boundaries', () => {
    const data = [
        entry('2024-12-29', 'Song', 1.25), entry('2024-12-30', 'Song', 1.25),
        entry('2025-01-01', 'Other', 4.25),
        entry('2025-01-06', null, 20, { isPodcast: true })
    ];
    const before = [...data];
    assert.deepEqual(store.calculateAggregatedTimeline(data), [
        { x: '2024-12-23', y: 1 }, { x: '2024-12-30', y: 6 }, { x: '2025-01-06', y: 20 }
    ]);
    assert.deepEqual(store.calculateAggregatedTimeline(data, 'week', 'plays'), [
        { x: '2024-12-23', y: 1 }, { x: '2024-12-30', y: 2 }, { x: '2025-01-06', y: 1 }
    ]);
    assert.deepEqual(store.calculateAggregatedTimeline(data, 'month', 'plays'), [{ x: '2024-12-01', y: 2 }, { x: '2025-01-01', y: 2 }]);
    assert.deepEqual(store.calculateAggregatedTimeline(data, 'year', 'plays'), [{ x: '2024-01-01', y: 2 }, { x: '2025-01-01', y: 2 }]);
    assert.equal(store.calculateAggregatedTimeline(data, 'day', 'plays').length, 4);
    assert.deepEqual(data, before);
});

test('timeline points sum song Top list scores per period, excluding podcasts and retaining partial-week semantics', () => {
    const data = [
        entry('2024-12-29'), entry('2024-12-30'),
        entry('2025-01-01', 'Other', 10),
        entry('2025-01-06', null, 20, { isPodcast: true })
    ];
    assert.deepEqual(store.calculateAggregatedTimeline(data, 'week', 'points'), [
        { x: '2024-12-23', y: 25 }, { x: '2024-12-30', y: 43 }
    ]);
    assert.deepEqual(store.calculateAggregatedTimeline(data, 'month', 'points'), [{ x: '2024-12-01', y: 50 }, { x: '2025-01-01', y: 25 }]);
    assert.deepEqual(store.calculateAggregatedTimeline(data, 'year', 'points'), [{ x: '2024-01-01', y: 50 }, { x: '2025-01-01', y: 25 }]);
    assert.equal(store.calculateAggregatedTimeline(data, 'day', 'points').reduce((sum, row) => sum + row.y, 0), 75);
    for (const metric of ['plays', 'minutes', 'points']) assert.deepEqual(store.calculateAggregatedTimeline([], 'week', metric), []);
    assert.deepEqual(store.calculateAggregatedTimeline([data.at(-1)], 'day', 'points'), []);
    assert.throws(() => store.calculateAggregatedTimeline(data, 'week', 'invalid'), /Unsupported timeline metric/);
});

const overviewSource = readFileSync(new URL('../js/tabs/overview.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace(/^export /gm, '');

function overview(data) {
    const elements = new Map();
    const make = (id = '') => {
        const element = {
            id, dataset: {}, listeners: {}, attributes: {}, value: '', innerHTML: '',
            classList: {
                values: new Set(),
                toggle(name, active) { if (active) this.values.add(name); else this.values.delete(name); },
                contains(name) { return this.values.has(name); }
            },
            addEventListener(type, handler) { this.listeners[type] = handler; },
            setAttribute(name, value) { this.attributes[name] = value; },
            fire(type) { this.listeners[type]?.({ target: this }); },
            cloneNode() {
                const clone = make(this.id);
                clone.value = this.value;
                clone.dataset = { ...this.dataset };
                clone.replaceWith = this.replaceWith;
                return clone;
            },
            replaceWith(clone) { elements.set(id, clone); },
            querySelectorAll() { return []; }
        };
        if (id) elements.set(id, element);
        return element;
    };
    for (const id of ['kpi-grid', 'overview-fun-facts', 'timeline-metric-note', 'timeline-metric', 'tracks-sort-by', 'artists-sort-by', 'albums-sort-by']) make(id);
    const buttons = (values, key) => {
        const result = values.map(value => {
            const button = make();
            button.dataset[key] = value;
            return button;
        });
        result.forEach((button, index) => { button.replaceWith = clone => { result[index] = clone; }; });
        return result;
    };
    const periods = buttons(['day', 'week', 'month', 'year'], 'unit');
    const topButtons = new Map();
    for (const type of ['tracks', 'artists', 'albums']) {
        const controls = buttons(['10', '25', '50'], 'n');
        topButtons.set(type, controls);
        make(`top-${type}-table`).closest = () => ({ querySelectorAll: () => controls });
    }
    const charts = [];
    const state = { full: data, filtered: data };
    const context = {
        store, esc, escAttr, formatDate,
        charts: { renderTimelineChart: (...args) => charts.push(args) },
        window: { spotifyData: state },
        document: { getElementById: id => elements.get(id), querySelectorAll: () => periods }
    };
    vm.runInNewContext(overviewSource, context);
    context.renderOverview();
    return {
        get: id => elements.get(id), charts, state,
        render: () => context.renderOverview(),
        change(id, value) { const element = elements.get(id); element.value = value; element.fire('change'); },
        period(unit) { periods.find(button => button.dataset.unit === unit).fire('click'); },
        top(type, count) { topButtons.get(type).find(button => Number(button.dataset.n) === count).fire('click'); },
        activePeriod: () => periods.find(button => button.classList.contains('active')).dataset.unit
    };
}

test('Overview defaults to plays, keeps independent rankings and preserves controls across filtered rerenders', () => {
    const longTitle = 'A very long song title & its extended live edition with additional recording details';
    const data = [
        entry('2025-01-01', 'Short', 1), entry('2025-01-02', 'Short', 1),
        entry('2025-02-01', longTitle, 10)
    ];
    const app = overview(data);
    assert.equal(app.charts.at(-1)[2], 'plays');
    assert.equal(app.get('timeline-metric').value, 'plays');
    assert.ok(app.get('kpi-grid').innerHTML.indexOf('Total Plays') < app.get('kpi-grid').innerHTML.indexOf('Total Hours'));
    assert.equal((app.get('kpi-grid').innerHTML.match(/class="kpi-card"/g) || []).length, 10);
    assert.match(app.get('top-tracks-table').innerHTML, /A very long song title &amp; its extended live edition with additional recording details/);
    assert.equal((app.get('overview-fun-facts').innerHTML.match(/class="fun-fact-card"/g) || []).length, 6);
    app.change('timeline-metric', 'points');
    app.period('month');
    app.change('tracks-sort-by', 'minutes');
    assert.ok(app.get('top-tracks-table').innerHTML.indexOf(esc(longTitle)) < app.get('top-tracks-table').innerHTML.indexOf('Short'));
    assert.equal(app.get('artists-sort-by').value, 'plays');
    app.state.filtered = data.slice(1);
    app.render();
    assert.equal(app.charts.at(-1)[1], 'month');
    assert.equal(app.charts.at(-1)[2], 'points');
    assert.equal(app.activePeriod(), 'month');
    assert.equal(app.get('timeline-metric').value, 'points');
    assert.equal(app.get('tracks-sort-by').value, 'minutes');
    assert.match(app.get('timeline-metric-note').textContent, /Boundary weeks may be partial/);
    app.change('timeline-metric', 'minutes');
    assert.equal(app.charts.at(-1)[2], 'minutes');
    assert.match(app.get('timeline-metric-note').textContent, /including podcasts/);
    app.state.full = [...data];
    app.render();
    assert.equal(app.get('timeline-metric').value, 'plays');
    assert.equal(app.get('tracks-sort-by').value, 'plays');
    assert.equal(app.activePeriod(), 'week');
});

test('Overview retains top-N choices and handles empty filtered data without removing controls', () => {
    const data = Array.from({ length: 30 }, (_, index) => entry('2025-01-01', `Song ${index}`));
    const app = overview(data);
    const count = () => (app.get('top-tracks-table').innerHTML.match(/class="top-item"/g) || []).length;
    assert.equal(count(), 10);
    app.top('tracks', 25);
    assert.equal(count(), 25);
    app.render();
    assert.equal(count(), 25);
    app.state.filtered = [];
    app.render();
    assert.match(app.get('kpi-grid').innerHTML, /No plays match/);
    assert.match(app.get('top-tracks-table').innerHTML, /No data/);
    assert.equal(app.charts.at(-1)[0].length, 0);
    assert.equal(app.get('timeline-metric').value, 'plays');
});

test('timeline chart labels, tooltips and axis match the selected metric', () => {
    const source = readFileSync(new URL('../js/charts.js', import.meta.url), 'utf8')
        .replace(/^import .*$/gm, '').replace(/^export /gm, '');
    let chart;
    class Chart {
        static register() {}
        constructor(_canvas, config) { chart = config; }
        destroy() {}
    }
    const context = { Chart, ChartDataLabels: {}, formatDate, document: { getElementById: () => ({}) } };
    vm.runInNewContext(source, context);
    for (const [metric, label, suffix] of [['plays', 'Plays', 'plays'], ['minutes', 'Minutes', 'min'], ['points', 'Points', 'pts']]) {
        context.renderTimelineChart([{ x: '2025-01-01', y: 12 }], 'month', metric);
        assert.equal(chart.data.datasets[0].label, label);
        assert.equal(chart.options.scales.y.title.text, label);
        assert.equal(chart.options.scales.x.time.unit, 'month');
        assert.equal(chart.options.plugins.tooltip.callbacks.label({ raw: { y: 12 } }), `12 ${suffix}`);
    }
});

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
            fire(type) { this.listeners[type]?.({ target: this }); this[`on${type}`]?.(); },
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
    for (const id of ['kpi-grid', 'overview-fun-facts', 'timeline-metric-note', 'timeline-metric', 'tracks-sort-by', 'artists-sort-by', 'albums-sort-by',
        'overview-recent', 'overview-recent-cards', 'overview-recent-note', 'overview-recent-period',
        'overview-ranking-changes', 'overview-ranking-year', 'overview-ranking-mode', 'overview-ranking-entity',
        'overview-ranking-metric', 'overview-ranking-note', 'overview-ranking-caption', 'overview-ranking-rows', 'overview-ranking-highlights']) make(id);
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
        static defaults = { font: {}, plugins: { legend: { labels: {} }, tooltip: {} } };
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

const repeat = (count, row) => Array.from({ length: count }, () => ({ ...row }));

test('ranking changes distinguish accumulated and period ranks, include entrants and support annual snapshots', () => {
    const data = [
        ...repeat(100, entry('2024-12-01', 'Old', 2, { artistName: 'Old' })),
        ...repeat(10, entry('2025-01-01', 'A', 2, { artistName: 'A' })),
        ...repeat(8, entry('2025-01-02', 'B', 2, { artistName: 'B' })),
        entry('2025-01-03', 'C', 2, { artistName: 'C' }),
        ...repeat(5, entry('2025-02-01', 'B', 2, { artistName: 'B' })),
        ...repeat(20, entry('2025-02-02', 'C', 2, { artistName: 'C' })),
        entry('2025-02-03', 'D', 2, { artistName: 'D' })
    ];
    const allTime = store.calculateRankingMovement(data);
    assert.equal(allTime.asOf, '2025-02-03');
    assert.deepEqual(allTime.items.map(row => [row.name, row.rank, row.change]), [['Old', 1, 0], ['C', 2, 2], ['B', 3, 0], ['A', 4, -2], ['D', 5, null]]);
    assert.equal(allTime.items.at(-1).movement, 'new');
    const annual = store.calculateRankingMovement(data, 'artistName', 'plays', { year: 2025 });
    assert.equal(annual.items[0].name, 'C');
    assert.equal(annual.items[0].change, 2);
    assert.equal(annual.items.some(row => row.name === 'Old'), false);
    const periods = store.calculateRankingMovement(data, 'artistName', 'plays', { mode: 'period' });
    assert.deepEqual(periods.items.map(row => row.name), ['C', 'B', 'D']);
    assert.equal(periods.items[0].previousRank, 3);
    const noBaseline = store.calculateRankingMovement(data, 'artistName', 'plays', { year: 2024, period: 'year' });
    assert.equal(noBaseline.items[0].movement, 'no-baseline');
    assert.equal(noBaseline.items[0].change, null);
});

test('movement compares full rankings, shares tied ranks, and handles Monday/year boundaries', () => {
    const old = Array.from({ length: 11 }, (_, i) => entry('2024-12-29', 'Shared', i + 1, { artistName: `Artist ${i}` }));
    const data = [...old, ...repeat(20, entry('2025-01-01', 'Shared', 2, { artistName: 'Artist 0' }))];
    const weekly = store.calculateRankingMovement(data, 'trackName', 'minutes', { period: 'week', mode: 'period', year: 2025 });
    assert.equal(weekly.start, '2024-12-30');
    assert.equal(weekly.previousStart, '2024-12-23');
    assert.equal(weekly.items[0].previousRank, 11);
    assert.equal(weekly.items[0].change, 10);
    const tied = store.calculateRankingMovement([
        entry('2025-01-01', 'A'), entry('2025-01-01', 'A'), entry('2025-01-01', 'B'), entry('2025-02-01', 'B')
    ], 'trackName', 'plays');
    assert.deepEqual(tied.items.map(row => row.rank), [1, 1]);
    assert.equal(tied.items.find(row => row.name === 'B').change, 1);
    const missingAlbums = store.calculateRankingMovement([
        entry('2025-01-01', 'A', 2, { albumName: '' }), entry('2025-02-01', 'B')
    ], 'albumName');
    assert.equal(missingAlbums.baselineAvailable, false);
    assert.equal(missingAlbums.items[0].movement, 'no-baseline');
    assert.equal(store.calculateRankingMovement([], 'artistName', 'plays'), null);
    assert.throws(() => store.calculateRankingMovement(data, 'trackName', 'plays', { mode: 'invalid' }), /Unsupported ranking mode/);
});

test('ranking highlights select three relevant rises and falls across the full ranking, including exits', () => {
    const previous = Array.from({ length: 300 }, (_, i) =>
        entry('2025-01-01', `Song ${i + 1}`, 300 - i, { artistName: `Artist ${i + 1}` }));
    const current = previous.slice(1).map(row => entry('2025-02-01', row.trackName, row.durationMin, { artistName: row.artistName }));
    for (const [name, minutes] of [['Artist 30', 350], ['Artist 40', 340], ['Artist 50', 330], ['Artist 300', 189], ['Artist 2', 20]]) {
        current.find(row => row.artistName === name).durationMin = minutes;
    }
    const result = store.calculateRankingMovement([...previous, ...current], 'artistName', 'minutes', { mode: 'period' });
    assert.deepEqual(result.risers.map(row => row.name), ['Artist 50', 'Artist 40', 'Artist 30']);
    assert.equal(result.risers.some(row => row.name === 'Artist 300'), false);
    const lowRank = store.calculateRankingMovement([...previous, ...current], 'artistName', 'minutes', { mode: 'period', topN: Infinity })
        .items.find(row => row.name === 'Artist 300');
    assert.equal(lowRank.previousRank, 300);
    assert.equal(lowRank.rank, 110);
    assert.equal(result.fallers.length, 3);
    assert.equal(result.fallers[0].name, 'Artist 1');
    assert.equal(result.fallers[0].movement, 'out');
    assert.equal(result.fallers[0].rank, null);
    assert.equal(result.fallers[1].name, 'Artist 2');
    assert.ok(result.fallers[1].rank > 25);
    assert.equal(result.items.length, 10);
    const absentBaseline = store.calculateRankingMovement(current, 'artistName', 'minutes', { mode: 'period' });
    assert.deepEqual(absentBaseline.risers, []);
    assert.deepEqual(absentBaseline.fallers, []);
});

test('share highlights include three gains and losses, with disappeared artists falling to zero', () => {
    const previous = [['A', 40], ['B', 30], ['C', 20], ['D', 5], ['E', 3], ['F', 2]];
    const current = [['A', 5], ['B', 4], ['D', 40], ['E', 30], ['F', 21]];
    const data = [...previous.flatMap(([name, count]) => repeat(count, entry('2025-01-01', name, 2, { artistName: name }))),
        ...current.flatMap(([name, count]) => repeat(count, entry('2025-02-01', name, 2, { artistName: name })))];
    const result = store.calculateRecentListeningInsights(data);
    assert.deepEqual(result.risers.map(row => [row.name, row.gain]), [['D', 35], ['E', 27], ['F', 19]]);
    assert.deepEqual(result.fallers.map(row => [row.name, row.gain]), [['A', -35], ['B', -26], ['C', -20]]);
    assert.equal(result.fallers[2].share, 0);
    const app = overview(data);
    const cards = app.get('overview-recent-cards').innerHTML;
    assert.equal((cards.match(/class="overview-mover"/g) || []).length, 6);
    assert.match(cards, /ranking-up[^>]*>▲ \+35.0 pp/);
    assert.match(cards, /ranking-down[^>]*>▼ -35.0 pp/);
});

test('recent cards use listening share rather than raw growth, handle ties and do not skip missing previous periods', () => {
    const data = [
        ...repeat(8, entry('2025-01-01', 'A', 2, { artistName: 'A' })),
        ...repeat(2, entry('2025-01-02', 'B', 2, { artistName: 'B' })),
        ...repeat(3, entry('2025-02-01', 'A', 2, { artistName: 'A' })),
        ...repeat(7, entry('2025-02-02', 'B', 2, { artistName: 'B' }))
    ];
    const stats = store.calculateRecentListeningInsights(data);
    assert.equal(stats.rising.name, 'B');
    assert.equal(stats.rising.gain, 50);
    assert.equal(stats.obsession.name, 'B');
    assert.equal(stats.obsession.share, 70);
    assert.equal(stats.leader.name, 'B');
    assert.equal(stats.leaderChanged, true);
    const noPrevious = store.calculateRecentListeningInsights([data[0], entry('2025-03-01')]);
    assert.equal(noPrevious.baselineAvailable, false);
    assert.equal(noPrevious.rising, null);
    assert.equal(noPrevious.leaderChanged, false);
    const tie = store.calculateRecentListeningInsights([entry('2025-02-01', 'A', 2, { artistName: 'A' }), entry('2025-02-01', 'B', 2, { artistName: 'B' })]);
    assert.equal(tie.tiedLeaders, true);
    assert.equal(tie.leader, null);
    assert.equal(store.calculateRecentListeningInsights([{ ...data[0], isPodcast: true }]), null);
});

test('Overview shows visual share movers and both configurable ranking comparisons without resetting choices', () => {
    const app = overview([entry('2024-12-01'), entry('2025-01-01'), entry('2025-02-01', 'New')]);
    assert.equal((app.get('overview-recent-cards').innerHTML.match(/class="overview-recent-card"/g) || []).length, 2);
    assert.match(app.get('overview-recent-cards').innerHTML, /Top 3 artist share gains/);
    assert.match(app.get('overview-recent-cards').innerHTML, /Top 3 artist share losses/);
    assert.equal(app.get('overview-ranking-mode').value, 'accumulated');
    assert.equal(app.get('overview-ranking-rows').innerHTML, '');
    app.get('overview-ranking-changes').open = true;
    app.get('overview-ranking-changes').fire('toggle');
    assert.match(app.get('overview-ranking-highlights').innerHTML, /All-time ranking movement/);
    assert.match(app.get('overview-ranking-highlights').innerHTML, /This month vs previous month/);
    assert.match(app.get('overview-ranking-caption').textContent, /Accumulated/);
    for (const period of ['week', 'month', 'year']) {
        app.change('overview-recent-period', period);
        assert.match(app.get('overview-recent-note').textContent, new RegExp(`Current ${period}`));
    }
    app.change('overview-ranking-mode', 'period');
    app.change('overview-ranking-entity', 'trackName');
    app.change('overview-ranking-metric', 'points');
    app.change('overview-ranking-year', '2025');
    assert.match(app.get('overview-ranking-note').textContent, /cross year boundaries/);
    assert.match(app.get('overview-ranking-rows').innerHTML, /data-detail-type="track"/);
    app.render();
    assert.equal(app.get('overview-ranking-mode').value, 'period');
    assert.equal(app.get('overview-ranking-metric').value, 'points');
    assert.equal(app.get('overview-ranking-year').value, '2025');
    app.state.filtered = [entry('2025-02-01', 'Song', 2, { albumName: '' })];
    app.render();
    app.change('overview-ranking-entity', 'albumName');
    assert.match(app.get('overview-ranking-rows').innerHTML, /No ranked items in this snapshot/);
    app.state.filtered = [];
    app.render();
    assert.equal(app.get('overview-recent').hidden, true);
});

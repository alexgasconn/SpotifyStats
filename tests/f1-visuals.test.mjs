import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { esc, formatDate } from '../js/utils.js';
import * as store from '../js/store.js';

function loadCharts() {
    const configs = [];
    class Chart {
        static defaults = { font: {}, plugins: { legend: { labels: {} }, tooltip: {} } };
        static register() { }
        constructor(canvas, config) { configs.push({ id: canvas.id, config }); }
        destroy() { }
    }
    const context = vm.createContext({
        Chart,
        ChartDataLabels: {},
        formatDate,
        document: { getElementById: id => ({ id }) }
    });
    const source = readFileSync(new URL('../js/charts.js', import.meta.url), 'utf8')
        .replace(/^import .*$/gm, '')
        .replace(/^export /gm, '');
    vm.runInContext(source, context);
    return { context, configs };
}

test('F1 standings chart highlights medals and shows useful points context', () => {
    const { context, configs } = loadCharts();
    const rows = [
        { name: 'Gold', points: 90, weeksWon: 3, podiums: 5 },
        { name: 'Silver', points: 70, weeksWon: 2, podiums: 4 },
        { name: 'Bronze', points: 50, weeksWon: 1, podiums: 2 },
        { name: 'Fourth', points: 30, weeksWon: 0, podiums: 1 }
    ];

    context.renderF1StandingsChart(rows);

    const { id, config } = configs.at(-1);
    assert.equal(id, 'f1-standings-chart');
    assert.equal(config.type, 'bar');
    assert.equal(config.data.datasets[0].label, 'Points');
    assert.equal(config.options.indexAxis, 'y');
    assert.deepEqual(Array.from(config.data.datasets[0].backgroundColor), ['#FFD700', '#C0C0C0', '#CD7F32', '#FD7E14']);
    assert.equal(config.options.plugins.tooltip.callbacks.label({ raw: 90, dataIndex: 0 }), '90 points · 3 wins · 5 podiums');
});

test('F1 points evolution keeps weekly labels readable and tooltips contextual', () => {
    const { context, configs } = loadCharts();
    context.renderF1EvolutionChart(['2025-01-01', '2025-02-01'], [
        { name: 'Artist', subtitle: '', data: [10, 25] }
    ]);

    const { id, config } = configs.at(-1);
    assert.equal(id, 'f1-evolution-chart');
    assert.equal(config.options.interaction.mode, 'index');
    assert.equal(config.options.scales.x.ticks.maxTicksLimit, 12);
    assert.equal(config.options.scales.y.title.text, 'Cumulative points');
    assert.equal(config.options.plugins.tooltip.callbacks.label({
        dataset: { label: 'Artist' },
        raw: 25
    }), 'Artist: 25 points');
});

function f1Week(date, names) {
    return names.map((name, index) => {
        const ts = new Date(`${date}T12:00:00`);
        return { ts, year: ts.getFullYear(), trackName: name, artistName: name, albumName: name,
            durationMin: 20 - index, isPodcast: false };
    });
}

test('one-week winners require exactly one top-10 appearance across all seasons', () => {
    const data = [
        ...f1Week('2023-12-25', ['One', 'Early', 'Repeater']),
        ...f1Week('2024-01-01', ['Early', ...Array.from({ length: 9 }, (_, i) => `Filler ${i}`), 'One']),
        ...f1Week('2024-01-08', ['Late']),
        ...f1Week('2024-01-15', ['Return', 'Late']),
        ...f1Week('2024-01-22', ['Repeater']),
        ...f1Week('2024-01-29', ['Multi']),
        ...f1Week('2024-02-05', ['Multi']),
        ...f1Week('2024-02-12', ['Newest'])
    ];
    for (const mode of ['artists', 'tracks', 'albums']) {
        const result = store.calculateF1Championship(data, mode, 2024);
        assert.deepEqual(result.oneWeekWinners.map(row => [row.name, row.weekStart]), [
            ['Newest', '2024-02-12'], ['Return', '2024-01-15'], ['One', '2023-12-25']
        ]);
    }
});

test('one-week track and album winners keep same-named items by different artists separate', () => {
    const first = { ...f1Week('2024-01-01', ['Shared'])[0], artistName: 'A' };
    const other = { ...f1Week('2024-01-08', ['Shared'])[0], artistName: 'B' };
    for (const mode of ['tracks', 'albums']) {
        const winners = store.calculateF1Championship([first, other], mode).oneWeekWinners;
        assert.deepEqual(winners.map(row => [row.name, row.subtitle]), [['Shared', 'B'], ['Shared', 'A']]);
    }
});

test('one-week winners follow the selected plays/minutes weight', () => {
    const [a, b] = f1Week('2024-01-01', ['Long', 'Frequent']);
    const data = [{ ...a, durationMin: 20 }, { ...b, durationMin: 1 }, { ...b, durationMin: 1 }];
    try {
        store.setF1Weight(100);
        assert.deepEqual(store.calculateF1Championship(data).oneWeekWinners.map(row => row.name), ['Long']);
        store.setF1Weight(0);
        assert.deepEqual(store.calculateF1Championship(data).oneWeekWinners.map(row => row.name), ['Frequent']);
    } finally {
        store.setF1Weight(50);
    }
});

test('F1 tab shows full-history winners even when the dashboard is filtered', () => {
    const full = [...f1Week('2023-12-25', ['<Earlier>']), ...f1Week('2024-01-01', ['Recent'])];
    const filtered = full.slice(1);
    const elements = new Map();
    const getElementById = id => {
        if (!elements.has(id)) elements.set(id, {
            innerHTML: '', value: '50', listeners: {}, querySelectorAll: () => [],
            addEventListener(type, handler) { this.listeners[type] = handler; }
        });
        return elements.get(id);
    };
    const source = readFileSync(new URL('../js/tabs/f1.js', import.meta.url), 'utf8')
        .replace(/^import .*$/gm, '').replace(/^export /gm, '');
    const context = vm.createContext({ store, esc, formatDate,
        charts: { renderF1StandingsChart() {}, renderF1EvolutionChart() {} },
        document: { getElementById }, window: { spotifyData: { full, filtered } } });
    vm.runInContext(source, context);
    context.renderF1Tab();
    const html = getElementById('f1-content').innerHTML;
    assert.match(html, /One-week #1s/);
    assert.match(html, /&lt;Earlier&gt;/);
    assert.match(html, /25\/12\/2023/);
    assert.match(html, /full imported history/);
    const slider = getElementById('f1-weight-slider');
    slider.value = '0';
    slider.listeners.change();
    assert.equal(store.getConfig().f1MinutesWeight, 0);
    store.setF1Weight(50);
    context.window.spotifyData.filtered = [];
    context.renderF1Tab();
    assert.match(getElementById('f1-content').innerHTML, /&lt;Earlier&gt;/);
});

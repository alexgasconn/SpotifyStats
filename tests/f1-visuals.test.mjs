import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { formatDate } from '../js/utils.js';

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
    assert.equal(config.options.indexAxis, 'y');
    assert.deepEqual(Array.from(config.data.datasets[0].backgroundColor), ['#FFD700', '#C0C0C0', '#CD7F32', '#FD7E14']);
    assert.equal(config.options.plugins.tooltip.callbacks.label({ raw: 90, dataIndex: 0 }), '90 puntos · 3 victorias · 5 podios');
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
    assert.equal(config.options.plugins.tooltip.callbacks.label({
        dataset: { label: 'Artist' },
        raw: 25
    }), 'Artist: 25 puntos');
});

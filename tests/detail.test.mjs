import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as store from '../js/store.js';
import { esc, escAttr, formatDate } from '../js/utils.js';

function entry(date, artistName = 'A', durationMin = 2, extra = {}) {
    const ts = new Date(`${date}T12:00:00`);
    return {
        ts, date, year: ts.getFullYear(), month: ts.getMonth(), hour: 12,
        weekday: (ts.getDay() + 6) % 7, artistName, trackName: 'Shared', albumName: 'Album',
        durationMin, skipped: false, ...extra
    };
}

test('evolution disambiguates songs and albums by artist and fills silent periods with no rank', () => {
    const data = [
        entry('2024-12-29', 'B', 10),
        entry('2025-01-02', 'A', 2, { skipped: true }),
        entry('2025-01-03', 'A', 3),
        entry('2025-01-03', 'B', 10),
        entry('2025-03-03', 'B', 10),
        entry('2025-03-04', 'A', 100, { isPodcast: true })
    ];
    const original = [...data];
    for (const type of ['track', 'album', 'artist']) {
        const name = type === 'track' ? 'Shared' : type === 'album' ? 'Album' : 'A';
        const result = store.calculateDetailEvolution(name, type, 'A', data);
        assert.deepEqual(result.periods.map(row => row.period), ['2024-12', '2025-01', '2025-02', '2025-03']);
        const january = result.periods[1];
        assert.equal(january.plays, 2);
        assert.equal(january.minutes, 5);
        assert.equal(january.skipRate, '50.0');
        assert.equal(january.ranks.plays, 1);
        assert.equal(january.ranks.minutes, 2);
        assert.equal(january.ranks.points, 2);
        assert.equal(january.points, 18);
        assert.equal(january.shares.plays, 2 / 3 * 100);
        assert.equal(result.overall.plays, 2);
        assert.equal(result.overall.activeDays, 2);
        assert.equal(result.overall.ranks.plays, 2);
        for (const index of [0, 2, 3]) {
            assert.equal(result.periods[index].plays, 0);
            assert.equal(result.periods[index].minutes, 0);
            assert.equal(result.periods[index].points, 0);
            assert.deepEqual(result.periods[index].ranks, { plays: null, minutes: null, points: null });
        }
    }
    assert.deepEqual(data, original);
});

test('year, month and Monday-based week boundaries stay in local calendar time', () => {
    const data = [entry('2024-12-29'), entry('2024-12-30'), entry('2025-01-01'), entry('2025-01-06')];
    const year = store.calculateDetailEvolution('A', 'artist', '', data, 'year');
    assert.deepEqual(year.periods.map(row => [row.period, row.plays]), [['2024', 2], ['2025', 2]]);
    const month = store.calculateDetailEvolution('A', 'artist', '', data);
    assert.deepEqual(month.periods.map(row => [row.period, row.plays]), [['2024-12', 2], ['2025-01', 2]]);
    const week = store.calculateDetailEvolution('A', 'artist', '', data, 'week');
    assert.deepEqual(week.periods.map(row => [row.period, row.plays]), [['2024-12-23', 1], ['2024-12-30', 2], ['2025-01-06', 1]]);
});

test('period metrics reuse Top lists scoring including partial weeks and configured weighting', t => {
    t.after(() => store.setF1Weight(50));
    const data = [
        entry('2025-01-31', 'A', 1), entry('2025-01-31', 'A', 1),
        entry('2025-02-01', 'B', 10), entry('2025-02-02', 'A', 1),
        entry('2025-02-10', 'B', 10)
    ];
    for (const weight of [0, 50, 100]) {
        store.setF1Weight(weight);
        for (const period of ['year', 'month', 'week']) {
            const evolution = store.calculateDetailEvolution('A', 'artist', '', data, period);
            for (const row of evolution.periods) {
                const bucket = data.filter(item => {
                    if (period === 'year') return String(item.year) === row.period;
                    if (period === 'month') return item.date.slice(0, 7) === row.period;
                    const monday = new Date(`${row.period}T00:00:00`);
                    const end = new Date(monday);
                    end.setDate(end.getDate() + 7);
                    return item.ts >= monday && item.ts < end;
                });
                for (const metric of ['plays', 'minutes', 'points']) {
                    const top = store.calculateTopItems(bucket, 'artistName', metric, Infinity);
                    const target = top.find(item => item.name === 'A');
                    assert.equal(row[metric], target?.[metric] || 0);
                    assert.equal(row.ranks[metric], target ? top.filter(item => item[metric] > target[metric]).length + 1 : null);
                }
            }
        }
    }
    store.setF1Weight(0);
    const byPlays = store.calculateDetailEvolution('A', 'artist', '', data, 'week');
    store.setF1Weight(100);
    const byMinutes = store.calculateDetailEvolution('A', 'artist', '', data, 'week');
    assert.equal(byPlays.periods[0].points, 25);
    assert.equal(byMinutes.periods[0].points, 18);
});

test('ties share competition ranks, and active zero-point periods are not missing ranks', () => {
    const data = [
        entry('2025-01-01', 'A', 1.1),
        entry('2025-01-01', 'B', 1.2),
        entry('2025-01-01', 'C', 5)
    ];
    const tied = store.calculateDetailEvolution('A', 'artist', '', data).periods[0];
    assert.equal(tied.ranks.plays, 1);
    assert.equal(tied.ranks.minutes, 2);
    const crowded = Array.from({ length: 11 }, (_, i) => entry('2025-01-01', `Artist ${i}`, i + 1));
    const last = store.calculateDetailEvolution('Artist 0', 'artist', '', crowded).periods[0];
    assert.equal(last.points, 0);
    assert.equal(last.ranks.points, 11);
    assert.equal(last.ranks.minutes, 11);
});

test('empty and podcast-only histories have no music evolution; invalid options fail explicitly', () => {
    for (const data of [[], [entry('2025-01-01', 'A', 10, { isPodcast: true })]]) {
        const result = store.calculateDetailEvolution('A', 'artist', '', data);
        assert.deepEqual(result.periods, []);
        assert.equal(result.overall.ranks.plays, null);
        assert.equal(result.overall.activeDays, 0);
    }
    assert.throws(() => store.calculateDetailEvolution('A', 'podcast', '', []), /Unsupported detail type/);
    assert.throws(() => store.calculateDetailEvolution('A', 'artist', '', [], 'day'), /Unsupported detail period/);
});

test('header positions compare full music rankings and use the latest imported year with competition ties', () => {
    const data = [
        ...Array.from({ length: 4 }, () => entry('2024-12-01', 'B')),
        entry('2024-12-02', 'D'),
        entry('2025-01-01', 'A'), entry('2025-01-02', 'A'),
        entry('2025-01-01', 'C'), entry('2025-01-02', 'C'),
        entry('2025-01-03', 'B')
    ];
    for (const type of ['track', 'artist', 'album']) {
        const name = type === 'track' ? 'Shared' : type === 'album' ? 'Album' : 'A';
        for (const period of ['month', 'year', 'week']) {
            const result = store.calculateDetailEvolution(name, type, 'A', data, period);
            assert.equal(result.overall.ranks.plays, 2);
            assert.equal(result.latestYear.year, '2025');
            assert.equal(result.latestYear.ranks.plays, 1);
        }
        const oldName = type === 'artist' ? 'D' : name;
        const old = store.calculateDetailEvolution(oldName, type, 'D', data);
        assert.equal(old.latestYear.ranks.plays, null);
        const newerPodcast = store.calculateDetailEvolution(name, type, 'A', [
            ...data, entry('2026-01-01', 'A', 100, { isPodcast: true })
        ]);
        assert.equal(newerPodcast.latestYear.year, '2026');
        assert.equal(newerPodcast.latestYear.ranks.plays, null);
    }
});

const source = readFileSync(new URL('../js/detail.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace(/^export /gm, '')
    .replaceAll('import.meta.url', JSON.stringify(new URL('../js/detail.js', import.meta.url).href));

function panel(data, type = 'album') {
    const elements = new Map();
    const charts = new Map();
    const calculations = [];
    for (const [id, value] of [['detail-metric', 'plays'], ['detail-period', 'month'], ['detail-year', 'all']]) {
        elements.set(id, { value, listeners: {}, addEventListener(event, callback) { this.listeners[event] = callback; } });
    }
    const get = id => {
        if (!elements.has(id)) elements.set(id, { setAttribute() {} });
        return elements.get(id);
    };
    const context = {
        esc, escAttr, formatDate,
        store: { ...store, calculateDetailEvolution(...args) { calculations.push(args[4]); return store.calculateDetailEvolution(...args); } },
        document: { getElementById: get },
        Chart: class {
            constructor(canvas, config) { this.config = config; charts.set(canvas, this); }
            destroy() { this.destroyed = true; }
        }
    };
    vm.runInNewContext(source, context);
    context.setupDetailEvolution({ name: type === 'artist' ? 'A' : type === 'track' ? 'Shared' : 'Album', type, subtitle: 'A' }, data);
    return {
        get, calculations, chart: id => charts.get(get(id)),
        change(id, value) { const element = get(id); element.value = value; element.listeners.change(); },
        html: stats => context.buildDetailHTML(stats)
    };
}

test('panel controls update volume, rank, records and table for every metric and period without rescanning for metric changes', () => {
    const data = [
        entry('2024-12-02', 'A', 1), entry('2024-12-03', 'A', 1),
        entry('2025-01-02', 'A', 10), entry('2025-01-03', 'B', 3), entry('2025-03-01', 'B', 3)
    ];
    for (const type of ['track', 'artist', 'album']) {
        const app = panel(data, type);
        const header = app.get('detail-ranking-tags').innerHTML;
        assert.match(header, /All time · #1/);
        assert.match(header, /2025 · #2/);
        assert.match(header, /By plays/);
        const original = app.chart('detail-volume-chart');
        for (const metric of ['minutes', 'points', 'plays']) {
            app.change('detail-metric', metric);
            assert.equal(app.chart('detail-volume-chart').config.data.datasets[0].label.toLowerCase(), metric);
            assert.match(app.get('detail-evolution-summary').innerHTML, /All-time rank/);
            assert.match(app.get('detail-period-caption').textContent.toLowerCase(), new RegExp(metric));
            assert.equal(app.get('detail-ranking-tags').innerHTML, header);
        }
        assert.equal(original.destroyed, true);
        assert.deepEqual(app.calculations, ['month']);
        const rankChart = app.chart('detail-rank-chart').config;
        assert.equal(rankChart.options.scales.y.reverse, true);
        assert.equal(rankChart.data.datasets[0].spanGaps, false);
        assert.deepEqual(Array.from(rankChart.data.datasets[0].data), [1, 1, null, null]);
        app.change('detail-year', '2025');
        assert.equal(app.get('detail-ranking-tags').innerHTML, header);
        assert.deepEqual(Array.from(app.chart('detail-volume-chart').config.data.labels), ['01/2025', '02/2025', '03/2025']);
        assert.match(app.get('detail-period-rows').innerHTML, /<td[^>]*>=<\/td>/);
        assert.ok(app.get('detail-period-rows').innerHTML.indexOf('03/2025') < app.get('detail-period-rows').innerHTML.indexOf('01/2025'));
        app.change('detail-period', 'week');
        assert.match(app.get('detail-evolution-note').textContent, /Monday/);
        app.change('detail-period', 'year');
        assert.equal(app.chart('detail-volume-chart').config.data.labels.length, 1);
        assert.deepEqual(app.calculations, ['month', 'week', 'year']);
        app.change('detail-period', 'month');
        assert.equal(app.calculations.length, 3);
    }
});

test('panel keeps existing detail content and groups habits and forecasting after evolution', () => {
    const data = [entry('2025-01-01')];
    const app = panel(data);
    for (const stats of [
        store.calculateTrackDetail('Shared', 'A', data),
        store.calculateArtistDetail('A', data),
        store.calculateAlbumDetail('Album', 'A', data)
    ]) {
        const html = app.html(stats);
        assert.match(html, /id="detail-ranking-tags"/);
        assert.ok(html.indexOf('detail-ranking-tags') < html.indexOf('Listening evolution'));
        assert.match(html, /Listening evolution/);
        assert.match(html, /Listening habits/);
        assert.match(html, /First played/);
        assert.match(html, stats.type === 'track' ? /Last 20 Plays/ : stats.type === 'artist' ? /Top Tracks/ : /Track Breakdown/);
        assert.ok(html.indexOf('Listening evolution') < html.indexOf('Listening habits'));
        if (stats.type !== 'album') assert.ok(html.indexOf('Forecast') > html.indexOf('Listening habits'));
    }
    const podcast = app.html(store.calculatePodcastDetail('Show', [entry('2025-01-01', 'A', 20, { isPodcast: true, episodeShowName: 'Show' })]));
    assert.doesNotMatch(podcast, /detail-metric/);
    assert.doesNotMatch(podcast, /detail-ranking-tags/);
    assert.match(podcast, /detail-timeline-chart/);
    assert.match(podcast, /Top Episodes/);
});

test('header annual badge explicitly marks an entity absent from the latest imported year as unranked', () => {
    const app = panel([entry('2024-01-01', 'A'), entry('2025-01-01', 'B')], 'artist');
    assert.match(app.get('detail-ranking-tags').innerHTML, /2025 · Unranked/);
    assert.doesNotMatch(app.get('detail-ranking-tags').innerHTML, /#0|#null/);
});

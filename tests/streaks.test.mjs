import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as store from '../js/store.js';
import { esc, formatDate } from '../js/utils.js';

function entry(date, name = 'A') {
    const ts = new Date(`${date}T12:00:00`);
    return { date, ts, year: ts.getFullYear(), month: ts.getMonth(), hour: 12, weekday: 0,
        artistName: name, trackName: name, albumName: name, durationMin: 2 };
}

test('current listening streak uses the last imported calendar day, never the system clock', () => {
    const data = ['2020-03-07', '2020-03-08', '2020-03-09'].map(date => entry(date));
    assert.equal(store.calculateListeningStreaks(data).current, 3);
    assert.equal(store.calculateListeningStreaks(data.slice().reverse()).current, 3);
    assert.equal(store.calculateListeningStreaks(data, '2020-03-10').current, 0);
    assert.equal(store.calculateListeningStreaks([]).current, 0);
    const comparison = store.calculateArtistComparison([...data, entry('2020-03-10', 'B')], 'A', 'B');
    assert.equal(comparison.summaryA.currentStreak, 0);
    assert.equal(comparison.summaryB.currentStreak, 1);
});

test('all entity streaks flag only records ending at the reference day and prefer ongoing ties', () => {
    const data = ['2020-01-01', '2020-01-02', '2020-01-10', '2020-01-11'].map(date => entry(date));
    for (const calculate of [store.calculateArtistDailyStreaks, store.calculateTrackDailyStreaks, store.calculateAlbumDailyStreaks]) {
        const [record] = calculate(data);
        assert.deepEqual([record.streak, record.from, record.to, record.isCurrent], [2, '2020-01-10', '2020-01-11', true]);
        assert.equal(calculate(data, 15, '2020-01-12')[0].isCurrent, false);
        const historical = calculate([entry('2020-01-03'), ...data])[0];
        assert.equal(historical.streak, 3);
        assert.equal(historical.isCurrent, false);
    }
});

test('absences include trailing calendar days, single-play items and ongoing ties without inventing leading gaps', () => {
    for (const calculate of [store.calculateArtistGapStreaks, store.calculateTrackGapStreaks, store.calculateAlbumGapStreaks]) {
        const data = [entry('2020-03-07'), entry('2020-03-10'), entry('2020-03-12', 'B')];
        const record = calculate(data).find(row => row.name === 'A');
        assert.deepEqual([record.gap, record.from, record.to, record.isCurrent], [2, '2020-03-11', '2020-03-12', true]);
        const single = calculate([entry('2020-03-07'), entry('2020-03-10', 'B')]);
        assert.equal(single.length, 1);
        assert.deepEqual([single[0].gap, single[0].from, single[0].to, single[0].isCurrent], [3, '2020-03-08', '2020-03-10', true]);
        const historical = calculate([entry('2020-03-01'), entry('2020-03-10'), entry('2020-03-12', 'B')])[0];
        assert.equal(historical.gap, 8);
        assert.equal(historical.isCurrent, false);
        assert.deepEqual(calculate([]), []);
    }
});

test('Streaks labels ongoing records and anchors filtered results to the full import date', () => {
    const source = readFileSync(new URL('../js/tabs/streaks.js', import.meta.url), 'utf8')
        .replace(/^import .*$/gm, '').replace(/^export /gm, '');
    const data = [entry('2020-01-01'), entry('2020-01-02')];
    const container = { innerHTML: '', querySelectorAll: () => [] };
    const context = { store, esc, formatDate, document: { getElementById: () => container },
        window: { spotifyData: { full: data, filtered: data } } };
    vm.runInNewContext(source, context);
    context.renderStreaksTab();
    assert.equal((container.innerHTML.match(/class="streak-current"/g) || []).length, 3);
    assert.match(container.innerHTML, /As of 02\/01\/2020/);
    context.window.spotifyData.full = [...data, entry('2020-01-05', 'B')];
    context.renderStreaksTab();
    assert.match(container.innerHTML, /sc-value">0<\/div><div class="sc-label">Current Streak/);
    assert.equal((container.innerHTML.match(/class="streak-current"/g) || []).length, 3);
    assert.match(container.innerHTML, /03\/01\/2020 → 05\/01\/2020/);
});

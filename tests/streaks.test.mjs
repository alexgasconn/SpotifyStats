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

test('ongoing mode shows the current run even when an older record was longer and limits after filtering', () => {
    const data = [
        ...['2024-01-01', '2024-01-02', '2024-01-03', '2024-02-01', '2024-02-02'].map(date => entry(date)),
        entry('2024-02-02', 'B'), entry('2024-02-01', 'C')
    ];
    for (const calculate of [store.calculateArtistDailyStreaks, store.calculateTrackDailyStreaks, store.calculateAlbumDailyStreaks]) {
        const rows = calculate(data, 2, '2024-02-02', { currentOnly: true });
        assert.deepEqual(rows.map(row => [row.name, row.streak, row.from, row.to]), [
            ['A', 2, '2024-02-01', '2024-02-02'], ['B', 1, '2024-02-02', '2024-02-02']
        ]);
        assert.equal(calculate(data, 15, '2024-02-03', { currentOnly: true }).length, 0);
    }
    const gaps = store.calculateArtistGapStreaks(data, 1, '2024-02-02', { currentOnly: true });
    assert.deepEqual(gaps.map(row => [row.name, row.gap, row.isCurrent]), [['C', 1, true]]);
    const pastRecord = [entry('2024-01-01'), entry('2024-01-20'), entry('2024-01-22', 'B')];
    assert.equal(store.calculateArtistGapStreaks(pastRecord, 15, '2024-01-22', { currentOnly: true }).find(row => row.name === 'A').gap, 2);
});

test('weekly streaks use distinct Monday-based weeks and the latest imported week', () => {
    const data = [
        entry('2023-12-31'), entry('2024-01-01'), entry('2024-01-07'),
        entry('2024-01-08'), entry('2024-01-22'), entry('2024-01-28', 'B')
    ];
    const all = store.calculateListeningStreaks(data, '2024-01-28', 'week');
    assert.deepEqual([all.longest, all.longestStart, all.longestEnd, all.current], [3, '2023-12-31', '2024-01-08', 1]);
    for (const calculate of [store.calculateArtistDailyStreaks, store.calculateTrackDailyStreaks, store.calculateAlbumDailyStreaks]) {
        const historical = calculate(data, 15, '2024-01-28', { period: 'week' }).find(row => row.name === 'A');
        assert.deepEqual([historical.streak, historical.from, historical.to, historical.isCurrent], [3, '2023-12-31', '2024-01-08', false]);
        const current = calculate(data, 15, '2024-01-28', { period: 'week', currentOnly: true }).find(row => row.name === 'A');
        assert.deepEqual([current.streak, current.from, current.to, current.isCurrent], [1, '2024-01-22', '2024-01-22', true]);
        assert.equal(calculate(data, 15, '2024-01-29', { period: 'week', currentOnly: true }).length, 0);
    }
    const dst = [entry('2024-03-31'), entry('2024-04-01'), entry('2024-04-08')];
    assert.equal(store.calculateListeningStreaks(dst, '2024-04-08', 'week').current, 3);
    assert.equal(store.calculateArtistDailyStreaks(dst, 15, '2024-04-08', { period: 'week' })[0].streak, 3);
});

test('item limit is applied to matching streaks beyond the previous 300-item cap', () => {
    const data = [];
    for (let i = 0; i < 305; i++) {
        data.push(entry('2024-01-01', `Artist ${i}`), entry('2024-01-02', `Artist ${i}`));
    }
    assert.equal(store.calculateArtistDailyStreaks(data, 350).length, 305);
    assert.equal(store.calculateArtistDailyStreaks(data, 20, '2024-01-02', { currentOnly: true }).length, 20);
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

test('Streaks controls retain the selected period, ongoing filter and item limit across rerenders', () => {
    const source = readFileSync(new URL('../js/tabs/streaks.js', import.meta.url), 'utf8')
        .replace(/^import .*$/gm, '').replace(/^export /gm, '');
    const data = [
        entry('2024-01-01', 'A'), entry('2024-01-02', 'A'), entry('2024-01-08', 'A'),
        entry('2024-01-08', 'B')
    ];
    const controls = new Map();
    const container = {
        innerHTML: '',
        querySelectorAll: () => [],
        querySelector(selector) {
            const control = { addEventListener(type, fn) { this[type] = fn; } };
            controls.set(selector, control);
            return control;
        }
    };
    const context = { store, esc, formatDate, document: { getElementById: () => container },
        window: { spotifyData: { full: data, filtered: data } } };
    vm.runInNewContext(source, context);
    context.renderStreaksTab();
    assert.match(container.innerHTML, /value="day" selected/);
    assert.match(container.innerHTML, /id="streak-limit"[^>]*value="15"/);
    controls.get('#streak-period').change({ target: { value: 'week' } });
    assert.match(container.innerHTML, /value="week" selected/);
    assert.match(container.innerHTML, /Artist Streaks \(active weeks\)/);
    controls.get('#streak-ongoing').click();
    assert.match(container.innerHTML, /aria-pressed="true"/);
    assert.match(container.innerHTML, /Ongoing absences/);
    controls.get('#streak-limit').change({ target: { value: '1', setCustomValidity() {} } });
    assert.match(container.innerHTML, /id="streak-limit"[^>]*value="1"/);
    const artistList = container.innerHTML.split('Artist Streaks (active weeks)')[1].split('</div>\n            <div class="streak-list-card">')[0];
    assert.equal((artistList.match(/class="streak-row"/g) || []).length, 1);
    context.renderStreaksTab();
    assert.match(container.innerHTML, /value="week" selected/);
    assert.match(container.innerHTML, /aria-pressed="true"/);
    assert.match(container.innerHTML, /id="streak-limit"[^>]*value="1"/);
    let error = '';
    controls.get('#streak-limit').change({ target: { value: '0', setCustomValidity(message) { error = message; }, reportValidity() {} } });
    assert.match(error, /positive whole number/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { esc, escAttr, formatDate } from '../js/utils.js';
import { getArtistNames } from '../js/store.js';

const source = readFileSync(new URL('../js/tabs/game.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace('export function setupGame()', 'function setupGame()');

function game(data, topItems = []) {
    const container = { innerHTML: '', querySelectorAll: () => [] };
    const context = {
        window: { spotifyData: { full: data } },
        document: { getElementById: id => id === 'game-container' ? container : null },
        store: { calculateTopItems: () => topItems, getArtistNames }, esc, escAttr, formatDate,
        setTimeout() {}
    };
    vm.runInNewContext(source, context);
    return { context, container, run: expression => vm.runInNewContext(expression, context) };
}

test('game modes can be selected with the keyboard', () => {
    const app = game([]);
    const card = {
        dataset: { game: 'daily' }, handlers: {}, clicks: 0,
        addEventListener(type, handler) { this.handlers[type] = handler; },
        click() { this.clicks++; }
    };
    app.container.querySelectorAll = () => [card];
    app.context.setupGame();
    let prevented = false;
    card.handlers.keydown({ key: 'Enter', preventDefault() { prevented = true; } });
    assert.equal(card.clicks, 1);
    assert.equal(prevented, true);
    card.handlers.keydown({ key: ' ', preventDefault() {} });
    assert.equal(card.clicks, 2);
    assert.match(app.container.innerHTML, /role="button" tabindex="0" data-game="daily"/);
});

test('chain questions use the most frequent next track, artist identities and actual alternatives', () => {
    const rows = [];
    let time = 0;
    function pair(name, artist) {
        rows.push({ trackName: 'Start', artistName: 'Origin', ts: new Date(time) });
        rows.push({ trackName: name, artistName: artist, ts: new Date(time + 60000) });
        time += 3600000;
    }
    pair('Same', 'A'); pair('Same', 'A'); pair('Same', 'A');
    pair('Same', 'B'); pair('Same', 'B');
    pair('Other', 'C'); pair('Fourth', 'D'); pair('Fifth', 'E');
    const app = game(rows);
    const question = app.context.buildChainQuestions(rows).questions.find(q => q.from.name === 'Start');
    assert.equal(question.answer.name, 'Same');
    assert.equal(question.answer.artist, 'A');
    assert.equal(question.count, 3);
    assert.equal(question.alternatives[0].artist, 'B');
    app.run("gameType = 'chain-game'; startGame(); rounds = totalRounds; chainQuestions = buildChainQuestions(window.spotifyData.full).questions; renderChainGame()");
    assert.match(app.container.innerHTML, /Same <span>— A<\/span>/);
    assert.match(app.container.innerHTML, /Same <span>— B<\/span>/);
});

test('chain ties and insufficient data end without inventing a round', () => {
    const rows = [];
    for (let i = 0; i < 4; i++) {
        rows.push({ trackName: 'Start', artistName: 'A', ts: new Date(i * 3600000) });
        rows.push({ trackName: i < 2 ? 'B' : 'C', artistName: 'A', ts: new Date(i * 3600000 + 1000) });
    }
    rows.push({ trackName: 'D', artistName: 'A', ts: new Date(20000000) }, { trackName: 'E', artistName: 'A', ts: new Date(24000000) });
    const app = game(rows);
    assert.equal(app.context.buildChainQuestions(rows).questions.some(q => q.from.name === 'Start'), false);
    app.run("gameType = 'chain-game'; startGame()");
    assert.match(app.container.innerHTML, /No more unambiguous/);
    assert.match(app.container.innerHTML, /0\/0/);
    assert.match(app.container.innerHTML, /No rounds played/);
});

test('year questions distinguish songs by artist and exclude tied years', () => {
    const rows = [
        { trackName: 'Song', artistName: 'A', year: 2020 },
        { trackName: 'Song', artistName: 'A', year: 2020 },
        { trackName: 'Song', artistName: 'A', year: 2021 },
        ...Array.from({ length: 5 }, () => ({ trackName: 'Song', artistName: 'B', year: 2021 }))
    ];
    const app = game(rows, [{ name: 'Song', artistName: 'A' }]);
    app.run("gameType = 'guess-year'; gameMode = 'tracks'; startGame()");
    assert.equal(app.run('currentChallenge.correctYear'), '2020');
    rows.push({ trackName: 'Song', artistName: 'A', year: 2021 });
    app.run('startGame()');
    assert.match(app.container.innerHTML, /unique top year/);
    assert.match(app.container.innerHTML, /0\/0/);
});

test('comparison games avoid tied totals and tied discovery dates', () => {
    const items = [{ name: 'One', artistName: 'A', minutes: 4 }, { name: 'Two', artistName: 'B', minutes: 4 }];
    const rows = items.map(item => ({ trackName: item.name, artistName: item.artistName, ts: new Date(0), date: '2025-01-01' }));
    const app = game(rows, items);
    app.run("gameType = 'higher-lower'; startGame()");
    assert.match(app.container.innerHTML, /distinct listening totals/);
    app.run("gameType = 'timeline'; startGame()");
    assert.match(app.container.innerHTML, /distinct first-listen dates/);
});

test('comparison difficulty progresses from large gaps to small gaps, without ties', () => {
    const app = game([]);
    app.run('totalRounds = 9');
    const samples = [];
    for (const round of [1, 5, 9]) {
        app.run(`rounds = ${round}`);
        const gaps = Array.from({ length: 30 }, () => app.run(
            '(() => { const pair = pickComparisonPair([1, 3, 7, 20], x => x, (a, b) => Math.abs(a - b) / Math.max(a, b)); return Math.abs(pair[0] - pair[1]) / Math.max(...pair); })()'
        ));
        samples.push(gaps);
    }
    assert.ok(Math.min(...samples[0]) > Math.max(...samples[1]));
    assert.ok(Math.min(...samples[1]) > Math.max(...samples[2]));
    assert.ok(samples.flat().every(gap => gap > 0));
    app.run('rounds = 9');
    assert.equal(app.run('pickComparisonPair([2, 2], x => x, (a, b) => Math.abs(a - b))'), null);
    assert.deepEqual(Array.from(app.run('pickComparisonPair([1, 2], x => x, (a, b) => Math.abs(a - b))')), [1, 2]);
});

test('higher or lower and first-listen rounds use progressively closer comparisons', () => {
    const items = [1, 3, 7, 20].map((minutes, index) => ({
        name: `Song ${index}`, artistName: 'Artist', minutes
    }));
    const rows = items.map((item, index) => ({
        trackName: item.name, artistName: item.artistName,
        date: `2025-01-${String(item.minutes).padStart(2, '0')}`,
        ts: new Date(2025, 0, item.minutes)
    }));
    const app = game(rows, items);
    app.run("gameMode = 'tracks'; totalRounds = 9");
    const gaps = (round, render, gap) => {
        app.run(`rounds = ${round}`);
        return Array.from({ length: 20 }, () => {
            app.run(render);
            return app.run(gap);
        });
    };
    const minutesGap = 'Math.abs(currentChallenge.options[0].minutes - currentChallenge.options[1].minutes) / Math.max(...currentChallenge.options.map(item => item.minutes))';
    const datesGap = 'Math.abs(Date.parse(currentChallenge.dates[0]) - Date.parse(currentChallenge.dates[1]))';
    assert.ok(Math.min(...gaps(1, 'renderHigherLower()', minutesGap)) > Math.max(...gaps(9, 'renderHigherLower()', minutesGap)));
    assert.ok(Math.min(...gaps(1, 'renderTimeline()', datesGap)) > Math.max(...gaps(9, 'renderTimeline()', datesGap)));
});

test('guess artist uses actual credits, excludes ambiguous titles and escapes options', () => {
    const rows = [
        { trackName: 'Shared', artistName: 'One' },
        { trackName: 'shared', artistName: 'Two' },
        { trackName: '<Unique>', artistName: 'Artist & "One"' },
        { trackName: 'Second', artistName: 'Two' },
        { trackName: 'Podcast', artistName: 'Other', isPodcast: true },
    ];
    const app = game(rows);
    const bank = app.context.buildArtistQuestions(rows);
    const questions = bank.questions;
    assert.equal(questions.length, 2);
    const unique = questions.find(question => question.title === '<Unique>');
    assert.equal(unique.answer, 'Artist & "One"');
    assert.deepEqual(Array.from(bank.artists), ['One', 'Two', 'Artist & "One"']);
    app.run("gameType = 'guess-artist'; startGame(); artistQuestions = [buildArtistQuestions(window.spotifyData.full).questions.find(q => q.title === '<Unique>')]; renderGuessArtist()");
    assert.match(app.container.innerHTML, /&lt;Unique&gt;/);
    assert.match(app.container.innerHTML, /Artist &amp; &quot;One&quot;/);
    assert.equal(app.run('currentChallenge.correctAnswer'), 'Artist & "One"');
    app.run('renderGuessArtist()');
    assert.match(app.container.innerHTML, /No more tracks with an unambiguous artist/);
});

test('guess artist stops cleanly when there are not enough distinct artists', () => {
    const app = game([{ trackName: 'Song', artistName: 'Only Artist' }]);
    app.run("gameType = 'guess-artist'; startGame()");
    assert.match(app.container.innerHTML, /No more tracks with an unambiguous artist/);
    assert.match(app.container.innerHTML, /0\/0/);
});

test('guess artist scores a choice once and reveals the correct answer', () => {
    const app = game([
        { trackName: 'Track A', artistName: 'Artist A' },
        { trackName: 'Track B', artistName: 'Artist B' }
    ]);
    app.run("gameType = 'guess-artist'; startGame()");
    const answer = app.run('currentChallenge.correctAnswer');
    const makeButton = name => ({
        dataset: { answer: name },
        classList: { values: [], add(value) { this.values.push(value); } },
        removeEventListener() { this.removed = true; }
    });
    const correct = makeButton(answer);
    const wrong = makeButton(answer === 'Artist A' ? 'Artist B' : 'Artist A');
    app.container.querySelectorAll = () => [correct, wrong];
    app.container.querySelector = selector => selector === '.game-play-screen' ? { appendChild() {} } : null;
    app.context.document.createElement = () => ({});
    app.context.handleArtistChoice({ currentTarget: wrong });
    assert.equal(app.run('score'), 0);
    assert.ok(correct.classList.values.includes('correct'));
    assert.ok(wrong.classList.values.includes('incorrect'));
    assert.ok(correct.removed && wrong.removed);
});

function play(date, trackName, artistName, durationMin = 2, extra = {}) {
    const ts = new Date(`${date}T12:00:00`);
    return { ts, date, year: ts.getFullYear(), trackName, artistName, durationMin, ...extra };
}

test('detective clues use real history, handle collaborations and tied peak years', () => {
    const rows = [
        play('2019-01-01', 'First', 'A, B', 2, { artistNames: ['A', 'B'] }),
        play('2020-01-01', 'Second', 'A, B', 2, { artistNames: ['A', 'B'] }),
        play('2020-02-01', 'Solo', 'A'),
        play('2021-01-01', 'Other', 'C'),
        play('2022-01-01', 'Other', 'C')
    ];
    const app = game(rows);
    const artists = app.context.buildDetectiveArtists(rows, new Date('2024-02-20T12:00:00'));
    const a = artists.find(artist => artist.name === 'A');
    const c = artists.find(artist => artist.name === 'C');
    assert.equal(a.firstYear, 2019);
    assert.equal(a.plays, 3);
    assert.equal(a.trackCount, 3);
    assert.equal(a.rank, 1);
    assert.equal(a.lastYear, 2020);
    assert.equal(a.minutes, 6);
    assert.equal(a.years.size, 2);
    assert.equal(a.peakCount, 2);
    assert.deepEqual(Array.from(c.peakYears), [2021, 2022]);
    app.run('rounds = 1; totalRounds = 10');
    const early = Array.from(app.context.detectiveClues(a));
    assert.equal(early.length, 14);
    assert.ok(early.includes('#1 all-time artist by plays'));
    assert.ok(early.includes('No recorded plays this month'));
    assert.ok(early.includes('Last listened in 2020'));
    assert.ok(early.includes('Listened in 2 distinct years'));
    assert.ok(early.includes('3 total plays'));
    assert.ok(early.includes('6 minutes listened'));
    assert.ok(early.includes('0.0% skip rate'));
    assert.ok(early.includes('2.00 average minutes per play'));
    assert.ok(early.includes('2 plays in each peak year'));
    app.run('rounds = 10');
    assert.equal(app.context.detectiveClues(a).length, 12);
    assert.ok(!app.context.detectiveClues(a).includes('2 plays in each peak year'));
    assert.match(app.context.detectiveClues(c).join(' '), /2021 \/ 2022 \(tied\)/);
    app.run("gameType = 'detective'; startGame()");
    assert.match(app.container.innerHTML, /Which artist matches these listening clues/);
    assert.match(app.container.innerHTML, /data-answer=/);
});

test('detective uses exact ranks, local month-to-date plays and unrounded averages', () => {
    const rows = [
        play('2024-02-02', 'Collaboration', 'A, B', 1.04, { artistNames: ['A', 'B'], skipped: true }),
        play('2024-02-08', 'Solo', 'A', 2.02),
        play('2024-02-01', 'Other', 'C'),
        play('2024-02-19', 'Other', 'C'),
        play('2023-02-10', 'Other', 'C'),
        play('2024-01-31', 'Old', 'D'),
        play('2024-02-21', 'Future', 'E')
    ];
    const app = game(rows);
    const artists = app.context.buildDetectiveArtists(rows, new Date('2024-02-20T12:00:00'));
    const a = artists.find(artist => artist.name === 'A');
    const b = artists.find(artist => artist.name === 'B');
    const c = artists.find(artist => artist.name === 'C');
    const d = artists.find(artist => artist.name === 'D');
    const e = artists.find(artist => artist.name === 'E');
    assert.equal(a.rank, 2);
    assert.equal(a.monthPlays, 2);
    assert.equal(a.monthRank, 1);
    assert.equal(c.monthRank, 1);
    assert.equal(b.monthRank, 3);
    assert.equal(d.monthRank, null);
    assert.equal(e.monthRank, null);
    const clues = Array.from(app.context.detectiveClues(a));
    assert.ok(clues.includes('#2 all-time artist by plays'));
    assert.ok(clues.includes('#1 this month by plays (2 plays)'));
    assert.ok(clues.includes('50.0% skip rate'));
    assert.ok(clues.includes('1.53 average minutes per play'));

    const many = Array.from({ length: 51 }, (_, index) => {
        const row = play('2024-02-01', 'Song', `Artist ${index}`);
        return index < 50 ? [row, row] : [row];
    }).flat();
    const last = app.context.buildDetectiveArtists(many, new Date('2024-02-20T12:00:00'))
        .find(artist => artist.name === 'Artist 50');
    assert.equal(last.rank, 51);
    assert.ok(!app.context.detectiveClues(last).some(clue => clue.includes('#51')));
});

test('detective uses annual minute ranks, listening days and observed album counts', () => {
    const rows = [
        play('2024-01-01', 'One', 'A', 2, { albumName: 'Album' }),
        play('2024-01-02', 'Two', 'A', 1, { albumName: 'Album' }),
        play('2024-01-01', 'Other', 'B', 3),
        play('2024-01-01', 'Third', 'C', 1),
        play('2023-01-01', 'Third', 'C', 10)
    ];
    const app = game(rows);
    const artists = app.context.buildDetectiveArtists(rows);
    const a = artists.find(artist => artist.name === 'A');
    const b = artists.find(artist => artist.name === 'B');
    const c = artists.find(artist => artist.name === 'C');
    assert.equal(a.minuteRanks.get(2024), 1);
    assert.equal(b.minuteRanks.get(2024), 1);
    assert.equal(c.minuteRanks.get(2024), 3);
    const clues = Array.from(app.context.detectiveClues(a));
    assert.ok(clues.includes('#1 in 2024 by listening minutes'));
    assert.ok(clues.includes('Listened on 2 distinct days'));
    assert.ok(clues.includes('1 distinct album with recorded names'));
    assert.ok(!app.context.detectiveClues(b).some(clue => clue.includes('album')));
});

test('detective transition clues use repeated immediate different-artist plays within sessions', () => {
    const row = (minute, artist, extra = {}) => play('2024-01-01', `Song ${minute}`, artist, 2, {
        ts: new Date(2024, 0, 1, 12, minute), ...extra
    });
    const rows = [
        row(0, 'B'), row(1, 'A'),
        row(2, 'B'), row(3, 'A'),
        row(4, 'C'), row(5, 'A'),
        row(6, 'C'), row(7, 'A'),
        row(8, 'B'), row(9, 'Podcast', { isPodcast: true }), row(10, 'A'),
        row(11, 'A, B', { artistNames: ['A', 'B'] }), row(12, 'A'),
        row(50, 'B'), row(90, 'A')
    ].reverse();
    const app = game(rows);
    const a = app.context.buildDetectiveArtists(rows).find(artist => artist.name === 'A');
    assert.equal(a.predecessors.get('B'), 2);
    assert.equal(a.predecessors.get('C'), 2);
    assert.ok(app.context.detectiveClues(a).includes('Among the most frequent preceding different artists: B / C (2 immediate transitions each, within 30 minutes)'));
});

test('detective choices are limited to the top 50 most played artists', () => {
    const rows = Array.from({ length: 52 }, (_, index) =>
        Array.from({ length: 52 - index }, () => play('2024-01-01', 'Song', `Artist ${index}`))
    ).flat();
    const app = game(rows);
    app.run("gameType = 'detective'; startGame()");
    assert.equal(app.run('detectiveArtists.length'), 50);
    assert.equal(app.run("detectiveArtists.some(artist => artist.name === 'Artist 50')"), false);
    assert.ok(app.run('detectiveArtists.every(artist => artist.rank <= 50)'));
});

test('detective omits obscure annual rankings and unfamiliar preceding artists', () => {
    const rows = [
        ...Array.from({ length: 60 }, () => play('2023-01-01', 'Song', 'Popular')),
        ...Array.from({ length: 51 }, (_, index) =>
            Array.from({ length: 3 }, () => play('2024-01-01', 'Song', `Other ${index}`, 1))
        ).flat(),
        play('2024-01-01', 'Song', 'Popular', 0.1),
        ...[0, 60].flatMap(minute => [
            play('2024-02-01', 'Song', 'Rare', 0.1, { ts: new Date(2024, 1, 1, 12, minute) }),
            play('2024-02-01', 'Song', 'Popular', 0.1, { ts: new Date(2024, 1, 1, 12, minute + 1) })
        ])
    ];
    const app = game(rows);
    const artist = app.context.buildDetectiveArtists(rows).find(item => item.name === 'Popular');
    assert.equal(artist.minuteRanks.get(2024), 52);
    assert.equal(artist.predecessors.get('Rare'), 2);
    const clues = Array.from(app.context.detectiveClues(artist));
    assert.ok(!clues.some(clue => clue.includes('#52')));
    assert.ok(!clues.some(clue => clue.includes('Rare')));
});

test('detective excludes alternatives that match every displayed clue', () => {
    const rows = [
        play('2020-01-01', 'One', 'A'),
        play('2020-01-01', 'Two', 'B')
    ];
    const app = game(rows);
    app.run("gameType = 'detective'; startGame()");
    assert.match(app.container.innerHTML, /No more distinguishable artist clues/);
    assert.match(app.container.innerHTML, /0\/0/);
});

test('track stats distinguish artists and preserve tied peak years for puzzle clues', () => {
    const rows = [
        play('2020-01-01', 'Shared', 'A', 1.4, { skipped: true, albumName: 'Original' }),
        play('2021-01-01', 'Shared', 'A', 1.4, { albumName: 'Deluxe' }),
        play('2022-01-01', 'Shared', 'B', 5),
        play('2023-01-01', 'Ignored', 'A', 1, { isPodcast: true })
    ];
    const tracks = game(rows).context.buildTrackStats(rows);
    assert.equal(tracks.length, 2);
    const a = tracks.find(track => track.artist === 'A');
    assert.equal(a.plays, 2);
    assert.equal(a.minutes, 3);
    assert.equal(a.skipRate, 50);
    assert.equal(a.avgMinPerPlay, 1.4);
    assert.equal(tracks.find(track => track.artist === 'B').skipRate, 0);
    assert.equal(a.firstYear, 2020);
    assert.deepEqual(Array.from(a.albums), ['Deluxe', 'Original']);
    assert.deepEqual(Array.from(tracks.find(track => track.artist === 'B').albums), []);
    assert.deepEqual(Array.from(a.peakYears), [2020, 2021]);
});

test('daily skip rate and average compare the same rounded values shown to players', () => {
    const rows = [
        ...[true, false, false].map(skipped => play('2020-01-01', 'A', 'Artist', 1.004, { skipped })),
        ...[true, false, false].map(skipped => play('2020-01-01', 'B', 'Artist', 1.003, { skipped })),
        play('2020-01-01', 'C', 'Artist', 0, { skipped: false })
    ];
    const app = game(rows);
    const tracks = app.context.buildTrackStats(rows);
    const a = tracks.find(track => track.name === 'A');
    const b = tracks.find(track => track.name === 'B');
    const c = tracks.find(track => track.name === 'C');
    assert.equal(a.skipRate, 33.3);
    assert.equal(a.avgMinPerPlay, 1);
    assert.equal(app.context.compareDailyGuess(a, b).avgMinPerPlay, 'match');
    assert.equal(app.context.compareDailyGuess(a, b).skipRate, 'match');
    assert.equal(c.skipRate, 0);
    assert.equal(c.avgMinPerPlay, 0);
    assert.equal(app.context.compareDailyGuess(c, a).skipRate, 'higher');
    assert.equal(app.context.compareDailyGuess(a, c).avgMinPerPlay, 'lower');
    assert.deepEqual(Array.from(app.context.getDailyCandidates(tracks, [a], b), track => track.name), ['B']);
});

test('song puzzles choose a new random target without an immediate repeat when possible', () => {
    const app = game([]);
    const tracks = Array.from({ length: 205 }, (_, index) => ({ key: String(index) }));
    app.run('Math.random = () => 0');
    assert.equal(app.context.choosePuzzleTrack(tracks, null).key, '0');
    assert.equal(app.context.choosePuzzleTrack(tracks, tracks[0]).key, '1');
    assert.equal(app.context.choosePuzzleTrack([tracks[0]], tracks[0]).key, '0');
    assert.equal(app.context.choosePuzzleTrack([], null), null);
    app.run('Math.random = () => 0.999');
    assert.equal(app.context.choosePuzzleTrack(tracks, null).key, '199');

    const session = game([play('2020-01-01', 'One', 'A'), play('2020-01-01', 'Two', 'B')]);
    session.run("gameType = 'daily'; Math.random = () => 0; renderDailyPuzzle = () => {}; startGame(); firstTarget = dailyTarget.key; dailyGuesses = [dailyTarget]; startGame()");
    assert.notEqual(session.run('dailyTarget.key'), session.run('firstTarget'));
    assert.equal(session.run('dailyGuesses.length'), 0);
});

test('song puzzle comparison clues show direction and ties', () => {
    const app = game([]);
    const target = { artist: 'A', albums: ['Original', 'Deluxe'], plays: 10, minutes: 20, skipRate: 30, avgMinPerPlay: 2, firstYear: 2020, peakYears: [2021, 2023] };
    const guess = { artist: 'B', albums: ['Original'], plays: 5, minutes: 30, skipRate: 40, avgMinPerPlay: 1.5, firstYear: 2020, peakYears: [2023] };
    const comparison = app.context.compareDailyGuess(guess, target);
    assert.equal(comparison.artist, 'different');
    assert.equal(comparison.album, 'different');
    assert.equal(app.context.compareDailyGuess({ ...guess, artist: 'A', albums: ['Deluxe'] }, target).album, 'match');
    assert.equal(app.context.compareDailyGuess({ ...guess, artist: 'A', albums: ['Other'] }, target).album, 'different');
    assert.equal(app.context.compareDailyGuess({ ...guess, albums: [] }, target).album, 'unknown');
    assert.equal(app.context.compareDailyGuess(guess, { ...target, albums: [] }).album, 'unknown');
    assert.equal(comparison.plays, 'higher');
    assert.equal(comparison.minutes, 'lower');
    assert.equal(comparison.skipRate, 'lower');
    assert.equal(comparison.avgMinPerPlay, 'higher');
    assert.equal(app.context.compareDailyGuess({ ...guess, skipRate: 30, avgMinPerPlay: 2 }, target).skipRate, 'match');
    assert.equal(app.context.compareDailyGuess({ ...guess, skipRate: 30, avgMinPerPlay: 2 }, target).avgMinPerPlay, 'match');
    assert.equal(comparison.firstYear, 'match');
    assert.equal(comparison.peakYears, 'match');
    assert.equal(app.context.compareDailyGuess({ ...guess, peakYears: [2020] }, target).peakYears, 'higher');
    assert.equal(app.context.compareDailyGuess({ ...guess, peakYears: [2022] }, target).peakYears, 'different');
});

test('song candidates match plays, minutes, artist and album clues across guesses', () => {
    const app = game([]);
    const target = { key: 'target', artist: 'A', albums: ['X', 'Deluxe'], plays: 10, minutes: 20, skipRate: 30, avgMinPerPlay: 2, firstYear: 2020, peakYears: [2021, 2023] };
    const guess = { key: 'guess', artist: 'B', albums: ['Y'], plays: 20, minutes: 10, skipRate: 40, avgMinPerPlay: 3, firstYear: 2018, peakYears: [2022] };
    const variants = [
        { key: 'artist', artist: 'B' },
        { key: 'plays', plays: 20 },
        { key: 'minutes', minutes: 10 },
        { key: 'skips', skipRate: 40 },
        { key: 'average', avgMinPerPlay: 3 },
        { key: 'first', firstYear: 2018 },
        { key: 'peak', peakYears: [2022] }
    ].map(variant => ({ ...target, ...variant }));
    const decoy = { ...target, key: 'decoy', albums: ['Y'] };
    const tracks = [target, decoy, ...variants, guess];
    assert.deepEqual(Array.from(app.context.getDailyCandidates(tracks, [guess], target), track => track.key), ['target', 'decoy', 'skips', 'average', 'first', 'peak']);

    const second = { ...target, key: 'second', albums: ['Y'] };
    assert.deepEqual(Array.from(app.context.getDailyCandidates(tracks, [guess, second], target), track => track.key), ['target', 'skips', 'average', 'first', 'peak']);
    const sharedAlbum = { ...target, key: 'shared-album', albums: ['Deluxe'] };
    const albumGuess = { ...target, key: 'album-guess', albums: ['Deluxe'] };
    assert.deepEqual(Array.from(app.context.getDailyCandidates([target, sharedAlbum, decoy], [albumGuess], target), track => track.key), ['target', 'shared-album']);
    const pool = Array.from({ length: 205 }, (_, i) => ({ ...target, key: String(i) }));
    assert.equal(app.context.getDailyCandidates(pool, [], target).length, 205);
});

test('unavailable album clues do not filter songs or peak-year clues', () => {
    const app = game([]);
    const target = { key: 'target', artist: 'A', albums: ['X'], plays: 10, minutes: 20, skipRate: 30, avgMinPerPlay: 2, firstYear: 2020, peakYears: [2021, 2023] };
    const guess = { ...target, key: 'guess', albums: [], peakYears: [2023] };
    const otherAlbum = { ...target, key: 'other', albums: ['Other'], peakYears: [2021, 2023] };
    const noAlbum = { ...target, key: 'no-album', albums: [], peakYears: [2023] };
    const wrongYear = { ...target, key: 'wrong-year', peakYears: [2024] };
    const candidates = app.context.getDailyCandidates([target, otherAlbum, noAlbum, wrongYear], [guess], target);
    assert.deepEqual(Array.from(candidates, track => track.key), ['target', 'other', 'no-album', 'wrong-year']);

    const unknownTarget = { ...target, albums: [] };
    const knownGuess = { ...guess, albums: ['X'] };
    const missingCandidates = app.context.getDailyCandidates([target, noAlbum], [knownGuess], unknownTarget);
    assert.deepEqual(Array.from(missingCandidates, track => track.key), ['target', 'no-album']);
});

test('song clues honor rounded minute directions and known album matches', () => {
    const app = game([]);
    const target = { key: 'target', artist: 'A', albums: ['X'], plays: 10, minutes: 20, skipRate: 0, avgMinPerPlay: 2, firstYear: 2020, peakYears: [2020] };
    const guess = { ...target, key: 'guess', plays: 5, minutes: 30 };
    const lowerMinutes = { ...target, key: 'lower', minutes: 19 };
    const equalMinutes = { ...target, key: 'equal', minutes: 30 };
    const missingAlbum = { ...target, key: 'missing', albums: [] };
    const wrongAlbum = { ...target, key: 'wrong', albums: ['Y'] };
    assert.deepEqual(Array.from(app.context.getDailyCandidates([target, lowerMinutes, equalMinutes, missingAlbum, wrongAlbum], [guess], target), item => item.key), ['target', 'lower']);
    const tiedMinutesGuess = { ...guess, minutes: 20 };
    assert.deepEqual(Array.from(app.context.getDailyCandidates([target, lowerMinutes], [tiedMinutesGuess], target), item => item.key), ['target']);
});

test('song puzzle suggestions filter clues and preserve search indices', () => {
    const app = game([]);
    const target = { key: 'target', name: 'Target', artist: 'Artist', albums: ['Album'], plays: 10, minutes: 20, skipRate: 30, avgMinPerPlay: 2, firstYear: 2020, peakYears: [2021] };
    const guess = { ...target, key: 'guess', name: 'Guess', plays: 20 };
    const numericalMismatch = { ...target, key: 'mismatch', name: 'Mismatch', plays: 30 };
    const differentArtist = { ...target, key: 'other', name: 'Other', artist: 'Other' };
    const suggestions = { innerHTML: '', querySelectorAll: () => [] };
    const count = { textContent: '' };
    app.container.querySelector = selector => selector === '.daily-candidate-count' ? count : suggestions;
    app.context.fixture = { target, guess, numericalMismatch, differentArtist };
    app.run("dailyTarget = fixture.target; dailyTracks = [fixture.guess, fixture.numericalMismatch, fixture.target, fixture.differentArtist]; dailyGuesses = [fixture.guess]; renderDailySuggestions('')");
    assert.equal(count.textContent, '1 song matches the plays, minutes, artist and album clues');
    assert.match(suggestions.innerHTML, /data-index="2">Target/);
    assert.doesNotMatch(suggestions.innerHTML, /Mismatch|Guess|Other/);
    app.run("renderDailySuggestions('missing')");
    assert.match(suggestions.innerHTML, /No songs match your search/);
    assert.equal(count.textContent, '1 song matches the plays, minutes, artist and album clues');
});

test('puzzle search finds songs outside the top 200, ignoring accents and word order', () => {
    const app = game([]);
    const items = Array.from({ length: 205 }, (_, i) => ({ key: String(i), name: `Song ${i}`, artist: 'Artist' }));
    items[204] = { key: '204', name: 'Canción Azul', artist: 'Beyoncé' };
    const candidates = app.context.getDailyCandidates(items, [], items[0]);
    assert.deepEqual(Array.from(app.context.searchPuzzleCandidates(candidates, 'beyonce cancion'), item => item.key), ['204']);
});

test('artist puzzle candidates satisfy all higher and lower plays clues', () => {
    const app = game([]);
    const items = [2, 5, 7, 10, 12].map(plays => ({ key: String(plays), plays }));
    assert.deepEqual(Array.from(app.context.getDailyCandidates(items, [items[0], items[4]], items[2], true), item => item.plays), [5, 7, 10]);
    const tie = { key: 'tie', plays: 5 };
    assert.deepEqual(Array.from(app.context.getDailyCandidates([...items, tie], [items[1]], tie, true), item => item.key), ['tie']);
});

test('artist puzzle counts observed albums and tracks for credited artists and renders comparisons', () => {
    const rows = [
        play('2019-01-01', 'One', 'A, B', 2, { artistNames: ['A', 'B'], albumName: 'First' }),
        play('2020-01-01', 'One', 'A, B', 2, { artistNames: ['A', 'B'], albumName: 'First' }),
        play('2021-01-01', 'Two', 'A', 2, { albumName: 'Second' }),
        play('2021-01-01', 'Three', 'C', 2, { albumName: 'null' })
    ];
    const app = game(rows);
    const artists = app.context.buildDetectiveArtists(rows);
    const a = artists.find(artist => artist.name === 'A');
    const b = artists.find(artist => artist.name === 'B');
    const c = artists.find(artist => artist.name === 'C');
    assert.equal(a.trackCount, 2);
    assert.equal(a.albumCount, 2);
    assert.equal(a.activeYears, 3);
    assert.equal(b.trackCount, 1);
    assert.equal(b.albumCount, 1);
    assert.equal(c.albumCount, null);
    const result = app.context.compareArtistPuzzleGuess(b, a);
    assert.equal(result.trackCount, 'higher');
    assert.equal(result.albumCount, 'higher');
    assert.equal(result.rank, 'lower');
    assert.equal(app.context.compareArtistPuzzleGuess(c, a).albumCount, 'unknown');
    app.run("gameType = 'daily-artist'; dailyTracks = buildDetectiveArtists(window.spotifyData.full); dailyTarget = dailyTracks.find(a => a.name === 'A'); dailyGuesses = [dailyTarget]; renderDailyPuzzle()");
    assert.match(app.container.innerHTML, /Artist Puzzle/);
    assert.match(app.container.innerHTML, /Unique songs/);
    assert.match(app.container.innerHTML, /Unique albums/);
    assert.match(app.container.innerHTML, /All-time rank/);
    assert.doesNotMatch(app.container.innerHTML, /Guess a song from your top 200/);
});

test('song puzzle shows success or reveals the answer after six guesses', () => {
    const app = game([]);
    app.run(`dailyTarget = { key: 'target', name: '<Target>', artist: 'Artist & Co', albums: ['Album <A>'], plays: 10, minutes: 20, skipRate: 12.5, avgMinPerPlay: 2, firstYear: 2020, peakYears: [2021] };
        dailyGuesses = [dailyTarget];
        renderDailyPuzzle();`);
    assert.match(app.container.innerHTML, /1\/6 guesses · Correct!/);
    assert.match(app.container.innerHTML, /&lt;Target&gt;/);
    assert.match(app.container.innerHTML, /Artist &amp; Co/);
    assert.match(app.container.innerHTML, /<th scope="col">Album<\/th>/);
    assert.match(app.container.innerHTML, /class="daily-match daily-category" aria-label="Album &lt;A&gt;: Match"><strong>Album &lt;A&gt;<\/strong><\/td>/);
    assert.match(app.container.innerHTML, /<th scope="col">Skip rate<\/th>/);
    assert.match(app.container.innerHTML, /<th scope="col">Avg min\/play<\/th>/);
    assert.match(app.container.innerHTML, /12\.5%<\/strong><small role="img" aria-label="Match">✓<\/small>/);
    assert.match(app.container.innerHTML, /2\.00<\/strong><small role="img" aria-label="Match">✓<\/small>/);
    assert.match(app.container.innerHTML, /id="daily-retry"/);
    assert.match(app.container.innerHTML, />New puzzle<\/button>/);
    assert.doesNotMatch(app.container.innerHTML, /Daily Song Puzzle|today's song/);
    app.run(`dailyGuesses = Array.from({ length: 6 }, (_, index) => ({
        key: String(index), name: 'Wrong', artist: 'Other', albums: ['Other Album'], plays: 1, minutes: 1, skipRate: 100, avgMinPerPlay: 3, firstYear: 2019, peakYears: [2020]
    })); renderDailyPuzzle();`);
    assert.match(app.container.innerHTML, /6\/6 guesses · Answer: &lt;Target&gt; — Artist &amp; Co/);
    assert.match(app.container.innerHTML, /class="daily-different daily-category" aria-label="Other: Different"><strong>Other<\/strong><\/td>/);
    assert.match(app.container.innerHTML, /class="daily-different daily-category" aria-label="Other Album: Different"><strong>Other Album<\/strong><\/td>/);
    assert.match(app.container.innerHTML, /aria-label="Target is lower ↓">↓<\/small>/);
    assert.doesNotMatch(app.container.innerHTML, />Target is lower/);
    assert.doesNotMatch(app.container.innerHTML, /id="daily-search"/);
});

test('timeline renders accessible placement slots between chronological song cards', () => {
    const rows = [
        play('2020-01-01', 'A & One', 'Artist'),
        play('2021-01-01', 'B', 'Artist'),
        play('2022-01-01', 'C', 'Artist')
    ];
    const app = game(rows);
    app.run("timelineBasis = 'first'; timelinePlaced = buildTrackStats(window.spotifyData.full).slice(0, 2); timelineTracks = [buildTrackStats(window.spotifyData.full)[2]]; renderTimelineOrder()");
    assert.match(app.container.innerHTML, /class="game-timeline-scroll" role="region"/);
    assert.match(app.container.innerHTML, /data-slot="0" aria-label="Place before A &amp; One — Artist"/);
    assert.match(app.container.innerHTML, /data-slot="1" aria-label="Place between A &amp; One — Artist and B — Artist"/);
    assert.match(app.container.innerHTML, /data-slot="2" aria-label="Place after B — Artist"/);
    assert.equal((app.container.innerHTML.match(/class="timeline-event-card"/g) || []).length, 2);
    assert.doesNotMatch(app.container.innerHTML, /class="timeline-event-date">2022/);
});

test('timeline placements accept equal dates, score errors and keep the revealed timeline sorted', () => {
    const rows = [
        play('2020-01-01', 'A', 'Artist'),
        play('2020-01-01', 'B', 'Artist'),
        play('2022-01-01', 'C', 'Artist')
    ];
    const app = game(rows);
    app.context.showFeedback = () => {};
    app.container.querySelector = () => ({ textContent: '' });
    app.run("timelineBasis = 'first'; timelinePlaced = [buildTrackStats(window.spotifyData.full).find(t => t.name === 'A')]; currentChallenge = { track: buildTrackStats(window.spotifyData.full).find(t => t.name === 'B') }; score = 0; streak = 0; bestStreak = 0");
    app.context.handleTimelineSlot({ currentTarget: { dataset: { slot: '0' } } });
    assert.equal(app.run('score'), 1);
    app.run("currentChallenge = { track: buildTrackStats(window.spotifyData.full).find(t => t.name === 'C') }");
    app.context.handleTimelineSlot({ currentTarget: { dataset: { slot: '0' } } });
    assert.equal(app.run('score'), 1);
    assert.equal(app.run('streak'), 0);
    assert.deepEqual(Array.from(app.run('timelinePlaced.map(t => t.name)')), ['A', 'B', 'C']);
});

test('peak-year timeline excludes ties and stops cleanly when no questions remain', () => {
    const rows = [play('2020-01-01', 'Tie', 'A'), play('2021-01-01', 'Tie', 'A'), play('2022-01-01', 'One', 'B')];
    const app = game(rows);
    app.run("gameType = 'timeline-order'; timelineBasis = 'peak'; startGame()");
    assert.match(app.container.innerHTML, /No more songs with usable timeline dates/);
    assert.match(app.container.innerHTML, /0\/0/);
});

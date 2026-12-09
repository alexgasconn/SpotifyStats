import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { esc, escAttr, formatDate } from '../js/utils.js';

const source = readFileSync(new URL('../js/tabs/game.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace('export function setupGame()', 'function setupGame()');

function game(data, topItems = []) {
    const container = { innerHTML: '', querySelectorAll: () => [] };
    const context = {
        window: { spotifyData: { full: data } },
        document: { getElementById: id => id === 'game-container' ? container : null },
        store: { calculateTopItems: () => topItems }, esc, escAttr, formatDate,
        setTimeout() {}
    };
    vm.runInNewContext(source, context);
    return { context, container, run: expression => vm.runInNewContext(expression, context) };
}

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

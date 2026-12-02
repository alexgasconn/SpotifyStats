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
    app.run("gameType = 'chain-game'; startGame()");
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

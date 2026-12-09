// js/tabs/game.js — Enhanced game with multiple modes

import * as store from '../store.js';
import { esc, escAttr } from '../utils.js';
import { formatDate } from '../utils.js';

const gameContainer = document.getElementById('game-container');
let score = 0;
let rounds = 0;
let streak = 0;
let bestStreak = 0;
let currentChallenge = {};
let gameMode = 'artists';
let gameType = 'higher-lower';
let totalRounds = 10;
let chainQuestions = [];
let chainTracks = [];
let artistQuestions = [];
let artistChoices = [];

function shuffle(items) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

function pickByDifficulty(items) {
    if (!items.length) return null;
    const level = Math.min(2, Math.floor((rounds - 1) * 3 / totalRounds));
    const start = Math.floor(level * items.length / 3);
    const end = Math.max(start + 1, Math.floor((level + 1) * items.length / 3));
    return items[start + Math.floor(Math.random() * (end - start))];
}

function pickComparisonPair(items, valueOf, distance) {
    const pairs = [];
    for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
            const first = valueOf(items[i]), second = valueOf(items[j]);
            if (first === second) continue;
            pairs.push({ items: [items[i], items[j]], gap: distance(first, second) });
        }
    }
    pairs.sort((a, b) => b.gap - a.gap);
    return pickByDifficulty(pairs)?.items || null;
}

function buildArtistQuestions(data) {
    const tracks = new Map();
    const artists = new Set();
    data.forEach(row => {
        const title = String(row.trackName || '').trim();
        const artist = String(row.artistName || '').trim();
        if (row.isPodcast || !title || !artist) return;
        artists.add(artist);
        const key = title.toLowerCase();
        if (!tracks.has(key)) tracks.set(key, { title, artists: new Set(), plays: 0 });
        const track = tracks.get(key);
        track.artists.add(artist);
        track.plays++;
    });
    const artistNames = [...artists];
    const questions = artistNames.length < 2 ? [] : [...tracks.values()]
        .filter(track => track.artists.size === 1)
        .map(track => ({ title: track.title, answer: [...track.artists][0], plays: track.plays }))
        .sort((a, b) => b.plays - a.plays);
    return { questions, artists: artistNames };
}

function buildChainQuestions(data) {
    const rows = data.filter(d => !d.isPodcast && d.trackName).slice().sort((a, b) => a.ts - b.ts);
    const keyOf = row => JSON.stringify([row.trackName, row.artistName || '']);
    const tracks = new Map(), transitions = new Map();
    rows.forEach(row => {
        const key = keyOf(row);
        const track = tracks.get(key) || { key, name: row.trackName, artist: row.artistName || '', plays: 0 };
        track.plays++;
        tracks.set(key, track);
    });
    for (let i = 1; i < rows.length; i++) {
        const prev = rows[i - 1], next = rows[i];
        const from = keyOf(prev), to = keyOf(next);
        if (next.ts - prev.ts > 30 * 60 * 1000 || from === to) continue;
        if (!transitions.has(from)) transitions.set(from, new Map());
        const targets = transitions.get(from);
        targets.set(to, (targets.get(to) || 0) + 1);
    }
    const questions = [];
    if (tracks.size < 5) return { questions, tracks: [] };
    transitions.forEach((targets, fromKey) => {
        const ranked = [...targets.entries()].sort((a, b) => b[1] - a[1]);
        if (ranked[0][1] < 2 || (ranked[1] && ranked[0][1] === ranked[1][1])) return;
        const [answerKey, count] = ranked[0];
        const from = tracks.get(fromKey), answer = tracks.get(answerKey);
        questions.push({ from, answer, count, alternatives: ranked.slice(1).map(([key]) => tracks.get(key)) });
    });
    return { questions: shuffle(questions), tracks: [...tracks.values()] };
}

export function setupGame() {
    showStartScreen();
}

function showStartScreen() {
    score = 0;
    rounds = 0;
    streak = 0;

    gameContainer.innerHTML = `
        <div class="game-start-screen">
            <div class="game-logo">🎮</div>
            <h2>Spotify Stats Games</h2>
            <p>Test your knowledge of your own listening habits with multiple game modes!</p>

            <div class="game-mode-grid">
                <div class="game-mode-card" data-game="higher-lower">
                    <div class="gm-icon">⬆️⬇️</div>
                    <h3>Higher or Lower</h3>
                    <p>Guess which artist/track you listened to more</p>
                </div>
                <div class="game-mode-card" data-game="guess-year">
                    <div class="gm-icon">📅</div>
                    <h3>Guess the Year</h3>
                    <p>In which year did you listen to this the most?</p>
                </div>
                <div class="game-mode-card" data-game="chain-game">
                    <div class="gm-icon">🔗</div>
                    <h3>Complete the Chain</h3>
                    <p>Which different track followed this one most often?</p>
                </div>
                <div class="game-mode-card" data-game="timeline">
                    <div class="gm-icon">⏳</div>
                    <h3>First Listen Order</h3>
                    <p>Which track did you discover first?</p>
                </div>
                <div class="game-mode-card" data-game="guess-artist">
                    <div class="gm-icon">🎤</div>
                    <h3>Guess the Artist</h3>
                    <p>Who performed this track from your history?</p>
                </div>
            </div>

            <div class="game-settings">
                <div class="game-setting">
                    <label>Category</label>
                    <select id="game-category">
                        <option value="artists">Artists</option>
                        <option value="tracks">Tracks</option>
                        <option value="albums">Albums</option>
                    </select>
                </div>
                <div class="game-setting">
                    <label>Rounds</label>
                    <select id="game-rounds">
                        <option value="5">5 rounds</option>
                        <option value="10" selected>10 rounds</option>
                        <option value="15">15 rounds</option>
                        <option value="20">20 rounds</option>
                    </select>
                </div>
            </div>
        </div>
    `;

    gameContainer.querySelectorAll('.game-mode-card').forEach(card => {
        card.addEventListener('click', () => {
            gameType = card.dataset.game;
            gameMode = document.getElementById('game-category')?.value || 'artists';
            totalRounds = parseInt(document.getElementById('game-rounds')?.value) || 10;

            // Chain game only for tracks
            if (gameType === 'chain-game') gameMode = 'tracks';
            if (gameType === 'timeline') gameMode = 'tracks';

            startGame();
        });
    });
}

function startGame() {
    score = 0;
    rounds = 0;
    streak = 0;
    bestStreak = 0;
    if (gameType === 'chain-game') {
        const bank = buildChainQuestions(window.spotifyData.full);
        chainQuestions = bank.questions;
        chainTracks = bank.tracks;
    }
    if (gameType === 'guess-artist') {
        const bank = buildArtistQuestions(window.spotifyData.full);
        artistQuestions = bank.questions;
        artistChoices = bank.artists;
    }
    nextRound();
}

function nextRound() {
    if (rounds >= totalRounds) { showEndScreen(); return; }
    rounds++;

    switch (gameType) {
        case 'higher-lower': renderHigherLower(); break;
        case 'guess-year': renderGuessYear(); break;
        case 'chain-game': renderChainGame(); break;
        case 'timeline': renderTimeline(); break;
        case 'guess-artist': renderGuessArtist(); break;
        default: renderHigherLower();
    }
}

// ═══════════════════════════════════════════
//  HIGHER OR LOWER
// ═══════════════════════════════════════════
function renderHigherLower() {
    const key = gameMode === 'artists' ? 'artistName' : gameMode === 'albums' ? 'albumName' : 'trackName';
    const topItems = store.calculateTopItems(window.spotifyData.full, key, 'minutes', 200);
    if (topItems.length < 2) { rounds--; showEndScreen('Not enough listening data to compare.'); return; }

    const pair = pickComparisonPair(topItems, item => item.minutes,
        (a, b) => Math.abs(a - b) / Math.max(a, b));
    if (!pair) { rounds--; showEndScreen('Not enough distinct listening totals to compare.'); return; }
    const [o1, o2] = shuffle(pair);
    currentChallenge = { options: [o1, o2], correctIndex: o1.minutes > o2.minutes ? 0 : 1 };

    gameContainer.innerHTML = `
        <div class="game-play-screen">
            ${gameHeader()}
            <h2 class="game-question">Who did you listen to more?</h2>
            <div class="game-options">
                <div class="game-card" data-choice="0">
                    <div class="gc-emoji">${gameMode === 'artists' ? '🎤' : gameMode === 'albums' ? '💿' : '🎵'}</div>
                    <h3>${esc(o1.name)}</h3>
                    ${o1.artistName && gameMode !== 'artists' ? `<p class="gc-sub">${esc(o1.artistName)}</p>` : ''}
                    <div class="gc-hidden-val">? minutes</div>
                </div>
                <div class="game-vs">VS</div>
                <div class="game-card" data-choice="1">
                    <div class="gc-emoji">${gameMode === 'artists' ? '🎤' : gameMode === 'albums' ? '💿' : '🎵'}</div>
                    <h3>${esc(o2.name)}</h3>
                    ${o2.artistName && gameMode !== 'artists' ? `<p class="gc-sub">${esc(o2.artistName)}</p>` : ''}
                    <div class="gc-hidden-val">? minutes</div>
                </div>
            </div>
        </div>`;

    gameContainer.querySelectorAll('.game-card').forEach(card => {
        card.addEventListener('click', handleHigherLowerChoice);
    });
}

function handleHigherLowerChoice(e) {
    const chosen = parseInt(e.currentTarget.dataset.choice);
    const correct = currentChallenge.correctIndex;
    const cards = gameContainer.querySelectorAll('.game-card');
    cards.forEach(c => c.removeEventListener('click', handleHigherLowerChoice));

    const isCorrect = chosen === correct;
    if (isCorrect) { score++; streak++; bestStreak = Math.max(bestStreak, streak); }
    else streak = 0;

    cards[chosen].classList.add(isCorrect ? 'correct' : 'incorrect');
    cards[correct].classList.add('correct');

    cards[0].querySelector('.gc-hidden-val').textContent = `${currentChallenge.options[0].minutes.toLocaleString()} minutes`;
    cards[1].querySelector('.gc-hidden-val').textContent = `${currentChallenge.options[1].minutes.toLocaleString()} minutes`;
    cards[0].querySelector('.gc-hidden-val').classList.add('revealed');
    cards[1].querySelector('.gc-hidden-val').classList.add('revealed');

    showFeedback(isCorrect);
    setTimeout(nextRound, 2000);
}

// ═══════════════════════════════════════════
//  GUESS THE YEAR
// ═══════════════════════════════════════════
function renderGuessYear() {
    const key = gameMode === 'artists' ? 'artistName' : gameMode === 'albums' ? 'albumName' : 'trackName';
    const data = window.spotifyData.full.filter(d => !d.isPodcast && d.trackName);
    const topItems = store.calculateTopItems(data, key, 'plays', 150);
    if (!topItems.length) { rounds--; showEndScreen('Not enough listening data to compare years.'); return; }

    const itemKey = (name, artist) => {
        const normalizedName = String(name || '').trim();
        const normalizedArtist = gameMode === 'albums' ? String(artist || '').trim() : artist || '';
        return JSON.stringify(gameMode === 'artists' ? [normalizedName] : [normalizedName, normalizedArtist]);
    };
    const counts = new Map();
    data.forEach(d => {
        const values = gameMode === 'artists' ? store.getArtistNames(d) : [gameMode === 'albums' ? d.albumName : d.trackName];
        values.filter(Boolean).forEach(val => {
            const key = itemKey(val, d.artistName);
            if (!counts.has(key)) counts.set(key, new Map());
            const years = counts.get(key);
            years.set(d.year, (years.get(d.year) || 0) + 1);
        });
    });
    const eligible = topItems.map(item => ({ item, years: [...(counts.get(itemKey(item.name, item.artistName)) || new Map())].sort((a, b) => b[1] - a[1]) }))
        .filter(candidate => candidate.years.length >= 2 && candidate.years[0][1] > candidate.years[1][1]);
    if (!eligible.length) { rounds--; showEndScreen('Not enough artists or tracks with a unique top year.'); return; }
    eligible.sort((a, b) => (b.years[0][1] - b.years[1][1]) / b.years[0][1]
        - (a.years[0][1] - a.years[1][1]) / a.years[0][1]);
    const { item, years } = pickByDifficulty(eligible);
    const correctYear = years[0][0];
    const allYears = [...new Set(data.map(d => d.year))].sort();

    const observed = years.slice(1).map(([year]) => year);
    const otherYears = allYears.filter(year => year !== correctYear && !observed.includes(year)).sort((a, b) => Math.abs(a - correctYear) - Math.abs(b - correctYear));
    const distractors = rounds <= totalRounds / 3 ? [...otherYears, ...observed] : [...observed, ...otherYears];
    const options = shuffle([correctYear, ...distractors.slice(0, 3)]);

    currentChallenge = { correctYear: String(correctYear), item };

    gameContainer.innerHTML = `
        <div class="game-play-screen">
            ${gameHeader()}
            <h2 class="game-question">In which year did you listen to this the most?</h2>
            <div class="game-subject">
                <div class="gs-emoji">${gameMode === 'artists' ? '🎤' : '🎵'}</div>
                <div class="gs-name">${esc(item.name)}</div>
                ${item.artistName && gameMode !== 'artists' ? `<div class="gs-sub">${esc(item.artistName)}</div>` : ''}
            </div>
            <div class="game-year-options">
                ${options.map(y => `<button class="year-option-btn" data-year="${y}">${y}</button>`).join('')}
            </div>
        </div>`;

    gameContainer.querySelectorAll('.year-option-btn').forEach(btn => {
        btn.addEventListener('click', handleYearChoice);
    });
}

function handleYearChoice(e) {
    const chosen = e.target.dataset.year;
    const correct = currentChallenge.correctYear;
    const btns = gameContainer.querySelectorAll('.year-option-btn');
    btns.forEach(b => b.removeEventListener('click', handleYearChoice));

    const isCorrect = String(chosen) === String(correct);
    if (isCorrect) { score++; streak++; bestStreak = Math.max(bestStreak, streak); }
    else streak = 0;

    btns.forEach(b => {
        if (String(b.dataset.year) === String(correct)) b.classList.add('correct');
        if (String(b.dataset.year) === String(chosen) && !isCorrect) b.classList.add('incorrect');
    });

    showFeedback(isCorrect);
    setTimeout(nextRound, 2000);
}

// ═══════════════════════════════════════════
//  CHAIN GAME
// ═══════════════════════════════════════════
function renderChainGame() {
    if (!chainQuestions.length) { rounds--; showEndScreen('No more unambiguous listening chains are available.'); return; }
    const chain = chainQuestions.pop();
    const used = new Set([chain.from.key, chain.answer.key]);
    const alternatives = [];
    const add = track => {
        if (!used.has(track.key) && alternatives.length < 3) { alternatives.push(track); used.add(track.key); }
    };
    const similar = shuffle(chainTracks.filter(track => track.artist && (track.artist === chain.answer.artist || track.artist === chain.from.artist)));
    const others = shuffle(chainTracks.filter(track => !track.artist || (track.artist !== chain.answer.artist && track.artist !== chain.from.artist)));
    const alternativesByDifficulty = rounds <= totalRounds / 3
        ? [...others, ...similar, ...chain.alternatives]
        : [...chain.alternatives, ...similar, ...others];
    alternativesByDifficulty.forEach(add);
    const options = shuffle([chain.answer, ...alternatives]);
    currentChallenge = { correctAnswer: chain.answer.key, chain };

    gameContainer.innerHTML = `
        <div class="game-play-screen">
            ${gameHeader()}
            <h2 class="game-question">Which different track followed this most often within 30 minutes?</h2>
            <div class="game-subject">
                <div class="gs-emoji">🎵</div>
                <div class="gs-name">${esc(chain.from.name)}</div>
                <div class="gs-sub">${esc(chain.from.artist)}</div>
            </div>
            <div class="game-chain-options">
                ${options.map(o => `<button class="chain-option-btn" data-answer="${escAttr(o.key)}">${esc(o.name)}${o.artist ? ` <span>— ${esc(o.artist)}</span>` : ''}</button>`).join('')}
            </div>
        </div>`;

    gameContainer.querySelectorAll('.chain-option-btn').forEach(btn => {
        btn.addEventListener('click', handleChainChoice);
    });
}

function handleChainChoice(e) {
    const chosen = e.currentTarget.dataset.answer;
    const correct = currentChallenge.correctAnswer;
    const btns = gameContainer.querySelectorAll('.chain-option-btn');
    btns.forEach(b => b.removeEventListener('click', handleChainChoice));

    const isCorrect = chosen === correct;
    if (isCorrect) { score++; streak++; bestStreak = Math.max(bestStreak, streak); }
    else streak = 0;

    btns.forEach(b => {
        if (b.dataset.answer === correct) b.classList.add('correct');
        if (b.dataset.answer === chosen && !isCorrect) b.classList.add('incorrect');
    });

    showFeedback(isCorrect);
    gameContainer.querySelector('.game-feedback').textContent += ` ${currentChallenge.chain.answer.name} — ${currentChallenge.chain.answer.artist}: ${currentChallenge.chain.count} transitions.`;
    setTimeout(nextRound, 2000);
}

// ═══════════════════════════════════════════
//  TIMELINE / FIRST LISTEN ORDER
// ═══════════════════════════════════════════
function renderTimeline() {
    const data = window.spotifyData.full.filter(d => !d.isPodcast && d.trackName);
    const topItems = store.calculateTopItems(data, 'trackName', 'plays', 200);
    if (topItems.length < 2) { rounds--; showEndScreen('Not enough tracks to compare first listens.'); return; }

    // Pick two tracks with different first-play dates
    const firstPlayMap = new Map();
    const sorted = [...data].sort((a, b) => a.ts - b.ts);
    sorted.forEach(d => {
        const key = JSON.stringify([d.trackName.trim(), d.artistName || '']);
        if (!firstPlayMap.has(key)) firstPlayMap.set(key, d.date);
    });
    const candidates = topItems.slice(0, 100).map(item => ({ item, date: firstPlayMap.get(JSON.stringify([item.name, item.artistName || ''])) })).filter(entry => entry.date);
    const pair = pickComparisonPair(candidates, entry => Date.parse(entry.date), (a, b) => Math.abs(a - b));
    if (!pair) { rounds--; showEndScreen('Not enough distinct first-listen dates to compare.'); return; }
    const [a, b] = shuffle(pair);
    const t1 = a.item, t2 = b.item, d1 = a.date, d2 = b.date;
    const correctIndex = d1 < d2 ? 0 : 1;

    currentChallenge = { options: [t1, t2], correctIndex, dates: [d1, d2] };

    gameContainer.innerHTML = `
        <div class="game-play-screen">
            ${gameHeader()}
            <h2 class="game-question">Which track did you discover first?</h2>
            <div class="game-options">
                <div class="game-card" data-choice="0">
                    <div class="gc-emoji">🎵</div>
                    <h3>${esc(t1.name)}</h3>
                    <p class="gc-sub">${esc(t1.artistName || '')}</p>
                    <div class="gc-hidden-val">First: ???</div>
                </div>
                <div class="game-vs">VS</div>
                <div class="game-card" data-choice="1">
                    <div class="gc-emoji">🎵</div>
                    <h3>${esc(t2.name)}</h3>
                    <p class="gc-sub">${esc(t2.artistName || '')}</p>
                    <div class="gc-hidden-val">First: ???</div>
                </div>
            </div>
        </div>`;

    gameContainer.querySelectorAll('.game-card').forEach(card => {
        card.addEventListener('click', handleTimelineChoice);
    });
}

// ═══════════════════════════════════════════
//  GUESS THE ARTIST
// ═══════════════════════════════════════════
function renderGuessArtist() {
    if (!artistQuestions.length) { rounds--; showEndScreen('No more tracks with an unambiguous artist are available.'); return; }
    const question = pickByDifficulty(artistQuestions);
    artistQuestions.splice(artistQuestions.indexOf(question), 1);
    const options = shuffle([question.answer, ...shuffle(artistChoices.filter(artist => artist !== question.answer)).slice(0, 3)]);
    currentChallenge = { correctAnswer: question.answer };

    gameContainer.innerHTML = `
        <div class="game-play-screen">
            ${gameHeader()}
            <h2 class="game-question">Who performed this track?</h2>
            <div class="game-subject">
                <div class="gs-emoji">🎵</div>
                <div class="gs-name">${esc(question.title)}</div>
            </div>
            <div class="game-chain-options">
                ${options.map(artist => `<button class="chain-option-btn" data-answer="${escAttr(artist)}">${esc(artist)}</button>`).join('')}
            </div>
        </div>`;
    gameContainer.querySelectorAll('.chain-option-btn').forEach(btn => btn.addEventListener('click', handleArtistChoice));
}

function handleArtistChoice(e) {
    const chosen = e.currentTarget.dataset.answer;
    const correct = currentChallenge.correctAnswer;
    const btns = gameContainer.querySelectorAll('.chain-option-btn');
    btns.forEach(btn => btn.removeEventListener('click', handleArtistChoice));
    const isCorrect = chosen === correct;
    if (isCorrect) { score++; streak++; bestStreak = Math.max(bestStreak, streak); }
    else streak = 0;
    btns.forEach(btn => {
        if (btn.dataset.answer === correct) btn.classList.add('correct');
        if (btn.dataset.answer === chosen && !isCorrect) btn.classList.add('incorrect');
    });
    showFeedback(isCorrect);
    setTimeout(nextRound, 2000);
}

function handleTimelineChoice(e) {
    const chosen = parseInt(e.currentTarget.dataset.choice);
    const correct = currentChallenge.correctIndex;
    const cards = gameContainer.querySelectorAll('.game-card');
    cards.forEach(c => c.removeEventListener('click', handleTimelineChoice));

    const isCorrect = chosen === correct;
    if (isCorrect) { score++; streak++; bestStreak = Math.max(bestStreak, streak); }
    else streak = 0;

    cards[chosen].classList.add(isCorrect ? 'correct' : 'incorrect');
    cards[correct].classList.add('correct');

    cards[0].querySelector('.gc-hidden-val').textContent = `First: ${formatDate(currentChallenge.dates[0])}`;
    cards[1].querySelector('.gc-hidden-val').textContent = `First: ${formatDate(currentChallenge.dates[1])}`;
    cards[0].querySelector('.gc-hidden-val').classList.add('revealed');
    cards[1].querySelector('.gc-hidden-val').classList.add('revealed');

    showFeedback(isCorrect);
    setTimeout(nextRound, 2000);
}

// ═══════════════════════════════════════════
//  SHARED UI HELPERS
// ═══════════════════════════════════════════
function gameHeader() {
    const typeNames = { 'higher-lower': '⬆️⬇️ Higher or Lower', 'guess-year': '📅 Guess the Year', 'chain-game': '🔗 Complete the Chain', 'timeline': '⏳ First Listen Order', 'guess-artist': '🎤 Guess the Artist' };
    return `<div class="game-header">
        <div class="game-mode-label">${typeNames[gameType] || 'Game'}</div>
        <div class="game-stats-row">
            <span class="game-round">Round ${rounds}/${totalRounds}</span>
            <span class="game-score">Score: ${score}</span>
            <span class="game-streak">${streak > 1 ? `🔥 ${streak} streak` : ''}</span>
        </div>
        <div class="game-progress-bar"><div class="game-progress-fill" style="width:${Math.round((rounds / totalRounds) * 100)}%"></div></div>
    </div>`;
}

function showFeedback(isCorrect) {
    const existing = gameContainer.querySelector('.game-feedback');
    if (existing) existing.remove();
    const fb = document.createElement('div');
    fb.className = `game-feedback ${isCorrect ? 'fb-correct' : 'fb-wrong'}`;
    fb.textContent = isCorrect ? (streak > 2 ? `🔥 ${streak} in a row!` : '✓ Correct!') : '✗ Wrong!';
    gameContainer.querySelector('.game-play-screen')?.appendChild(fb);
}

function showEndScreen(reason = '') {
    const pct = rounds > 0 ? Math.round((score / rounds) * 100) : 0;
    let emoji = '😐';
    let verdict = 'Not bad!';
    if (pct >= 90) { emoji = '🏆'; verdict = 'You really know your music!'; }
    else if (pct >= 70) { emoji = '🎉'; verdict = 'Great job!'; }
    else if (pct >= 50) { emoji = '👍'; verdict = 'Nice try!'; }
    else { emoji = '💪'; verdict = 'Keep listening!'; }

    gameContainer.innerHTML = `
        <div class="game-end-screen">
            <div class="ge-emoji">${emoji}</div>
            <h2>Game Over!</h2>
            <p class="ge-verdict">${reason ? esc(reason) : verdict}</p>
            <div class="ge-score-ring">
                <div class="ge-score-val">${score}/${rounds}</div>
                <div class="ge-score-pct">${rounds ? `${pct}%` : 'No rounds played'}</div>
            </div>
            <div class="ge-stats">
                <div class="ge-stat"><span>Best Streak</span><strong>🔥 ${bestStreak}</strong></div>
                <div class="ge-stat"><span>Accuracy</span><strong>${rounds ? `${pct}%` : '—'}</strong></div>
            </div>
            <div class="ge-actions">
                <button class="game-button" id="play-again-btn">Play Again</button>
                <button class="game-button game-button-secondary" id="change-mode-btn">Change Mode</button>
            </div>
        </div>`;

    document.getElementById('play-again-btn')?.addEventListener('click', startGame);
    document.getElementById('change-mode-btn')?.addEventListener('click', showStartScreen);
}

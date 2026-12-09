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
let detectiveQuestions = [];
let detectiveArtists = [];
let timelineTracks = [];
let timelinePlaced = [];
let timelineBasis = 'first';
let dailyTracks = [];
let dailyTarget = null;
let dailyGuesses = [];
const DAILY_ATTEMPTS = 6;
const DETECTIVE_TOP_ARTISTS = 50;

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

function buildTrackStats(data) {
    const tracks = new Map();
    data.forEach(row => {
        const name = String(row.trackName || '').trim();
        const artist = String(row.artistName || '').trim();
        if (row.isPodcast || !name || !artist || !row.date || !Number.isInteger(row.year)) return;
        const key = JSON.stringify([name, artist]);
        if (!tracks.has(key)) tracks.set(key, { key, name, artist, firstDate: row.date, plays: 0, minutes: 0, skips: 0, albums: new Set(), years: new Map() });
        const track = tracks.get(key);
        if (row.date < track.firstDate) track.firstDate = row.date;
        track.plays++;
        track.minutes += row.durationMin;
        if (row.skipped) track.skips++;
        const album = String(row.albumName || '').trim();
        if (album && album.toLowerCase() !== 'null') track.albums.add(album);
        track.years.set(row.year, (track.years.get(row.year) || 0) + 1);
    });
    return [...tracks.values()].map(track => {
        const peakCount = Math.max(...track.years.values());
        return {
            ...track,
            albums: [...track.albums].sort((a, b) => a.localeCompare(b)),
            skipRate: Number((track.skips / track.plays * 100).toFixed(1)),
            avgMinPerPlay: Number((track.minutes / track.plays).toFixed(2)),
            minutes: Math.round(track.minutes),
            firstYear: Number(track.firstDate.slice(0, 4)),
            peakYears: [...track.years].filter(([, count]) => count === peakCount).map(([year]) => year).sort((a, b) => a - b)
        };
    }).sort((a, b) => b.plays - a.plays || a.key.localeCompare(b.key));
}

function buildDetectiveArtists(data, referenceDate = new Date()) {
    const artists = new Map();
    const annualMinutes = new Map();
    const today = localDay(referenceDate);
    const monthStart = `${today.slice(0, 7)}-01`;
    data.forEach(row => {
        if (row.isPodcast || !row.trackName || !Number.isInteger(row.year)) return;
        store.getArtistNames(row).forEach(name => {
            if (!artists.has(name)) artists.set(name, { key: name, name, firstYear: row.year, lastYear: row.year, plays: 0, minutes: 0, skips: 0, monthPlays: 0, monthRank: null, tracks: new Set(), albums: new Set(), days: new Set(), years: new Map(), minutesByYear: new Map(), predecessors: new Map() });
            const artist = artists.get(name);
            artist.firstYear = Math.min(artist.firstYear, row.year);
            artist.lastYear = Math.max(artist.lastYear, row.year);
            artist.plays++;
            artist.minutes += row.durationMin;
            if (row.skipped) artist.skips++;
            if (row.date >= monthStart && row.date <= today) artist.monthPlays++;
            artist.tracks.add(JSON.stringify([row.trackName, row.artistName || '']));
            const album = String(row.albumName || '').trim();
            if (album && album.toLowerCase() !== 'null') artist.albums.add(album);
            if (row.date) artist.days.add(row.date);
            artist.years.set(row.year, (artist.years.get(row.year) || 0) + 1);
            artist.minutesByYear.set(row.year, (artist.minutesByYear.get(row.year) || 0) + row.durationMin);
        });
    });
    artists.forEach(artist => artist.minutesByYear.forEach((minutes, year) => {
        if (!annualMinutes.has(year)) annualMinutes.set(year, []);
        annualMinutes.get(year).push({ artist, minutes });
    }));
    annualMinutes.forEach((entries, year) => {
        entries.sort((a, b) => b.minutes - a.minutes || a.artist.name.localeCompare(b.artist.name));
        let rank = 0;
        entries.forEach((entry, index) => {
            if (index === 0 || entry.minutes !== entries[index - 1].minutes) rank = index + 1;
            if (!entry.artist.minuteRanks) entry.artist.minuteRanks = new Map();
            entry.artist.minuteRanks.set(year, rank);
        });
    });
    const chronological = data.filter(row => typeof row.ts?.getTime === 'function' && Number.isFinite(row.ts.getTime()))
        .slice().sort((a, b) => a.ts - b.ts);
    for (let i = 1; i < chronological.length; i++) {
        const previous = chronological[i - 1], current = chronological[i];
        const gap = current.ts - previous.ts;
        if (gap <= 0 || gap > 30 * 60 * 1000 || previous.isPodcast || current.isPodcast
            || !previous.trackName || !current.trackName || !Number.isInteger(current.year)) continue;
        const from = store.getArtistNames(previous), to = store.getArtistNames(current);
        if (from.some(name => to.includes(name))) continue;
        to.forEach(name => {
            const artist = artists.get(name);
            from.forEach(predecessor => artist.predecessors.set(predecessor, (artist.predecessors.get(predecessor) || 0) + 1));
        });
    }
    const ranked = [...artists.values()].sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name));
    const familiarArtists = new Set(ranked.slice(0, DETECTIVE_TOP_ARTISTS).map(artist => artist.name));
    const monthly = ranked.filter(artist => artist.monthPlays > 0).sort((a, b) => b.monthPlays - a.monthPlays || a.name.localeCompare(b.name));
    let monthRank = 0;
    monthly.forEach((artist, index) => {
        if (index === 0 || artist.monthPlays !== monthly[index - 1].monthPlays) monthRank = index + 1;
        artist.monthRank = monthRank;
    });
    let rank = 0;
    return ranked.map((artist, index) => {
        const peakCount = Math.max(...artist.years.values());
        if (index === 0 || artist.plays !== ranked[index - 1].plays) rank = index + 1;
        return {
            ...artist,
            familiarArtists,
            rank,
            trackCount: artist.tracks.size,
            albumCount: artist.albums.size || null,
            activeYears: artist.years.size,
            skipRate: Number((artist.skips / artist.plays * 100).toFixed(1)),
            avgMinPerPlay: Number((artist.minutes / artist.plays).toFixed(2)),
            peakCount,
            peakYears: [...artist.years].filter(([, count]) => count === peakCount).map(([year]) => year).sort((a, b) => a - b)
        };
    });
}

function detectiveClues(artist) {
    const clues = [
        `First listened in ${artist.firstYear}`,
        `Most plays in ${artist.peakYears.join(' / ')}${artist.peakYears.length > 1 ? ' (tied)' : ''}`,
        `Last listened in ${artist.lastYear}`,
        `Listened in ${artist.years.size} distinct ${artist.years.size === 1 ? 'year' : 'years'}`,
        `${artist.plays} total plays`,
        `Listened on ${artist.days.size} distinct ${artist.days.size === 1 ? 'day' : 'days'}`,
        `${Math.round(artist.minutes)} minutes listened`,
        `${(artist.skips / artist.plays * 100).toFixed(1)}% skip rate`,
        `${(artist.minutes / artist.plays).toFixed(2)} average minutes per play`
    ];
    if (artist.rank <= DETECTIVE_TOP_ARTISTS) clues.push(`#${artist.rank} all-time artist by plays`);
    const annualRank = artist.minuteRanks.get(artist.lastYear);
    if (annualRank <= DETECTIVE_TOP_ARTISTS) clues.push(`#${annualRank} in ${artist.lastYear} by listening minutes`);
    if (artist.monthRank === null) clues.push('No recorded plays this month');
    else if (artist.monthRank <= DETECTIVE_TOP_ARTISTS) clues.push(`#${artist.monthRank} this month by plays (${artist.monthPlays} ${artist.monthPlays === 1 ? 'play' : 'plays'})`);
    if (artist.albumCount !== null) clues.push(`${artist.albumCount} distinct ${artist.albumCount === 1 ? 'album' : 'albums'} with recorded names`);
    const maxTransitions = [...artist.predecessors.values()].reduce((max, count) => Math.max(max, count), 0);
    if (maxTransitions >= 2) {
        const names = [...artist.predecessors].filter(([name, count]) => count === maxTransitions && artist.familiarArtists.has(name))
            .map(([name]) => name).sort((a, b) => a.localeCompare(b));
        if (names.length) clues.push(`Among the most frequent preceding different artists: ${names.join(' / ')} (${maxTransitions} immediate transitions each, within 30 minutes)`);
    }
    if (rounds <= totalRounds / 2) {
        clues.push(`${artist.trackCount} distinct songs in your listening history`);
        clues.push(`${artist.peakCount} plays in each peak year`);
    }
    return clues;
}

function localDay(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function choosePuzzleTrack(tracks, previous) {
    const candidates = tracks.slice(0, 200);
    if (!candidates.length) return null;
    const alternatives = candidates.filter(track => track.key !== previous?.key);
    const pool = alternatives.length ? alternatives : candidates;
    return pool[Math.floor(Math.random() * pool.length)];
}

function compareDailyGuess(guess, target) {
    const numeric = (value, targetValue) => value === targetValue ? 'match' : value < targetValue ? 'higher' : 'lower';
    const peak = guess.peakYears.some(year => target.peakYears.includes(year)) ? 'match'
        : Math.max(...guess.peakYears) < Math.min(...target.peakYears) ? 'higher'
            : Math.min(...guess.peakYears) > Math.max(...target.peakYears) ? 'lower' : 'different';
    return {
        artist: guess.artist === target.artist ? 'match' : 'different',
        album: !guess.albums.length || !target.albums.length ? 'unknown'
            : guess.artist === target.artist && guess.albums.some(album => target.albums.includes(album)) ? 'match' : 'different',
        plays: numeric(guess.plays, target.plays),
        minutes: numeric(guess.minutes, target.minutes),
        skipRate: numeric(guess.skipRate, target.skipRate),
        avgMinPerPlay: numeric(guess.avgMinPerPlay, target.avgMinPerPlay),
        firstYear: numeric(guess.firstYear, target.firstYear),
        peakYears: peak
    };
}

function compareArtistPuzzleGuess(guess, target) {
    const numeric = (value, targetValue) => value === targetValue ? 'match' : value < targetValue ? 'higher' : 'lower';
    return {
        plays: numeric(guess.plays, target.plays),
        trackCount: numeric(guess.trackCount, target.trackCount),
        albumCount: guess.albumCount === null || target.albumCount === null ? 'unknown' : numeric(guess.albumCount, target.albumCount),
        activeYears: numeric(guess.activeYears, target.activeYears),
        rank: numeric(guess.rank, target.rank),
        firstYear: numeric(guess.firstYear, target.firstYear),
        lastYear: numeric(guess.lastYear, target.lastYear)
    };
}

function getDailyCandidates(tracks, guesses, target, artistMode = false) {
    const direction = (value, targetValue) => Math.sign(targetValue - value);
    const feedback = guesses.map(guess => ({
        guess,
        result: artistMode ? direction(guess.plays, target.plays) : compareDailyGuess(guess, target)
    }));
    const used = new Set(guesses.map(guess => guess.key));
    return tracks.filter(candidate => !used.has(candidate.key) && feedback.every(({ guess, result }) => {
        if (artistMode) return direction(guess.plays, candidate.plays) === result;
        const comparison = compareDailyGuess(guess, candidate);
        return comparison.plays === result.plays && comparison.minutes === result.minutes
            && comparison.artist === result.artist
            && (result.album === 'unknown' || comparison.album === result.album);
    }));
}

function searchPuzzleCandidates(candidates, query) {
    const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const terms = normalize(query.trim()).split(/\s+/).filter(Boolean);
    return candidates.filter(candidate => {
        const text = normalize(`${candidate.name} ${candidate.artist || ''}`);
        return terms.every(term => text.includes(term));
    }).slice(0, 10);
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
                <div class="game-mode-card" role="button" tabindex="0" data-game="higher-lower">
                    <div class="gm-icon">⬆️⬇️</div>
                    <h3>Higher or Lower</h3>
                    <p>Guess which artist/track you listened to more</p>
                </div>
                <div class="game-mode-card" role="button" tabindex="0" data-game="guess-year">
                    <div class="gm-icon">📅</div>
                    <h3>Guess the Year</h3>
                    <p>In which year did you listen to this the most?</p>
                </div>
                <div class="game-mode-card" role="button" tabindex="0" data-game="chain-game">
                    <div class="gm-icon">🔗</div>
                    <h3>Complete the Chain</h3>
                    <p>Which different track followed this one most often?</p>
                </div>
                <div class="game-mode-card" role="button" tabindex="0" data-game="timeline">
                    <div class="gm-icon">⏳</div>
                    <h3>First Listen Order</h3>
                    <p>Which track did you discover first?</p>
                </div>
                <div class="game-mode-card" role="button" tabindex="0" data-game="guess-artist">
                    <div class="gm-icon">🎤</div>
                    <h3>Guess the Artist</h3>
                    <p>Who performed this track from your history?</p>
                </div>
                <div class="game-mode-card" role="button" tabindex="0" data-game="detective">
                    <div class="gm-icon">🔎</div>
                    <h3>Musical Detective</h3>
                    <p>Identify an artist from listening clues</p>
                </div>
                <div class="game-mode-card" role="button" tabindex="0" data-game="timeline-order">
                    <div class="gm-icon">🗓️</div>
                    <h3>Build Your Timeline</h3>
                    <p>Place songs in chronological order</p>
                </div>
                <div class="game-mode-card" role="button" tabindex="0" data-game="daily">
                    <div class="gm-icon">🧩</div>
                    <h3>Song Puzzle</h3>
                    <p>Guess a song using your listening stats</p>
                </div>
                <div class="game-mode-card" role="button" tabindex="0" data-game="daily-artist">
                    <div class="gm-icon">🎤🧩</div>
                    <h3>Artist Puzzle</h3>
                    <p>Guess an artist using your listening stats</p>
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
                <div class="game-setting">
                    <label for="game-timeline-basis">Build Your Timeline order</label>
                    <select id="game-timeline-basis">
                        <option value="first">First listen date</option>
                        <option value="peak">Most-played year</option>
                    </select>
                </div>
            </div>
        </div>
    `;

    gameContainer.querySelectorAll('.game-mode-card').forEach(card => {
        card.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                card.click();
            }
        });
        card.addEventListener('click', () => {
            gameType = card.dataset.game;
            gameMode = document.getElementById('game-category')?.value || 'artists';
            totalRounds = parseInt(document.getElementById('game-rounds')?.value) || 10;
            timelineBasis = document.getElementById('game-timeline-basis')?.value === 'peak' ? 'peak' : 'first';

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
    if (gameType === 'detective') {
        detectiveArtists = buildDetectiveArtists(window.spotifyData.full).slice(0, DETECTIVE_TOP_ARTISTS);
        detectiveQuestions = [...detectiveArtists];
    }
    if (gameType === 'timeline-order') {
        const tracks = buildTrackStats(window.spotifyData.full);
        timelineTracks = shuffle(tracks.filter(track => timelineBasis === 'first' || track.peakYears.length === 1).slice(0, 200));
        timelinePlaced = timelineTracks.length ? [timelineTracks.pop()] : [];
    }
    if (gameType === 'daily' || gameType === 'daily-artist') {
        dailyTracks = gameType === 'daily' ? buildTrackStats(window.spotifyData.full) : buildDetectiveArtists(window.spotifyData.full);
        dailyTarget = choosePuzzleTrack(dailyTracks, dailyTarget);
        dailyGuesses = [];
        if (!dailyTarget) { showEndScreen(`Not enough ${gameType === 'daily' ? 'track' : 'artist'} data for the puzzle.`); return; }
        renderDailyPuzzle();
        return;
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
        case 'detective': renderDetective(); break;
        case 'timeline-order': renderTimelineOrder(); break;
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
    const changeMode = document.getElementById('new-game-change-mode');
    if (changeMode) changeMode.disabled = true;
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

function renderDetective() {
    const signatures = new Map(detectiveArtists.map(artist => [artist.name, JSON.stringify(detectiveClues(artist))]));
    const eligible = new Set(signatures.values()).size > 1 ? detectiveQuestions : [];
    if (!eligible.length) { rounds--; showEndScreen('No more distinguishable artist clues are available.'); return; }
    const artist = pickByDifficulty(eligible);
    detectiveQuestions.splice(detectiveQuestions.indexOf(artist), 1);
    const alternatives = detectiveArtists.filter(other => signatures.get(other.name) !== signatures.get(artist.name));
    const options = shuffle([artist, ...shuffle(alternatives).slice(0, 3)]);
    currentChallenge = { correctAnswer: artist.name };
    gameContainer.innerHTML = `
        <div class="game-play-screen">
            ${gameHeader()}
            <h2 class="game-question">Which artist matches these listening clues?</h2>
            <ul class="game-detective-clues">${detectiveClues(artist).map(clue => `<li>${esc(clue)}</li>`).join('')}</ul>
            <div class="game-chain-options">
                ${options.map(artist => `<button class="chain-option-btn" data-answer="${escAttr(artist.name)}">${esc(artist.name)}</button>`).join('')}
            </div>
            <button type="button" class="game-button game-button-secondary game-change-mode" id="new-game-change-mode">Change mode</button>
        </div>`;
    gameContainer.querySelectorAll('.chain-option-btn').forEach(btn => btn.addEventListener('click', handleArtistChoice));
    document.getElementById('new-game-change-mode')?.addEventListener('click', showStartScreen);
}

function timelineValue(track) {
    return timelineBasis === 'peak' ? track.peakYears[0] : track.firstDate;
}

function renderTimelineOrder() {
    if (!timelineTracks.length) { rounds--; showEndScreen('No more songs with usable timeline dates are available.'); return; }
    const track = timelineTracks.pop();
    currentChallenge = { track };
    const describe = item => `${item.name} — ${item.artist}`;
    const slot = index => {
        const label = index === 0 ? `Place before ${describe(timelinePlaced[0])}`
            : index === timelinePlaced.length ? `Place after ${describe(timelinePlaced[index - 1])}`
                : `Place between ${describe(timelinePlaced[index - 1])} and ${describe(timelinePlaced[index])}`;
        return `<li class="timeline-slot-item"><button type="button" class="timeline-slot" data-slot="${index}" aria-label="${escAttr(label)}" title="${escAttr(label)}"><span aria-hidden="true">+</span></button></li>`;
    };
    const placed = timelinePlaced.map((item, index) => `${slot(index)}<li class="timeline-event">
        <div class="timeline-event-card"><span class="timeline-event-date">${timelineBasis === 'peak' ? timelineValue(item) : esc(formatDate(timelineValue(item)))}</span>
        <strong>${esc(item.name)}</strong><span class="timeline-event-artist">${esc(item.artist)}</span></div>
    </li>`).join('');
    gameContainer.innerHTML = `
        <div class="game-play-screen timeline-game">
            ${gameHeader()}
            <h2 class="game-question">Where does this song belong?</h2>
            <p class="game-instructions">Order by ${timelineBasis === 'peak' ? 'most-played year' : 'first listen date'}, oldest first. Select a + on the timeline to place the song. Scroll horizontally to see more. Equal dates can go in either order.</p>
            <div class="game-subject"><div class="gs-name">${esc(track.name)}</div><div class="gs-sub">${esc(track.artist)}</div></div>
            <div class="game-timeline-scroll" role="region" aria-label="Chronological timeline, scroll horizontally for more songs" tabindex="0">
                <ol class="game-timeline">${placed}${slot(timelinePlaced.length)}</ol>
            </div>
            <button type="button" class="game-button game-button-secondary game-change-mode" id="new-game-change-mode">Change mode</button>
        </div>`;
    gameContainer.querySelectorAll('.timeline-slot').forEach(btn => btn.addEventListener('click', handleTimelineSlot));
    document.getElementById('new-game-change-mode')?.addEventListener('click', showStartScreen);
}

function handleTimelineSlot(e) {
    const index = Number(e.currentTarget.dataset.slot);
    const track = currentChallenge.track;
    const value = timelineValue(track);
    const isCorrect = (index === 0 || timelineValue(timelinePlaced[index - 1]) <= value)
        && (index === timelinePlaced.length || value <= timelineValue(timelinePlaced[index]));
    gameContainer.querySelectorAll('.timeline-slot').forEach(btn => {
        btn.removeEventListener('click', handleTimelineSlot);
        btn.disabled = true;
    });
    const changeMode = document.getElementById('new-game-change-mode');
    if (changeMode) changeMode.disabled = true;
    if (isCorrect) { score++; streak++; bestStreak = Math.max(bestStreak, streak); }
    else streak = 0;
    const position = timelinePlaced.findIndex(item => timelineValue(item) > value);
    timelinePlaced.splice(position < 0 ? timelinePlaced.length : position, 0, track);
    showFeedback(isCorrect);
    gameContainer.querySelector('.game-feedback').textContent += ` ${track.name}: ${timelineBasis === 'peak' ? value : formatDate(value)}.`;
    setTimeout(nextRound, 2000);
}

function renderDailyPuzzle() {
    const artistMode = gameType === 'daily-artist';
    const won = dailyGuesses.some(track => track.key === dailyTarget.key);
    const finished = won || dailyGuesses.length >= DAILY_ATTEMPTS;
    const cell = (value, status, category = false) => {
        const labels = { match: 'Match', higher: 'Target is higher ↑', lower: 'Target is lower ↓', different: 'Different', unknown: 'Unavailable' };
        const symbols = { match: '✓', higher: '↑', lower: '↓', different: '≠', unknown: 'Unavailable' };
        const description = escAttr(`${value}: ${labels[status]}`);
        const indicator = category && status !== 'unknown' ? '' : `<small role="img" aria-label="${escAttr(labels[status])}">${symbols[status]}</small>`;
        return `<td class="daily-${status}${category ? ' daily-category' : ''}" aria-label="${description}"><strong>${esc(String(value))}</strong>${indicator}</td>`;
    };
    const rows = dailyGuesses.map(track => {
        const result = artistMode ? compareArtistPuzzleGuess(track, dailyTarget) : compareDailyGuess(track, dailyTarget);
        if (artistMode) {
            return `<tr><th scope="row">${esc(track.name)}</th>
                ${cell(track.plays, result.plays)}${cell(track.trackCount, result.trackCount)}
                ${cell(track.albumCount === null ? 'Unavailable' : track.albumCount, result.albumCount)}
                ${cell(track.activeYears, result.activeYears)}${cell(track.rank, result.rank)}
                ${cell(track.firstYear, result.firstYear)}${cell(track.lastYear, result.lastYear)}</tr>`;
        }
        return `<tr><th scope="row">${esc(track.name)}</th>
            ${cell(track.artist, result.artist, true)}${cell(track.albums.join(' / ') || 'Unavailable', result.album, true)}${cell(track.plays, result.plays)}${cell(track.minutes, result.minutes)}
            ${cell(`${track.skipRate.toFixed(1)}%`, result.skipRate)}${cell(track.avgMinPerPlay.toFixed(2), result.avgMinPerPlay)}
            ${cell(track.firstYear, result.firstYear)}${cell(track.peakYears.join(' / '), result.peakYears)}</tr>`;
    }).join('');
    gameContainer.innerHTML = `
        <div class="game-play-screen daily-puzzle">
            <div class="game-mode-label">🧩 ${artistMode ? 'Artist' : 'Song'} Puzzle</div>
            <h2 class="game-question">Find the ${artistMode ? 'artist' : 'song'}</h2>
            <p class="game-instructions" role="status">${dailyGuesses.length}/${DAILY_ATTEMPTS} guesses${won ? ' · Correct!' : finished ? ` · Answer: ${esc(dailyTarget.name)}${artistMode ? '' : ` — ${esc(dailyTarget.artist)}`}` : ''}</p>
            ${rows ? `<div class="daily-table-wrap" tabindex="0" role="region" aria-label="${artistMode ? 'Artist' : 'Song'} puzzle guesses"><table class="daily-table"><thead><tr><th scope="col">Guess</th>${artistMode ? '<th scope="col">Plays</th><th scope="col">Unique songs</th><th scope="col">Unique albums</th><th scope="col">Active years</th><th scope="col">All-time rank</th><th scope="col">First year</th><th scope="col">Last year</th>' : '<th scope="col">Artist</th><th scope="col">Album</th><th scope="col">Plays</th><th scope="col">Minutes</th><th scope="col">Skip rate</th><th scope="col">Avg min/play</th><th scope="col">First year</th><th scope="col">Peak year</th>'}</tr></thead><tbody>${rows}</tbody></table></div>` : ''}
            ${finished ? '<button type="button" class="game-button" id="daily-retry">New puzzle</button>' : `
                <label for="daily-search">Search for ${artistMode ? 'an artist' : 'a song or artist'}</label>
                <input id="daily-search" type="search" autocomplete="off" placeholder="Type ${artistMode ? 'an artist' : 'a song or artist'}">
                <p class="game-instructions daily-candidate-count" role="status"></p>
                <div class="game-chain-options daily-suggestions" aria-label="${artistMode ? 'Artists' : 'Songs'} to guess"></div>`}
            <button type="button" class="game-button game-button-secondary" id="daily-change-mode">Change mode</button>
        </div>`;
    document.getElementById('daily-retry')?.addEventListener('click', startGame);
    document.getElementById('daily-change-mode')?.addEventListener('click', showStartScreen);
    if (!finished) {
        const input = document.getElementById('daily-search');
        input.addEventListener('input', () => renderDailySuggestions(input.value));
        renderDailySuggestions('');
    }
}

function renderDailySuggestions(query) {
    const suggestions = gameContainer.querySelector('.daily-suggestions');
    const artistMode = gameType === 'daily-artist';
    const candidates = getDailyCandidates(dailyTracks, dailyGuesses, dailyTarget, artistMode);
    gameContainer.querySelector('.daily-candidate-count').textContent = `${candidates.length} ${artistMode ? (candidates.length === 1 ? 'artist matches' : 'artists match') : (candidates.length === 1 ? 'song matches' : 'songs match')} the ${artistMode ? 'plays' : 'plays, minutes, artist and album'} clues`;
    const matches = searchPuzzleCandidates(candidates, query);
    suggestions.innerHTML = matches.length ? matches.map(track =>
        `<button type="button" class="chain-option-btn" data-index="${dailyTracks.indexOf(track)}">${esc(track.name)}${artistMode ? '' : ` <span>— ${esc(track.artist)}</span>`}</button>`
    ).join('') : `<p class="game-instructions">No ${artistMode ? 'artists' : 'songs'} match your search.</p>`;
    suggestions.querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => {
        dailyGuesses.push(dailyTracks[Number(btn.dataset.index)]);
        renderDailyPuzzle();
    }));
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
    const typeNames = { 'higher-lower': '⬆️⬇️ Higher or Lower', 'guess-year': '📅 Guess the Year', 'chain-game': '🔗 Complete the Chain', 'timeline': '⏳ First Listen Order', 'guess-artist': '🎤 Guess the Artist', 'detective': '🔎 Musical Detective', 'timeline-order': '🗓️ Build Your Timeline' };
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

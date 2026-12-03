// js/tabs/deepdive.js — Listening habits, repeat listening and session flow

import * as store from '../store.js';
import { esc, escAttr, formatDate } from '../utils.js';
import { openDetail } from '../detail.js';

let chainType = 'track';
const openSections = new Set();

function detailButton(name, type, artist, content) {
    return `<button type="button" class="deepdive-detail" data-detail-type="${type}" data-detail-name="${escAttr(name)}" data-detail-extra="${escAttr(artist || '')}">${content}</button>`;
}

function rankedList(items, describe) {
    return `<ol class="insight-list">${items.length ? items.map((item, index) => {
        const { name, artist, type, value, note } = describe(item);
        const content = `<span class="il-rank">${index + 1}</span><span class="il-name">${esc(name)}${artist ? `<small>${esc(artist)}</small>` : ''}${note ? `<small>${esc(note)}</small>` : ''}</span><span class="il-val">${esc(value)}</span>`;
        return `<li>${type ? detailButton(name, type, artist, content) : `<div class="deepdive-list-row">${content}</div>`}</li>`;
    }).join('') : '<li class="insight-desc">No qualifying listening in these filters.</li>'}</ol>`;
}

function card(title, description, body) {
    return `<section class="insight-card"><h4>${title}</h4><p class="insight-desc">${description}</p>${body}</section>`;
}

function bars(items) {
    const max = Math.max(...items.map(item => item.value), 1);
    return `<div class="deepdive-bars">${items.map(item => `<div class="deepdive-bar-row"><span>${esc(item.label)}</span><span class="deepdive-bar" aria-hidden="true"><span style="width:${item.value / max * 100}%"></span></span><strong>${esc(item.display)}</strong></div>`).join('')}</div>`;
}

function disclosure(id, title, description, body) {
    return `<details class="deepdive-section" id="${id}" ${openSections.has(id) ? 'open' : ''}><summary><strong>${title}</strong><span>${description}</span></summary>${body}</details>`;
}

export function renderDeepDiveTab() {
    const container = document.getElementById('deepdive-content');
    if (!container) return;
    const music = window.spotifyData.filtered.filter(row => !row.isPodcast && row.trackName);
    if (!music.length) {
        container.innerHTML = '<div class="insight-card"><h2>Deep Dive</h2><p class="insight-desc">No music within the current filters. Adjust the filters to explore your listening.</p></div>';
        return;
    }

    const ins = store.calculateDeepInsights(music);
    const chains = store.calculateListeningChains(music);
    const sessions = chains.sessions;
    const dates = music.map(row => row.date).sort();
    const totalTime = Object.values(ins.timeMap).reduce((sum, minutes) => sum + minutes, 0);
    const timeLabels = { morning: 'Morning (06-12)', afternoon: 'Afternoon (12-18)', evening: 'Evening (18-24)', night: 'Night (00-06)' };
    const rhythm = card('Listening rhythm', 'Share of listening minutes by time of day, not session start time.',
        `<p class="personality-tag">${totalTime ? esc(timeLabels[ins.dominantTime]) : 'No listening minutes'}</p>${bars(Object.entries(ins.timeMap).map(([time, minutes]) => ({
            label: timeLabels[time], value: minutes,
            display: `${Math.round(minutes / 60)} h · ${totalTime ? Math.round(minutes / totalTime * 100) : 0}%`
        })))}`);
    const sessionTotal = sessions.length;
    const longestTracks = sessions.reduce((max, session) => Math.max(max, session.trackCount), 0);
    const longestMinutes = Math.round(sessions.reduce((max, session) => Math.max(max, session.durationMin), 0));
    const sessionStats = [
        ['Sessions', sessionTotal.toLocaleString()],
        ['Plays / session', sessionTotal ? (music.length / sessionTotal).toFixed(1) : '0'],
        ['Minutes / session', sessionTotal ? Math.round(sessions.reduce((sum, session) => sum + session.durationMin, 0) / sessionTotal) : 0],
        ['Most plays in a session', longestTracks],
        ['Most minutes in a session', longestMinutes]
    ];
    const snapshot = card('Session snapshot', 'Music plays are grouped when consecutive timestamps are at most 30 minutes apart. Minutes are actual listening time, not elapsed session length.',
        `<div class="session-stats-grid">${sessionStats.map(([label, value]) => `<div class="session-stat"><div class="ss-val">${value}</div><div class="ss-label">${label}</div></div>`).join('')}</div>`);

    const loyalty = card('Artists across the years', 'Distinct recorded years with listening; not necessarily consecutive years.',
        rankedList(ins.loyalArtists, item => ({ name: item.artist, type: 'artist', value: `${item.years} years`, note: item.yearList.join(', ') })));
    const repeats = card('On repeat', 'Songs played at least 3 times on the same calendar day. Each row is a song-day.',
        rankedList(ins.replayKings, item => ({ name: item.track, artist: item.artist, type: 'track', value: `${item.count} plays`, note: formatDate(item.date) })));
    const skipped = card('Frequently skipped', 'At least 10 plays and 50% marked skipped. This is the recorded skip flag, not an estimate of song completion.',
        rankedList(ins.abandonedTracks, item => ({ name: item.name, artist: item.artist, type: 'track', value: `${item.skipRate}% skipped`, note: `${item.plays} total plays` })));
    const shortListens = card('Frequent short listens', 'At least 20 plays averaging under 2.5 minutes. These may be short songs or partial listens, not necessarily hidden favourites.',
        rankedList(ins.hiddenGems, item => ({ name: item.name, artist: item.artist, type: 'track', value: `${item.plays} plays` })));
    const history = card('Artist variety by year', 'Unique artists in each recorded year; partial years are not normalized.',
        bars(ins.diversityByYear.map(item => ({ label: String(item.year), value: item.uniqueArtists, display: `${item.uniqueArtists} artists` }))))
        + card('Busiest music days', 'Calendar days ranked by music play count, rather than listening minutes.',
            rankedList(ins.topPlayDays, item => ({ name: formatDate(item.date), value: `${item.plays} plays` })));

    container.innerHTML = `
        <div class="deepdive-heading"><h2>Deep Dive</h2><p class="insight-desc">Music within your current filters · ${music.length.toLocaleString()} plays · ${formatDate(dates[0])} - ${formatDate(dates[dates.length - 1])}. Open a song or artist for its full-history detail.</p></div>
        <div class="deepdive-grid">${rhythm}${snapshot}</div>
        <section class="deepdive-section"><h3>Songs &amp; artists</h3><p class="insight-desc">Long-term listening, daily repeats and skip patterns.</p><div class="deepdive-grid">${loyalty}${repeats}${skipped}</div>
            ${disclosure('deepdive-short-listens', 'Frequent short listens', 'A separate listening pattern, not a favourites ranking.', shortListens)}
        </section>
        <section class="deepdive-section"><h3>What comes next?</h3><p class="insight-desc">Changes between consecutive music plays within the same 30-minute session window. Repeats of the same item are excluded. Percentages describe each source item's outgoing changes, not all listening; an album change does not imply album completion.</p>
            <label class="deepdive-flow-control" for="deepdive-chain-type">Transitions<select id="deepdive-chain-type" class="mini-select">${[['track', 'Songs'], ['artist', 'Artists'], ['album', 'Albums']].map(([value, label]) => `<option value="${value}" ${chainType === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
            <div id="deepdive-chains">${buildChainList(chains[`${chainType}Chains`], chainType)}</div>
        </section>
        ${disclosure('deepdive-session-details', 'Session patterns', 'Duration, starting times and the songs that open or close sessions.', buildSessionPatterns(sessions))}
        ${disclosure('deepdive-history', 'More history', 'Yearly artist variety and your busiest music days.', `<div class="deepdive-grid">${history}</div>`)}`;

    function bindDetails(root) {
        root.querySelectorAll('[data-detail-type]').forEach(button => button.addEventListener('click', () => {
            openDetail(button.dataset.detailName, button.dataset.detailType, button.dataset.detailExtra || '', window.spotifyData.full);
        }));
    }
    bindDetails(container);
    container.querySelector('#deepdive-chain-type').addEventListener('change', event => {
        chainType = event.target.value;
        const list = container.querySelector('#deepdive-chains');
        list.innerHTML = buildChainList(chains[`${chainType}Chains`], chainType);
        bindDetails(list);
    });
    container.querySelectorAll('details.deepdive-section').forEach(details => details.addEventListener('toggle', () => {
        if (details.open) openSections.add(details.id);
        else openSections.delete(details.id);
    }));
}

function buildChainList(chains, type) {
    if (!chains.length) return '<p class="insight-desc">No changes between these items within a listening session.</p>';
    return `<ol class="chain-list">${chains.slice(0, 15).map((chain, index) => `<li class="chain-item">
        <span class="chain-rank">${index + 1}</span><div class="chain-flow">
            ${detailButton(chain.from, type, chain.fromArtist, `<span>${esc(chain.from)}</span>${chain.fromArtist ? `<small>${esc(chain.fromArtist)}</small>` : ''}`)}
            <span class="chain-arrow" aria-label="followed by">→</span>
            ${detailButton(chain.to, type, chain.toArtist, `<span>${esc(chain.to)}</span>${chain.toArtist ? `<small>${esc(chain.toArtist)}</small>` : ''}`)}
        </div><div class="chain-stats"><span class="chain-count">${chain.count} times</span><span class="chain-pct">${chain.pct}% from this source</span></div>
    </li>`).join('')}</ol>`;
}

function buildSessionPatterns(sessions) {
    if (!sessions.length) return '<p class="insight-desc">No listening sessions within these filters.</p>';
    const buckets = [
        { label: 'Under 5 min', max: 5, value: 0 }, { label: '5-15 min', max: 15, value: 0 },
        { label: '15-30 min', max: 30, value: 0 }, { label: '30-60 min', max: 60, value: 0 },
        { label: '1-2 hours', max: 120, value: 0 }, { label: '2+ hours', max: Infinity, value: 0 }
    ];
    const starts = { Morning: 0, Afternoon: 0, Evening: 0, Night: 0 };
    const endpoints = { first: new Map(), last: new Map() };
    sessions.forEach(session => {
        buckets.find(bucket => session.durationMin < bucket.max).value++;
        const hour = session.tracks[0].hour;
        starts[hour < 6 ? 'Night' : hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening']++;
        for (const [side, track] of [['first', session.tracks[0]], ['last', session.tracks[session.tracks.length - 1]]]) {
            const key = JSON.stringify([track.trackName, track.artistName]);
            if (!endpoints[side].has(key)) endpoints[side].set(key, { name: track.trackName, artist: track.artistName, count: 0 });
            endpoints[side].get(key).count++;
        }
    });
    const endpointsList = side => rankedList([...endpoints[side].values()].sort((a, b) => b.count - a.count).slice(0, 8),
        item => ({ ...item, type: 'track', value: `${item.count} sessions` }));
    return `<div class="deepdive-grid">${card('Session listening time', 'Total listened minutes per session, including single-play sessions.',
        bars(buckets.map(bucket => ({ ...bucket, display: `${bucket.value} sessions` }))))}
        ${card('When sessions start', 'Share of sessions by the first play time. Different from the listening-minute distribution above.',
            bars(Object.entries(starts).map(([label, value]) => ({ label, value, display: `${value} · ${Math.round(value / sessions.length * 100)}%` }))))}
        ${card('Session openers', 'The first song in each recorded session.', endpointsList('first'))}
        ${card('Session closers', 'The last recorded song in each session; this does not imply it was completed.', endpointsList('last'))}
    </div>`;
}

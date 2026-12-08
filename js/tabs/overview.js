// js/tabs/overview.js — Overview tab: KPIs, top lists, timeline, fun facts

import * as store from '../store.js';
import * as charts from '../charts.js';
import { esc, escAttr, formatDate } from '../utils.js';
import { openDetail } from '../detail.js';

let currentTimelineUnit = 'week';
let currentTimelineMetric = 'plays';
let topTracksN = 10;
let topArtistsN = 10;
let topAlbumsN = 10;
let tracksSortBy = 'plays';
let artistsSortBy = 'plays';
let albumsSortBy = 'plays';
let configuredTopN = null;
let configuredData = null;
let recentPeriod = 'month';
let rankingMode = 'accumulated';
let rankingYear = 'all';
let rankingEntity = 'artistName';
let rankingMetric = 'plays';

export function renderOverview() {
    const nextTopN = store.getConfig().topN;
    const fullData = window.spotifyData.full;
    if (configuredData !== fullData) {
        currentTimelineUnit = 'week';
        currentTimelineMetric = 'plays';
        tracksSortBy = 'plays';
        artistsSortBy = 'plays';
        albumsSortBy = 'plays';
        recentPeriod = 'month';
        rankingMode = 'accumulated';
        rankingYear = 'all';
        rankingEntity = 'artistName';
        rankingMetric = 'plays';
    }
    if (configuredTopN !== nextTopN || configuredData !== fullData) {
        topTracksN = nextTopN;
        topArtistsN = nextTopN;
        topAlbumsN = nextTopN;
        configuredTopN = nextTopN;
        configuredData = fullData;
    }
    const data = window.spotifyData.filtered;
    renderKPIs(data);
    renderRecentListening(data);
    renderFunFacts(data);
    renderTopLists(data);
    updateTimelineChart();
    setupTimelineControls();
    setupTopNControls();
}

function bindOverviewDetails(root) {
    root.querySelectorAll('[data-detail-type]').forEach(button => button.addEventListener('click', () => {
        openDetail(button.dataset.detailName, button.dataset.detailType, button.dataset.detailExtra || '', window.spotifyData.full);
    }));
}

function buildMovementList(title, items, type, direction, baselineAvailable, share = false) {
    const color = direction === 'up' ? 'ranking-up' : 'ranking-down';
    const arrow = direction === 'up' ? '▲' : '▼';
    return `<section class="overview-movers-card"><h4 class="${color}">${arrow} ${title}</h4>
        ${items.length ? `<ol class="overview-movers-list">${items.map(item => {
            const value = share ? `${item.gain > 0 ? '+' : ''}${item.gain.toFixed(1)} pp`
                : item.movement === 'out' ? 'Out' : `${item.change > 0 ? '+' : ''}${item.change}`;
            const note = share ? `${item.previousShare.toFixed(1)}% → ${item.share.toFixed(1)}% of music plays`
                : `#${item.previousRank} → ${item.rank === null ? 'Not ranked' : `#${item.rank}`}`;
            return `<li><button type="button" class="overview-mover" data-detail-type="${type}" data-detail-name="${escAttr(item.name)}" data-detail-extra="${escAttr(item.artistName || '')}">
                <span class="overview-mover-name"><strong>${esc(item.name)}</strong>${type !== 'artist' ? `<small>${esc(item.artistName || '')}</small>` : ''}<small>${note}</small></span>
                <span class="overview-mover-badge ${color}">${arrow} ${value}${share || item.movement === 'out' ? '' : `<small>${Math.abs(item.change) === 1 ? 'position' : 'positions'}</small>`}</span>
            </button></li>`;
        }).join('')}</ol>` : `<p class="overview-chart-note">${baselineAvailable ? 'No comparable movements among relevant items.' : 'No previous ranking data to compare.'}</p>`}
    </section>`;
}

function renderRecentListening(data) {
    const section = document.getElementById('overview-recent');
    if (!section) return;
    const insights = store.calculateRecentListeningInsights(data, recentPeriod);
    section.hidden = !insights;
    if (!insights) return;
    const cards = document.getElementById('overview-recent-cards');
    const card = (label, entity, type, description, emptyTitle) => {
        const attrs = entity ? `type="button" data-detail-type="${type}" data-detail-name="${escAttr(entity.name)}" data-detail-extra="${escAttr(entity.artistName || '')}"` : '';
        const tag = entity ? 'button' : 'div';
        return `<${tag} class="overview-recent-card" ${attrs}><span>${label}</span><strong>${esc(entity?.name || emptyTitle)}</strong><small>${description}</small></${tag}>`;
    };
    cards.innerHTML = buildMovementList('Top 3 artist share gains', insights.risers, 'artist', 'up', insights.baselineAvailable, true)
        + buildMovementList('Top 3 artist share losses', insights.fallers, 'artist', 'down', insights.baselineAvailable, true)
        + card('Your obsession', insights.obsession, 'track', insights.obsession ? `${insights.obsession.share.toFixed(1)}% of music plays in this ${recentPeriod} · ${insights.obsession.plays.toLocaleString()} plays · ${esc(insights.obsession.artistName)}` : '', 'No song data')
        + card('Leader change', insights.leader, 'artist', insights.tiedLeaders ? 'Several artists share first place; no unique leader.'
            : !insights.baselineAvailable ? 'No previous period data to establish a change.'
                : insights.leaderChanged ? `New #1 by plays. Previously: ${esc(insights.previousLeaders.join(', '))}` : 'Still #1 by plays; no leader change.',
        insights.tiedLeaders ? 'Tied at #1' : 'No artist data');
    bindOverviewDetails(cards);
    document.getElementById('overview-recent-note').textContent = `By music plays, within dashboard filters. Latest data: ${formatDate(insights.asOf)}. Current ${recentPeriod}: ${formatDate(insights.start)} through that date; compared with the preceding calendar ${recentPeriod} starting ${formatDate(insights.previousStart)}. Biggest share gains and losses among artists ranked in the top 25 before or after. pp = percentage points, not percentage growth. Period lengths may differ.`;
    const details = document.getElementById('overview-ranking-changes');
    const yearSelect = document.getElementById('overview-ranking-year');
    const years = [...new Set(data.filter(row => !row.isPodcast && row.trackName).map(row => row.year))].sort((a, b) => b - a);
    yearSelect.innerHTML = '<option value="all">All time</option>' + years.map(year => `<option value="${year}">${year} annual</option>`).join('');
    if (rankingYear !== 'all' && !years.includes(Number(rankingYear))) rankingYear = 'all';
    const renderChanges = () => {
        if (!details.open) return;
        const result = store.calculateRankingMovement(data, rankingEntity, rankingMetric, {
            period: recentPeriod, mode: rankingMode, year: rankingYear === 'all' ? null : Number(rankingYear)
        });
        const type = { artistName: 'artist', trackName: 'track', albumName: 'album' }[rankingEntity];
        const periodResult = rankingMode === 'period' ? result : store.calculateRankingMovement(data, rankingEntity, rankingMetric, {
            period: recentPeriod, mode: 'period', year: rankingYear === 'all' ? null : Number(rankingYear)
        });
        const allTimeResult = rankingMode === 'accumulated' && rankingYear === 'all' ? result
            : store.calculateRankingMovement(data, rankingEntity, rankingMetric, { period: recentPeriod });
        const highlights = document.getElementById('overview-ranking-highlights');
        highlights.innerHTML = [[`This ${recentPeriod} vs previous ${recentPeriod}`, periodResult], ['All-time ranking movement', allTimeResult]]
            .map(([title, movement]) => `<section class="overview-movement-scope"><h4>${title}</h4>
                <p class="overview-chart-note">${movement.mode === 'period' ? `Period starting ${formatDate(movement.start)}, as of ${formatDate(movement.asOf)}.` : `Accumulated through ${formatDate(movement.asOf)}, compared with the ranking before ${formatDate(movement.start)}.`}</p>
                <div class="overview-movement-columns">
                    ${buildMovementList('Top 3 rises', movement.risers, type, 'up', movement.baselineAvailable)}
                    ${buildMovementList('Top 3 falls', movement.fallers, type, 'down', movement.baselineAvailable)}
                </div></section>`).join('');
        bindOverviewDetails(highlights);
        const note = rankingMode === 'accumulated'
            ? `Accumulated ${rankingYear === 'all' ? 'all-time' : rankingYear} ranking at ${formatDate(result.asOf)} vs the snapshot before ${formatDate(result.start)}.`
            : `Calendar ${recentPeriod} starting ${formatDate(result.start)} through ${formatDate(result.asOf)} vs the preceding ${recentPeriod} starting ${formatDate(result.previousStart)}. Year selection sets the snapshot date; comparisons can cross year boundaries.`;
        document.getElementById('overview-ranking-note').textContent = `${note} Highlights require a top 25 position before or after; declines include items no longer ranked. Gains need a previous rank; new entries are listed in the top 10 table. Equal values share a rank. New = absent from the previous ranking; n/a = no baseline. ${rankingMetric === 'points' ? 'Top list points are recalculated within each snapshot; boundary weeks may be partial.' : ''}`;
        document.getElementById('overview-ranking-caption').textContent = `Top 10 by ${rankingMetric} · ${rankingMode === 'accumulated' ? 'Accumulated' : 'Period comparison'}`;
        const rows = document.getElementById('overview-ranking-rows');
        rows.innerHTML = result.items.length ? result.items.map(item => {
            const change = item.movement === 'new' ? 'New' : item.movement === 'no-baseline' ? 'n/a' : item.change > 0 ? `+${item.change}` : item.change < 0 ? String(item.change) : '=';
            return `<tr><td>#${item.rank}</td><td class="${item.change > 0 ? 'ranking-up' : item.change < 0 ? 'ranking-down' : ''}">${change}</td><th scope="row"><button type="button" class="overview-detail-link" data-detail-type="${type}" data-detail-name="${escAttr(item.name)}" data-detail-extra="${escAttr(item.artistName || '')}">${esc(item.name)}${type === 'artist' ? '' : `<small>${esc(item.artistName)}</small>`}</button></th><td>${item.previousRank === null ? '-' : `#${item.previousRank}`}</td><td>${item[rankingMetric].toLocaleString()}</td></tr>`;
        }).join('') : '<tr><td colspan="5">No ranked items in this snapshot.</td></tr>';
        bindOverviewDetails(rows);
    };
    setupSortSelect('overview-recent-period', recentPeriod, value => { recentPeriod = value; renderRecentListening(data); });
    for (const [id, value, update] of [
        ['overview-ranking-mode', rankingMode, value => { rankingMode = value; }],
        ['overview-ranking-year', rankingYear, value => { rankingYear = value; }],
        ['overview-ranking-entity', rankingEntity, value => { rankingEntity = value; }],
        ['overview-ranking-metric', rankingMetric, value => { rankingMetric = value; }]
    ]) setupSortSelect(id, value, next => { update(next); renderChanges(); });
    details.ontoggle = renderChanges;
    renderChanges();
}

function renderKPIs(data) {
    const k = store.calculateGlobalKPIs(data);
    const grid = document.getElementById('kpi-grid');
    if (!grid) return;
    const fmt = n => Number(n).toLocaleString();
    if (!data.length) {
        grid.innerHTML = '<div class="empty-state"><strong>No plays match the current filters.</strong><span>Reset or broaden the filters to see your overview again.</span></div>';
        return;
    }

    // Extra computed KPIs
    const music = data.filter(d => !d.isPodcast && d.trackName);
    const playsPerTrack = k.uniqueTracks ? (music.length / k.uniqueTracks).toFixed(1) : '0';
    const discoveryRate = k.totalPlays && k.uniqueTracks ? ((k.uniqueTracks / music.length) * 100).toFixed(1) : '0';

    grid.innerHTML = `
        <div class="kpi-card"><div class="kpi-icon">▶</div><h4>Total Plays</h4><div class="kpi-value">${fmt(k.totalPlays)}</div><div class="kpi-sub">${fmt(k.totalMinutes)} minutes</div></div>
        <div class="kpi-card"><div class="kpi-icon">⏱</div><h4>Total Hours</h4><div class="kpi-value">${fmt(k.totalHours)}</div><div class="kpi-sub">${fmt(k.totalDays)} full days</div></div>
        <div class="kpi-card"><div class="kpi-icon">🎵</div><h4>Unique Tracks</h4><div class="kpi-value">${fmt(k.uniqueTracks)}</div><div class="kpi-sub">across ${fmt(k.uniqueAlbums)} albums</div></div>
        <div class="kpi-card"><div class="kpi-icon">🎤</div><h4>Unique Artists</h4><div class="kpi-value">${fmt(k.uniqueArtists)}</div><div class="kpi-sub">artists discovered</div></div>
        <div class="kpi-card"><div class="kpi-icon">📅</div><h4>Active Days</h4><div class="kpi-value">${fmt(k.activeDays)}</div><div class="kpi-sub">${fmt(k.avgPerDay)} min/day avg</div></div>
        <div class="kpi-card"><div class="kpi-icon">⏭</div><h4>Skip Rate</h4><div class="kpi-value">${k.skipRate}%</div><div class="kpi-sub">${fmt(k.skipped)} skipped plays</div></div>
        <div class="kpi-card"><div class="kpi-icon">🏆</div><h4>Best Day Ever</h4><div class="kpi-value">${fmt(k.maxDayMinutes)}</div><div class="kpi-sub">min on ${formatDate(k.maxDay) || '—'}</div></div>
        <div class="kpi-card"><div class="kpi-icon">📆</div><h4>Time Span</h4><div class="kpi-value">${k.years ? k.years.length : '?'}</div><div class="kpi-sub">${formatDate(k.firstDate)} → ${formatDate(k.lastDate)}</div></div>
        <div class="kpi-card"><div class="kpi-icon">🔄</div><h4>Plays / Track</h4><div class="kpi-value">${playsPerTrack}</div><div class="kpi-sub">average replay rate</div></div>
        <div class="kpi-card"><div class="kpi-icon">🌱</div><h4>Discovery Rate</h4><div class="kpi-value">${discoveryRate}%</div><div class="kpi-sub">of plays are unique tracks</div></div>
    `;
}

function renderFunFacts(data) {
    let container = document.getElementById('overview-fun-facts');
    if (!container) {
        const overview = document.getElementById('overview-tab');
        if (!overview) return;
        container = document.createElement('div');
        container.id = 'overview-fun-facts';
        container.className = 'overview-fun-facts';
        overview.appendChild(container);
    }

    const music = data.filter(d => !d.isPodcast && d.trackName);
    if (!music.length) { container.innerHTML = ''; return; }

    // Compute fun facts from raw data
    const facts = [];

    // 1. Total minutes as real-world comparison
    const totalMin = music.reduce((s, d) => s + d.durationMin, 0);
    const flights = (totalMin / (480)).toFixed(0); // NYC-London ~8h
    facts.push({ icon: '✈️', text: `Your listening time equals <strong>${flights}</strong> New York → London flights` });

    // 2. Most played hour
    const hourMap = {};
    music.forEach(d => { hourMap[d.hour] = (hourMap[d.hour] || 0) + 1; });
    const peakHour = Object.entries(hourMap).sort((a, b) => b[1] - a[1])[0];
    if (peakHour) facts.push({ icon: '🕐', text: `Your peak hour is <strong>${peakHour[0]}:00</strong> with ${Number(peakHour[1]).toLocaleString()} plays` });

    // 3. Most listened day of week (weekday: Mon=0 .. Sun=6)
    const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const dowMap = {};
    music.forEach(d => { dowMap[d.weekday] = (dowMap[d.weekday] || 0) + d.durationMin; });
    const peakDay = Object.entries(dowMap).sort((a, b) => b[1] - a[1])[0];
    if (peakDay) facts.push({ icon: '📅', text: `<strong>${dayNames[peakDay[0]]}</strong> is your most musical day (${Math.round(peakDay[1]).toLocaleString()} min total)` });

    // 4. Longest single track play
    const longest = music.reduce((best, d) => d.durationMin > best.durationMin ? d : best, music[0]);
    if (longest) facts.push({ icon: '⏰', text: `Longest play: <strong>${esc(longest.trackName)}</strong> — ${Math.round(longest.durationMin)} min` });

    // 5. One-hit wonders count
    const artistTrackMap = {};
    music.forEach(d => {
        store.getArtistNames(d).forEach(artist => {
            if (!artistTrackMap[artist]) artistTrackMap[artist] = new Set();
            artistTrackMap[artist].add(d.trackName);
        });
    });
    const oneHits = Object.values(artistTrackMap).filter(s => s.size === 1).length;
    const totalArtists = Object.keys(artistTrackMap).length;
    if (totalArtists) facts.push({ icon: '🎯', text: `<strong>${oneHits}</strong> of ${totalArtists} artists have only 1 track played (${((oneHits / totalArtists) * 100).toFixed(0)}%)` });

    // 6. Weekend vs weekday (weekday field: Mon=0..Sun=6, so Sat=5, Sun=6)
    const weekendMin = music.filter(d => d.weekday >= 5).reduce((s, d) => s + d.durationMin, 0);
    const weekdayMin = totalMin - weekendMin;
    const weekendPct = ((weekendMin / totalMin) * 100).toFixed(0);
    facts.push({ icon: weekendMin > weekdayMin * (2 / 5) ? '🎉' : '💼', text: `Weekend listening: <strong>${weekendPct}%</strong> of total (${Math.round(weekendMin).toLocaleString()} min)` });

    container.innerHTML = `
        <h3>💡 Quick Facts</h3>
        <div class="fun-facts-grid">
            ${facts.map(f => `<div class="fun-fact-card"><span class="ff-icon">${f.icon}</span><span class="ff-text">${f.text}</span></div>`).join('')}
        </div>`;
}

function renderTopLists(data) {
    const tracks = store.calculateTopItems(data, 'trackName', tracksSortBy, topTracksN);
    const artists = store.calculateTopItems(data, 'artistName', artistsSortBy, topArtistsN);
    const albums = store.calculateTopItems(data, 'albumName', albumsSortBy, topAlbumsN);
    renderTopListInto('top-tracks-table', tracks, 'track', tracksSortBy);
    renderTopListInto('top-artists-table', artists, 'artist', artistsSortBy);
    renderTopListInto('top-albums-table', albums, 'album', albumsSortBy);
}

function renderTopListInto(containerId, items, type, sortBy) {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (!items.length) { el.innerHTML = '<p style="color:var(--text-muted);padding:1rem">No data</p>'; return; }
    const maxVal = items[0][sortBy] || 1;
    el.innerHTML = items.map((item, i) => {
        const mainVal = sortBy === 'minutes' ? `${item.minutes.toLocaleString()} min`
            : sortBy === 'points' ? `${item.points.toLocaleString()} pts`
                : `${item.plays.toLocaleString()} plays`;
        const subVal = sortBy === 'minutes' ? `${item.plays.toLocaleString()} plays · ${item.points.toLocaleString()} pts`
            : sortBy === 'points' ? `${item.plays.toLocaleString()} plays · ${item.minutes.toLocaleString()} min`
                : `${item.minutes.toLocaleString()} min · ${item.points.toLocaleString()} pts`;
        const pct = Math.round((item[sortBy] / maxVal) * 100);
        let sub = '';
        if (type === 'track' || type === 'album') sub = item.artistName || '';
        const nameAttr = escAttr(item.name);
        const extraAttr = escAttr(type !== 'artist' ? (item.artistName || '') : '');
        return `<button type="button" class="top-item" data-type="${type}" data-name="${nameAttr}" data-extra="${extraAttr}" title="Click to explore ${nameAttr}">
            <span class="rank">${i + 1}</span>
            <div class="item-details"><div class="item-name">${esc(item.name)}</div>${sub ? `<div class="item-sub">${esc(sub)}</div>` : ''}</div>
            <div class="item-bar-wrap"><div class="item-bar" style="width:${pct}%"></div></div>
            <div class="item-metrics"><div class="item-metric-main">${mainVal}</div><div class="item-metric-sub">${subVal}</div></div>
        </button>`;
    }).join('');
    el.querySelectorAll('.top-item').forEach(row => {
        row.addEventListener('click', () => openDetail(row.dataset.name, row.dataset.type, row.dataset.extra, window.spotifyData.full));
    });
}

function updateTimelineChart() {
    const data = store.calculateAggregatedTimeline(window.spotifyData.filtered, currentTimelineUnit, currentTimelineMetric);
    charts.renderTimelineChart(data, currentTimelineUnit, currentTimelineMetric);
    const note = document.getElementById('timeline-metric-note');
    if (note) note.textContent = currentTimelineMetric === 'points'
        ? 'Total song points awarded using Top lists weekly scoring within each period. Boundary weeks may be partial; podcasts do not earn points.'
        : 'All filtered listening, including podcasts. Change the metric or period to explore your activity.';
}

function setupTimelineControls() {
    document.querySelectorAll('.time-agg-btn').forEach(btn => {
        const clone = btn.cloneNode(true);
        btn.replaceWith(clone);
    });
    document.querySelectorAll('.time-agg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.unit === currentTimelineUnit);
        btn.setAttribute('aria-pressed', String(btn.dataset.unit === currentTimelineUnit));
        btn.addEventListener('click', () => {
            currentTimelineUnit = btn.dataset.unit;
            document.querySelectorAll('.time-agg-btn').forEach(b => {
                b.classList.toggle('active', b === btn);
                b.setAttribute('aria-pressed', String(b === btn));
            });
            updateTimelineChart();
        });
    });
    setupSortSelect('timeline-metric', currentTimelineMetric, value => {
        currentTimelineMetric = value;
        updateTimelineChart();
    });
}

function setupTopNControls() {
    setupTopNFor('top-tracks-table', n => { topTracksN = n; renderTopLists(window.spotifyData.filtered); });
    setupTopNFor('top-artists-table', n => { topArtistsN = n; renderTopLists(window.spotifyData.filtered); });
    setupTopNFor('top-albums-table', n => { topAlbumsN = n; renderTopLists(window.spotifyData.filtered); });
    setupSortSelect('tracks-sort-by', tracksSortBy, v => { tracksSortBy = v; renderTopLists(window.spotifyData.filtered); });
    setupSortSelect('artists-sort-by', artistsSortBy, v => { artistsSortBy = v; renderTopLists(window.spotifyData.filtered); });
    setupSortSelect('albums-sort-by', albumsSortBy, v => { albumsSortBy = v; renderTopLists(window.spotifyData.filtered); });
}

function setupTopNFor(tableId, onChange) {
    const card = document.getElementById(tableId)?.closest('.chart-container');
    if (!card) return;
    const activeN = tableId === 'top-tracks-table' ? topTracksN
        : tableId === 'top-artists-table' ? topArtistsN
            : topAlbumsN;
    card.querySelectorAll('.top-n-btn').forEach(btn => { const c = btn.cloneNode(true); btn.replaceWith(c); });
    card.querySelectorAll('.top-n-btn').forEach(btn => {
        btn.classList.toggle('active', Number.parseInt(btn.dataset.n, 10) === activeN);
        btn.setAttribute('aria-pressed', String(Number.parseInt(btn.dataset.n, 10) === activeN));
        btn.addEventListener('click', () => {
            card.querySelectorAll('.top-n-btn').forEach(b => {
                b.classList.toggle('active', b === btn);
                b.setAttribute('aria-pressed', String(b === btn));
            });
            onChange(parseInt(btn.dataset.n));
        });
    });
}

function setupSortSelect(selectId, value, onChange) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const clone = sel.cloneNode(true);
    clone.value = value;
    sel.replaceWith(clone);
    document.getElementById(selectId).addEventListener('change', e => onChange(e.target.value));
}

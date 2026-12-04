// js/tabs/compare.js — Compare listening entities and years

import * as store from '../store.js';
import * as charts from '../charts.js';
import { esc, formatDate } from '../utils.js';

let compareArtistA = '';
let compareArtistB = '';
let compareRaceMetric = 'minutes';
let compareStrictMode = false;
let compareWeights = {};
let compareType = 'artist';
const entitySelections = new Map();
const compareOpenSections = new Set();
const compareChartIds = ['compare-race-chart', 'compare-monthly-chart', 'compare-hour-chart', 'compare-weekday-chart', 'compare-daypart-chart'];

function comparisonTypeHTML() {
    return `<div class="compare-header"><div class="compare-control"><label for="compare-type">Compare</label><select id="compare-type">${[['artist', 'Artists'], ['track', 'Songs'], ['album', 'Albums'], ['year', 'Years']].map(([value, label]) => `<option value="${value}" ${compareType === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div></div>`;
}

function bindComparisonType(container) {
    container.querySelector('#compare-type')?.addEventListener('change', event => {
        compareType = event.target.value;
        renderCompareTab();
    });
}

function comparisonMetricHTML(metrics) {
    return metrics.map(({ label, a, b, unit = '', note }) => {
        const total = a + b;
        const shareA = total ? a / total * 100 : 0;
        const shareB = total ? 100 - shareA : 0;
        return `<div class="compare-metric-row">
            <div class="compare-metric-heading"><span>${esc(label)}</span>${note ? `<small>${esc(note)}</small>` : ''}</div>
            <div class="compare-metric-values"><strong>${a.toLocaleString()}${unit}</strong><strong>${b.toLocaleString()}${unit}</strong></div>
            <div class="compare-metric-bar" aria-hidden="true"><span class="compare-metric-a" style="width:${shareA}%"></span><span class="compare-metric-b" style="width:${shareB}%"></span></div>
        </div>`;
    }).join('');
}

function renderEntityComparison(container) {
    const data = compareType === 'year' ? window.spotifyData.full : window.spotifyData.filtered;
    const entities = store.getComparisonOptions(data, compareType);
    const typeLabel = { track: 'Song', album: 'Album', year: 'Year' }[compareType];
    if (entities.length < 2) {
        container.innerHTML = `${comparisonTypeHTML()}<p class="compare-note">Need at least two ${typeLabel.toLowerCase()}s ${compareType === 'year' ? 'in the imported music history' : 'within the current filters'}.</p>`;
        bindComparisonType(container);
        return;
    }
    if (!entitySelections.has(compareType)) entitySelections.set(compareType, { a: '', b: '', metric: 'plays' });
    const selection = entitySelections.get(compareType);
    if (!entities.some(entity => entity.key === selection.a)) selection.a = entities[0].key;
    if (!entities.some(entity => entity.key === selection.b) || selection.a === selection.b) selection.b = entities.find(entity => entity.key !== selection.a).key;
    const cmp = store.calculateEntityComparison(data, compareType, selection.a, selection.b);
    const optionHTML = entities.map(entity => `<option value="${esc(entity.key)}">${esc(entity.label)}</option>`).join('');
    const A = cmp.summaryA, B = cmp.summaryB;
    const metrics = comparisonMetricHTML([
        { label: 'Plays', a: A.totalPlays, b: B.totalPlays },
        { label: 'Listening time', a: A.totalMinutes, b: B.totalMinutes, unit: ' min' },
        { label: 'Active days', a: A.activeDays, b: B.activeDays },
        { label: 'Skip rate', a: Number(A.skipRate), b: Number(B.skipRate), unit: '%', note: 'Lower is better' },
        { label: 'Unique tracks', a: A.uniqueTracks, b: B.uniqueTracks },
        { label: 'Minutes / active day', a: A.avgPerDay, b: B.avgPerDay }
    ]);
    container.innerHTML = `${comparisonTypeHTML()}
        <div class="compare-header"><div class="compare-selectors">
            <div class="compare-control"><label for="compare-entity-a">${typeLabel} A</label><select id="compare-entity-a">${optionHTML}</select></div>
            <div class="compare-control"><label for="compare-entity-b">${typeLabel} B</label><select id="compare-entity-b">${optionHTML}</select></div>
            <button type="button" id="compare-entity-swap" class="secondary-btn">Swap</button>
        </div></div>
        <section class="compare-overview">
            <div class="compare-section-heading"><h2>At a glance</h2><p>${compareType === 'year' ? 'Full imported music history: all dashboard filters are ignored. Years align January to December; totals reflect available data, not matched durations.' : 'Music within your current dashboard filters. Songs and albums are distinguished by artist.'} Bar widths compare the two values.</p></div>
            <div class="compare-artist-key"><strong class="compare-key-a">${esc(cmp.a.label)}</strong><span>VS</span><strong class="compare-key-b">${esc(cmp.b.label)}</strong></div>
            <div class="compare-metrics">${metrics}</div>
            <p class="compare-note">Available listening: ${esc(cmp.a.label)} ${formatDate(A.firstDate)} - ${formatDate(A.lastDate)}; ${esc(cmp.b.label)} ${formatDate(B.firstDate)} - ${formatDate(B.lastDate)}. ${cmp.sharedTracks} shared songs (artist-qualified).</p>
        </section>
        <section class="chart-container compare-race">
            <div class="compare-chart-heading"><h3>Listening evolution</h3><div class="compare-control"><label for="compare-entity-metric">Show</label><select id="compare-entity-metric"><option value="plays">Plays</option><option value="minutes">Minutes</option></select></div></div>
            <p class="compare-note">Cumulative totals at each month end, including months without listening.</p>
            <div class="chart-wrapper"><canvas id="compare-race-chart" role="img" aria-label="Cumulative listening comparison"></canvas></div>
        </section>
        <section class="chart-container"><h3>Monthly listening</h3><div class="chart-wrapper"><canvas id="compare-monthly-chart" role="img" aria-label="Monthly listening comparison"></canvas></div></section>`;
    bindComparisonType(container);
    for (const [id, side] of [['compare-entity-a', 'a'], ['compare-entity-b', 'b']]) {
        const select = container.querySelector(`#${id}`);
        select.value = selection[side];
        select.addEventListener('change', event => {
            selection[side] = event.target.value;
            const other = side === 'a' ? 'b' : 'a';
            if (selection.a === selection.b) selection[other] = entities.find(entity => entity.key !== selection[side]).key;
            renderCompareTab();
        });
    }
    const metric = container.querySelector('#compare-entity-metric');
    metric.value = selection.metric;
    metric.addEventListener('change', event => { selection.metric = event.target.value; renderCompareTab(); });
    container.querySelector('#compare-entity-swap').addEventListener('click', () => {
        [selection.a, selection.b] = [selection.b, selection.a];
        renderCompareTab();
    });
    const label = selection.metric === 'plays' ? 'Plays' : 'Minutes';
    charts.renderCompareRaceChart('compare-race-chart', cmp.labels, cmp.seriesA[selection.metric].cumulative, cmp.seriesB[selection.metric].cumulative, cmp.a.label, cmp.b.label, `Cumulative ${label}`);
    charts.renderCompareGroupedBar('compare-monthly-chart', cmp.labels, cmp.seriesA[selection.metric].monthly, cmp.seriesB[selection.metric].monthly, cmp.a.label, cmp.b.label, label);
}

export function renderCompareTab() {
    const container = document.getElementById('compare-content');
    if (!container) return;
    charts.destroyCharts(compareChartIds);
    if (compareType !== 'artist') { renderEntityComparison(container); return; }
    const data = (window.spotifyData?.filtered || []).filter(d => !d.isPodcast && d.trackName);
    if (!data.length) { container.innerHTML = `${comparisonTypeHTML()}<p class="compare-note">No music data available.</p>`; bindComparisonType(container); return; }

    const artistCounts = {};
    data.forEach(d => store.getArtistNames(d).forEach(name => { artistCounts[name] = (artistCounts[name] || 0) + 1; }));
    const artists = Object.entries(artistCounts).sort((a, b) => b[1] - a[1]).map(([name]) => name);

    if (!compareArtistA || !artists.includes(compareArtistA)) compareArtistA = artists[0] || '';
    if (!compareArtistB || !artists.includes(compareArtistB) || compareArtistB === compareArtistA) compareArtistB = artists.find(a => a !== compareArtistA) || artists[0] || '';
    if (!compareArtistA || !compareArtistB || compareArtistA === compareArtistB) { container.innerHTML = `${comparisonTypeHTML()}<p class="compare-note">Need at least two artists.</p>`; bindComparisonType(container); return; }

    const cmp = store.calculateArtistComparison(data, compareArtistA, compareArtistB, { strictWinnerMode: compareStrictMode, weights: compareWeights });
    if (!cmp) { container.innerHTML = '<p style="color:var(--text-muted);padding:1rem">Comparison could not be generated.</p>'; return; }
    if (!Object.keys(compareWeights).length) cmp.scorecard.forEach(row => { compareWeights[row.key] = row.weight; });

    const winnerLabel = cmp.winner === 'A' ? cmp.artistA : cmp.winner === 'B' ? cmp.artistB : 'Tie';
    const winnerClass = cmp.winner === 'A' ? 'compare-winner-a' : cmp.winner === 'B' ? 'compare-winner-b' : 'compare-winner-tie';
    const weightedWinnerLabel = cmp.weightedWinner === 'A' ? cmp.artistA : cmp.weightedWinner === 'B' ? cmp.artistB : 'Tie';
    const weightedWinnerClass = cmp.weightedWinner === 'A' ? 'compare-winner-a' : cmp.weightedWinner === 'B' ? 'compare-winner-b' : 'compare-winner-tie';
    const optionHtml = artists.map(name => `<option value="${esc(name)}">${esc(name)}</option>`).join('');

    const scoreRows = cmp.scorecard.map(row => {
        const aVal = typeof row.a === 'number' ? row.a.toLocaleString() : row.a;
        const bVal = typeof row.b === 'number' ? row.b.toLocaleString() : row.b;
        const verdict = row.winner === 'A' ? cmp.artistA : row.winner === 'B' ? cmp.artistB : 'Draw';
        const cls = row.winner === 'A' ? 'compare-row-win-a' : row.winner === 'B' ? 'compare-row-win-b' : 'compare-row-draw';
        return `<tr class="${cls}"><td>${esc(row.label)}</td><td>${aVal}</td><td>${bVal}</td><td>${row.weight}</td><td>${esc(verdict)}</td></tr>`;
    }).join('');

    const weightRows = cmp.scorecard.map(row => `<div class="compare-weight-row"><span>${esc(row.label)}</span><input type="number" min="0" step="0.25" data-weight-key="${row.key}" value="${Number(compareWeights[row.key] ?? row.weight)}"></div>`).join('');

    const weeklyRows = cmp.duel.weekly.slice().reverse().slice(0, 24).map(w => `<tr><td>${formatDate(w.week)}</td><td>${w.aMinutes}</td><td>${w.bMinutes}</td><td>${w.winner === 'A' ? esc(cmp.artistA) : w.winner === 'B' ? esc(cmp.artistB) : 'Tie'}</td></tr>`).join('');

    const aData = data.filter(d => store.getArtistNames(d).includes(compareArtistA));
    const bData = data.filter(d => store.getArtistNames(d).includes(compareArtistB));
    const aAlbums = new Set(aData.map(d => d.albumName).filter(Boolean));
    const bAlbums = new Set(bData.map(d => d.albumName).filter(Boolean));
    const sharedAlbums = [...aAlbums].filter(a => bAlbums.has(a));

    const aPlatMap = {}, bPlatMap = {};
    aData.forEach(d => { if (d.platform) aPlatMap[d.platform] = (aPlatMap[d.platform] || 0) + 1; });
    bData.forEach(d => { if (d.platform) bPlatMap[d.platform] = (bPlatMap[d.platform] || 0) + 1; });
    const allPlats = [...new Set([...Object.keys(aPlatMap), ...Object.keys(bPlatMap)])].sort((a, b) => ((bPlatMap[b] || 0) + (aPlatMap[b] || 0)) - ((bPlatMap[a] || 0) + (aPlatMap[a] || 0))).slice(0, 6);
    const platformRows = allPlats.map(p => `<tr><td>${esc(p)}</td><td>${aPlatMap[p] || 0}</td><td>${bPlatMap[p] || 0}</td></tr>`).join('');

    const aFirst = aData.length ? formatDate(aData[0].date) : '—';
    const aLast = aData.length ? formatDate(aData[aData.length - 1].date) : '—';
    const bFirst = bData.length ? formatDate(bData[0].date) : '—';
    const bLast = bData.length ? formatDate(bData[bData.length - 1].date) : '—';

    const overlapSection = `
        <div class="chart-container full-width">
            <h3>📋 Additional Comparison</h3>
            <div class="compare-extra-grid">
                <div class="compare-extra-card">
                    <h4>📅 Timeline</h4>
                    <div class="ce-row"><span>${esc(cmp.artistA)}</span><strong>${aFirst} → ${aLast}</strong></div>
                    <div class="ce-row"><span>${esc(cmp.artistB)}</span><strong>${bFirst} → ${bLast}</strong></div>
                </div>
                <div class="compare-extra-card">
                    <h4>💿 Matching Album Names (${sharedAlbums.length})</h4>
                    <p class="compare-note">Based on matching titles, not necessarily shared releases.</p>
                    ${sharedAlbums.length ? `<div class="ce-list">${sharedAlbums.slice(0, 10).map(a => `<span class="ce-tag">${esc(a)}</span>`).join('')}${sharedAlbums.length > 10 ? `<span class="ce-more">+${sharedAlbums.length - 10} more</span>` : ''}</div>` : '<p style="color:var(--text-muted);font-size:0.82rem">No shared albums</p>'}
                </div>
                <div class="compare-extra-card">
                    <h4>💻 Platform Breakdown</h4>
                    ${allPlats.length ? `<table class="compare-table compare-table-compact"><thead><tr><th>Platform</th><th>${esc(cmp.artistA)}</th><th>${esc(cmp.artistB)}</th></tr></thead><tbody>${platformRows}</tbody></table>` : '<p style="color:var(--text-muted);font-size:0.82rem">No platform data</p>'}
                </div>
            </div>
        </div>`;

    const keyMetrics = [
        { label: 'Listening time', a: cmp.summaryA.totalMinutes, b: cmp.summaryB.totalMinutes, unit: ' min' },
        { label: 'Plays', a: cmp.summaryA.plays, b: cmp.summaryB.plays, unit: '' },
        { label: 'Active days', a: cmp.summaryA.activeDays, b: cmp.summaryB.activeDays, unit: ' days' },
        { label: 'Skip rate', a: cmp.summaryA.skipRate, b: cmp.summaryB.skipRate, unit: '%', note: 'Lower is better' },
        { label: 'Unique tracks', a: cmp.summaryA.uniqueTracks, b: cmp.summaryB.uniqueTracks, unit: '' },
        { label: 'Weekly wins', a: cmp.duel.winsA, b: cmp.duel.winsB, unit: '', note: 'By listening minutes' }
    ];
    const metricRows = comparisonMetricHTML(keyMetrics);
    const section = (id, title, description, body) => `<details class="compare-details" id="${id}" ${compareOpenSections.has(id) ? 'open' : ''}>
        <summary><span><strong>${title}</strong><small>${description}</small></span></summary><div class="compare-details-body">${body}</div></details>`;

    container.innerHTML = `
        ${comparisonTypeHTML()}
        <div class="compare-header">
            <div class="compare-selectors">
                <div class="compare-control"><label for="compare-artist-a">Artist A</label><select id="compare-artist-a">${optionHtml}</select></div>
                <div class="compare-control"><label for="compare-artist-b">Artist B</label><select id="compare-artist-b">${optionHtml}</select></div>
                <button id="compare-random-btn" class="secondary-btn">Random Similar</button>
                <button id="compare-swap-btn" class="secondary-btn">Swap</button>
            </div>
        </div>
        <section class="compare-overview">
            <div class="compare-section-heading"><div><span class="compare-eyebrow">HEAD TO HEAD</span><h2>At a glance</h2><p>Side-by-side within your current filters. Bar widths show each artist's share of the two values.</p></div></div>
            <div class="compare-artist-key"><strong class="compare-key-a">${esc(cmp.artistA)}</strong><span>VS</span><strong class="compare-key-b">${esc(cmp.artistB)}</strong></div>
            <div class="compare-metrics">${metricRows}</div>
        </section>
        <section class="chart-container compare-race">
            <div class="compare-chart-heading"><div><h3>How your listening evolved</h3><p class="compare-note">Cumulative totals over time. Duel points: 3 for a weekly win, 1 for a tie.</p></div>
            <div class="compare-control"><label for="compare-race-metric">Show</label><select id="compare-race-metric"><option value="minutes" ${compareRaceMetric === 'minutes' ? 'selected' : ''}>Minutes</option><option value="plays" ${compareRaceMetric === 'plays' ? 'selected' : ''}>Plays</option><option value="points" ${compareRaceMetric === 'points' ? 'selected' : ''}>Duel points</option></select></div></div>
            <div class="chart-wrapper"><canvas id="compare-race-chart"></canvas></div>
        </section>
        <div class="compare-deep-dive">
        ${section('compare-verdict', 'Scorecard & scoring', 'See the metric winners and adjust how they are scored.', `
            <p class="compare-note">The head-to-head counts metrics won. The weighted result sums their weights; ties split the weight. These are configurable rules, not an objective ranking.</p>
            <div class="compare-verdict-heroes"><div class="compare-hero ${winnerClass}"><div class="compare-hero-title">Metrics won</div><div class="compare-hero-value">${esc(winnerLabel)}</div><div class="compare-hero-sub">${cmp.winsByMetrics.A} vs ${cmp.winsByMetrics.B} · ${cmp.winsByMetrics.draws} draws</div></div>
            <div class="compare-hero ${weightedWinnerClass}"><div class="compare-hero-title">Weighted result</div><div class="compare-hero-value">${esc(weightedWinnerLabel)}</div><div class="compare-hero-sub">${esc(cmp.artistA)} ${cmp.winsByMetrics.weightedA} · ${esc(cmp.artistB)} ${cmp.winsByMetrics.weightedB}</div></div></div>
            <div class="compare-table-wrap"><table class="compare-table"><thead><tr><th>Metric</th><th>${esc(cmp.artistA)}</th><th>${esc(cmp.artistB)}</th><th>Weight</th><th>Winner</th></tr></thead><tbody>${scoreRows}</tbody></table></div>
            <details class="compare-weight-details" id="compare-customize" ${compareOpenSections.has('compare-customize') ? 'open' : ''}><summary>Customize scoring</summary><p class="compare-note">Strict mode treats same-day repetitions as less desirable. Set a weight to zero to exclude it from the weighted result.</p><label class="compare-toggle-check"><input id="compare-strict-mode" type="checkbox" ${compareStrictMode ? 'checked' : ''}> Strict winner mode</label><div class="compare-weight-grid">${weightRows}</div><div class="compare-weight-actions"><button id="compare-reset-weights" class="secondary-btn">Reset to defaults</button></div></details>`)}
        ${section('compare-profiles', 'Listening patterns', 'Explore monthly, hourly and weekday profiles.', `<div class="charts-grid">
            <div class="chart-container"><h3>Monthly Trend</h3><div class="chart-wrapper"><canvas id="compare-monthly-chart"></canvas></div></div>
            <div class="chart-container"><h3>Hour of Day Profile</h3><div class="chart-wrapper"><canvas id="compare-hour-chart"></canvas></div></div>
            <div class="chart-container"><h3>Weekday Profile</h3><div class="chart-wrapper"><canvas id="compare-weekday-chart"></canvas></div></div>
            <div class="chart-container"><h3>Time of Day Segments</h3><div class="chart-wrapper"><canvas id="compare-daypart-chart"></canvas></div></div>
        </div>`)}
        ${section('compare-weekly', 'Weekly head-to-head', 'The most recent 24 weeks with listening to either artist.', `<div class="compare-table-wrap"><table class="compare-table"><thead><tr><th>Week</th><th>${esc(cmp.artistA)} min</th><th>${esc(cmp.artistB)} min</th><th>Winner</th></tr></thead><tbody>${weeklyRows}</tbody></table></div>`)}
        ${section('compare-more', 'More details', 'Listening dates, matching album names and platforms.', overlapSection)}
        </div>`;

    bindComparisonType(container);
    const selA = container.querySelector('#compare-artist-a');
    const selB = container.querySelector('#compare-artist-b');
    if (selA) selA.value = compareArtistA;
    if (selB) selB.value = compareArtistB;

    selA?.addEventListener('change', (e) => { compareArtistA = e.target.value; if (compareArtistA === compareArtistB) compareArtistB = artists.find(a => a !== compareArtistA) || compareArtistB; renderCompareTab(); });
    selB?.addEventListener('change', (e) => { compareArtistB = e.target.value; if (compareArtistA === compareArtistB) compareArtistA = artists.find(a => a !== compareArtistB) || compareArtistA; renderCompareTab(); });
    container.querySelector('#compare-swap-btn')?.addEventListener('click', () => { const t = compareArtistA; compareArtistA = compareArtistB; compareArtistB = t; renderCompareTab(); });
    container.querySelector('#compare-race-metric')?.addEventListener('change', (e) => { compareRaceMetric = e.target.value; renderCompareTab(); });
    container.querySelector('#compare-strict-mode')?.addEventListener('change', (e) => { compareStrictMode = !!e.target.checked; renderCompareTab(); });
    container.querySelector('#compare-random-btn')?.addEventListener('click', () => { const pair = pickRandomSimilarPair(data); if (!pair) return; compareArtistA = pair[0]; compareArtistB = pair[1]; renderCompareTab(); });
    container.querySelectorAll('[data-weight-key]').forEach(input => { input.addEventListener('change', (e) => { compareWeights[e.target.dataset.weightKey] = Math.max(0, Number(e.target.value || 0)); renderCompareTab(); }); });
    container.querySelector('#compare-reset-weights')?.addEventListener('click', () => { compareWeights = {}; renderCompareTab(); });

    const raceData = cmp.raceSeries?.[compareRaceMetric] || cmp.raceSeries?.minutes;
    charts.renderCompareRaceChart('compare-race-chart', raceData?.labels || cmp.raceLabels, raceData?.a || cmp.raceA, raceData?.b || cmp.raceB, cmp.artistA, cmp.artistB, raceData?.yTitle || 'Cumulative Minutes');
    let profilesRendered = false;
    const renderProfiles = () => {
        if (profilesRendered) return;
        charts.renderCompareGroupedBar('compare-monthly-chart', cmp.monthlyLabels, cmp.monthlyA, cmp.monthlyB, cmp.artistA, cmp.artistB, 'Minutes');
        charts.renderCompareGroupedBar('compare-hour-chart', Array.from({ length: 24 }, (_, i) => String(i)), cmp.summaryA.hourPct, cmp.summaryB.hourPct, cmp.artistA, cmp.artistB, 'Share %');
        charts.renderCompareGroupedBar('compare-weekday-chart', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], cmp.summaryA.weekdayPct, cmp.summaryB.weekdayPct, cmp.artistA, cmp.artistB, 'Share %');
        charts.renderCompareGroupedBar('compare-daypart-chart', ['Morning', 'Afternoon', 'Evening', 'Night'], [cmp.summaryA.timeOfDayMinutes.morning, cmp.summaryA.timeOfDayMinutes.afternoon, cmp.summaryA.timeOfDayMinutes.evening, cmp.summaryA.timeOfDayMinutes.night], [cmp.summaryB.timeOfDayMinutes.morning, cmp.summaryB.timeOfDayMinutes.afternoon, cmp.summaryB.timeOfDayMinutes.evening, cmp.summaryB.timeOfDayMinutes.night], cmp.artistA, cmp.artistB, 'Minutes');
        profilesRendered = true;
    };
    container.querySelectorAll('.compare-details, .compare-weight-details').forEach(details => {
        details.addEventListener('toggle', () => {
            if (details.open) compareOpenSections.add(details.id);
            else compareOpenSections.delete(details.id);
            if (details.id === 'compare-profiles' && details.open) renderProfiles();
        });
    });
    if (container.querySelector('#compare-profiles')?.open) renderProfiles();
}

function pickRandomSimilarPair(data) {
    const top = store.calculateTopItems(data, 'artistName', 'minutes', 50).map(a => ({ name: a.name, minutes: a.minutes, plays: a.plays })).filter(a => a.name);
    if (top.length < 2) return null;
    const base = top[Math.floor(Math.random() * top.length)];
    const candidates = top.filter(a => a.name !== base.name).map(a => ({ ...a, score: Math.abs((a.minutes || 0) - (base.minutes || 0)) / Math.max(1, base.minutes || 1) * 0.7 + Math.abs((a.plays || 0) - (base.plays || 0)) / Math.max(1, base.plays || 1) * 0.3 })).sort((x, y) => x.score - y.score).slice(0, 10);
    if (!candidates.length) return null;
    return [base.name, candidates[Math.floor(Math.random() * candidates.length)].name];
}

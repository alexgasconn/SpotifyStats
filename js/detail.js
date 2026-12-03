// js/detail.js — Detail modal for tracks, artists, albums

import * as store from './store.js';
import { forecastPlaySeries } from './forecast.js';
import { forecastPlaysChartConfig } from './charts.js';
import { esc, escAttr, formatDate } from './utils.js';

let detailChartInstances = {};
let detailForecastWorker = null;
let detailForecastSource = null;
let detailForecastRequest = 0;
let detailForecastContext = null;
let detailReturnFocus = null;
let detailRenderRequest = 0;

function createDetailChart(canvasId, config) {
    if (detailChartInstances[canvasId]) detailChartInstances[canvasId].destroy();
    const ctx = document.getElementById(canvasId);
    if (ctx) detailChartInstances[canvasId] = new Chart(ctx, config);
}

export function openDetail(name, type, extra, fullData) {
    let stats;
    if (type === 'track') {
        stats = store.calculateTrackDetail(name, extra, fullData);
    } else if (type === 'artist') {
        stats = store.calculateArtistDetail(name, fullData);
    } else if (type === 'album') {
        stats = store.calculateAlbumDetail(name, extra, fullData);
    } else if (type === 'podcast') {
        stats = store.calculatePodcastDetail(name, fullData);
    }
    if (!stats) return;

    const modal = document.getElementById('detail-modal');
    const body = document.getElementById('detail-modal-body');
    const renderRequest = ++detailRenderRequest;
    detailForecastRequest++;
    detailForecastContext = null;
    Object.values(detailChartInstances).forEach(chart => chart.destroy());
    detailChartInstances = {};
    if (modal.classList.contains('hidden')) detailReturnFocus = document.activeElement;
    body.innerHTML = buildDetailHTML(stats);
    modal.querySelector('.detail-modal-panel').scrollTop = 0;
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    document.getElementById('detail-close-btn')?.focus();
    setupDetailForecast(stats, fullData);

    // Render charts after DOM update
    requestAnimationFrame(() => {
        if (renderRequest !== detailRenderRequest) return;
        renderDetailCharts(stats);
        if (stats.type !== 'podcast') setupDetailEvolution(stats, fullData);
        setupDetailListClicks(fullData);
    });
}

function buildDetailHTML(s) {
    const iconMap = { track: '🎵', artist: '🎤', album: '💿', podcast: '🎙️' };
    const icon = iconMap[s.type] || '🎶';

    let kpiHtml = `
        <div class="detail-hero-kpis">
            <div class="detail-kpi"><div class="dk-val">${s.totalPlays.toLocaleString()}</div><div class="dk-label">Total Plays</div></div>
            <div class="detail-kpi"><div class="dk-val">${s.totalMinutes.toLocaleString()}</div><div class="dk-label">Minutes</div></div>
            <div class="detail-kpi"><div class="dk-val">${Math.round(s.totalMinutes / 60)}</div><div class="dk-label">Hours</div></div>
            <div class="detail-kpi"><div class="dk-val">${s.skipRate}%</div><div class="dk-label">Skip Rate</div></div>
            ${s.maxStreakDays ? `<div class="detail-kpi"><div class="dk-val">${s.maxStreakDays}</div><div class="dk-label">Max Streak Days</div></div>` : ''}
            ${s.uniqueTracks ? `<div class="detail-kpi"><div class="dk-val">${s.uniqueTracks}</div><div class="dk-label">Unique Tracks</div></div>` : ''}
            ${s.uniqueAlbums ? `<div class="detail-kpi"><div class="dk-val">${s.uniqueAlbums}</div><div class="dk-label">Unique Albums</div></div>` : ''}
            ${s.uniqueEpisodes ? `<div class="detail-kpi"><div class="dk-val">${s.uniqueEpisodes}</div><div class="dk-label">Unique Episodes</div></div>` : ''}
            ${s.avgMinPerPlay ? `<div class="detail-kpi"><div class="dk-val">${s.avgMinPerPlay}</div><div class="dk-label">Avg Min/Play</div></div>` : ''}
        </div>
        <div style="display:flex;gap:2rem;flex-wrap:wrap;margin-bottom:1.5rem;font-size:0.85rem;color:var(--text-muted);">
            <span>🗓 First played: <strong>${s.firstPlay}</strong></span>
            <span>🗓 Last played: <strong>${s.lastPlay}</strong></span>
        </div>
    `;

    // Year comparison bars
    const maxYearVal = s.yearBreakdown ? Math.max(...s.yearBreakdown.map(y => y.plays || y.minutes || 0)) : 1;
    const yearHtml = s.yearBreakdown && s.yearBreakdown.length > 0 ? `
        <div class="detail-section-title">Year by Year</div>
        <div class="year-comparison">
            ${s.yearBreakdown.map(y => {
        const val = y.plays || y.minutes || 0;
        const label = y.plays ? `${y.plays} plays` : `${y.minutes} min`;
        return `<div class="yc-row">
                    <span class="yc-label">${y.year}</span>
                    <div class="yc-bar-wrap"><div class="yc-bar" style="width:${Math.round((val / maxYearVal) * 100)}%"></div></div>
                    <span class="yc-val">${label}</span>
                </div>`;
    }).join('')}
        </div>
    ` : '';

    // Charts grid
    let chartsHtml = `
        <div class="detail-charts-grid">
            <div class="detail-chart-card">
                <h4>When You Listen (Hour of Day)</h4>
                <div class="detail-chart-wrapper"><canvas id="detail-hour-chart"></canvas></div>
            </div>
            <div class="detail-chart-card">
                <h4>Day of Week</h4>
                <div class="detail-chart-wrapper"><canvas id="detail-weekday-chart"></canvas></div>
            </div>
            ${s.type === 'podcast' ? `<div class="detail-chart-card" style="grid-column:1/-1">
                <h4>Plays Over Time</h4>
                <div class="detail-chart-wrapper" style="height:200px"><canvas id="detail-timeline-chart"></canvas></div>
            </div>` : ''}
        </div>
    `;

    // Extra lists
    let extraHtml = '';

    if (s.type === 'artist') {
        extraHtml += `
            <div class="detail-section-title">Top Tracks</div>
            <ul class="detail-list" id="detail-track-list">
                ${s.topTracks.map((t, i) => `
                    <li class="detail-list-item" data-type="track" data-name="${escAttr(t.name)}" data-extra="${escAttr(s.name)}">
                        <span class="dli-rank">${i + 1}</span>
                        <span class="dli-name">${esc(t.name)}</span>
                        <span class="dli-val">${t.plays} plays</span>
                        <span class="dli-sub">${t.minutes} min</span>
                    </li>
                `).join('')}
            </ul>
            <div class="detail-section-title">Top Albums</div>
            <ul class="detail-list" id="detail-album-list">
                ${s.topAlbums.map((a, i) => `
                    <li class="detail-list-item" data-type="album" data-name="${escAttr(a.name)}" data-extra="${escAttr(s.name)}">
                        <span class="dli-rank">${i + 1}</span>
                        <span class="dli-name">${esc(a.name)}</span>
                        <span class="dli-val">${a.plays} plays</span>
                        <span class="dli-sub">${a.minutes} min</span>
                    </li>
                `).join('')}
            </ul>
        `;
    }

    if (s.type === 'album') {
        extraHtml += `
            <div class="detail-section-title">Track Breakdown</div>
            <ul class="detail-list" id="detail-track-list">
                ${s.trackList.map((t, i) => `
                    <li class="detail-list-item" data-type="track" data-name="${escAttr(t.name)}" data-extra="${escAttr(s.subtitle)}">
                        <span class="dli-rank">${i + 1}</span>
                        <span class="dli-name">${esc(t.name)}</span>
                        <span class="dli-val">${t.plays} plays</span>
                        <span class="dli-sub">${t.minutes} min · skip ${t.skipRate}%</span>
                    </li>
                `).join('')}
            </ul>
        `;
    }

    if (s.type === 'track') {
        extraHtml += `
            <div class="detail-section-title">Last 20 Plays</div>
            <div style="max-height:320px;overflow-y:auto;">
                ${s.recent.map(r => `
                    <div class="history-item">
                        <span class="hi-date">${r.date}</span>
                        <span class="hi-mins">${r.minutes} min</span>
                        ${r.skipped ? '<span class="hi-skip">skipped</span>' : ''}
                    </div>
                `).join('')}
            </div>
        `;
    }

    if (s.type === 'podcast') {
        extraHtml += `
            <div class="detail-section-title">Top Episodes</div>
            <ul class="detail-list">
                ${s.topEpisodes.map((e, i) => `
                    <li class="detail-list-item">
                        <span class="dli-rank">${i + 1}</span>
                        <span class="dli-name">${esc(e.name)}</span>
                        <span class="dli-val">${e.plays} plays</span>
                        <span class="dli-sub">${e.minutes} min · skip ${e.skipRate}%</span>
                    </li>
                `).join('')}
            </ul>
        `;
    }

    return `
        <div class="detail-hero">
            <div class="detail-hero-icon ${s.type === 'album' ? 'detail-hero-album-icon' : ''}">${icon}</div>
            <div class="detail-hero-info">
                <div class="detail-type-badge">${s.type.toUpperCase()}</div>
                <div class="detail-name">${esc(s.name)}</div>
                <div class="detail-sub">${esc(s.subtitle)}</div>
                ${s.type !== 'podcast' ? '<div id="detail-ranking-tags" class="detail-ranking-tags" aria-label="Library positions by plays"></div>' : ''}
                ${s.type === 'track' || s.type === 'album' ? `<button type="button" class="detail-related-link" data-type="artist" data-name="${escAttr(s.subtitle)}">Explore artist</button>` : ''}
            </div>
        </div>
        <h3 class="detail-section-title">Overview</h3>
        <p class="detail-context">Full imported history, independent of dashboard filters.</p>
        ${kpiHtml}
        ${s.type !== 'podcast' ? buildEvolutionHTML() : yearHtml}
        <details class="detail-habits">
            <summary>Listening habits <span>Hours and days of the week · plays</span></summary>
            ${chartsHtml}
        </details>
        <section aria-label="Related content and listening history">${extraHtml}</section>
        ${s.type === 'artist' || s.type === 'track' ? `<details id="detail-forecast" class="detail-forecast"><summary>Forecast · ${s.type === 'artist' ? 'artist' : 'song'} plays</summary><div id="detail-forecast-content"></div></details>` : ''}
    `;
}

function buildEvolutionHTML() {
    return `<section class="detail-evolution" aria-labelledby="detail-evolution-title">
        <h3 id="detail-evolution-title" class="detail-section-title">Listening evolution</h3>
        <div class="detail-evolution-controls">
            <label for="detail-metric">Metric<select id="detail-metric"><option value="plays">Plays</option><option value="minutes">Minutes</option><option value="points">Points</option></select></label>
            <label for="detail-period">Period<select id="detail-period"><option value="year">Year</option><option value="month" selected>Month</option><option value="week">Week</option></select></label>
            <label for="detail-year">Year range<select id="detail-year"><option value="all">All years</option></select></label>
        </div>
        <p id="detail-evolution-note" class="detail-context"></p>
        <div id="detail-evolution-summary" class="detail-evolution-summary" role="status" aria-live="polite"></div>
        <div class="detail-chart-card">
            <h4 id="detail-volume-title">Plays per month</h4>
            <div class="detail-chart-wrapper"><canvas id="detail-volume-chart" role="img" aria-label="Listening volume over time"></canvas></div>
        </div>
        <div class="detail-chart-card">
            <h4>Position over time <span class="detail-context">#1 is best</span></h4>
            <div class="detail-chart-wrapper"><canvas id="detail-rank-chart" role="img" aria-label="Library ranking over time, first place at the top"></canvas></div>
        </div>
        <details class="detail-period-details">
            <summary>Period breakdown <span>Positions, changes, share and skips</span></summary>
            <div class="detail-period-table-wrap" tabindex="0" role="region" aria-label="Scrollable period breakdown">
                <table class="detail-period-table">
                    <caption id="detail-period-caption"></caption>
                    <thead><tr><th scope="col">Period</th><th scope="col">Rank</th><th scope="col">Change</th><th scope="col">Plays</th><th scope="col">Minutes</th><th scope="col">Points</th><th scope="col">Share</th><th scope="col">Skip rate</th></tr></thead>
                    <tbody id="detail-period-rows"></tbody>
                </table>
            </div>
        </details>
    </section>`;
}

function setupDetailEvolution(stats, fullData) {
    const metricSelect = document.getElementById('detail-metric');
    const periodSelect = document.getElementById('detail-period');
    const yearSelect = document.getElementById('detail-year');
    const cache = new Map();
    const metricLabels = { plays: 'Plays', minutes: 'Minutes', points: 'Points' };
    const periodLabel = (key, granularity) => granularity === 'year' ? key
        : granularity === 'month' ? `${key.slice(5, 7)}/${key.slice(0, 4)}` : `Week of ${formatDate(key)}`;
    const number = value => value.toLocaleString(undefined, { maximumFractionDigits: 1 });
    const render = () => {
        const metric = metricSelect.value;
        const granularity = periodSelect.value;
        if (!cache.has(granularity)) {
            cache.set(granularity, store.calculateDetailEvolution(stats.name, stats.type, stats.subtitle, fullData, granularity));
        }
        const { overall, periods, latestYear } = cache.get(granularity);
        const badgeRank = rank => rank === null ? 'Unranked' : `#${rank}`;
        document.getElementById('detail-ranking-tags').innerHTML =
            `<span class="detail-rank-tag" title="All imported music, ranked by plays">All time · ${badgeRank(overall.ranks.plays)}</span>`
            + (latestYear.year ? `<span class="detail-rank-tag" title="Latest imported year, ranked by plays; no rank means no music plays in that year">${latestYear.year} · ${badgeRank(latestYear.ranks.plays)}</span>` : '')
            + '<span class="detail-context">By plays</span>';
        const years = [...new Set(periods.map(row => row.period.slice(0, 4)))];
        const selectedYear = yearSelect.value;
        yearSelect.innerHTML = '<option value="all">All years</option>' + years.map(year => `<option value="${year}">${year}</option>`).join('');
        yearSelect.value = years.includes(selectedYear) ? selectedYear : 'all';
        const rows = periods.filter(row => yearSelect.value === 'all' || row.period.startsWith(yearSelect.value));
        const previousRanks = new Map(periods.map((row, index) => [row.period, periods[index - 1]?.ranks[metric]]));
        const label = metricLabels[metric];
        const labels = rows.map(row => periodLabel(row.period, granularity));
        const active = rows.filter(row => row.ranks[metric] !== null);
        const best = active.reduce((best, row) => !best || row.ranks[metric] < best.ranks[metric] ? row : best, null);
        const peak = active.reduce((best, row) => !best || row[metric] > best[metric] ? row : best, null);
        const rankText = rank => rank === null ? '-' : `#${rank}`;
        const card = (value, title, sub) => `<div class="detail-kpi"><div class="dk-val">${value}</div><div class="dk-label">${title}</div><small>${sub}</small></div>`;
        document.getElementById('detail-evolution-summary').innerHTML =
            card(rankText(overall.ranks[metric]), `All-time rank · ${label}`, `${number(overall.shares[metric])}% of library ${label.toLowerCase()}`)
            + card(best ? rankText(best.ranks[metric]) : '-', 'Best period rank', best ? periodLabel(best.period, granularity) : 'No listening in this range')
            + card(peak ? number(peak[metric]) : '0', `Peak ${granularity} · ${label}`, peak ? periodLabel(peak.period, granularity) : 'No listening in this range')
            + card(String(active.filter(row => row.ranks[metric] <= 10).length), 'Top 10 periods', `${active.filter(row => row.ranks[metric] === 1).length} at #1 · ${active.length}/${rows.length} active`)
            + card(number(overall[metric]), `All-time ${label}`, `${overall.activeDays.toLocaleString()} active listening days`);
        document.getElementById('detail-evolution-note').textContent =
            `Ranked against all ${stats.type === 'track' ? 'songs' : `${stats.type}s`} in your imported music history by ${label.toLowerCase()}. Equal values share a rank; no listening means no rank. `
            + (metric === 'points' ? 'Points use the Top lists weekly scoring and configured minutes/plays weight, recalculated within each period; boundary weeks may be partial. ' : '')
            + (granularity === 'week' ? 'Weeks start on Monday; the year filter uses that Monday. ' : '')
            + 'First and last periods may be incomplete. Summary records refer to the selected range; all-time cards always use the full history.';
        document.getElementById('detail-volume-title').textContent = `${label} per ${granularity}`;
        document.getElementById('detail-volume-chart').setAttribute('aria-label', `${label} per ${granularity}`);
        const commonOptions = {
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: { legend: { display: false }, datalabels: false },
            scales: {
                x: { ticks: { color: '#b3b3b3', maxRotation: 45, maxTicksLimit: 12 }, grid: { display: false } },
                y: { beginAtZero: true, ticks: { color: '#b3b3b3' }, grid: { color: '#282828' }, title: { display: true, text: label, color: '#b3b3b3' } }
            }
        };
        createDetailChart('detail-volume-chart', {
            type: 'bar',
            data: { labels, datasets: [{ label, data: rows.map(row => row[metric]), backgroundColor: 'rgba(29,185,84,0.65)', borderRadius: 3 }] },
            options: commonOptions
        });
        createDetailChart('detail-rank-chart', {
            type: 'line',
            data: { labels, datasets: [{ label: 'Rank', data: rows.map(row => row.ranks[metric]), borderColor: '#17A2B8', pointBackgroundColor: '#17A2B8', pointRadius: rows.length > 100 ? 1 : 3, borderWidth: 2, spanGaps: false, tension: 0 }] },
            options: {
                ...commonOptions,
                plugins: { ...commonOptions.plugins, tooltip: { callbacks: { label: context => `Rank #${context.raw}` } } },
                scales: { ...commonOptions.scales, y: { reverse: true, min: 1, suggestedMax: 3, ticks: { color: '#b3b3b3', precision: 0, callback: value => `#${value}` }, grid: { color: '#282828' } } }
            }
        });
        document.getElementById('detail-period-caption').textContent = `${label} ranking and share by ${granularity} (latest first)`;
        document.getElementById('detail-period-rows').innerHTML = rows.map(row => {
            const rank = row.ranks[metric];
            const previous = previousRanks.get(row.period);
            const delta = rank !== null && previous != null ? previous - rank : null;
            const change = rank === null ? '-' : previous == null ? 'Entry' : delta > 0 ? `Up ${delta}` : delta < 0 ? `Down ${-delta}` : '=';
            return `<tr><th scope="row">${periodLabel(row.period, granularity)}</th><td>${rankText(rank)}</td><td class="${delta > 0 ? 'detail-rank-up' : delta < 0 ? 'detail-rank-down' : ''}">${change}</td>${['plays', 'minutes', 'points'].map(key => `<td${key === metric ? ' class="detail-selected-metric"' : ''}>${number(row[key])}</td>`).join('')}<td>${number(row.shares[metric])}%</td><td>${row.plays ? `${row.skipRate}%` : '-'}</td></tr>`;
        }).reverse().join('');
    };
    [metricSelect, periodSelect, yearSelect].forEach(select => select.addEventListener('change', render));
    render();
}

function setupDetailForecast(stats, fullData) {
    const section = document.getElementById('detail-forecast');
    if (!section) return;
    const context = { entity: stats.type === 'artist' ? 'artists' : 'tracks', entityKey: stats.type === 'artist' ? stats.name.trim() : `${stats.name.trim()}|||${(stats.subtitle || '').trim()}`, result: null, year: null, scope: 'annual', requested: false };
    detailForecastContext = context;
    section.addEventListener('toggle', () => {
        if (!section.open || context !== detailForecastContext) return;
        if (!context.requested) {
            context.requested = true;
            requestDetailForecast(fullData);
        } else if (context.result) {
            detailChartInstances['detail-forecast-cumulative']?.resize();
            detailChartInstances['detail-forecast-monthly']?.resize();
        }
    });
}

function requestDetailForecast(fullData) {
    const source = store.getForecastData().length ? store.getForecastData() : fullData;
    const context = detailForecastContext;
    if (!context) return;
    if (detailForecastSource !== source || !detailForecastWorker) {
        detailForecastWorker?.terminate();
        detailForecastSource = source;
        detailForecastWorker = new Worker(new URL('./forecast-worker.js', import.meta.url), { type: 'module' });
        detailForecastWorker.onmessage = event => {
            const message = event.data;
            if (message.id !== detailForecastRequest || !detailForecastContext) return;
            const content = document.getElementById('detail-forecast-content');
            if (!content) return;
            if (message.type === 'progress') content.innerHTML = `<div class="forecast-status" role="status">${esc(message.status)}${message.fraction === undefined ? '' : ` · ${Math.round(message.fraction * 100)}%`}<progress aria-label="Entity forecast computation" ${message.fraction === undefined ? '' : `max="1" value="${message.fraction}"`}></progress></div>`;
            else if (message.type === 'result') {
                if (!message.result) { content.innerHTML = '<p>No forecast data available for this entity.</p>'; return; }
                detailForecastContext.result = message.result;
                detailForecastContext.year = message.result.periods[0].year;
                renderDetailForecast(message.cached);
            } else if (message.type === 'error') showDetailForecastError(message.message, fullData);
        };
        detailForecastWorker.onerror = event => showDetailForecastError(event.message || 'Entity forecast failed.', fullData);
        detailForecastWorker.postMessage({ type: 'init', data: source.map(entry => ({ ts: entry.ts, trackName: entry.trackName, artistName: entry.artistName, msPlayed: entry.msPlayed, durationMin: entry.durationMin, skipped: entry.skipped, isPodcast: entry.isPodcast })) });
    }
    document.getElementById('detail-forecast-content').innerHTML = '<div class="forecast-status" role="status">Preparing entity forecast…<progress aria-label="Entity forecast computation"></progress></div>';
    detailForecastWorker.postMessage({ type: 'entityForecast', id: ++detailForecastRequest, options: { entity: context.entity, entityKey: context.entityKey, simulations: 5000, yearsAhead: 3, minutesWeight: store.getConfig().f1MinutesWeight, seed: 1729 } });
}

function showDetailForecastError(message, fullData) {
    const content = document.getElementById('detail-forecast-content');
    if (!content || !detailForecastContext) return;
    content.innerHTML = `<div class="forecast-status" role="alert">${esc(message)}<button type="button" id="detail-forecast-retry" class="secondary-btn">Retry</button></div>`;
    document.getElementById('detail-forecast-retry').addEventListener('click', () => requestDetailForecast(fullData));
}

function renderDetailForecast(cached = false) {
    const context = detailForecastContext;
    const result = context.result;
    document.getElementById('detail-forecast-content').innerHTML = `<div class="forecast-status" role="status">As of ${formatDate(result.asOf)} · ${result.simulations.toLocaleString()} simulations · ${result.validation.selected === 'hybrid' ? 'Validated hybrid' : 'Fixed-share baseline'}${cached ? ' · Cached' : ''}</div>
        <div class="forecast-controls">
            <label for="detail-forecast-year">Year<select id="detail-forecast-year">${result.periods.map(period => `<option value="${period.year}" ${period.year === context.year ? 'selected' : ''}>${period.year}</option>`).join('')}</select></label>
            <label for="detail-forecast-scope">Totals<select id="detail-forecast-scope"><option value="annual" ${context.scope === 'annual' ? 'selected' : ''}>Selected year only</option><option value="allTime" ${context.scope === 'allTime' ? 'selected' : ''}>All time to year end</option></select></label>
        </div>
        <div class="forecast-chart-grid">
            <section class="forecast-section"><h3>Cumulative plays</h3><div class="forecast-canvas"><canvas id="detail-forecast-cumulative" role="img" aria-label="Actual and predicted cumulative plays for this entity"></canvas></div></section>
            <section class="forecast-section"><h3>Monthly plays</h3><div class="forecast-canvas"><canvas id="detail-forecast-monthly" role="img" aria-label="Actual and predicted monthly plays for this entity"></canvas></div></section>
        </div>`;
    document.getElementById('detail-forecast-year').addEventListener('change', event => { context.year = Number(event.target.value); renderDetailForecast(cached); });
    document.getElementById('detail-forecast-scope').addEventListener('change', event => { context.scope = event.target.value; renderDetailForecast(cached); });
    for (const [id, cumulative] of [['detail-forecast-cumulative', true], ['detail-forecast-monthly', false]]) {
        const series = forecastPlaySeries(result, { year: context.year, scope: context.scope, cumulative });
        createDetailChart(id, forecastPlaysChartConfig(series, { cumulative }));
    }
}

function renderDetailCharts(s) {
    const hourLabels = Array.from({ length: 24 }, (_, i) => `${i}:00`);
    const weekdayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

    // Hour chart
    createDetailChart('detail-hour-chart', {
        type: 'bar',
        data: {
            labels: hourLabels,
            datasets: [{ data: s.byHour, backgroundColor: '#1DB954', borderRadius: 3 }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false }, datalabels: false },
            scales: {
                y: { ticks: { color: '#b3b3b3' }, grid: { color: '#282828' } },
                x: { ticks: { color: '#b3b3b3', maxRotation: 45 }, grid: { display: false } }
            }
        }
    });

    // Weekday chart
    createDetailChart('detail-weekday-chart', {
        type: 'bar',
        data: {
            labels: weekdayLabels,
            datasets: [{ data: s.byWeekday, backgroundColor: '#17A2B8', borderRadius: 3 }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false }, datalabels: false },
            scales: {
                y: { ticks: { color: '#b3b3b3' }, grid: { color: '#282828' } },
                x: { ticks: { color: '#b3b3b3' }, grid: { display: false } }
            }
        }
    });

    // Timeline chart
    if (s.type === 'podcast' && s.monthlyTimeline && s.monthlyTimeline.length > 0) {
        const valKey = s.type === 'artist' || s.type === 'album' || s.type === 'podcast' ? 'minutes' : 'plays';
        const labels = s.monthlyTimeline.map(m => formatDate(m.month));
        const values = s.monthlyTimeline.map(m => m[valKey]);

        createDetailChart('detail-timeline-chart', {
            type: 'bar',
            data: {
                labels,
                datasets: [{
                    data: values,
                    backgroundColor: 'rgba(29,185,84,0.6)',
                    borderColor: '#1DB954',
                    borderWidth: 1,
                    borderRadius: 2
                }]
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                plugins: { legend: { display: false }, datalabels: false },
                scales: {
                    y: { ticks: { color: '#b3b3b3' }, grid: { color: '#282828' } },
                    x: { ticks: { color: '#b3b3b3', maxRotation: 45, maxTicksLimit: 20 }, grid: { display: false } }
                }
            }
        });
    }
}

function setupDetailListClicks(fullData) {
    document.querySelectorAll('#detail-modal-body .detail-list-item[data-type], #detail-modal-body .detail-related-link').forEach(el => {
        el.addEventListener('click', () => {
            const type = el.dataset.type;
            const name = el.dataset.name;
            const extra = el.dataset.extra;
            openDetail(name, type, extra, fullData);
        });
    });
}

export function closeDetail() {
    detailRenderRequest++;
    detailForecastRequest++;
    detailForecastContext = null;
    const modal = document.getElementById('detail-modal');
    modal.classList.add('hidden');
    document.body.style.overflow = '';
    detailReturnFocus?.focus?.();
    detailReturnFocus = null;
    Object.values(detailChartInstances).forEach(c => c.destroy());
    detailChartInstances = {};
}

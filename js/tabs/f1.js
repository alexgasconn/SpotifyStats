// js/tabs/f1.js — F1 Championship tab logic

import * as store from '../store.js';
import { formatDate } from '../utils.js';
import * as charts from '../charts.js';
import { esc } from '../utils.js';

let f1Mode = 'artists';
let f1Year = null;
let f1WeekIndex = -1;
let f1EvolutionUnit = 'month';
let f1StandingsSort = { key: 'points', dir: 'desc' };
let f1AllTimeSort = { key: 'totalPoints', dir: 'desc' };
let f1WeekSort = { key: 'rank', dir: 'asc' };

function sortMark(state, key) {
    return state.key === key
        ? `<span class="f1-sort-indicator" aria-hidden="true">${state.dir === 'asc' ? '▲' : '▼'}</span>`
        : '';
}

function sortHeader(table, key, label, state) {
    const sort = state.key === key ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none';
    return `<th scope="col" tabindex="0" aria-sort="${sort}" aria-label="Sort by ${label}" class="f1-sortable-th" data-f1-table="${table}" data-sort-key="${key}">${label}${sortMark(state, key)}</th>`;
}

export function renderF1Tab() {
    const container = document.getElementById('f1-content');
    if (!container) return;
    const stats = store.calculateF1Championship(window.spotifyData.filtered, f1Mode, f1Year, 25);
    const fullStats = store.calculateF1Championship(window.spotifyData.full, f1Mode, null, 25);
    if (!stats) {
        container.innerHTML = `<p style="color:var(--text-muted);padding:1rem">No data available for the F1 championship with the current filters.</p>${fullStats ? buildOneWeekWinners(fullStats.oneWeekWinners) : ''}`;
        return;
    }
    f1Year = stats.selectedYear;

    const val = (row, key) => { if (key === 'name') return String(row.name || '').toLowerCase(); return Number(row[key] ?? 0); };
    const sortRows = (rows, sortState) => {
        const list = [...rows];
        const dir = sortState.dir === 'asc' ? 1 : -1;
        return list.sort((a, b) => { const av = val(a, sortState.key); const bv = val(b, sortState.key); if (typeof av === 'string' || typeof bv === 'string') return String(av).localeCompare(String(bv)) * dir; return (av - bv) * dir; });
    };

    const sortedStandings = sortRows(stats.standings, f1StandingsSort);
    const sortedAllTime = sortRows(stats.allTimeList, f1AllTimeSort);
    const yearlyTop5Rows = stats.yearlyTop5.slice().sort((a, b) => a.year - b.year)
        .flatMap(year => year.top5.map((record, index) => ({ year: year.year, position: index + 1, record })));

    const leader = stats.standings[0];
    const second = stats.standings[1];
    const seasonRank = new Map(stats.standings.map((row, index) => [row.key, index + 1]));
    const gap = leader && second ? leader.points - second.points : 0;
    const totalMinutes = stats.standings.reduce((s, r) => s + r.minutes, 0);
    const weeks = stats.weekly.slice().reverse().map((w, idx) => ({ weekStart: w.weekStart, label: `Week ${stats.weekly.length - idx}`, idx: stats.weekly.length - idx - 1 }));
    if (f1WeekIndex >= stats.weekly.length) f1WeekIndex = -1;
    if (f1WeekIndex < -1) f1WeekIndex = -1;
    const activeWeekIndex = resolveF1WeekIndex(stats.weekly.length, f1WeekIndex);
    const currentWeight = store.getConfig().f1MinutesWeight;
    const currentPlaysWeight = 100 - currentWeight;

    container.innerHTML = `
        <div class="f1-intro">
            <h2>Your music's F1 championship</h2>
            <p>Artists, tracks or albums compete each week based on your listening. Weekly points add up to the season standings.</p>
        </div>
        <div class="f1-controls">
            <div><label for="f1-mode">What to compare</label><select id="f1-mode">
                <option value="artists" ${f1Mode === 'artists' ? 'selected' : ''}>Artists</option>
                <option value="tracks" ${f1Mode === 'tracks' ? 'selected' : ''}>Tracks</option>
                <option value="albums" ${f1Mode === 'albums' ? 'selected' : ''}>Albums</option>
            </select></div>
            <div><label for="f1-year">Season</label><select id="f1-year">
                ${stats.years.map(y => `<option value="${y}" ${y === stats.selectedYear ? 'selected' : ''}>${y}</option>`).join('')}
            </select></div>
            <div class="f1-weight-control">
                <label for="f1-weight-slider">How weekly results are calculated</label>
                <div class="f1-weight-slider-wrap">
                    <span class="f1-weight-label-left">Plays</span>
                    <input type="range" id="f1-weight-slider" min="0" max="100" value="${currentWeight}" class="f1-weight-range">
                    <span class="f1-weight-label-right">Minutes</span>
                </div>
                <div class="f1-weight-value-row">
                    <span><span id="f1-weight-plays">${currentPlaysWeight}%</span> plays</span>
                    <span><span id="f1-weight-minutes">${currentWeight}%</span> minutes</span>
                </div>
            </div>
        </div>
        <details class="f1-help"><summary>How are points awarded?</summary><div>
            Each week (Monday to Sunday), the top 10 receive 25, 18, 15, 12, 10, 8, 6, 4, 2 and 1 points.<br>
            The weekly score combines minutes and plays using the weights above. The lightning bolt ⚡ adds 1 point for the longest individual play of the week, if that participant is in the top 10.<br>
            <strong>Wins</strong>: weeks in first place. <strong>Podiums</strong>: weeks in the top 3. <strong>Top 10 streak</strong>: consecutive weeks in the top 10.
        </div></details>
        <div class="f1-hero">
            <div class="f1-pill"><div class="k">🏆 Season leader</div><div class="v">${leader ? esc(leader.name) : '—'}</div><div class="k">${leader?.points || 0} points</div></div>
            <div class="f1-pill"><div class="k">📊 Gap to second</div><div class="v">${gap} points</div><div class="k">${leader?.weeksWon || 0} wins · ${leader?.fastestLaps || 0} fastest laps ⚡</div></div>
            <div class="f1-pill"><div class="k">📈 Minutes listened</div><div class="v">${Math.round(totalMinutes)}</div><div class="k">${stats.standings.length ? Math.round(totalMinutes / stats.standings.length) : 0} per participant on average</div></div>
        </div>
        ${buildF1SeasonHighlights(stats)}
        <div class="f1-grid">
            <div class="f1-visual-grid">
                <div class="f1-card"><h3>🏆 Season points</h3>
                    <p class="f1-card-description">The top 10 by accumulated points. Hover over a bar to see wins and podiums.</p>
                    <div class="f1-chart-wrap f1-standings-chart-wrap"><canvas id="f1-standings-chart" role="img" aria-label="Bar chart of the top ten standings"></canvas></div>
                </div>
                <div class="f1-card"><h3>📈 Points evolution</h3>
                    <p class="f1-card-description">Cumulative points for the leading participants during the season.</p>
                <div class="timeline-controls" id="f1EvolutionControls">
                    <button class="timeline-btn ${f1EvolutionUnit === 'month' ? 'active' : ''}" data-unit="month">By month</button>
                    <button class="timeline-btn ${f1EvolutionUnit === 'week' ? 'active' : ''}" data-unit="week">By week</button>
                </div><div class="f1-chart-wrap"><canvas id="f1-evolution-chart" role="img" aria-label="Line chart of cumulative points"></canvas></div></div>
            </div>
            <div class="f1-card" style="grid-column:1/-1"><h3>🏁 ${stats.selectedYear} standings</h3>
                <p class="f1-card-description">The top 15. Click a column to sort; positions and medals always reflect the points standings.</p>
                <div class="f1-table-wrap" tabindex="0" role="region" aria-label="Scrollable season standings">
                <table class="f1-standings f1-standings-detailed f1-podium-highlight"><thead><tr>
                    <th scope="col">Position</th>
                    ${sortHeader('standings', 'name', 'Participant', f1StandingsSort)}
                    ${sortHeader('standings', 'weeksWon', 'Wins', f1StandingsSort)}
                    ${sortHeader('standings', 'podiums', 'Podiums', f1StandingsSort)}
                    ${sortHeader('standings', 'bestWinStreak', 'Top 10 streak', f1StandingsSort)}
                    ${sortHeader('standings', 'fastestLaps', 'Fastest laps ⚡', f1StandingsSort)}
                    ${sortHeader('standings', 'minutes', 'Minutes', f1StandingsSort)}
                    ${sortHeader('standings', 'points', 'Points', f1StandingsSort)}
                </tr></thead><tbody>
                    ${sortedStandings.slice(0, 15).map(r => { const rank = seasonRank.get(r.key); const p = totalMinutes ? ((r.minutes / totalMinutes) * 100).toFixed(1) : '0.0'; return `<tr class="f1-podium-row${rank <= 3 ? ` f1-podium-row-${rank}` : ''}"><td><strong>${rank}</strong></td><td>${esc(r.name)}${r.subtitle ? `<div class="f1-table-subtitle">${esc(r.subtitle)}</div>` : ''}</td><td><strong>${r.weeksWon}</strong></td><td>${r.podiums}</td><td>${r.bestWinStreak || 0}</td><td>${r.fastestLaps || 0}</td><td>${Math.round(r.minutes)}<span class="f1-table-muted"> (${p}%)</span></td><td><strong class="f1-points">${r.points}</strong></td></tr>`; }).join('')}
                </tbody></table></div></div>
            <div class="f1-card" style="grid-column:1/-1"><h3>📋 Weekly top 10</h3>
                <p class="f1-card-description">See who scored each week. Use the controls to change weeks and sort the results.</p>
                <div style="margin-bottom:1rem;padding:0.8rem;background:rgba(29,185,84,0.08);border-radius:var(--radius);border-left:3px solid var(--green);">
                    <div style="display:flex;gap:0.6rem;align-items:center;flex-wrap:wrap;">
                        <label for="f1-week-selector" style="font-size:0.8rem;color:var(--green);font-weight:600;">Choose week:</label>
                        <select id="f1-week-selector" style="padding:0.5rem 0.8rem;background:var(--gray);color:var(--text);border:1px solid rgba(29,185,84,0.3);border-radius:var(--radius);font-size:0.9rem;cursor:pointer;">
                            <option value="-1" ${f1WeekIndex === -1 ? 'selected' : ''}>Latest week</option>
                            ${weeks.map(w => `<option value="${w.idx}" ${f1WeekIndex === w.idx ? 'selected' : ''}>${w.label} (${formatDate(w.weekStart)})</option>`).join('')}
                        </select>
                        <button id="f1-week-prev" class="secondary-btn" ${activeWeekIndex <= 0 ? 'disabled' : ''}>◀ Previous</button>
                        <button id="f1-week-next" class="secondary-btn" ${activeWeekIndex >= (stats.weekly.length - 1) ? 'disabled' : ''}>Next ▶</button>
                        <span style="font-size:0.8rem;color:var(--text-muted);">Week ${activeWeekIndex + 1} of ${stats.weekly.length}</span>
                    </div></div>
                <div id="f1-week-details"></div></div>
            ${buildOneWeekWinners(fullStats.oneWeekWinners)}
            <div class="f1-card" style="grid-column:1/-1"><h3>🏆 All-time records</h3>
                <p class="f1-card-description">Season medals are counted like Olympic medals. Top 5 is the number of seasons a participant finished in the top five. Showing the top 20.</p>
                <div class="f1-table-wrap" tabindex="0" role="region" aria-label="Scrollable all-time records">
                <table class="f1-standings"><thead><tr>
                    ${sortHeader('alltime', 'name', 'Participant', f1AllTimeSort)}
                    ${sortHeader('alltime', 'golds', 'Golds', f1AllTimeSort)}
                    ${sortHeader('alltime', 'silvers', 'Silvers', f1AllTimeSort)}
                    ${sortHeader('alltime', 'bronzes', 'Bronzes', f1AllTimeSort)}
                    ${sortHeader('alltime', 'top5Finishes', 'Top 5', f1AllTimeSort)}
                    ${sortHeader('alltime', 'totalWins', 'Wins', f1AllTimeSort)}
                    ${sortHeader('alltime', 'totalPodiums', 'Podiums', f1AllTimeSort)}
                    ${sortHeader('alltime', 'bestWinStreak', 'Top 10 streak', f1AllTimeSort)}
                    ${sortHeader('alltime', 'totalFastestLaps', 'Fastest laps ⚡', f1AllTimeSort)}
                    ${sortHeader('alltime', 'totalPoints', 'Points', f1AllTimeSort)}
                </tr></thead><tbody>
                    ${sortedAllTime.slice(0, 20).map(r => `<tr><td>${esc(r.name)}${r.subtitle ? `<div class="f1-table-subtitle">${esc(r.subtitle)}</div>` : ''}</td><td>${r.golds}</td><td>${r.silvers}</td><td>${r.bronzes}</td><td><strong>${r.top5Finishes}</strong></td><td>${r.totalWins}</td><td>${r.totalPodiums}</td><td>${r.bestWinStreak || 0}</td><td>${r.totalFastestLaps}</td><td><strong class="f1-points">${r.totalPoints}</strong></td></tr>`).join('')}
                </tbody></table></div></div>
            <div class="f1-card" style="grid-column:1/-1"><h3>📆 Top 5 each year</h3>
                <p class="f1-card-description">Final standings for each season by accumulated points, including wins, podiums and minutes listened.</p>
                <div class="f1-table-wrap" tabindex="0" role="region" aria-label="Scrollable yearly results"><table class="f1-standings f1-yearly-results"><thead><tr>
                    <th>Year</th><th>Position</th><th>Participant</th><th>Points</th><th>Wins</th><th>Podiums</th><th>Minutes</th>
                </tr></thead><tbody>
                    ${yearlyTop5Rows.map(({ year, position, record }) => `<tr class="f1-podium-row${position <= 3 ? ` f1-podium-row-${position}` : ''}"><td><strong>${year}</strong></td><td>${position}</td><td>${esc(record.name)}${record.subtitle ? `<div class="f1-table-subtitle">${esc(record.subtitle)}</div>` : ''}</td><td><strong class="f1-points">${record.points}</strong></td><td>${record.weeksWon}</td><td>${record.podiums}</td><td>${record.minutes.toLocaleString('en-US')}</td></tr>`).join('')}
                </tbody></table></div>
        </div>`;

    renderF1WeekDetails(stats, f1WeekIndex, f1WeekSort);
    charts.renderF1StandingsChart(stats.standings.slice(0, 10));
    renderF1Evolution(stats);

    document.getElementById('f1-mode')?.addEventListener('change', (e) => { f1Mode = e.target.value; renderF1Tab(); });
    document.getElementById('f1-year')?.addEventListener('change', (e) => { f1Year = parseInt(e.target.value, 10); renderF1Tab(); });
    document.getElementById('f1-week-selector')?.addEventListener('change', (e) => { f1WeekIndex = parseInt(e.target.value, 10); renderF1Tab(); });
    document.getElementById('f1-week-prev')?.addEventListener('click', () => { const r = resolveF1WeekIndex(stats.weekly.length, f1WeekIndex); if (r <= 0) return; f1WeekIndex = r - 1; renderF1Tab(); });
    document.getElementById('f1-week-next')?.addEventListener('click', () => { const r = resolveF1WeekIndex(stats.weekly.length, f1WeekIndex); if (r >= stats.weekly.length - 1) return; const next = r + 1; f1WeekIndex = next === stats.weekly.length - 1 ? -1 : next; renderF1Tab(); });

    // F1 weight slider (in-tab)
    const f1Slider = document.getElementById('f1-weight-slider');
    const f1SliderPlays = document.getElementById('f1-weight-plays');
    const f1SliderMinutes = document.getElementById('f1-weight-minutes');
    f1Slider?.addEventListener('input', () => {
        const v = Number(f1Slider.value);
        if (f1SliderPlays) f1SliderPlays.textContent = (100 - v) + '%';
        if (f1SliderMinutes) f1SliderMinutes.textContent = v + '%';
    });
    f1Slider?.addEventListener('change', () => {
        const v = Number(f1Slider.value);
        store.setF1Weight(v);
        // Also sync the initial settings slider if visible
        const cfgSlider = document.getElementById('cfg-f1-weight');
        if (cfgSlider) {
            cfgSlider.value = v;
            const cp = document.getElementById('cfg-f1-weight-plays');
            const cm = document.getElementById('cfg-f1-weight-minutes');
            if (cp) cp.textContent = (100 - v) + '%';
            if (cm) cm.textContent = v + '%';
        }
        renderF1Tab();
    });

    container.querySelectorAll('#f1EvolutionControls .timeline-btn').forEach(btn => {
        btn.addEventListener('click', () => { f1EvolutionUnit = btn.dataset.unit || 'month'; container.querySelectorAll('#f1EvolutionControls .timeline-btn').forEach(b => b.classList.remove('active')); btn.classList.add('active'); renderF1Evolution(stats); });
    });

    const sortF1Table = th => {
            const table = th.dataset.f1Table, key = th.dataset.sortKey;
            const toggle = (state, nextKey) => ({ key: nextKey, dir: state.key === nextKey ? (state.dir === 'asc' ? 'desc' : 'asc') : 'desc' });
            if (table === 'standings') { f1StandingsSort = toggle(f1StandingsSort, key); renderF1Tab(); }
            else if (table === 'alltime') { f1AllTimeSort = toggle(f1AllTimeSort, key); renderF1Tab(); }
            else if (table === 'week') { f1WeekSort = { key, dir: f1WeekSort.key === key ? (f1WeekSort.dir === 'asc' ? 'desc' : 'asc') : 'desc' }; renderF1WeekDetails(stats, f1WeekIndex, f1WeekSort); }
    };
    container.onclick = event => {
        const th = event.target.closest?.('.f1-sortable-th');
        if (th && container.contains(th)) sortF1Table(th);
    };
    container.onkeydown = event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const th = event.target.closest?.('.f1-sortable-th');
        if (!th || !container.contains(th)) return;
        event.preventDefault();
        sortF1Table(th);
    };
}

function buildOneWeekWinners(winners) {
    return `<div class="f1-card" style="grid-column:1/-1"><h3>🌠 One-week #1s</h3>
        <p class="f1-card-description">Across your full imported history, these participants appeared in the weekly top 10 exactly once, at #1. The latest week's winner is included if eligible, but has had no later week to return. Rankings use the selected plays/minutes weight, regardless of dashboard filters or the selected season.</p>
        ${winners.length ? `<div class="f1-table-wrap" tabindex="0" role="region" aria-label="Scrollable weekly number one results">
            <table class="f1-standings"><thead><tr><th scope="col">Participant</th><th scope="col">Week of #1</th></tr></thead><tbody>
                ${winners.map(row => `<tr><td>${esc(row.name)}${row.subtitle ? `<div class="f1-table-subtitle">${esc(row.subtitle)}</div>` : ''}</td><td>${formatDate(row.weekStart)}</td></tr>`).join('')}
            </tbody></table></div>` : '<p class="f1-card-description">No weekly winners match this criterion.</p>'}
    </div>`;
}

function renderF1Evolution(stats) {
    const evolution = stats?.evolution?.[f1EvolutionUnit] || stats?.evolution?.month;
    if (!evolution) return;
    charts.renderF1EvolutionChart(evolution.labels, evolution.series);
}

function resolveF1WeekIndex(totalWeeks, weekIdx) {
    if (!totalWeeks) return -1;
    if (weekIdx === -1) return totalWeeks - 1;
    return Math.max(0, Math.min(totalWeeks - 1, weekIdx));
}

function renderF1WeekDetails(stats, weekIdx, sortState = { key: 'rank', dir: 'asc' }) {
    const container = document.getElementById('f1-week-details');
    if (!container) return;
    const resolvedWeekIdx = resolveF1WeekIndex(stats.weekly.length, weekIdx);
    const targetWeek = stats.weekly[resolvedWeekIdx];
    if (!targetWeek) return;

    const weekLabel = resolvedWeekIdx === stats.weekly.length - 1 ? '(latest)' : `(week ${resolvedWeekIdx + 1})`;
    const rows = [...targetWeek.topWeek.slice(0, 10)].sort((a, b) => {
        const dir = sortState.dir === 'asc' ? 1 : -1;
        const av = sortState.key === 'name' ? String(a.name || '').toLowerCase() : Number(a[sortState.key] ?? 0);
        const bv = sortState.key === 'name' ? String(b.name || '').toLowerCase() : Number(b[sortState.key] ?? 0);
        if (typeof av === 'string' || typeof bv === 'string') return String(av).localeCompare(String(bv)) * dir;
        return (av - bv) * dir;
    });

    const wCfg = store.getConfig().f1MinutesWeight;
    const scoreLabel = `Score ${100 - wCfg}/${wCfg}`;

    container.innerHTML = `
        <p class="f1-week-label">Week of <strong>${formatDate(targetWeek.weekStart)}</strong> ${weekLabel}</p>
        <div class="f1-table-wrap f1-week-table-wrap" tabindex="0" role="region" aria-label="Scrollable weekly standings">
        <table class="f1-standings f1-standings-week"><thead><tr>
            ${sortHeader('week', 'rank', 'Position', sortState)}
            ${sortHeader('week', 'name', 'Participant', sortState)}
            ${sortHeader('week', 'minutes', 'Minutes', sortState)}
            ${sortHeader('week', 'plays', 'Plays', sortState)}
            ${sortHeader('week', 'weightedScore', scoreLabel, sortState)}
            ${sortHeader('week', 'basePoints', 'Base points', sortState)}
            ${sortHeader('week', 'bonusPoints', 'Bonus ⚡', sortState)}
            ${sortHeader('week', 'points', 'Total', sortState)}
        </tr></thead><tbody>
            ${rows.map(r => `<tr class="f1-podium-row${r.rank <= 3 ? ` f1-podium-row-${r.rank}` : ''}"><td><strong>${r.rank}</strong></td><td>${r.fastestLap ? '⚡ ' : ''}${esc(r.name)}${r.subtitle ? `<div class="f1-table-subtitle">${esc(r.subtitle)}</div>` : ''}</td><td>${r.minutes}</td><td>${r.plays}</td><td>${r.weightedScore.toFixed(3)}</td><td>${r.basePoints}</td><td class="${r.bonusPoints > 0 ? 'f1-bonus' : ''}">${r.bonusPoints > 0 ? '+' + r.bonusPoints : '—'}</td><td><strong class="f1-points">${r.points}</strong></td></tr>`).join('')}
        </tbody></table></div>`;
}

function buildF1SeasonHighlights(stats) {
    if (!stats || !stats.standings.length || !stats.weekly.length) return '';
    const top = stats.standings[0];
    const totalWeeks = stats.weekly.length;

    // Dominant weeks: how many weeks the champion held P1
    const dominancePct = top.weeksWon ? ((top.weeksWon / totalWeeks) * 100).toFixed(0) : 0;

    // Most competitive week: smallest gap between P1 and P2
    let closestGap = Infinity, closestWeek = null;
    stats.weekly.forEach((w, idx) => {
        if (w.topWeek.length >= 2) {
            const gap = w.topWeek[0].points - w.topWeek[1].points;
            if (gap < closestGap) { closestGap = gap; closestWeek = { idx: idx + 1, start: w.weekStart, p1: w.topWeek[0].name, p2: w.topWeek[1].name }; }
        }
    });

    // Top contenders (2nd to 5th)
    const contenders = stats.standings.slice(1, 5).map(r => `${esc(r.name)} (${r.points} points)`).join(' · ');

    const items = [];
    items.push({ icon: '👑', text: `<strong>${esc(top.name)}</strong> finished first in ${dominancePct}% of weeks (${top.weeksWon} of ${totalWeeks})` });
    if (closestWeek) items.push({ icon: '⚔️', text: `Closest week: ${closestWeek.idx} (${formatDate(closestWeek.start)}) — ${esc(closestWeek.p1)} and ${esc(closestWeek.p2)}` });
    if (contenders) items.push({ icon: '🏎️', text: `Other leading participants: ${contenders}` });
    items.push({ icon: '📊', text: `The season includes <strong>${totalWeeks}</strong> scoring weeks` });

    return `<div class="f1-season-highlights">
        <h3>📌 ${stats.selectedYear} highlights</h3>
        <div class="f1-highlights-grid">${items.map(it => `<div class="f1-highlight-item"><span class="fh-icon">${it.icon}</span><span class="fh-text">${it.text}</span></div>`).join('')}</div>
    </div>`;
}

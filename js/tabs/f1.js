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
    return `<th scope="col" tabindex="0" aria-sort="${sort}" aria-label="Ordenar por ${label}" class="f1-sortable-th" data-f1-table="${table}" data-sort-key="${key}">${label}${sortMark(state, key)}</th>`;
}

export function renderF1Tab() {
    const container = document.getElementById('f1-content');
    if (!container) return;
    const stats = store.calculateF1Championship(window.spotifyData.filtered, f1Mode, f1Year, 25);
    if (!stats) { container.innerHTML = '<p style="color:var(--text-muted);padding:1rem">No data available for F1 championship.</p>'; return; }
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
    const weeks = stats.weekly.slice().reverse().map((w, idx) => ({ weekStart: w.weekStart, label: `Semana ${stats.weekly.length - idx}`, idx: stats.weekly.length - idx - 1 }));
    if (f1WeekIndex >= stats.weekly.length) f1WeekIndex = -1;
    if (f1WeekIndex < -1) f1WeekIndex = -1;
    const activeWeekIndex = resolveF1WeekIndex(stats.weekly.length, f1WeekIndex);
    const currentWeight = store.getConfig().f1MinutesWeight;
    const currentPlaysWeight = 100 - currentWeight;

    container.innerHTML = `
        <div class="f1-intro">
            <h2>Clasificación F1 de tu música</h2>
            <p>Artistas, canciones o álbumes compiten cada semana según lo que escuchas. Los puntos semanales se suman para crear la clasificación de cada temporada.</p>
        </div>
        <div class="f1-controls">
            <div><label for="f1-mode">Qué quieres comparar</label><select id="f1-mode">
                <option value="artists" ${f1Mode === 'artists' ? 'selected' : ''}>Artistas</option>
                <option value="tracks" ${f1Mode === 'tracks' ? 'selected' : ''}>Canciones</option>
                <option value="albums" ${f1Mode === 'albums' ? 'selected' : ''}>Álbumes</option>
            </select></div>
            <div><label for="f1-year">Temporada</label><select id="f1-year">
                ${stats.years.map(y => `<option value="${y}" ${y === stats.selectedYear ? 'selected' : ''}>${y}</option>`).join('')}
            </select></div>
            <div class="f1-weight-control">
                <label for="f1-weight-slider">Cómo se calcula el resultado semanal</label>
                <div class="f1-weight-slider-wrap">
                    <span class="f1-weight-label-left">Reproducciones</span>
                    <input type="range" id="f1-weight-slider" min="0" max="100" value="${currentWeight}" class="f1-weight-range">
                    <span class="f1-weight-label-right">Minutos</span>
                </div>
                <div class="f1-weight-value-row">
                    <span><span id="f1-weight-plays">${currentPlaysWeight}%</span> reproducciones</span>
                    <span><span id="f1-weight-minutes">${currentWeight}%</span> minutos</span>
                </div>
            </div>
        </div>
        <details class="f1-help"><summary>¿Cómo se reparten los puntos?</summary><div>
            Cada semana (de lunes a domingo), los 10 primeros reciben puntos: 25, 18, 15, 12, 10, 8, 6, 4, 2 y 1.<br>
            La puntuación semanal combina minutos y reproducciones con los porcentajes elegidos arriba. El rayo ⚡ añade 1 punto a quien tenga la escucha individual más larga de la semana, si está entre los 10 primeros.<br>
            <strong>Victorias</strong>: semanas en 1.º puesto. <strong>Podios</strong>: semanas entre los 3 primeros. <strong>Racha Top 10</strong>: semanas consecutivas entre los 10 primeros.
        </div></details>
        <div class="f1-hero">
            <div class="f1-pill"><div class="k">🏆 Líder de la temporada</div><div class="v">${leader ? esc(leader.name) : '—'}</div><div class="k">${leader?.points || 0} puntos</div></div>
            <div class="f1-pill"><div class="k">📊 Ventaja sobre el 2.º</div><div class="v">${gap} puntos</div><div class="k">${leader?.weeksWon || 0} victorias · ${leader?.fastestLaps || 0} vueltas rápidas ⚡</div></div>
            <div class="f1-pill"><div class="k">📈 Minutos escuchados</div><div class="v">${Math.round(totalMinutes)}</div><div class="k">En promedio, ${Math.round(totalMinutes / stats.standings.length)} por participante</div></div>
        </div>
        ${buildF1SeasonHighlights(stats)}
        <div class="f1-grid">
            <div class="f1-visual-grid">
                <div class="f1-card"><h3>🏆 Puntos de la temporada</h3>
                    <p class="f1-card-description">Los 10 primeros, ordenados por puntos acumulados. Pasa el cursor por una barra para ver victorias y podios.</p>
                    <div class="f1-chart-wrap f1-standings-chart-wrap"><canvas id="f1-standings-chart" role="img" aria-label="Gráfico de barras con los diez primeros de la clasificación"></canvas></div>
                </div>
                <div class="f1-card"><h3>📈 Evolución de puntos</h3>
                    <p class="f1-card-description">Puntos acumulados por los principales participantes durante la temporada.</p>
                <div class="timeline-controls" id="f1EvolutionControls">
                    <button class="timeline-btn ${f1EvolutionUnit === 'month' ? 'active' : ''}" data-unit="month">Por mes</button>
                    <button class="timeline-btn ${f1EvolutionUnit === 'week' ? 'active' : ''}" data-unit="week">Por semana</button>
                </div><div class="f1-chart-wrap"><canvas id="f1-evolution-chart" role="img" aria-label="Gráfico de líneas con la evolución de puntos acumulados"></canvas></div></div>
            </div>
            <div class="f1-card" style="grid-column:1/-1"><h3>🏁 Clasificación de ${stats.selectedYear}</h3>
                <p class="f1-card-description">Los 15 primeros. Haz clic en una columna para ordenar; la posición y las medallas reflejan siempre la clasificación por puntos.</p>
                <div class="f1-table-wrap" tabindex="0" role="region" aria-label="Clasificación de temporada desplazable">
                <table class="f1-standings f1-standings-detailed f1-podium-highlight"><thead><tr>
                    <th scope="col">Puesto</th>
                    ${sortHeader('standings', 'name', 'Participante', f1StandingsSort)}
                    ${sortHeader('standings', 'weeksWon', 'Victorias', f1StandingsSort)}
                    ${sortHeader('standings', 'podiums', 'Podios', f1StandingsSort)}
                    ${sortHeader('standings', 'bestWinStreak', 'Racha Top 10', f1StandingsSort)}
                    ${sortHeader('standings', 'fastestLaps', 'Vueltas rápidas ⚡', f1StandingsSort)}
                    ${sortHeader('standings', 'minutes', 'Minutos', f1StandingsSort)}
                    ${sortHeader('standings', 'points', 'Puntos', f1StandingsSort)}
                </tr></thead><tbody>
                    ${sortedStandings.slice(0, 15).map(r => { const rank = seasonRank.get(r.key); const p = totalMinutes ? ((r.minutes / totalMinutes) * 100).toFixed(1) : '0.0'; return `<tr class="f1-podium-row${rank <= 3 ? ` f1-podium-row-${rank}` : ''}"><td><strong>${rank}</strong></td><td>${esc(r.name)}${r.subtitle ? `<div class="f1-table-subtitle">${esc(r.subtitle)}</div>` : ''}</td><td><strong>${r.weeksWon}</strong></td><td>${r.podiums}</td><td>${r.bestWinStreak || 0}</td><td>${r.fastestLaps || 0}</td><td>${Math.round(r.minutes)}<span class="f1-table-muted"> (${p}%)</span></td><td><strong class="f1-points">${r.points}</strong></td></tr>`; }).join('')}
                </tbody></table></div></div>
            <div class="f1-card" style="grid-column:1/-1"><h3>📋 Clasificación semanal: 10 primeros</h3>
                <p class="f1-card-description">Consulta quién puntuó en cada semana. Usa los controles para cambiar de semana y ordenar los resultados.</p>
                <div style="margin-bottom:1rem;padding:0.8rem;background:rgba(29,185,84,0.08);border-radius:var(--radius);border-left:3px solid var(--green);">
                    <div style="display:flex;gap:0.6rem;align-items:center;flex-wrap:wrap;">
                        <label for="f1-week-selector" style="font-size:0.8rem;color:var(--green);font-weight:600;">Elegir semana:</label>
                        <select id="f1-week-selector" style="padding:0.5rem 0.8rem;background:var(--gray);color:var(--text);border:1px solid rgba(29,185,84,0.3);border-radius:var(--radius);font-size:0.9rem;cursor:pointer;">
                            <option value="-1" ${f1WeekIndex === -1 ? 'selected' : ''}>Última semana</option>
                            ${weeks.map(w => `<option value="${w.idx}" ${f1WeekIndex === w.idx ? 'selected' : ''}>${w.label} (${formatDate(w.weekStart)})</option>`).join('')}
                        </select>
                        <button id="f1-week-prev" class="secondary-btn" ${activeWeekIndex <= 0 ? 'disabled' : ''}>◀ Anterior</button>
                        <button id="f1-week-next" class="secondary-btn" ${activeWeekIndex >= (stats.weekly.length - 1) ? 'disabled' : ''}>Siguiente ▶</button>
                        <span style="font-size:0.8rem;color:var(--text-muted);">Semana ${activeWeekIndex + 1} de ${stats.weekly.length}</span>
                    </div></div>
                <div id="f1-week-details"></div></div>
            <div class="f1-card" style="grid-column:1/-1"><h3>🏆 Récords históricos</h3>
                <p class="f1-card-description">Como en los JJ. OO., cuenta medallas por temporada. «Top 5» indica cuántas temporadas terminó cada participante entre los cinco primeros. Se muestran los 20 primeros.</p>
                <div class="f1-table-wrap" tabindex="0" role="region" aria-label="Récords históricos desplazables">
                <table class="f1-standings"><thead><tr>
                    ${sortHeader('alltime', 'name', 'Participante', f1AllTimeSort)}
                    ${sortHeader('alltime', 'golds', 'Oros', f1AllTimeSort)}
                    ${sortHeader('alltime', 'silvers', 'Platas', f1AllTimeSort)}
                    ${sortHeader('alltime', 'bronzes', 'Bronces', f1AllTimeSort)}
                    ${sortHeader('alltime', 'top5Finishes', 'Top 5', f1AllTimeSort)}
                    ${sortHeader('alltime', 'totalWins', 'Victorias', f1AllTimeSort)}
                    ${sortHeader('alltime', 'totalPodiums', 'Podios', f1AllTimeSort)}
                    ${sortHeader('alltime', 'bestWinStreak', 'Racha Top 10', f1AllTimeSort)}
                    ${sortHeader('alltime', 'totalFastestLaps', 'Vueltas rápidas ⚡', f1AllTimeSort)}
                    ${sortHeader('alltime', 'totalPoints', 'Puntos', f1AllTimeSort)}
                </tr></thead><tbody>
                    ${sortedAllTime.slice(0, 20).map(r => `<tr><td>${esc(r.name)}${r.subtitle ? `<div class="f1-table-subtitle">${esc(r.subtitle)}</div>` : ''}</td><td>${r.golds}</td><td>${r.silvers}</td><td>${r.bronzes}</td><td><strong>${r.top5Finishes}</strong></td><td>${r.totalWins}</td><td>${r.totalPodiums}</td><td>${r.bestWinStreak || 0}</td><td>${r.totalFastestLaps}</td><td><strong class="f1-points">${r.totalPoints}</strong></td></tr>`).join('')}
                </tbody></table></div></div>
            <div class="f1-card" style="grid-column:1/-1"><h3>📆 Los 5 primeros de cada año</h3>
                <p class="f1-card-description">Clasificación final de cada temporada, según los puntos acumulados. Incluye victorias, podios y minutos escuchados.</p>
                <div class="f1-table-wrap" tabindex="0" role="region" aria-label="Resultados anuales desplazables"><table class="f1-standings f1-yearly-results"><thead><tr>
                    <th>Año</th><th>Posición</th><th>Participante</th><th>Puntos</th><th>Victorias</th><th>Podios</th><th>Minutos</th>
                </tr></thead><tbody>
                    ${yearlyTop5Rows.map(({ year, position, record }) => `<tr class="f1-podium-row${position <= 3 ? ` f1-podium-row-${position}` : ''}"><td><strong>${year}</strong></td><td>${position}.º</td><td>${esc(record.name)}${record.subtitle ? `<div class="f1-table-subtitle">${esc(record.subtitle)}</div>` : ''}</td><td><strong class="f1-points">${record.points}</strong></td><td>${record.weeksWon}</td><td>${record.podiums}</td><td>${record.minutes.toLocaleString('es-ES')}</td></tr>`).join('')}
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
        const v = parseInt(f1Slider.value) || 50;
        if (f1SliderPlays) f1SliderPlays.textContent = (100 - v) + '%';
        if (f1SliderMinutes) f1SliderMinutes.textContent = v + '%';
    });
    f1Slider?.addEventListener('change', () => {
        const v = parseInt(f1Slider.value) || 50;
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

    const weekLabel = resolvedWeekIdx === stats.weekly.length - 1 ? '(última)' : `(semana ${resolvedWeekIdx + 1})`;
    const rows = [...targetWeek.topWeek.slice(0, 10)].sort((a, b) => {
        const dir = sortState.dir === 'asc' ? 1 : -1;
        const av = sortState.key === 'name' ? String(a.name || '').toLowerCase() : Number(a[sortState.key] ?? 0);
        const bv = sortState.key === 'name' ? String(b.name || '').toLowerCase() : Number(b[sortState.key] ?? 0);
        if (typeof av === 'string' || typeof bv === 'string') return String(av).localeCompare(String(bv)) * dir;
        return (av - bv) * dir;
    });

    const wCfg = store.getConfig().f1MinutesWeight;
    const scoreLabel = `Índice ${100 - wCfg}/${wCfg}`;

    container.innerHTML = `
        <p class="f1-week-label">Semana del <strong>${formatDate(targetWeek.weekStart)}</strong> ${weekLabel}</p>
        <div class="f1-table-wrap f1-week-table-wrap" tabindex="0" role="region" aria-label="Clasificación semanal desplazable">
        <table class="f1-standings f1-standings-week"><thead><tr>
            ${sortHeader('week', 'rank', 'Puesto', sortState)}
            ${sortHeader('week', 'name', 'Participante', sortState)}
            ${sortHeader('week', 'minutes', 'Minutos', sortState)}
            ${sortHeader('week', 'plays', 'Reproducciones', sortState)}
            ${sortHeader('week', 'weightedScore', scoreLabel, sortState)}
            ${sortHeader('week', 'basePoints', 'Puntos base', sortState)}
            ${sortHeader('week', 'bonusPoints', 'Extra ⚡', sortState)}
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
    const contenders = stats.standings.slice(1, 5).map(r => `${esc(r.name)} (${r.points} puntos)`).join(' · ');

    const items = [];
    items.push({ icon: '👑', text: `<strong>${esc(top.name)}</strong> quedó en primer puesto ${dominancePct}% de las semanas (${top.weeksWon} de ${totalWeeks})` });
    if (closestWeek) items.push({ icon: '⚔️', text: `Semana más reñida: ${closestWeek.idx} (${formatDate(closestWeek.start)}) — ${esc(closestWeek.p1)} y ${esc(closestWeek.p2)}` });
    if (contenders) items.push({ icon: '🏎️', text: `Otros participantes destacados: ${contenders}` });
    items.push({ icon: '📊', text: `La temporada incluye <strong>${totalWeeks}</strong> semanas puntuadas` });

    return `<div class="f1-season-highlights">
        <h3>📌 Lo más destacado de ${stats.selectedYear}</h3>
        <div class="f1-highlights-grid">${items.map(it => `<div class="f1-highlight-item"><span class="fh-icon">${it.icon}</span><span class="fh-text">${it.text}</span></div>`).join('')}</div>
    </div>`;
}

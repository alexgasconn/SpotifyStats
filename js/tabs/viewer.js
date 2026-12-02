// js/tabs/viewer.js — Viewer tab (animated progression charts)

import * as store from '../store.js';
import { formatDate, readCalendarDate, setupCalendarInput } from '../utils.js';

let viewerChartInstance = null;
let viewerPlaybackFrame = null;
let viewerLastFrameTime = null;
let viewerPlaybackStep = 0;
let viewerExport = null;
let viewerSeries = null;
let viewerAxisMax = 1;
let viewerColorKeyToIdx = new Map();
let viewerColorNextIdx = 0;
let viewerState = {
    entityType: 'artist', metric: 'minutes', valueMode: 'accum',
    rollingWindow: 4, granularity: 'month', chartType: 'line',
    lockCamera: true, speedMs: 460, topX: 8, fromDate: '', toDate: ''
};

const COLORS = ['#1DB954', '#17A2B8', '#FFC107', '#FD7E14', '#6F42C1', '#E83E8C', '#20C997', '#0DCAF0', '#FF6384', '#8BC34A', '#FFB74D', '#7E57C2'];
const colorOf = (idx, alpha = 1) => {
    const hex = COLORS[idx % COLORS.length];
    if (alpha === 1) return hex;
    const h = hex.replace('#', '');
    const r = parseInt(h.substring(0, 2), 16), g = parseInt(h.substring(2, 4), 16), b = parseInt(h.substring(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
};
const shortLabel = (e) => { const t = e.subtitle ? `${e.name} - ${e.subtitle}` : e.name; return t.length > 36 ? t.slice(0, 35) + '...' : t; };

export function renderViewerTab() {
    const container = document.getElementById('viewer-content');
    if (!container) return;
    if (viewerExport) viewerExport.cancel('Export cancelled because the viewer was rebuilt.');
    stopViewerPlayback();
    destroyViewerChart();

    const data = window.spotifyData.filtered.filter(d => !d.isPodcast && d.trackName);
    if (!data.length) { container.innerHTML = '<p style="color:var(--text-muted);padding:1rem">No music data available for viewer.</p>'; return; }

    const firstDate = data[0].date, lastDate = data[data.length - 1].date;
    if (!viewerState.fromDate) viewerState.fromDate = firstDate;
    if (!viewerState.toDate) viewerState.toDate = lastDate;
    if (viewerState.fromDate < firstDate) viewerState.fromDate = firstDate;
    if (viewerState.fromDate > lastDate) viewerState.fromDate = lastDate;
    if (viewerState.toDate < firstDate) viewerState.toDate = firstDate;
    if (viewerState.toDate > lastDate) viewerState.toDate = lastDate;

    container.innerHTML = `
        <div class="viewer-panel">
            <div class="viewer-controls-grid">
                <div class="viewer-control"><label for="viewer-entity-type">Entity</label><select id="viewer-entity-type"><option value="artist" ${viewerState.entityType === 'artist' ? 'selected' : ''}>Artist</option><option value="album" ${viewerState.entityType === 'album' ? 'selected' : ''}>Album</option><option value="track" ${viewerState.entityType === 'track' ? 'selected' : ''}>Track</option></select></div>
                <div class="viewer-control"><label for="viewer-topx">Top</label><input id="viewer-topx" type="number" min="2" max="20" step="1" value="${viewerState.topX}"></div>
                <div class="viewer-control"><label for="viewer-metric">Metric</label><select id="viewer-metric"><option value="minutes" ${viewerState.metric === 'minutes' ? 'selected' : ''}>Minutes</option><option value="plays" ${viewerState.metric === 'plays' ? 'selected' : ''}>Plays</option><option value="points" ${viewerState.metric === 'points' ? 'selected' : ''}>Points (F1)</option></select></div>
                <div class="viewer-control"><label for="viewer-value-mode">Value mode</label><select id="viewer-value-mode"><option value="accum" ${viewerState.valueMode === 'accum' ? 'selected' : ''}>Accum</option><option value="rolling" ${viewerState.valueMode === 'rolling' ? 'selected' : ''}>Rolling mean</option><option value="period" ${viewerState.valueMode === 'period' ? 'selected' : ''}>Period data</option><option value="simple" ${viewerState.valueMode === 'simple' ? 'selected' : ''}>Simple</option></select></div>
                <div class="viewer-control" id="viewer-rolling-wrap"><label for="viewer-rolling-window">Rolling window</label><input id="viewer-rolling-window" type="number" min="2" max="24" step="1" value="${viewerState.rollingWindow}"></div>
                <div class="viewer-control"><label for="viewer-granularity">Granularity</label><select id="viewer-granularity"><option value="day" ${viewerState.granularity === 'day' ? 'selected' : ''}>Day</option><option value="week" ${viewerState.granularity === 'week' ? 'selected' : ''}>Week</option><option value="month" ${viewerState.granularity === 'month' ? 'selected' : ''}>Month</option><option value="year" ${viewerState.granularity === 'year' ? 'selected' : ''}>Year</option></select></div>
                <div class="viewer-control"><label for="viewer-chart-type">Visualization</label><select id="viewer-chart-type"><option value="line" ${viewerState.chartType === 'line' ? 'selected' : ''}>Line Race</option><option value="bar" ${viewerState.chartType === 'bar' ? 'selected' : ''}>Bar Race</option></select></div>
                <div class="viewer-control"><label for="viewer-from">From</label><div class="calendar-input"><input id="viewer-from" type="date" value="${viewerState.fromDate}"><button type="button" id="viewer-from-clear" aria-label="Clear from date">×</button></div></div>
                <div class="viewer-control"><label for="viewer-to">To</label><div class="calendar-input"><input id="viewer-to" type="date" value="${viewerState.toDate}"><button type="button" id="viewer-to-clear" aria-label="Clear to date">×</button></div></div>
                <div class="viewer-control viewer-speed"><label for="viewer-speed">Speed (<span id="viewer-speed-label">${viewerState.speedMs} ms</span>/step)</label><input id="viewer-speed" type="range" min="80" max="2000" step="20" value="${viewerState.speedMs}"></div>
                <div class="viewer-control viewer-check"><label><input id="viewer-lock-camera" type="checkbox" ${viewerState.lockCamera ? 'checked' : ''}> Lock camera scale</label></div>
            </div>
            <div class="viewer-stage">
                <div class="viewer-stage-heading"><div><span class="viewer-eyebrow">LISTENING OVER TIME</span><h2>Watch your music evolve</h2></div><div class="viewer-status" id="viewer-status">Ready to build a progression.</div></div>
                <div class="viewer-chart-wrap"><canvas id="viewer-progress-chart" aria-label="Listening progression chart" role="img"></canvas><div id="viewer-bars" class="viewer-bars" hidden aria-label="Listening progression ranking"></div></div>
                <div class="viewer-timeline-controls"><button id="viewer-step-back" class="secondary-btn" title="Step back" aria-label="Step back">◀</button><input id="viewer-scrub" type="range" min="1" max="1" step="1" value="1" aria-label="Progress through time"><button id="viewer-step-next" class="secondary-btn" title="Step forward" aria-label="Step forward">▶</button><span id="viewer-scrub-label">1 / 1</span></div>
                <div class="viewer-actions"><button id="viewer-play-btn">▶ Play</button><button id="viewer-pause-btn" class="secondary-btn">Pause</button><button id="viewer-reset-btn" class="secondary-btn">Reset</button><button id="viewer-build-btn" class="secondary-btn">Build</button><button id="viewer-export-btn" class="secondary-btn">↓ Export video</button><button id="viewer-export-cancel" class="secondary-btn" hidden>Cancel export</button></div>
                <p id="viewer-export-status" class="viewer-export-status" role="status">Export the full animation as a WebM video at the selected speed.</p>
            </div>
        </div>`;

    setupCalendarInput(container.querySelector('#viewer-from'), container.querySelector('#viewer-from-clear'));
    setupCalendarInput(container.querySelector('#viewer-to'), container.querySelector('#viewer-to-clear'));

    const readControls = () => {
        viewerState.entityType = container.querySelector('#viewer-entity-type')?.value || 'artist';
        viewerState.topX = Math.max(2, Math.min(20, parseInt(container.querySelector('#viewer-topx')?.value || '8', 10)));
        viewerState.metric = container.querySelector('#viewer-metric')?.value || 'minutes';
        viewerState.valueMode = container.querySelector('#viewer-value-mode')?.value || 'accum';
        viewerState.rollingWindow = Math.max(2, Math.min(24, parseInt(container.querySelector('#viewer-rolling-window')?.value || '4', 10)));
        viewerState.granularity = container.querySelector('#viewer-granularity')?.value || 'month';
        viewerState.chartType = container.querySelector('#viewer-chart-type')?.value || 'line';
        const fromInput = container.querySelector('#viewer-from');
        const toInput = container.querySelector('#viewer-to');
        const fromDate = readCalendarDate(fromInput);
        const toDate = readCalendarDate(toInput);
        fromInput?.setCustomValidity(fromDate === null ? 'Select a valid date from the calendar.' : '');
        toInput?.setCustomValidity(toDate === null ? 'Select a valid date from the calendar.' : '');
        if (fromDate === null || toDate === null) {
            (fromDate === null ? fromInput : toInput)?.reportValidity();
            return false;
        }
        if ((fromDate || firstDate) > (toDate || lastDate)) {
            fromInput.setCustomValidity('The start date cannot be after the end date.');
            fromInput.reportValidity();
            return false;
        }
        viewerState.fromDate = fromDate || firstDate;
        viewerState.toDate = toDate || lastDate;
        viewerState.speedMs = Math.max(80, Math.min(2000, parseInt(container.querySelector('#viewer-speed')?.value || '460', 10)));
        viewerState.lockCamera = !!container.querySelector('#viewer-lock-camera')?.checked;
        return true;
    };

    const updateRollingVisibility = () => { const w = container.querySelector('#viewer-rolling-wrap'); if (w) w.style.display = viewerState.valueMode === 'rolling' ? '' : 'none'; };
    const setStatus = (text) => { const el = container.querySelector('#viewer-status'); if (el) el.textContent = text; };
    const updateScrubber = (step, maxStep) => { const s = container.querySelector('#viewer-scrub'); const l = container.querySelector('#viewer-scrub-label'); const current = Math.max(1, Math.min(Math.floor(step), maxStep)); if (s) { s.min = '1'; s.max = String(Math.max(1, maxStep)); s.value = String(current); } if (l) l.textContent = `${current} / ${Math.max(1, maxStep)}`; };
    const getYAxisTitle = () => { const u = viewerState.metric === 'plays' ? 'Plays' : viewerState.metric === 'points' ? 'Points' : 'Minutes'; if (viewerState.valueMode === 'accum') return `${u} (accum)`; if (viewerState.valueMode === 'rolling') return `${u} (rolling mean)`; return `${u} (per period)`; };
    const ensureStableColorKeys = (entities) => { entities.forEach(e => { if (!viewerColorKeyToIdx.has(e.key)) { viewerColorKeyToIdx.set(e.key, viewerColorNextIdx); viewerColorNextIdx += 1; } }); };

    const buildSeries = () => {
        if (!readControls()) return false;
        viewerSeries = store.calculateViewerAccumulatedSeries(data, { entityType: viewerState.entityType, metric: viewerState.metric, valueMode: viewerState.valueMode, rollingWindow: viewerState.rollingWindow, granularity: viewerState.granularity, fromDate: viewerState.fromDate, toDate: viewerState.toDate, topX: viewerState.topX });
        viewerPlaybackStep = 0;
        if (!viewerSeries.labels.length || !viewerSeries.entities.length) { setStatus('No data found for current selection.'); destroyViewerChart(); container.querySelector('#viewer-bars').replaceChildren(); updateScrubber(1, 1); return false; }
        ensureStableColorKeys(viewerSeries.entities);
        viewerAxisMax = viewerSeries.entities.reduce((max, entity) =>
            viewerSeries.seriesByKey[entity.key].reduce((seriesMax, value) => Math.max(seriesMax, value), max), 1) * 1.05;
        destroyViewerChart();
        container.querySelector('#viewer-bars').replaceChildren();
        return true;
    };

    const drawViewerChart = (stepCount) => {
        if (!viewerSeries || !viewerSeries.labels.length) return;
        const maxStep = viewerSeries.labels.length;
        const position = Math.max(1, Math.min(stepCount, maxStep)) - 1;
        const index = Math.floor(position);
        const fraction = position - index;
        const unit = viewerState.metric === 'plays' ? 'plays' : viewerState.metric === 'points' ? 'pts' : 'min';
        const canvas = container.querySelector('#viewer-progress-chart');
        const bars = container.querySelector('#viewer-bars');
        const rankingAt = i => viewerSeries.entities.map(e => ({ ...e, value: viewerSeries.seriesByKey[e.key][i] || 0 })).sort((a, b) => b.value - a.value);
        const startRanking = rankingAt(index);
        const endRanking = rankingAt(Math.min(index + 1, maxStep - 1));
        const ranking = startRanking.map((e, rank) => {
            const endRank = endRanking.findIndex(item => item.key === e.key);
            return { ...e, value: e.value + (endRanking[endRank].value - e.value) * fraction, rank: rank + (endRank - rank) * fraction };
        }).sort((a, b) => b.value - a.value);
        const fixedAxisMax = viewerState.lockCamera ? viewerAxisMax : undefined;
        const leader = ranking[0];
        const leaderText = leader ? `${shortLabel(leader)} (${Math.round(leader.value).toLocaleString()} ${unit})` : '—';
        canvas.hidden = viewerState.chartType !== 'line';
        bars.hidden = viewerState.chartType !== 'bar';
        const chartWrap = container.querySelector('.viewer-chart-wrap');
        chartWrap.classList.toggle('viewer-bar-mode', viewerState.chartType === 'bar');
        chartWrap.style.setProperty('--viewer-rows', String(ranking.length));

        if (viewerState.chartType === 'line') {
            const datasets = ranking.map((e, ri) => {
                const values = viewerSeries.seriesByKey[e.key];
                const points = values.slice(0, index + 1).map((value, x) => ({ x, y: value }));
                if (fraction) points.push({ x: position, y: e.value });
                const si = viewerColorKeyToIdx.get(e.key) ?? ri;
                return { label: `#${ri + 1} ${shortLabel(e)}`, data: points, borderColor: colorOf(si), backgroundColor: colorOf(si, 0.15), borderWidth: 2.5, fill: false, tension: 0, pointRadius: maxStep === 1 ? 3 : 0, pointHoverRadius: 4 };
            });
            if (!viewerChartInstance) {
                viewerChartInstance = new Chart(canvas.getContext('2d'), { type: 'line', data: { datasets }, options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: true, position: 'bottom', labels: { color: '#b3b3b3', boxWidth: 10 } }, datalabels: false }, scales: { x: { type: 'linear', min: 0, max: Math.max(1, maxStep - 1), ticks: { color: '#b3b3b3', maxRotation: 0, maxTicksLimit: 8, precision: 0, callback: value => formatDate(viewerSeries.labels[value]) || viewerSeries.labels[value] || '' }, grid: { display: false } }, y: { beginAtZero: true, ticks: { color: '#b3b3b3' }, grid: { color: '#282828' }, max: fixedAxisMax, title: { display: true, text: getYAxisTitle(), color: '#b3b3b3' } } } } });
            } else {
                viewerChartInstance.data.datasets = datasets;
                viewerChartInstance.options.scales.y.max = fixedAxisMax;
                viewerChartInstance.update('none');
            }
        } else {
            const max = fixedAxisMax || Math.max(1, ...ranking.map(e => e.value)) * 1.05;
            ranking.forEach(e => {
                let row = [...bars.children].find(child => child.dataset.key === e.key);
                if (!row) {
                    row = document.createElement('div');
                    row.className = 'viewer-bar-row';
                    row.dataset.key = e.key;
                    const label = document.createElement('div');
                    label.className = 'viewer-bar-label';
                    const track = document.createElement('div');
                    track.className = 'viewer-bar-track';
                    const fill = document.createElement('div');
                    fill.className = 'viewer-bar-fill';
                    track.appendChild(fill);
                    const value = document.createElement('div');
                    value.className = 'viewer-bar-value';
                    row.append(label, track, value);
                    bars.appendChild(row);
                }
                row.style.top = `${e.rank * 100 / ranking.length}%`;
                row.children[0].textContent = shortLabel(e);
                row.children[0].title = e.subtitle ? `${e.name} - ${e.subtitle}` : e.name;
                row.children[1].firstChild.style.width = `${Math.max(0, e.value / max * 100)}%`;
                row.children[1].firstChild.style.backgroundColor = colorOf(viewerColorKeyToIdx.get(e.key) ?? 0);
                row.children[2].textContent = `${Math.round(e.value).toLocaleString()} ${unit}`;
            });
        }
        updateScrubber(stepCount, maxStep);
        const dateLabel = formatDate(viewerSeries.labels[index]) || viewerSeries.labels[index];
        setStatus(`${dateLabel} · Leader: ${leaderText}`);
        if (viewerExport) {
            drawExportFrame(viewerExport.context, canvas, ranking, fixedAxisMax, unit, dateLabel, maxStep === 1 ? 1 : position / (maxStep - 1));
            viewerExport.track?.requestFrame();
        }
    };

    const playViewer = () => {
        if (!viewerSeries || !viewerSeries.labels.length) { if (!buildSeries()) return; }
        if (viewerPlaybackFrame !== null) return;
        if (viewerPlaybackStep >= viewerSeries.labels.length || viewerPlaybackStep < 1) viewerPlaybackStep = 1;
        drawViewerChart(viewerPlaybackStep);
        if (viewerSeries.labels.length === 1) return;
        const tick = time => {
            if (!container.closest('.tab-content')?.classList.contains('active')) { stopViewerPlayback(); return; }
            if (viewerLastFrameTime !== null) viewerPlaybackStep = Math.min(viewerSeries.labels.length, viewerPlaybackStep + (time - viewerLastFrameTime) / viewerState.speedMs);
            viewerLastFrameTime = time;
            drawViewerChart(viewerPlaybackStep);
            if (viewerPlaybackStep >= viewerSeries.labels.length) { stopViewerPlayback(); return; }
            viewerPlaybackFrame = requestAnimationFrame(tick);
        };
        viewerPlaybackFrame = requestAnimationFrame(tick);
    };
    const buildFull = () => { stopViewerPlayback(); if (!buildSeries()) return; viewerPlaybackStep = viewerSeries.labels.length; drawViewerChart(viewerPlaybackStep); };
    const resetViewer = () => { stopViewerPlayback(); if (!viewerSeries || !viewerSeries.labels.length) { if (!buildSeries()) return; } viewerPlaybackStep = 1; drawViewerChart(viewerPlaybackStep); };

    const exportVideo = () => {
        const status = container.querySelector('#viewer-export-status');
        if (!readControls()) return;
        if (!viewerSeries || !viewerSeries.labels.length) { if (!buildSeries()) return; }
        if (viewerExport) return;
        const exportCanvas = document.createElement('canvas');
        exportCanvas.width = 1280;
        exportCanvas.height = 720;
        if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function' || typeof exportCanvas.captureStream !== 'function') {
            status.textContent = 'Video export is not supported by this browser. Try a browser with WebM recording support.';
            return;
        }
        const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
        if (!mimeType) {
            status.textContent = 'This browser cannot record WebM video.';
            return;
        }
        const context = exportCanvas.getContext('2d');
        if (!context) { status.textContent = 'Could not create the video canvas.'; return; }
        exportCanvas.className = 'viewer-export-preview';
        exportCanvas.setAttribute('aria-hidden', 'true');
        container.querySelector('.viewer-chart-wrap').appendChild(exportCanvas);

        stopViewerPlayback();
        const previousStep = viewerPlaybackStep;
        const cancelButton = container.querySelector('#viewer-export-cancel');
        const controls = [...container.querySelectorAll('button, input, select')].filter(el => el !== cancelButton);
        const previousDisabled = controls.map(el => el.disabled);
        let stream;
        let recorder;
        let track;
        try {
            stream = exportCanvas.captureStream(0);
            track = stream.getVideoTracks()[0];
            if (!track || typeof track.requestFrame !== 'function') {
                stream.getTracks().forEach(item => item.stop());
                stream = exportCanvas.captureStream(30);
                track = null;
            }
            recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5000000 });
            recorder.start();
        } catch (error) {
            if (stream) stream.getTracks().forEach(track => track.stop());
            exportCanvas.remove();
            status.textContent = `Could not start video export: ${error.message}`;
            return;
        }
        const chunks = [];
        let frame = null;
        let startTime = null;
        let completed = false;
        let finished = false;
        const duration = Math.max(0, viewerSeries.labels.length - 1) * viewerState.speedMs;
        const onVisibilityChange = () => { if (document.hidden) finish(false, 'Export cancelled because the browser tab was hidden.'); };
        const finish = (success, message) => {
            if (finished) return;
            finished = true;
            completed = success;
            if (frame !== null) cancelAnimationFrame(frame);
            document.removeEventListener('visibilitychange', onVisibilityChange);
            viewerExport = null;
            viewerPlaybackStep = previousStep;
            cancelButton.hidden = true;
            drawViewerChart(viewerPlaybackStep);
            status.textContent = message;
            if (recorder.state !== 'inactive') recorder.stop();
        };
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
        recorder.onerror = event => finish(false, `Video recording failed: ${event.error?.message || 'unknown recorder error'}`);
        recorder.onstop = () => {
            if (!finished) finish(false, 'Video recording stopped unexpectedly.');
            stream.getTracks().forEach(track => track.stop());
            exportCanvas.remove();
            controls.forEach((el, i) => { el.disabled = previousDisabled[i]; });
            if (!completed) return;
            const blob = new Blob(chunks, { type: 'video/webm' });
            if (!blob.size) { status.textContent = 'Video export failed: the recording was empty.'; return; }
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = 'spotify-viewer.webm';
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            status.textContent = 'Video ready: spotify-viewer.webm';
        };
        viewerExport = { context, track, cancel: message => finish(false, message) };
        controls.forEach(el => { el.disabled = true; });
        cancelButton.hidden = false;
        document.addEventListener('visibilitychange', onVisibilityChange);
        viewerPlaybackStep = 1;
        drawViewerChart(viewerPlaybackStep);
        status.textContent = `Recording ${((duration + 1000) / 1000).toFixed(1)} seconds in real time. Keep this tab open.`;
        const tick = time => {
            if (!container.closest('.tab-content')?.classList.contains('active')) { finish(false, 'Export cancelled because you left the Viewer tab.'); return; }
            if (startTime === null) startTime = time;
            const elapsed = time - startTime;
            viewerPlaybackStep = duration ? 1 + Math.min(duration, Math.max(0, elapsed - 500)) / viewerState.speedMs : 1;
            drawViewerChart(viewerPlaybackStep);
            if (elapsed >= duration + 1000) { finish(true, 'Finishing video…'); return; }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
    };

    ['viewer-entity-type', 'viewer-topx', 'viewer-metric', 'viewer-granularity', 'viewer-chart-type', 'viewer-from', 'viewer-to'].forEach(id => {
        container.querySelector(`#${id}`)?.addEventListener('change', () => { readControls(); buildFull(); });
    });
    container.querySelector('#viewer-value-mode')?.addEventListener('change', () => { readControls(); updateRollingVisibility(); buildFull(); });
    container.querySelector('#viewer-rolling-window')?.addEventListener('change', () => { readControls(); buildFull(); });
    container.querySelector('#viewer-speed')?.addEventListener('input', (e) => { viewerState.speedMs = parseInt(e.target.value || '460', 10); const lbl = container.querySelector('#viewer-speed-label'); if (lbl) lbl.textContent = `${viewerState.speedMs} ms`; });
    container.querySelector('#viewer-lock-camera')?.addEventListener('change', () => { readControls(); if (!viewerSeries || !viewerSeries.labels.length) { buildFull(); return; } drawViewerChart(Math.max(1, viewerPlaybackStep || 1)); });
    container.querySelector('#viewer-build-btn')?.addEventListener('click', buildFull);
    container.querySelector('#viewer-play-btn')?.addEventListener('click', () => { if (readControls()) playViewer(); });
    container.querySelector('#viewer-pause-btn')?.addEventListener('click', stopViewerPlayback);
    container.querySelector('#viewer-reset-btn')?.addEventListener('click', () => { readControls(); resetViewer(); });
    container.querySelector('#viewer-export-btn')?.addEventListener('click', exportVideo);
    container.querySelector('#viewer-export-cancel')?.addEventListener('click', () => viewerExport?.cancel('Video export cancelled.'));
    container.querySelector('#viewer-scrub')?.addEventListener('input', (e) => { if (!viewerSeries || !viewerSeries.labels.length) return; stopViewerPlayback(); viewerPlaybackStep = Math.max(1, Math.min(viewerSeries.labels.length, parseInt(e.target.value || '1', 10))); drawViewerChart(viewerPlaybackStep); });
    container.querySelector('#viewer-step-back')?.addEventListener('click', () => { if (!viewerSeries || !viewerSeries.labels.length) return; stopViewerPlayback(); viewerPlaybackStep = Math.max(1, Math.ceil(viewerPlaybackStep) - 1); drawViewerChart(viewerPlaybackStep); });
    container.querySelector('#viewer-step-next')?.addEventListener('click', () => { if (!viewerSeries || !viewerSeries.labels.length) return; stopViewerPlayback(); viewerPlaybackStep = Math.min(viewerSeries.labels.length, Math.floor(viewerPlaybackStep) + 1); drawViewerChart(viewerPlaybackStep); });

    updateRollingVisibility();
    buildFull();
}

function stopViewerPlayback() { if (viewerPlaybackFrame !== null) cancelAnimationFrame(viewerPlaybackFrame); viewerPlaybackFrame = null; viewerLastFrameTime = null; }
function destroyViewerChart() { if (viewerChartInstance) { viewerChartInstance.destroy(); viewerChartInstance = null; } }

function drawExportFrame(ctx, chartCanvas, ranking, fixedAxisMax, unit, dateLabel, progress) {
    ctx.fillStyle = '#121212';
    ctx.fillRect(0, 0, 1280, 720);
    ctx.fillStyle = '#1DB954';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('SPOTIFY STATS  /  VIEWER', 48, 48);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText(`${viewerState.entityType.toUpperCase()} · ${viewerState.metric.toUpperCase()} · ${viewerState.valueMode.toUpperCase()}`, 48, 88, 820);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#b3b3b3';
    ctx.font = '22px sans-serif';
    ctx.fillText(dateLabel, 1232, 88, 300);
    if (viewerState.chartType === 'line') {
        const scale = Math.min(1184 / chartCanvas.width, 520 / chartCanvas.height);
        const width = chartCanvas.width * scale, height = chartCanvas.height * scale;
        ctx.drawImage(chartCanvas, (1280 - width) / 2, 120 + (520 - height) / 2, width, height);
    } else {
        const max = fixedAxisMax || Math.max(1, ...ranking.map(e => e.value)) * 1.05;
        const rowHeight = 520 / ranking.length;
        ranking.forEach(e => {
            const y = 120 + e.rank * rowHeight;
            const barHeight = Math.min(25, rowHeight * 0.55);
            const barY = y + (rowHeight - barHeight) / 2;
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'right';
            ctx.fillStyle = '#ffffff';
            ctx.font = `${Math.min(18, rowHeight * 0.55)}px sans-serif`;
            ctx.fillText(shortLabel(e), 330, y + rowHeight / 2, 280);
            ctx.fillStyle = '#262626';
            ctx.fillRect(350, barY, 680, barHeight);
            ctx.fillStyle = colorOf(viewerColorKeyToIdx.get(e.key) ?? 0);
            ctx.fillRect(350, barY, Math.max(0, Math.min(680, e.value / max * 680)), barHeight);
            ctx.textAlign = 'left';
            ctx.fillStyle = '#dddddd';
            ctx.fillText(`${Math.round(e.value).toLocaleString()} ${unit}`, 1045, y + rowHeight / 2, 185);
        });
        ctx.textBaseline = 'alphabetic';
    }
    ctx.fillStyle = '#333333';
    ctx.fillRect(48, 675, 1184, 6);
    ctx.fillStyle = '#1DB954';
    ctx.fillRect(48, 675, 1184 * progress, 6);
}

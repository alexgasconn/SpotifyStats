// js/charts.js — All chart rendering
import { formatDate } from './utils.js';

Chart.register(ChartDataLabels);

let instances = {};

export function destroyCharts(ids) {
    ids.forEach(id => {
        if (instances[id]) {
            instances[id].destroy();
            delete instances[id];
        }
    });
}

function make(id, config) {
    destroyCharts([id]);
    const ctx = document.getElementById(id);
    if (ctx) instances[id] = new Chart(ctx, config);
}

const GREEN = '#1DB954';
const COLORS = ['#1DB954', '#17A2B8', '#FFC107', '#FD7E14', '#6F42C1', '#E83E8C', '#20C997', '#DC3545', '#0DCAF0', '#FF6384'];
const GRID = '#282828';
const TICK = '#b3b3b3';

Chart.defaults.color = TICK;
Chart.defaults.font.family = 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif';
Chart.defaults.font.size = 12;
Chart.defaults.plugins.legend.labels.usePointStyle = true;
Chart.defaults.plugins.legend.labels.pointStyle = 'circle';
Chart.defaults.plugins.legend.labels.boxWidth = 8;
Chart.defaults.plugins.tooltip.backgroundColor = 'rgba(15, 17, 19, 0.96)';
Chart.defaults.plugins.tooltip.borderColor = '#3a3a3a';
Chart.defaults.plugins.tooltip.borderWidth = 1;
Chart.defaults.plugins.tooltip.titleColor = '#ffffff';
Chart.defaults.plugins.tooltip.bodyColor = '#dedede';
Chart.defaults.plugins.tooltip.padding = 10;
Chart.defaults.plugins.tooltip.cornerRadius = 8;

const baseScales = {
    y: { ticks: { color: TICK }, grid: { color: GRID } },
    x: { ticks: { color: TICK }, grid: { display: false } }
};

const noLegend = { legend: { display: false }, datalabels: false };

// ── TIMELINE ──────────────────────────────────────────────────────────────────

export function renderTimelineChart(data, unit = 'week', metric = 'minutes') {
    const label = { plays: 'Plays', minutes: 'Minutes', points: 'Points' }[metric];
    const suffix = { plays: 'plays', minutes: 'min', points: 'pts' }[metric];
    make('timeline-chart', {
        type: 'bar',
        data: {
            datasets: [{ label, data, backgroundColor: 'rgba(29,185,84,0.7)', borderColor: GREEN, borderWidth: 1, borderRadius: 2 }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { ...noLegend, tooltip: { callbacks: { title: items => formatDate(items[0]?.parsed?.x), label: ctx => `${Math.round(ctx.raw.y).toLocaleString()} ${suffix}` } } },
            scales: {
                x: { type: 'time', time: { unit, tooltipFormat: 'dd/MM/yyyy', displayFormats: { day: 'dd/MM/yyyy', week: 'dd/MM/yyyy', month: 'dd/MM/yyyy', year: 'dd/MM/yyyy' } }, ticks: { color: TICK, callback: value => formatDate(value) }, grid: { color: GRID } },
                y: { beginAtZero: true, ticks: { color: TICK, precision: 0 }, grid: { color: GRID }, title: { display: true, text: label, color: TICK } }
            }
        }
    });
}

// ── TEMPORAL DISTRIBUTIONS ────────────────────────────────────────────────────

export function renderListeningClockChart(hourlyData) {
    make('listening-clock-chart', {
        type: 'polarArea',
        data: {
            labels: Array.from({ length: 24 }, (_, i) => `${i}:00`),
            datasets: [{ data: hourlyData, backgroundColor: hourlyData.map((_, i) => `hsla(141, 76%, ${20 + (i / 24) * 40}%, 0.75)`) }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            scales: { r: { ticks: { backdropColor: 'transparent', color: TICK }, grid: { color: GRID } } },
            plugins: { legend: { display: false }, datalabels: false }
        }
    });
}

export function renderDayOfWeekChart(data) {
    make('day-of-week-chart', {
        type: 'bar',
        data: {
            labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
            datasets: [{ data, backgroundColor: data.map((_, i) => i >= 5 ? '#FFC107' : GREEN), borderRadius: 4 }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { ...noLegend, tooltip: { callbacks: { label: ctx => `${Math.round(ctx.raw).toLocaleString()} min` } } },
            scales: baseScales
        }
    });
}

export function renderMonthlyChart(data) {
    make('monthly-listening-chart', {
        type: 'bar',
        data: {
            labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
            datasets: [{ data, backgroundColor: GREEN, borderRadius: 4 }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { ...noLegend, tooltip: { callbacks: { label: ctx => `${Math.round(ctx.raw).toLocaleString()} min` } } },
            scales: baseScales
        }
    });
}

export function renderSeasonChart(data) {
    make('season-chart', {
        type: 'doughnut',
        data: {
            labels: data.map(d => d.label),
            datasets: [{ data: data.map(d => d.value), backgroundColor: ['#1DB954', '#FFC107', '#FD7E14', '#17A2B8'], borderColor: '#121212', borderWidth: 2 }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: {
                legend: { position: 'right', labels: { color: TICK } },
                datalabels: {
                    color: '#fff', font: { weight: 'bold', size: 12 },
                    formatter: (v, ctx) => {
                        const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
                        return total > 0 ? Math.round((v / total) * 100) + '%' : '';
                    }
                },
                tooltip: { callbacks: { label: ctx => `${Math.round(ctx.raw).toLocaleString()} min` } }
            }
        },
        plugins: [ChartDataLabels]
    });
}

export function renderYearlyChart(yearlyData) {
    const labels = yearlyData.map(d => d.year);
    const data = yearlyData.map(d => d.minutes);
    make('yearly-listening-chart', {
        type: 'bar',
        data: {
            labels,
            datasets: [{
                data,
                backgroundColor: data.map((_, i) => `rgba(29,185,84,${0.4 + (i / data.length) * 0.6})`),
                borderColor: GREEN, borderWidth: 1, borderRadius: 5
            }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: {
                ...noLegend,
                tooltip: { callbacks: { label: ctx => `${Math.round(ctx.raw).toLocaleString()} min` } },
                datalabels: {
                    color: '#fff', font: { weight: 'bold', size: 11 },
                    anchor: 'end', align: 'start',
                    formatter: v => Math.round(v / 60) + 'h'
                }
            },
            scales: { ...baseScales, y: { ...baseScales.y, title: { display: true, text: 'Minutes', color: TICK } } }
        },
        plugins: [ChartDataLabels]
    });
}

export function renderSkipRateTrendChart(data, unit = 'week') {
    make('global-skip-trend-chart', {
        type: 'line',
        data: {
            datasets: [{
                label: 'Skip Rate %',
                data,
                parsing: { xAxisKey: 'x', yAxisKey: 'y' },
                borderColor: '#FFC107',
                backgroundColor: 'rgba(255, 193, 7, 0.20)',
                pointRadius: 2,
                pointHoverRadius: 5,
                borderWidth: 2,
                tension: 0.25,
                fill: true
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                datalabels: false,
                tooltip: {
                    callbacks: {
                        title: items => formatDate(items[0]?.parsed?.x),
                        label: ctx => {
                            const raw = ctx.raw || {};
                            return `${raw.y}% skip (${raw.skipped || 0}/${raw.plays || 0} plays)`;
                        }
                    }
                }
            },
            scales: {
                x: {
                    type: 'time',
                    time: { unit, tooltipFormat: 'dd/MM/yyyy', displayFormats: { day: 'dd/MM/yyyy', week: 'dd/MM/yyyy', month: 'dd/MM/yyyy', year: 'dd/MM/yyyy' } },
                    ticks: { color: TICK, callback: value => formatDate(value) },
                    grid: { color: GRID }
                },
                y: {
                    min: 0,
                    max: 100,
                    ticks: { color: TICK, callback: v => `${v}%` },
                    grid: { color: GRID },
                    title: { display: true, text: 'Skip Rate', color: TICK }
                }
            }
        }
    });
}

// ── DISTRIBUTION ──────────────────────────────────────────────────────────────

export function renderDistributionChart(canvasId, data, title) {
    make(canvasId, {
        type: 'doughnut',
        data: {
            labels: data.map(d => d.value),
            datasets: [{ data: data.map(d => d.count || parseFloat(d.percent)), backgroundColor: COLORS, borderColor: '#121212', borderWidth: 2 }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: {
                legend: { position: 'right', labels: { color: TICK, boxWidth: 12 } },
                datalabels: {
                    color: '#fff', font: { weight: 'bold', size: 10 },
                    formatter: (v, ctx) => {
                        const t = ctx.dataset.data.reduce((a, b) => a + b, 0);
                        const pct = Math.round((v / t) * 100);
                        return pct >= 5 ? pct + '%' : '';
                    }
                },
                title: { display: false }
            }
        },
        plugins: [ChartDataLabels]
    });
}

export function renderBarChart(canvasId, data, title, xScaleType = 'linear') {
    make(canvasId, {
        type: 'bar',
        data: {
            labels: data.map(d => d.value),
            datasets: [{ data: data.map(d => d.count || parseFloat(d.percent)), backgroundColor: GREEN, borderRadius: 3 }]
        },
        options: {
            indexAxis: 'y',
            responsive: true, maintainAspectRatio: false,
            plugins: { ...noLegend, tooltip: { callbacks: { label: ctx => `${ctx.raw.toLocaleString()} plays` } } },
            scales: {
                y: { ticks: { color: TICK }, grid: { display: false } },
                x: {
                    type: xScaleType,
                    ...(xScaleType === 'logarithmic' ? {
                        min: 0.5,
                        title: { display: true, text: 'Plays (log scale)', color: TICK }
                    } : {}),
                    ticks: { color: TICK }, grid: { color: GRID }
                }
            }
        }
    });
}

// ── HEATMAP / BUBBLE ──────────────────────────────────────────────────────────

export function renderBubbleChart(canvasId, matrixData) {
    const maxCount = Math.max(...matrixData.map(d => d.count || 0), 1);
    const weekdayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

    const toHourLabel = hour => {
        const h = Number(hour);
        if (h === 0) return '12am';
        if (h < 12) return `${h}am`;
        if (h === 12) return '12pm';
        return `${h - 12}pm`;
    };

    // 3-stop gradient: dark green -> spotify green -> bright mint
    const colorFor = count => {
        const t = Math.max(0, Math.min(1, count / maxCount));
        const r = Math.round(12 + (124 * t));
        const g = Math.round(80 + (175 * t));
        const b = Math.round(44 + (124 * t));
        return `rgba(${r},${g},${b},0.82)`;
    };

    make(canvasId, {
        type: 'bubble',
        data: {
            datasets: [{
                data: matrixData,
                backgroundColor: matrixData.map(d => colorFor(d.count || 0)),
                borderColor: matrixData.map(d => colorFor((d.count || 0) * 0.9)),
                borderWidth: 1
            }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: {
                legend: { display: false }, datalabels: false,
                tooltip: {
                    callbacks: {
                        title: ctxItems => {
                            const p = ctxItems[0]?.raw;
                            if (!p) return '';
                            return `${weekdayNames[p.y] || ''} · ${toHourLabel(p.x)}`;
                        },
                        label: ctx => `${ctx.raw.count} plays`
                    }
                }
            },
            scales: {
                y: {
                    min: -0.5, max: 6.5,
                    ticks: { color: TICK, stepSize: 1, callback: v => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][v] || '' },
                    grid: { color: GRID }
                },
                x: {
                    min: -0.5, max: 23.5,
                    ticks: { color: TICK, stepSize: 1 },
                    grid: { display: false },
                    title: { display: true, text: 'Hour of Day', color: TICK }
                }
            }
        }
    });
}

// ── F1 CHAMPIONSHIP ───────────────────────────────────────────────────────────

export function renderF1StandingsChart(rows) {
    const medals = ['#FFD700', '#C0C0C0', '#CD7F32'];
    const labels = rows.map(row => row.subtitle ? `${row.name} — ${row.subtitle}` : row.name);
    make('f1-standings-chart', {
        type: 'bar',
        data: {
            labels,
            datasets: [{
                label: 'Puntos',
                data: rows.map(row => row.points),
                backgroundColor: rows.map((_, index) => medals[index] || COLORS[index % COLORS.length]),
                borderRadius: 5,
                borderSkipped: false,
                barPercentage: 0.72,
                categoryPercentage: 0.78
            }]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            layout: { padding: { right: 24 } },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        title: items => labels[items[0]?.dataIndex] || '',
                        label: ctx => {
                            const row = rows[ctx.dataIndex];
                            return `${ctx.raw} puntos · ${row.weeksWon} victorias · ${row.podiums} podios`;
                        }
                    }
                },
                datalabels: {
                    display: true,
                    anchor: 'end',
                    align: 'right',
                    offset: 4,
                    clamp: true,
                    color: '#f5f5f5',
                    font: { weight: '700', size: 11 },
                    formatter: value => value.toLocaleString('es-ES')
                }
            },
            scales: {
                x: {
                    beginAtZero: true,
                    grace: '14%',
                    ticks: { color: TICK, precision: 0 },
                    grid: { color: GRID }
                },
                y: {
                    ticks: {
                        color: TICK,
                        autoSkip: false,
                        callback: value => {
                            const label = String(labels[value] ?? '');
                            return label.length > 30 ? `${label.slice(0, 27)}…` : label;
                        }
                    },
                    grid: { display: false }
                }
            }
        }
    });
}

export function renderF1EvolutionChart(labels, series) {
    const formattedLabels = labels.map(label => formatDate(label) || label);
    make('f1-evolution-chart', {
        type: 'line',
        data: {
            labels: formattedLabels,
            datasets: series.map((s, i) => ({
                label: s.subtitle ? `${s.name} — ${s.subtitle}` : s.name,
                data: s.data,
                borderColor: COLORS[i % COLORS.length],
                backgroundColor: COLORS[i % COLORS.length] + '22',
                tension: 0.2,
                pointRadius: ctx => ctx.dataIndex === s.data.length - 1 ? 3 : 0,
                pointHoverRadius: 5,
                pointHitRadius: 8,
                borderWidth: i < 3 ? 2.5 : 1.75,
                borderCapStyle: 'round'
            }))
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { color: TICK, padding: 16, boxWidth: 10 }
                },
                datalabels: false,
                tooltip: {
                    callbacks: {
                        title: items => formattedLabels[items[0]?.dataIndex] || '',
                        label: ctx => `${ctx.dataset.label}: ${Number(ctx.raw).toLocaleString('es-ES')} puntos`
                    }
                }
            },
            scales: {
                x: {
                    ticks: { color: TICK, autoSkip: true, maxTicksLimit: 12, maxRotation: 0 },
                    grid: { display: false }
                },
                y: {
                    beginAtZero: true,
                    ticks: { color: TICK, precision: 0 },
                    grid: { color: GRID },
                    title: { display: true, text: 'Puntos acumulados', color: TICK }
                }
            }
        }
    });
}

export function forecastPlaysChartConfig(series, { cumulative = true } = {}) {
    let labels = series.dates, actual = series.actual, predicted = series.predicted;
    if (!cumulative) {
        const months = new Map();
        series.dates.forEach((date, index) => {
            const month = date.slice(0, 7);
            if (!months.has(month)) months.set(month, { actual: null, predicted: null });
            const values = months.get(month);
            if (series.actual[index] !== null) values.actual = series.actual[index];
            if (series.predicted[index] !== null && series.actual[index] === null) values.predicted = series.predicted[index];
        });
        labels = [...months.keys()];
        actual = [...months.values()].map(month => month.actual);
        predicted = [...months.values()].map(month => month.predicted);
    }
    labels = labels.map(label => formatDate(label) || label);
    return {
        type: cumulative ? 'line' : 'bar',
        data: {
            labels,
            datasets: [
                { label: 'Actual plays', data: actual, borderColor: GREEN, backgroundColor: 'rgba(29,185,84,0.75)', borderWidth: 2, borderRadius: 3, skipNull: true, pointRadius: 0, pointHoverRadius: 4, fill: false },
                { label: 'Predicted plays', data: predicted, borderColor: '#17a2b8', backgroundColor: 'rgba(23,162,184,0.25)', borderWidth: 2, borderRadius: 3, skipNull: true, borderDash: cumulative ? [7, 5] : [], pointRadius: 0, pointHoverRadius: 4, fill: false }
            ]
        },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false,
            interaction: { mode: 'index', intersect: false },
            scales: {
                x: { ticks: { color: TICK, maxTicksLimit: 6, maxRotation: 0 }, grid: { display: false } },
                y: { beginAtZero: true, ticks: { color: TICK }, grid: { color: GRID }, title: { display: true, text: 'Plays', color: TICK } }
            },
            plugins: {
                datalabels: false,
                legend: { labels: { color: TICK, boxWidth: 20 } },
                tooltip: { callbacks: { label: context => `${context.dataset.label}: ${Math.round(context.raw).toLocaleString()} plays` } }
            }
        }
    };
}

// ── WRAPPED ───────────────────────────────────────────────────────────────────

export function renderWrappedMonthlyChart(monthlyData, year = '', monthlyPlays = []) {
    const peak = monthlyData.indexOf(Math.max(...monthlyData));
    make('wrapped-monthly-chart', {
        type: 'bar',
        data: {
            labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
            datasets: [
                { label: String(year), data: monthlyData, backgroundColor: monthlyData.map((_, index) => index === peak ? '#FFC107' : GREEN), borderRadius: 4 }
            ]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { display: true, position: 'bottom', labels: { color: TICK, usePointStyle: true, boxWidth: 8 } },
                datalabels: false,
                tooltip: { callbacks: { label: context => `${context.dataset.label}: ${context.raw.toLocaleString()} min${monthlyPlays.length ? ` · ${monthlyPlays[context.dataIndex].toLocaleString()} plays` : ''}` } }
            },
            scales: {
                y: { beginAtZero: true, ticks: { color: TICK }, grid: { color: GRID }, title: { display: true, text: 'Minutes', color: TICK } },
                x: { ticks: { color: TICK, maxRotation: 0, autoSkip: false, font: { size: 10 } }, grid: { display: false } }
            }
        }
    });
}

// ── ARTIST COMPARE ───────────────────────────────────────────────────────────

export function renderCompareRaceChart(canvasId, labels, seriesA, seriesB, artistA, artistB, yTitle = 'Cumulative Minutes') {
    make(canvasId, {
        type: 'line',
        data: {
            labels: labels.map(label => formatDate(label) || label),
            datasets: [
                {
                    label: `${artistA} cumulative`,
                    data: seriesA,
                    borderColor: '#1DB954',
                    backgroundColor: 'rgba(29,185,84,0.15)',
                    borderWidth: 2,
                    pointRadius: 1.5,
                    pointHoverRadius: 4,
                    tension: 0.22,
                    fill: false
                },
                {
                    label: `${artistB} cumulative`,
                    data: seriesB,
                    borderColor: '#17A2B8',
                    backgroundColor: 'rgba(23,162,184,0.15)',
                    borderWidth: 2,
                    pointRadius: 1.5,
                    pointHoverRadius: 4,
                    tension: 0.22,
                    fill: false
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom', labels: { color: TICK, boxWidth: 12 } },
                datalabels: false
            },
            scales: {
                x: {
                    ticks: { color: TICK, maxTicksLimit: 10, autoSkip: true },
                    grid: { display: false }
                },
                y: {
                    ticks: { color: TICK },
                    grid: { color: GRID },
                    title: { display: true, text: yTitle, color: TICK }
                }
            }
        }
    });
}

export function renderCompareGroupedBar(canvasId, labels, aValues, bValues, artistA, artistB, yTitle) {
    make(canvasId, {
        type: 'bar',
        data: {
            labels: labels.map(label => formatDate(label) || label),
            datasets: [
                {
                    label: artistA,
                    data: aValues,
                    backgroundColor: 'rgba(29,185,84,0.8)',
                    borderColor: '#1DB954',
                    borderWidth: 1,
                    borderRadius: 4
                },
                {
                    label: artistB,
                    data: bValues,
                    backgroundColor: 'rgba(23,162,184,0.8)',
                    borderColor: '#17A2B8',
                    borderWidth: 1,
                    borderRadius: 4
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom', labels: { color: TICK, boxWidth: 12 } },
                datalabels: false
            },
            scales: {
                x: { ticks: { color: TICK }, grid: { display: false } },
                y: {
                    ticks: { color: TICK },
                    grid: { color: GRID },
                    title: { display: true, text: yTitle, color: TICK }
                }
            }
        }
    });
}

export function renderCompareSessionViolinLike(canvasId, artistA, artistB, distA, distB) {
    const labels = [artistA, artistB];
    const ranges = [
        [distA.q10, distA.q90],
        [distB.q10, distB.q90]
    ];

    make(canvasId, {
        type: 'bar',
        data: {
            labels,
            datasets: [
                {
                    type: 'bar',
                    label: 'P10-P90 range',
                    data: ranges,
                    backgroundColor: ['rgba(29,185,84,0.25)', 'rgba(23,162,184,0.25)'],
                    borderColor: ['#1DB954', '#17A2B8'],
                    borderWidth: 1,
                    borderRadius: 6,
                    barPercentage: 0.55,
                    categoryPercentage: 0.7
                },
                {
                    type: 'line',
                    label: 'Median',
                    data: [distA.q50, distB.q50],
                    borderColor: '#FFC107',
                    backgroundColor: '#FFC107',
                    borderWidth: 0,
                    pointRadius: 6,
                    pointHoverRadius: 7,
                    showLine: false
                },
                {
                    type: 'line',
                    label: 'IQR (Q25-Q75)',
                    data: [distA.q25, distB.q25],
                    borderColor: '#8fd9a8',
                    backgroundColor: '#8fd9a8',
                    borderWidth: 0,
                    pointRadius: 4,
                    pointHoverRadius: 5,
                    showLine: false
                },
                {
                    type: 'line',
                    data: [distA.q75, distB.q75],
                    borderColor: '#8fd9a8',
                    backgroundColor: '#8fd9a8',
                    borderWidth: 0,
                    pointRadius: 4,
                    pointHoverRadius: 5,
                    showLine: false
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom', labels: { color: TICK, boxWidth: 12 } },
                datalabels: false,
                tooltip: {
                    callbacks: {
                        label: (ctx) => {
                            if (ctx.dataset.type === 'bar') {
                                const range = ctx.raw || [0, 0];
                                return `P10-P90: ${range[0]}-${range[1]} min`;
                            }
                            if (ctx.dataset.label === 'Median') return `Median: ${ctx.raw} min`;
                            if (ctx.dataset.label === 'IQR (Q25-Q75)') return `Q25: ${ctx.raw} min`;
                            return `Q75: ${ctx.raw} min`;
                        }
                    }
                }
            },
            scales: {
                x: { ticks: { color: TICK }, grid: { display: false } },
                y: {
                    ticks: { color: TICK },
                    grid: { color: GRID },
                    title: { display: true, text: 'Daily minutes distribution', color: TICK }
                }
            }
        }
    });
}

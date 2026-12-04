// js/tabs/explorer.js — Enhanced Explorer tab with sessions, stats & advanced table

import * as store from '../store.js';
import { esc, escAttr, formatDate, formatDateTime, readCalendarDate, setupCalendarInput } from '../utils.js';
import { openDetail } from '../detail.js';

let explorerData = [];
let currentPage = 0;
let pageSize = 50;
let currentQuery = '';
let currentSort = 'date-desc';
let currentTypeFilter = 'all';
let currentFilters = { platform: '', country: '', dateFrom: '', dateTo: '', hourFrom: '', hourTo: '', artist: '', track: '', album: '', minMinutes: '', maxMinutes: '' };
let filteredCache = null;
let filteredSummary = { minutes: 0, artists: 0 };

export function renderExplorerTab(data) {
    explorerData = [...data].filter(d => !d.isPodcast && d.trackName);
    filteredCache = null;
    const container = document.getElementById('explorer-tab');
    if (!container) return;

    const sessions = store.calculateListeningSessions(explorerData, 30);
    const stats = computeExplorerStats(explorerData, sessions);

    // Build new enhanced HTML for explorer container
    const explorerContent = container.querySelector('.charts-grid');
    if (!explorerContent) return;
    const platforms = [...new Set(explorerData.map(d => d.platform).filter(Boolean))].sort();
    const countries = [...new Set(explorerData.map(d => d.country).filter(Boolean))].sort();
    const hourOptions = Array.from({ length: 24 }, (_, hour) => `<option value="${hour}">${String(hour).padStart(2, '0')}:00–${String(hour).padStart(2, '0')}:59</option>`).join('');

    explorerContent.innerHTML = `
        <div class="chart-container full-width explorer-database">
            <div class="explorer-heading"><div><span class="explorer-eyebrow">YOUR LISTENING DATABASE</span><h2>Explore your history</h2><p>Search and combine filters within your dashboard selection. Sort by clicking a column heading.</p></div><button id="table-export-btn" class="secondary-btn">Export matching CSV</button></div>
            <div class="explorer-controls">
                <input type="search" id="table-search" aria-label="Search streaming history" placeholder="Search tracks, artists, albums..." class="search-input">
                <select id="table-sort" aria-label="Sort streaming history">
                    <option value="date-desc">Newest first</option>
                    <option value="date-asc">Oldest first</option>
                    <option value="minutes-desc">Longest plays</option>
                    <option value="minutes-asc">Shortest plays</option>
                    <option value="artist-asc">Artist A-Z</option>
                    <option value="artist-desc">Artist Z-A</option>
                    <option value="track-asc">Track A-Z</option>
                    <option value="track-desc">Track Z-A</option>
                    <option value="album-asc">Album A-Z</option>
                    <option value="album-desc">Album Z-A</option>
                    <option value="platform-asc">Platform A-Z</option>
                    <option value="platform-desc">Platform Z-A</option>
                    <option value="country-asc">Country A-Z</option>
                    <option value="country-desc">Country Z-A</option>
                    <option value="status-asc">Completed first</option>
                    <option value="status-desc">Skipped first</option>
                </select>
            </div>
            <details class="explorer-filter-panel" open><summary>Filters <span id="table-filter-count"></span></summary><div class="history-filters">
                <label for="table-platform-filter">Platform<select id="table-platform-filter" data-history-filter="platform"><option value="">All platforms</option>${platforms.map(platform => `<option value="${esc(platform)}">${esc(platform)}</option>`).join('')}</select></label>
                <label for="table-country-filter">Country<select id="table-country-filter" data-history-filter="country"><option value="">All countries</option>${countries.map(country => `<option value="${esc(country)}">${esc(country)}</option>`).join('')}</select></label>
                <div class="history-date"><label for="table-date-from">From date</label><div class="calendar-input"><input type="date" id="table-date-from" data-history-filter="dateFrom"><button type="button" id="table-date-from-clear" aria-label="Clear from date">×</button></div></div>
                <div class="history-date"><label for="table-date-to">To date</label><div class="calendar-input"><input type="date" id="table-date-to" data-history-filter="dateTo"><button type="button" id="table-date-to-clear" aria-label="Clear to date">×</button></div></div>
                <label for="table-hour-from">From hour<select id="table-hour-from" data-history-filter="hourFrom"><option value="">Any hour</option>${hourOptions}</select></label>
                <label for="table-hour-to">To hour<select id="table-hour-to" data-history-filter="hourTo"><option value="">Any hour</option>${hourOptions}</select></label>
                <label for="table-artist-filter">Artist<input type="search" id="table-artist-filter" data-history-filter="artist" placeholder="All artists"></label>
                <label for="table-track-filter">Song<input type="search" id="table-track-filter" data-history-filter="track" placeholder="All songs"></label>
                <label for="table-album-filter">Album<input type="search" id="table-album-filter" data-history-filter="album" placeholder="All albums"></label>
                <label for="table-min-minutes">Min duration (minutes)<input type="number" min="0" step="any" id="table-min-minutes" data-history-filter="minMinutes" placeholder="No minimum"></label>
                <label for="table-max-minutes">Max duration (minutes)<input type="number" min="0" step="any" id="table-max-minutes" data-history-filter="maxMinutes" placeholder="No maximum"></label>
                <label for="table-type-filter">Status<select id="table-type-filter"><option value="all">All statuses</option><option value="completed">Completed only</option><option value="skipped">Skipped only</option></select></label>
                <button type="button" id="table-reset-filters" class="secondary-btn">&#8634; Reset filters</button>
            </div></details>
            <div class="explorer-results"><span id="table-row-count" class="row-count" aria-live="polite"></span><span id="table-result-summary"></span><label for="table-page-size">Rows per page <select id="table-page-size"><option>25</option><option>50</option><option>100</option><option>200</option></select></label></div>
            <div class="table-container explorer-table-container"><table id="data-table" class="df-table"></table></div>
            <div class="explorer-pagination" id="table-pagination"></div>
        </div>
        <details class="chart-container full-width explorer-insights"><summary>Listening insights <span>Summary, discoveries &amp; sessions</span></summary>
            <p class="explorer-note">Based on the dashboard filters, not the table filters above.</p>
            <div class="explorer-summary-grid">
                <div class="explorer-stat"><div class="es-val">${stats.totalPlays.toLocaleString()}</div><div class="es-label">Total Plays</div></div>
                <div class="explorer-stat"><div class="es-val">${stats.totalHours.toLocaleString()}</div><div class="es-label">Total Hours</div></div>
                <div class="explorer-stat"><div class="es-val">${stats.uniqueTracks.toLocaleString()}</div><div class="es-label">Unique Tracks</div></div>
                <div class="explorer-stat"><div class="es-val">${stats.uniqueArtists.toLocaleString()}</div><div class="es-label">Unique Artists</div></div>
                <div class="explorer-stat"><div class="es-val">${stats.uniqueAlbums.toLocaleString()}</div><div class="es-label">Unique Albums</div></div>
                <div class="explorer-stat"><div class="es-val">${stats.avgMinPerPlay}</div><div class="es-label">Avg Min/Play</div></div>
                <div class="explorer-stat"><div class="es-val">${stats.totalSessions.toLocaleString()}</div><div class="es-label">Sessions</div></div>
                <div class="explorer-stat"><div class="es-val">${stats.avgTracksPerSession}</div><div class="es-label">Avg Tracks/Session</div></div>
            </div>
            <div class="explorer-insights-grid"><div><h3>Discovery timeline</h3><p class="explorer-note">First listens to tracks within the dashboard selection, by year.</p><div class="explorer-discovery-list">${buildDiscoveryList(explorerData)}</div></div>
            <div><h3>Recent listening sessions</h3><p class="explorer-note">Music plays grouped by gaps of up to 30 minutes.</p><div class="explorer-sessions">${buildSessionList(sessions.slice(-20).reverse())}</div></div></div>
        </details>
    `;

    currentPage = 0;
    document.getElementById('table-search').value = currentQuery;
    document.getElementById('table-sort').value = currentSort;
    document.getElementById('table-type-filter').value = currentTypeFilter;
    document.getElementById('table-page-size').value = String(pageSize);
    container.querySelectorAll('[data-history-filter]').forEach(field => {
        const key = field.dataset.historyFilter;
        if (field.tagName === 'SELECT' && currentFilters[key] && ![...field.options].some(option => option.value === currentFilters[key])) {
            const option = document.createElement('option');
            option.value = currentFilters[key];
            option.textContent = `${currentFilters[key]} (not in selection)`;
            field.appendChild(option);
        }
        field.value = currentFilters[key];
    });
    setupCalendarInput(document.getElementById('table-date-from'), document.getElementById('table-date-from-clear'));
    setupCalendarInput(document.getElementById('table-date-to'), document.getElementById('table-date-to-clear'));
    renderDataTable();

    // Wire up controls
    const searchInput = document.getElementById('table-search');
    if (searchInput) {
        searchInput.addEventListener('input', e => {
            currentQuery = e.target.value;
            currentPage = 0;
            filteredCache = null;
            renderDataTable();
        });
    }

    const sortSel = document.getElementById('table-sort');
    if (sortSel) {
        sortSel.addEventListener('change', e => {
            currentSort = e.target.value;
            currentPage = 0;
            filteredCache = null;
            renderDataTable();
        });
    }

    const typeSel = document.getElementById('table-type-filter');
    if (typeSel) {
        typeSel.addEventListener('change', e => {
            currentTypeFilter = e.target.value;
            currentPage = 0;
            filteredCache = null;
            renderDataTable();
        });
    }

    container.querySelectorAll('[data-history-filter]').forEach(field => {
        const isDate = field.dataset.historyFilter === 'dateFrom' || field.dataset.historyFilter === 'dateTo';
        const isDuration = field.dataset.historyFilter === 'minMinutes' || field.dataset.historyFilter === 'maxMinutes';
        const updateFilter = () => {
            if (isDate) {
                const fromField = document.getElementById('table-date-from');
                const toField = document.getElementById('table-date-to');
                const from = readCalendarDate(fromField), to = readCalendarDate(toField);
                fromField.setCustomValidity(from === null ? 'Select a valid date from the calendar.' : from && to && from > to ? 'The start date cannot be after the end date.' : '');
                toField.setCustomValidity(to === null ? 'Select a valid date from the calendar.' : '');
                if (from === null || to === null || (from && to && from > to)) return;
                if (currentFilters.dateFrom === from && currentFilters.dateTo === to) return;
                currentFilters.dateFrom = from;
                currentFilters.dateTo = to;
                currentPage = 0;
                filteredCache = null;
                renderDataTable();
                return;
            }
            if (isDuration) {
                field.setCustomValidity(field.value !== '' && (!Number.isFinite(Number(field.value)) || Number(field.value) < 0) ? 'Enter a non-negative number of minutes.' : '');
                if (!field.checkValidity()) return;
            }
            if (currentFilters[field.dataset.historyFilter] === field.value) return;
            currentFilters[field.dataset.historyFilter] = field.value;
            currentPage = 0;
            filteredCache = null;
            renderDataTable();
        };
        field.addEventListener(field.tagName === 'SELECT' ? 'change' : 'input', updateFilter);
        if (isDate || isDuration) field.addEventListener('change', () => {
            const invalid = isDate ? [document.getElementById('table-date-from'), document.getElementById('table-date-to')].find(input => !input.checkValidity()) : (!field.checkValidity() ? field : null);
            invalid?.reportValidity();
        });
    });

    document.getElementById('table-reset-filters')?.addEventListener('click', () => {
        currentQuery = '';
        currentTypeFilter = 'all';
        currentFilters = Object.fromEntries(Object.keys(currentFilters).map(key => [key, '']));
        document.getElementById('table-search').value = '';
        document.getElementById('table-type-filter').value = 'all';
        container.querySelectorAll('[data-history-filter]').forEach(field => { field.value = ''; field.setCustomValidity(''); });
        currentPage = 0;
        filteredCache = null;
        renderDataTable();
    });

    document.getElementById('table-page-size')?.addEventListener('change', e => {
        pageSize = Number(e.target.value);
        currentPage = 0;
        renderDataTable();
    });

    const exportBtn = document.getElementById('table-export-btn');
    if (exportBtn) {
        exportBtn.addEventListener('click', () => exportCSV());
    }

    // Wire session track clicks
    container.querySelectorAll('.session-track').forEach(el => {
        el.style.cursor = 'pointer';
        el.addEventListener('click', () => {
            openDetail(el.dataset.detailName, el.dataset.detailType, el.dataset.detailExtra || '', window.spotifyData.full);
        });
    });
}

function computeExplorerStats(data, sessions) {
    const totalMinutes = data.reduce((s, d) => s + d.durationMin, 0);
    return {
        totalPlays: data.length,
        totalHours: Math.round(totalMinutes / 60),
        uniqueTracks: new Set(data.map(d => d.trackName)).size,
        uniqueArtists: new Set(data.flatMap(store.getArtistNames)).size,
        uniqueAlbums: new Set(data.map(d => d.albumName).filter(Boolean)).size,
        avgMinPerPlay: data.length > 0 ? (totalMinutes / data.length).toFixed(1) : '0',
        totalSessions: sessions.length,
        avgTracksPerSession: sessions.length > 0 ? (data.length / sessions.length).toFixed(1) : '0'
    };
}

function buildDiscoveryList(data) {
    const firstPlayMap = {};
    const sorted = [...data].sort((a, b) => a.ts - b.ts);
    sorted.forEach(d => {
        const key = `${d.trackName}|||${d.artistName}`;
        if (!firstPlayMap[key]) firstPlayMap[key] = d;
    });

    const byYear = {};
    Object.values(firstPlayMap).forEach(d => {
        byYear[d.year] = (byYear[d.year] || 0) + 1;
    });

    const yearEntries = Object.entries(byYear).sort((a, b) => b[0] - a[0]);
    const maxCount = Math.max(...yearEntries.map(([, c]) => c), 1);

    return yearEntries.map(([year, count]) => `
        <div class="discovery-row">
            <span class="disc-year">${year}</span>
            <div class="disc-bar-wrap"><div class="disc-bar" style="width:${Math.round((count / maxCount) * 100)}%"></div></div>
            <span class="disc-val">${count} new tracks</span>
        </div>
    `).join('');
}

function buildSessionList(sessions) {
    if (!sessions.length) return '<p style="color:var(--text-muted)">No sessions found.</p>';

    return sessions.map(se => {
        const trackList = se.tracks.slice(0, 8).map(t =>
            `<button type="button" class="session-track" data-detail-type="track" data-detail-name="${escAttr(t.trackName)}" data-detail-extra="${escAttr(t.artistName)}">${esc(t.trackName)}</button>`
        ).join('<span class="session-arrow">→</span>');
        const more = se.tracks.length > 8 ? `<span class="session-more">+${se.tracks.length - 8} more</span>` : '';

        return `<div class="session-card">
            <div class="session-header">
                <span class="session-date">${formatDate(se.startDate)}</span>
                <span class="session-meta">${se.trackCount} tracks · ${Math.round(se.durationMin)} min</span>
            </div>
            <div class="session-flow">${trackList}${more}</div>
        </div>`;
    }).join('');
}

function getFilteredSorted() {
    if (filteredCache) return filteredCache;
    const query = currentQuery.trim().toLowerCase();
    const artist = currentFilters.artist.trim().toLowerCase();
    const track = currentFilters.track.trim().toLowerCase();
    const album = currentFilters.album.trim().toLowerCase();
    const hourFrom = currentFilters.hourFrom === '' ? null : Number(currentFilters.hourFrom);
    const hourTo = currentFilters.hourTo === '' ? null : Number(currentFilters.hourTo);
    let filtered = explorerData.filter(d => {
        if (currentTypeFilter === 'completed' && d.skipped) return false;
        if (currentTypeFilter === 'skipped' && !d.skipped) return false;
        if (currentFilters.platform && d.platform !== currentFilters.platform) return false;
        if (currentFilters.country && d.country !== currentFilters.country) return false;
        if (currentFilters.dateFrom && d.date < currentFilters.dateFrom) return false;
        if (currentFilters.dateTo && d.date > currentFilters.dateTo) return false;
        if (hourFrom !== null && hourTo !== null && hourFrom > hourTo) {
            if (!(d.hour >= hourFrom || d.hour <= hourTo)) return false;
        } else {
            if (hourFrom !== null && d.hour < hourFrom) return false;
            if (hourTo !== null && d.hour > hourTo) return false;
        }
        if (artist && !store.getArtistNames(d).some(name => name.toLowerCase().includes(artist))) return false;
        if (track && !(d.trackName || '').toLowerCase().includes(track)) return false;
        if (album && !(d.albumName || '').toLowerCase().includes(album)) return false;
        if (currentFilters.minMinutes !== '' && d.durationMin < Number(currentFilters.minMinutes)) return false;
        if (currentFilters.maxMinutes !== '' && d.durationMin > Number(currentFilters.maxMinutes)) return false;
        return !query || [d.trackName, ...store.getArtistNames(d), d.albumName].some(value => (value || '').toLowerCase().includes(query));
    });

    const [key, direction] = currentSort.split('-');
    const fields = { artist: 'artistName', track: 'trackName', album: 'albumName', platform: 'platform', country: 'country' };
    const multiplier = direction === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
        let result;
        if (key === 'date') result = a.ts - b.ts;
        else if (key === 'minutes') result = a.durationMin - b.durationMin;
        else if (key === 'status') result = Number(a.skipped) - Number(b.skipped);
        else result = (a[fields[key]] || '').localeCompare(b[fields[key]] || '', undefined, { sensitivity: 'base' });
        return result * multiplier || b.ts - a.ts;
    });
    filteredCache = filtered;
    filteredSummary = {
        minutes: filtered.reduce((sum, d) => sum + d.durationMin, 0),
        artists: new Set(filtered.flatMap(store.getArtistNames)).size
    };
    return filteredCache;
}

function renderDataTable() {
    const tableEl = document.getElementById('data-table');
    const countEl = document.getElementById('table-row-count');
    const paginationEl = document.getElementById('table-pagination');
    if (!tableEl) return;

    const filtered = getFilteredSorted();
    const totalPages = Math.ceil(filtered.length / pageSize);
    currentPage = Math.min(currentPage, Math.max(0, totalPages - 1));

    if (countEl) countEl.textContent = `${filtered.length.toLocaleString()} matching plays / ${explorerData.length.toLocaleString()} in dashboard selection`;
    const summaryEl = document.getElementById('table-result-summary');
    if (summaryEl) summaryEl.textContent = `${Math.round(filteredSummary.minutes).toLocaleString()} min · ${filteredSummary.artists.toLocaleString()} artists`;
    const filterCount = Object.values(currentFilters).filter(value => value !== '').length + (currentTypeFilter !== 'all' ? 1 : 0) + (currentQuery.trim() ? 1 : 0);
    const filterCountEl = document.getElementById('table-filter-count');
    if (filterCountEl) filterCountEl.textContent = filterCount ? `${filterCount} active` : '';

    const start = currentPage * pageSize;
    const slice = filtered.slice(start, start + pageSize);

    const columns = [['date', 'Date & Time'], ['track', 'Track'], ['artist', 'Artist'], ['album', 'Album'], ['minutes', 'Min'], ['platform', 'Platform'], ['country', 'Country'], ['status', 'Status']];
    const [sortKey, sortDirection] = currentSort.split('-');
    const headers = `<thead><tr>${columns.map(([key, label]) => `<th scope="col" ${sortKey === key ? `aria-sort="${sortDirection === 'asc' ? 'ascending' : 'descending'}"` : ''}><button type="button" class="explorer-sort-btn" data-sort-key="${key}" aria-label="Sort by ${label}">${label} <span aria-hidden="true">${sortKey === key ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}</span></button></th>`).join('')}</tr></thead>`;
    const rows = slice.map(d => `<tr class="${d.skipped ? 'row-skipped' : ''}">
        <td>${formatDateTime(d.ts)}</td>
        <td class="td-track"><button type="button" class="explorer-clickable" data-detail-type="track" data-detail-name="${escAttr(d.trackName)}" data-detail-extra="${escAttr(d.artistName)}">${esc(d.trackName || '')}</button></td>
        <td>${d.artistName ? `<button type="button" class="explorer-clickable" data-detail-type="artist" data-detail-name="${escAttr(d.artistName)}">${esc(d.artistName)}</button>` : ''}</td>
        <td>${esc(d.albumName || '')}</td>
        <td class="td-mins">${Math.round(d.durationMin * 10) / 10}</td>
        <td>${esc(d.platform || '')}</td>
        <td>${esc(d.country || '')}</td>
        <td>${d.skipped ? '<span class="skip-badge">Skipped</span>' : '<span class="ok-badge">Completed</span>'}</td>
    </tr>`).join('');

    tableEl.innerHTML = `${headers}<tbody>${rows || '<tr><td colspan="8">No matching plays. Try changing or resetting your filters.</td></tr>'}</tbody>`;

    tableEl.querySelectorAll('[data-sort-key]').forEach(button => {
        button.addEventListener('click', () => {
            const key = button.dataset.sortKey;
            const direction = key === sortKey && sortDirection === 'asc' ? 'desc' : 'asc';
            currentSort = `${key}-${direction}`;
            filteredCache = null;
            document.getElementById('table-sort').value = currentSort;
            currentPage = 0;
            renderDataTable();
            tableEl.querySelector(`[data-sort-key="${key}"]`)?.focus();
        });
    });

    // Click handlers for track/artist names
    tableEl.querySelectorAll('.explorer-clickable').forEach(el => {
        el.style.cursor = 'pointer';
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            openDetail(el.dataset.detailName, el.dataset.detailType, el.dataset.detailExtra || '', window.spotifyData.full);
        });
    });

    // Pagination
    if (paginationEl) {
        if (totalPages <= 1) {
            paginationEl.innerHTML = '';
        } else {
            paginationEl.innerHTML = `
                <span class="page-info">${(start + 1).toLocaleString()}–${(start + slice.length).toLocaleString()} of ${filtered.length.toLocaleString()}</span>
                <button class="page-btn" ${currentPage <= 0 ? 'disabled' : ''} data-page="0">First</button>
                <button class="page-btn" ${currentPage <= 0 ? 'disabled' : ''} data-page="${currentPage - 1}">◀ Prev</button>
                <label class="page-info" for="table-page-number">Page <input id="table-page-number" type="number" min="1" max="${totalPages}" value="${currentPage + 1}"> of ${totalPages}</label>
                <button class="page-btn" ${currentPage >= totalPages - 1 ? 'disabled' : ''} data-page="${currentPage + 1}">Next ▶</button>
                <button class="page-btn" ${currentPage >= totalPages - 1 ? 'disabled' : ''} data-page="${totalPages - 1}">Last</button>
            `;
            paginationEl.querySelectorAll('.page-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    const p = parseInt(btn.dataset.page);
                    if (!isNaN(p) && p >= 0 && p < totalPages) {
                        currentPage = p;
                        renderDataTable();
                        document.getElementById('data-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                });
                paginationEl.querySelector('#table-page-number')?.addEventListener('change', e => {
                    const page = Number(e.target.value);
                    if (!Number.isInteger(page) || page < 1 || page > totalPages) {
                        e.target.setCustomValidity(`Enter a page from 1 to ${totalPages}.`);
                        e.target.reportValidity();
                        return;
                    }
                    e.target.setCustomValidity('');
                    currentPage = page - 1;
                    renderDataTable();
                });
            });
        }
    }
}

function exportCSV() {
    const filtered = getFilteredSorted();
    const header = 'Date,Track,Artist,Album,Minutes,Platform,Skipped,Country\n';
    const rows = filtered.map(d => {
        const csvEsc = (s) => `"${String(s || '').replace(/"/g, '""')}"`;
        return [
            csvEsc(formatDateTime(d.ts)),
            csvEsc(d.trackName),
            csvEsc(d.artistName),
            csvEsc(d.albumName),
            (d.durationMin).toFixed(2),
            csvEsc(d.platform),
            d.skipped ? 'yes' : 'no',
            csvEsc(d.country)
        ].join(',');
    }).join('\n');

    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'spotify_history.csv';
    a.click();
    URL.revokeObjectURL(url);
}

function renderWordCloud(data) {
    const canvas = document.getElementById('word-cloud-canvas');
    if (!canvas || typeof WordCloud === 'undefined') return;

    const stop = new Set(['the', 'and', 'feat', 'with', 'from', 'for', 'you', 'your', 'remix', 'version', 'radio', 'edit', 'live']);
    const freq = {};

    data.filter(d => !d.isPodcast).forEach(d => {
        if (d.trackName) freq[d.trackName] = (freq[d.trackName] || 0) + 4;
        if (d.artistName) freq[d.artistName] = (freq[d.artistName] || 0) + 3;
        if (d.albumName) freq[d.albumName] = (freq[d.albumName] || 0) + 2;

        const words = `${d.trackName || ''} ${d.artistName || ''}`.toLowerCase()
            .replace(/[^a-z0-9\s]/gi, ' ').split(/\s+/)
            .filter(w => w && w.length > 2 && !stop.has(w));
        words.forEach(w => {
            const token = w.charAt(0).toUpperCase() + w.slice(1);
            freq[token] = (freq[token] || 0) + 0.8;
        });
    });

    const list = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 220)
        .map(([text, w]) => [text, Math.round(Math.pow(w, 0.72) * 9)]);

    const container = document.getElementById('word-cloud-container');
    if (container) {
        canvas.width = Math.max(680, container.clientWidth * 2);
        canvas.height = Math.max(430, container.clientHeight * 2);
    }

    if (list.length > 0) {
        WordCloud(canvas, {
            list, gridSize: 10,
            weightFactor: size => Math.max(9, size * 0.95),
            fontFamily: 'CircularSp, sans-serif',
            color: (_, weight) => weight > 40 ? '#1DB954' : weight > 28 ? '#7CE9A8' : weight > 20 ? '#B8F6D0' : '#b3b3b3',
            backgroundColor: 'transparent', rotateRatio: 0.28,
            minRotation: -Math.PI / 6, maxRotation: Math.PI / 6,
            drawOutOfBound: false, shuffle: false
        });
    }
}

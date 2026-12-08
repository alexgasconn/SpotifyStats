// js/main.js — Application bootstrap & filter management

import { getArtistNames, processSpotifyZip } from './store.js';
import { showLoading, hideLoading, setLoadingProgress, renderUI, renderTrends, renderStreaksTab, renderDeepDiveTab, renderF1Tab, renderExplorerTab, renderViewerTab, renderCompareTab, populateWrappedFilter, renderWrappedContent } from './ui.js';
import { setupGame } from './tabs/game.js';
import * as podcasts from './tabs/podcasts.js';
import { openDetail, closeDetail } from './detail.js';
import { renderCalendarTab } from './tabs/calendar.js';
import { renderForecastTab, resetForecast } from './tabs/forecast.js';
import { formatDate, readCalendarDate, setupCalendarInput } from './utils.js';
import { buildLibrarySearchIndex, searchLibrary } from './library-search.js';

document.addEventListener('DOMContentLoaded', () => {

    // ── REFERENCES ──────────────────────────────
    const uploadSection = document.getElementById('upload-section');
    const dashboardSection = document.getElementById('dashboard-section');
    const zipInput = document.getElementById('zip-input');
    const uploadButton = document.getElementById('upload-button');
    const demoButton = document.getElementById('demo-button');
    const demoModeBadge = document.getElementById('demo-mode-badge');

    const dateFrom = document.getElementById('date-from');
    const dateTo = document.getElementById('date-to');
    setupCalendarInput(dateFrom, document.getElementById('date-from-clear'));
    setupCalendarInput(dateTo, document.getElementById('date-to-clear'));
    const yearFilter = document.getElementById('year-filter');
    const seasonFilter = document.getElementById('season-filter');
    const artistFilter = document.getElementById('artist-filter');
    const albumFilter = document.getElementById('album-filter');
    const trackFilter = document.getElementById('track-filter');
    const artistFilterSearch = document.getElementById('artist-filter-search');
    const albumFilterSearch = document.getElementById('album-filter-search');
    const trackFilterSearch = document.getElementById('track-filter-search');
    const artistFilterMeta = document.getElementById('artist-filter-meta');
    const albumFilterMeta = document.getElementById('album-filter-meta');
    const trackFilterMeta = document.getElementById('track-filter-meta');
    const platformFilter = document.getElementById('platform-filter');
    const countryFilter = document.getElementById('country-filter');
    const timeOfDayFilter = document.getElementById('timeofday-filter');
    const skipFilter = document.getElementById('skip-filter');

    const applyBtn = document.getElementById('apply-filter-btn');
    const resetFiltersBtn = document.getElementById('reset-filters-btn');
    const resetBtn = document.getElementById('reset-btn');
    const filtersPanel = document.querySelector('.filters-panel');
    const toggleFiltersBtn = document.getElementById('toggle-filters-btn');

    const wrappedYearFilter = document.getElementById('wrapped-year-filter');
    const uploadError = document.getElementById('upload-error');
    const multiSelectState = new Map();
    let activeTabId = 'overview-tab';
    const searchableFilters = [
        { key: 'artist', select: artistFilter, search: artistFilterSearch, meta: artistFilterMeta, mode: document.getElementById('artist-filter-mode') },
        { key: 'album', select: albumFilter, search: albumFilterSearch, meta: albumFilterMeta, mode: document.getElementById('album-filter-mode') },
        { key: 'track', select: trackFilter, search: trackFilterSearch, meta: trackFilterMeta, mode: document.getElementById('track-filter-mode') },
        { key: 'country', select: countryFilter, search: document.getElementById('country-filter-search'), meta: document.getElementById('country-filter-meta') }
    ];

    window.spotifyData = { full: [], filtered: [], isDemo: false };

    const libraryInput = document.getElementById('library-search-input');
    const libraryType = document.getElementById('library-search-type');
    const libraryResults = document.getElementById('library-search-results');
    const libraryList = document.getElementById('library-search-list');
    const libraryStatus = document.getElementById('library-search-status');
    let libraryIndex = [];
    let libraryMatches = [];

    function updateLibrarySearch() {
        const result = searchLibrary(libraryIndex, libraryInput.value, libraryType.value);
        libraryMatches = result.items;
        libraryList.innerHTML = result.items.map((item, index) => `<button type="button" class="library-search-result" data-library-index="${index}">
            <span><strong>${escText(item.name)}</strong>${item.artist ? `<small>${escText(item.artist)}</small>` : ''}</span>
            <span class="library-search-kind">${{ track: 'Song', artist: 'Artist', album: 'Album' }[item.type]}</span>
        </button>`).join('');
        libraryStatus.textContent = libraryInput.value.trim()
            ? result.total ? `Showing ${result.items.length} of ${result.total} matches. Use a more specific search to narrow the results.` : 'No matching music in your imported library.'
            : 'Type a name to find songs, artists and albums.';
        libraryResults.classList.remove('hidden');
    }
    function clearLibrarySearch() {
        libraryInput.value = '';
        libraryList.innerHTML = '';
        libraryMatches = [];
        libraryStatus.textContent = '';
        libraryResults.classList.add('hidden');
    }
    libraryInput.addEventListener('input', updateLibrarySearch);
    libraryInput.addEventListener('focus', updateLibrarySearch);
    libraryType.addEventListener('change', updateLibrarySearch);
    document.getElementById('library-search-clear').addEventListener('click', () => {
        clearLibrarySearch();
        libraryInput.focus();
    });
    libraryList.addEventListener('click', event => {
        const button = event.target.closest('[data-library-index]');
        if (!button) return;
        const item = libraryMatches[Number(button.dataset.libraryIndex)];
        libraryInput.focus();
        libraryResults.classList.add('hidden');
        openDetail(item.name, item.type, item.artist, window.spotifyData.full);
    });
    libraryInput.addEventListener('keydown', event => {
        if (event.key !== 'ArrowDown' && event.key !== 'Enter') return;
        if (libraryResults.classList.contains('hidden')) updateLibrarySearch();
        const first = libraryList.querySelector('button');
        if (!first || libraryResults.classList.contains('hidden')) return;
        event.preventDefault();
        if (event.key === 'Enter') first.click();
        else first.focus();
    });
    libraryResults.addEventListener('keydown', event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const buttons = [...libraryList.querySelectorAll('button')];
        const index = buttons.indexOf(event.target);
        if (index < 0) return;
        event.preventDefault();
        const next = index + (event.key === 'ArrowDown' ? 1 : -1);
        if (next < 0) libraryInput.focus();
        else buttons[Math.min(next, buttons.length - 1)].focus();
    });
    document.addEventListener('click', event => {
        if (!event.target.closest('.library-search')) libraryResults.classList.add('hidden');
    });
    document.addEventListener('focusin', event => {
        if (!event.target.closest('.library-search')) libraryResults.classList.add('hidden');
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || libraryResults.classList.contains('hidden')) return;
        libraryInput.focus();
        libraryResults.classList.add('hidden');
    });

    setupSearchableMultiSelects();
    setupTabNavigation();
    wrappedYearFilter?.addEventListener('change', renderWrappedContent);

    // ── SETTINGS TOGGLE ─────────────────────────
    const settingsToggle = document.getElementById('settings-toggle');
    const settingsGrid = document.getElementById('settings-grid');
    const cfgSkipMode = document.getElementById('cfg-skip-mode');
    const cfgSkipThresholdRow = document.getElementById('cfg-skip-threshold-row');

    settingsToggle?.addEventListener('click', () => {
        const open = settingsGrid.classList.toggle('hidden');
        settingsToggle.classList.toggle('open', !open);
        settingsToggle.setAttribute?.('aria-expanded', String(!open));
    });

    // Show/hide skip threshold row depending on skip mode
    cfgSkipMode?.addEventListener('change', () => {
        cfgSkipThresholdRow.style.display = cfgSkipMode.value === 'reason' ? 'none' : '';
    });

    function readConfig() {
        return {
            minPlayMs: readNumericSetting('cfg-min-play', 30, 0, 300) * 1000,
            skipMode: document.getElementById('cfg-skip-mode')?.value || 'both',
            skipThresholdMs: readNumericSetting('cfg-skip-threshold', 30, 1, 300) * 1000,
            topN: readNumericSetting('cfg-top-n', 10, 3, 50),
            streakGapDays: readNumericSetting('cfg-streak-gap', 1, 1, 30),
            includePodcasts: document.getElementById('cfg-podcasts')?.checked ?? true,
            includeOffline: document.getElementById('cfg-offline')?.checked ?? true,
            includeIncognito: document.getElementById('cfg-incognito')?.checked ?? false,
            mergeTrackVersions: document.getElementById('cfg-merge-track-versions')?.checked ?? false,
            excludeAfkLikeSessions: document.getElementById('cfg-exclude-afk-sessions')?.checked ?? true,
            afkDetectionMode: document.getElementById('cfg-afk-mode')?.value || 'balanced',
            f1MinutesWeight: readNumericSetting('cfg-f1-weight', 50, 0, 100),
        };
    }

    function readNumericSetting(id, fallback, min, max) {
        const value = Number.parseInt(document.getElementById(id)?.value, 10);
        if (!Number.isFinite(value)) return fallback;
        return Math.max(min, Math.min(max, value));
    }

    // ── F1 WEIGHT SLIDER (initial settings) ────
    const cfgF1Weight = document.getElementById('cfg-f1-weight');
    const cfgF1Plays = document.getElementById('cfg-f1-weight-plays');
    const cfgF1Minutes = document.getElementById('cfg-f1-weight-minutes');
    cfgF1Weight?.addEventListener('input', () => {
        const v = Number.parseInt(cfgF1Weight.value, 10);
        const weight = Number.isFinite(v) ? v : 50;
        if (cfgF1Plays) cfgF1Plays.textContent = (100 - weight) + '%';
        if (cfgF1Minutes) cfgF1Minutes.textContent = weight + '%';
    });

    // ── UPLOAD ──────────────────────────────────
    uploadButton.addEventListener('click', () => zipInput.click());

    zipInput.addEventListener('change', event => {
        const file = event.target.files[0];
        if (!file) return;
        return processUpload(file, false);
    });

    demoButton?.addEventListener('click', async () => {
        demoButton.disabled = true;
        if (uploadError) uploadError.textContent = '';
        showLoading('Loading demo history...');
        try {
            const response = await fetch('demo/spotify-demo.zip', { cache: 'no-store' });
            if (!response.ok) throw new Error(`Demo archive could not be loaded (${response.status}).`);
            const file = new File([await response.blob()], 'spotify-demo.zip', { type: 'application/zip' });
            await processUpload(file, true);
        } catch (err) {
            console.error(err);
            const message = err instanceof Error ? err.message : 'Unexpected demo error.';
            if (uploadError) uploadError.textContent = `Could not load demo mode: ${message}`;
            hideLoading();
        } finally {
            demoButton.disabled = false;
        }
    });

    async function processUpload(file, isDemo) {
        if (uploadError) uploadError.textContent = '';
        showLoading(isDemo ? 'Preparing demo history...' : 'Preparing your ZIP...');
        setLoadingProgress(2, isDemo ? 'Preparing demo history...' : 'Preparing your ZIP...');
        try {
            if (file.name && !String(file.name).toLowerCase().endsWith('.zip')) {
                throw new Error('Choose a Spotify ZIP export file.');
            }
            if (file.size === 0) {
                throw new Error('The selected ZIP file is empty.');
            }
            const config = readConfig();
            window.spotifyConfig = config;
            const data = await processSpotifyZip(file, config, (progress, status) => {
                setLoadingProgress(progress, status);
            });
            window.spotifyData.full = data;
            window.spotifyData.filtered = data;
            window.spotifyData.isDemo = isDemo;
            libraryIndex = buildLibrarySearchIndex(data);
            clearLibrarySearch();
            demoModeBadge?.classList.toggle('hidden', !isDemo);
            resetForecast();

            setLoadingProgress(88, 'Preparing filters and tabs...');
            await new Promise(resolve => setTimeout(resolve, 0));

            uploadSection.classList.add('hidden');
            dashboardSection.classList.remove('hidden');

            initDateFilters(data);
            populateDropdowns(data);
            renderFilterPills({});
            activeTabId = 'overview-tab';
            activateTab(activeTabId);
            setupGame();
            populateWrappedFilter();

            setLoadingProgress(93, 'Rendering overview...');
            await new Promise(resolve => setTimeout(resolve, 0));
            renderActiveTab();

            setLoadingProgress(100, 'Done! Launching dashboard...');

        } catch (err) {
            console.error(err);
            const message = err instanceof Error ? err.message : 'Unexpected processing error.';
            if (uploadError) uploadError.textContent = `Could not process this file: ${message}`;
            else alert(`Error processing file: ${message}`);
        } finally {
            setTimeout(() => hideLoading(), 250);
        }
    }

    // ── FILTERS ─────────────────────────────────
    applyBtn.addEventListener('click', applyFilters);

    resetFiltersBtn.addEventListener('click', () => {
        const data = window.spotifyData.full;
        initDateFilters(data);
        yearFilter.value = '';
        seasonFilter.value = '';
        clearSearchableMultiSelect(artistFilter);
        clearSearchableMultiSelect(albumFilter);
        clearSearchableMultiSelect(trackFilter);
        platformFilter.value = '';
        clearSearchableMultiSelect(countryFilter);
        timeOfDayFilter.value = '';
        skipFilter.value = '';
        applyFilters();
    });

    resetBtn.addEventListener('click', () => {
        dashboardSection.classList.add('hidden');
        uploadSection.classList.remove('hidden');
        window.spotifyData = { full: [], filtered: [], isDemo: false };
        libraryIndex = [];
        clearLibrarySearch();
        renderFilterPills({});
        demoModeBadge?.classList.add('hidden');
        resetForecast();
        zipInput.value = '';
    });

    toggleFiltersBtn?.addEventListener('click', () => {
        if (!filtersPanel) return;
        const collapsed = filtersPanel.classList.toggle('filters-collapsed');
        updateFiltersButton();
        toggleFiltersBtn.setAttribute?.('aria-expanded', String(!collapsed));
    });

    function updateFiltersButton() {
        if (!filtersPanel || !toggleFiltersBtn) return;
        const count = Number(toggleFiltersBtn.dataset.filterCount || 0);
        toggleFiltersBtn.textContent = `${filtersPanel.classList.contains('filters-collapsed') ? 'Filters' : 'Hide Filters'}${count ? ` (${count})` : ''}`;
        toggleFiltersBtn.classList.toggle('has-filters', count > 0);
    }

    // ── ENTITY FILTERS TOGGLE ───────────────────
    const toggleEntitiesBtn = document.getElementById('toggle-entities-btn');
    const entitiesPanel = document.getElementById('filters-entities-panel');
    toggleEntitiesBtn?.addEventListener('click', () => {
        const isCollapsed = entitiesPanel.classList.toggle('filters-entities-collapsed');
        toggleEntitiesBtn.classList.toggle('open', !isCollapsed);
        toggleEntitiesBtn.setAttribute?.('aria-expanded', String(!isCollapsed));
    });

    // ── DETAIL MODAL ────────────────────────────
    document.getElementById('detail-close-btn')?.addEventListener('click', closeDetail);
    document.getElementById('detail-modal-backdrop')?.addEventListener('click', closeDetail);

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') closeDetail();
    });

    // ── TAB NAVIGATION ──────────────────────────
    function setupTabNavigation() {
        const links = [...document.querySelectorAll('.tab-link')];
        links.forEach((link, index) => {
            link.addEventListener('click', () => {
                activeTabId = link.dataset.tab;
                activateTab(activeTabId);
                renderActiveTab();
            });
            link.addEventListener('keydown', event => {
                let nextIndex = index;
                if (event.key === 'ArrowRight') nextIndex = (index + 1) % links.length;
                else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + links.length) % links.length;
                else if (event.key === 'Home') nextIndex = 0;
                else if (event.key === 'End') nextIndex = links.length - 1;
                else return;
                event.preventDefault();
                links[nextIndex].click?.();
                links[nextIndex].focus?.();
            });
        });
    }

    function activateTab(tabId) {
        document.querySelectorAll('.tab-link').forEach(link => {
            const active = link.dataset.tab === tabId;
            link.classList.toggle('active', active);
            link.setAttribute?.('aria-selected', String(active));
            link.tabIndex = active ? 0 : -1;
            if (active) link.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        });
        document.querySelectorAll('.tab-content').forEach(content => {
            const active = content.id === tabId;
            content.classList.toggle('active', active);
            content.setAttribute?.('aria-hidden', String(!active));
        });
    }

    function renderActiveTab() {
        const data = window.spotifyData.filtered;
        if (activeTabId === 'overview-tab') renderUI();
        if (activeTabId === 'trends-tab') renderTrends(data);
        if (activeTabId === 'wrapped-tab') renderWrappedContent();
        if (activeTabId === 'streaks-tab') renderStreaksTab();
        if (activeTabId === 'deepdive-tab') renderDeepDiveTab();
        if (activeTabId === 'f1-tab') renderF1Tab();
        if (activeTabId === 'explorer-tab') renderExplorerTab(data);
        if (activeTabId === 'viewer-tab') renderViewerTab();
        if (activeTabId === 'compare-tab') renderCompareTab();
        if (activeTabId === 'calendar-tab') renderCalendarTab();
        if (activeTabId === 'forecast-tab') renderForecastTab();
        if (activeTabId === 'podcast-tab') podcasts.renderPodcastUI(data);
    }

    // ── DATE FILTER INIT ────────────────────────
    function initDateFilters(data) {
        if (!data.length) return;
        const first = data[0].date;
        const last = data[data.length - 1].date;
        dateFrom.value = first;
        dateTo.value = last;
        dateFrom.setCustomValidity('');
        dateTo.setCustomValidity('');
    }

    // ── POPULATE DROPDOWNS ──────────────────────
    function populateDropdowns(data) {
        searchableFilters.forEach(({ select }) => clearSearchableMultiSelect(select));
        const music = data.filter(d => !d.isPodcast && d.trackName);

        const years = [...new Set(music.map(d => d.year))].sort((a, b) => b - a);
        yearFilter.innerHTML = '<option value="">All Years</option>' +
            years.map(y => `<option value="${y}">${y}</option>`).join('');

        // Count play counts for each artist - ordered by play count
        const artistCounts = {};
        music.forEach(d => {
            getArtistNames(d).forEach(name => { artistCounts[name] = (artistCounts[name] || 0) + 1; });
        });
        const artists = Object.keys(artistCounts)
            .sort((a, b) => sortByCountThenName(artistCounts, a, b));
        setSearchableMultiSelectOptions(artistFilter, artists);

        // Count play counts for each album - ordered by play count
        const albumCounts = {};
        music.forEach(d => {
            if (d.albumName) {
                albumCounts[d.albumName] = (albumCounts[d.albumName] || 0) + 1;
            }
        });
        const albums = Object.keys(albumCounts)
            .sort((a, b) => sortByCountThenName(albumCounts, a, b));
        setSearchableMultiSelectOptions(albumFilter, albums);

        // Count play counts for each track - ordered by play count
        const trackCounts = {};
        music.forEach(d => {
            if (d.trackName) {
                trackCounts[d.trackName] = (trackCounts[d.trackName] || 0) + 1;
            }
        });
        const tracks = Object.keys(trackCounts)
            .sort((a, b) => sortByCountThenName(trackCounts, a, b));
        setSearchableMultiSelectOptions(trackFilter, tracks);

        const platforms = [...new Set(data.map(d => d.platform).filter(Boolean))].sort();
        platformFilter.innerHTML = '<option value="">All Platforms</option>' +
            platforms.map(p => `<option value="${escOpt(p)}">${escOpt(p)}</option>`).join('');

        const countries = [...new Set(data.map(d => d.country).filter(Boolean))].sort();
        setSearchableMultiSelectOptions(countryFilter, countries);
    }

    // ── APPLY FILTERS ───────────────────────────
    function applyFilters() {
        const from = readCalendarDate(dateFrom);
        const to = readCalendarDate(dateTo);
        dateFrom.setCustomValidity(from === null ? 'Select a valid date from the calendar.' : '');
        dateTo.setCustomValidity(to === null ? 'Select a valid date from the calendar.' : '');
        if (from === null || to === null) {
            (from === null ? dateFrom : dateTo).reportValidity();
            return;
        }
        if (from && to && from > to) {
            dateFrom.setCustomValidity('The start date cannot be after the end date.');
            dateFrom.reportValidity();
            return;
        }
        dateFrom.setCustomValidity('');
        showLoading('Applying filters...');

        setTimeout(() => {
            try {
                const year = yearFilter.value;
                const season = seasonFilter.value;
                const artists = getSearchableMultiSelectValues(artistFilter);
                const albums = getSearchableMultiSelectValues(albumFilter);
                const tracks = getSearchableMultiSelectValues(trackFilter);
                const entityFilters = searchableFilters.filter(config => config.mode).map(config => ({
                    field: { artist: 'artistName', album: 'albumName', track: 'trackName' }[config.key],
                    selected: new Set(getSearchableMultiSelectValues(config.select)),
                    exclude: config.mode.value === 'exclude'
                }));
                const platform = platformFilter.value;
                const countries = new Set(getSearchableMultiSelectValues(countryFilter));
                const timeOfDay = timeOfDayFilter.value;
                const skipMode = skipFilter.value;

                window.spotifyData.filtered = window.spotifyData.full.filter(d => {
                    if (from && d.date < from) return false;
                    if (to && d.date > to) return false;
                    if (year && String(d.year) !== String(year)) return false;
                    if (season && d.season !== season) return false;
                    for (const filter of entityFilters) {
                        const matches = filter.field === 'artistName'
                            ? getArtistNames(d).some(name => filter.selected.has(name))
                            : filter.selected.has(d[filter.field]);
                        if (filter.selected.size && matches === filter.exclude) return false;
                    }
                    if (platform && d.platform !== platform) return false;
                    if (countries.size && !countries.has(d.country)) return false;
                    if (timeOfDay && d.timeOfDay !== timeOfDay) return false;
                    if (skipMode === 'completed' && d.skipped) return false;
                    if (skipMode === 'skipped' && !d.skipped) return false;
                    return true;
                });

                const entityLabel = (key, values) => {
                    const label = summarizeSelectedItems(values);
                    const config = searchableFilters.find(config => config.key === key);
                    return label && config.mode.value === 'exclude' ? `All except ${label}` : label;
                };
                const artistLabel = entityLabel('artist', artists);
                const albumLabel = entityLabel('album', albums);
                const trackLabel = entityLabel('track', tracks);

                renderFilterPills({
                    from: formatDate(from), to: formatDate(to), year, season,
                    artist: artistLabel || null,
                    album: albumLabel || null,
                    track: trackLabel || null,
                    platform, country: summarizeSelectedItems([...countries]), timeOfDay, skipMode
                });

                renderActiveTab();
            } catch (error) {
                console.error(error);
                alert(`Could not apply filters: ${error instanceof Error ? error.message : 'Unexpected error.'}`);
            } finally {
                hideLoading();
            }
        }, 50);
    }

    // ── FILTER PILLS ────────────────────────────
    function renderFilterPills(filters) {
        const container = document.getElementById('active-filter-pills');
        if (!container) return;
        const active = Object.entries(filters).filter(([, v]) => v);
        toggleFiltersBtn.dataset.filterCount = String(active.length);
        updateFiltersButton();
        if (!active.length) { container.innerHTML = ''; return; }

        const labelMap = {
            from: 'From', to: 'To', year: 'Year', season: 'Season',
            artist: 'Artist', album: 'Album', track: 'Track',
            platform: 'Platform', country: 'Country',
            timeOfDay: 'Time of Day', skipMode: 'Skip'
        };

        container.innerHTML = active.map(([k, v]) => `
            <span class="filter-pill">
                ${labelMap[k] || k}: <strong>${escText(v)}</strong>
                <button type="button" data-key="${k}" aria-label="Remove ${escText(labelMap[k] || k)} filter" title="Remove filter">x</button>
            </span>
        `).join('');

        container.querySelectorAll('button[data-key]').forEach(btn => {
            btn.addEventListener('click', () => {
                const key = btn.dataset.key;
                if (key === 'artist' || key === 'album' || key === 'track' || key === 'country') {
                    const elMap = { artist: artistFilter, album: albumFilter, track: trackFilter, country: countryFilter };
                    const el = elMap[key];
                    if (el) clearSearchableMultiSelect(el);
                } else {
                    const elMap = { from: dateFrom, to: dateTo, year: yearFilter, season: seasonFilter, platform: platformFilter, country: countryFilter, timeOfDay: timeOfDayFilter, skipMode: skipFilter };
                    const el = elMap[key];
                    if (el) {
                        if (key === 'from' || key === 'to') { const data = window.spotifyData.full; initDateFilters(data); }
                        else el.value = '';
                    }
                }
                applyFilters();
            });
        });
    }

    function escOpt(str) {
        return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function escText(str) {
        return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function sortByCountThenName(counts, a, b) {
        const diff = (counts[b] || 0) - (counts[a] || 0);
        if (diff !== 0) return diff;
        return String(a).localeCompare(String(b), undefined, { sensitivity: 'base' });
    }

    function setupSearchableMultiSelects() {
        searchableFilters.forEach(({ select, search, mode }) => {
            if (!select || !search) return;

            multiSelectState.set(select.id, { options: [], selected: [], query: '' });

            search.addEventListener('input', e => {
                const state = multiSelectState.get(select.id);
                if (!state) return;
                state.query = e.target.value || '';
                renderSearchableMultiSelect(select);
            });

            select.addEventListener('change', () => {
                syncVisibleSelection(select);
                renderSearchableMultiSelect(select, false);
            });
            mode?.addEventListener('change', () => renderSearchableMultiSelect(select));
        });
    }

    function setSearchableMultiSelectOptions(select, values) {
        const state = multiSelectState.get(select.id);
        if (!state) return;

        const validValues = new Set(values);
        state.options = values.map(value => ({ value, label: value }));
        state.selected = state.selected.filter(value => validValues.has(value));
        renderSearchableMultiSelect(select, false);
    }

    function renderSearchableMultiSelect(select, preserveScroll = true) {
        const state = multiSelectState.get(select.id);
        if (!state) return;

        const scrollTop = select.scrollTop;
        const query = state.query.trim().toLowerCase();
        const selected = new Set(state.selected);
        const visible = state.options.filter(option => selected.has(option.value) || !query || option.label.toLowerCase().includes(query));

        select.innerHTML = visible.length
            ? visible.map(option => `<option value="${escOpt(option.value)}"${selected.has(option.value) ? ' selected' : ''}>${escText(option.label)}</option>`).join('')
            : '<option value="" disabled>No matches found</option>';

        if (preserveScroll) select.scrollTop = scrollTop;
        updateSearchableMultiSelectMeta(select, visible.length);
    }

    function syncVisibleSelection(select) {
        const state = multiSelectState.get(select.id);
        if (!state) return;

        const visibleValues = new Set(Array.from(select.options).map(option => option.value).filter(Boolean));
        const nextSelected = new Set(state.selected.filter(value => !visibleValues.has(value)));
        Array.from(select.selectedOptions).forEach(option => {
            if (option.value) nextSelected.add(option.value);
        });
        state.selected = state.options
            .map(option => option.value)
            .filter(value => nextSelected.has(value));
    }

    function updateSearchableMultiSelectMeta(select, visibleCount = null) {
        const config = searchableFilters.find(entry => entry.select === select);
        const state = multiSelectState.get(select.id);
        if (!config?.meta || !state) return;

        const total = state.options.length;
        const selectedCount = state.selected.length;
        const action = config.mode?.value === 'exclude' ? 'excluded' : 'selected';
        const shown = visibleCount === null ? total : visibleCount;

        config.meta.textContent = state.query
            ? `${selectedCount} ${action} · ${shown} shown of ${total}`
            : `${selectedCount} ${action} · ${total} available`;
    }

    function getSearchableMultiSelectValues(select) {
        const state = multiSelectState.get(select.id);
        if (!state) return Array.from(select.selectedOptions).map(option => option.value).filter(Boolean);
        return [...state.selected];
    }

    function clearSearchableMultiSelect(select) {
        const config = searchableFilters.find(entry => entry.select === select);
        const state = multiSelectState.get(select.id);
        if (!state) return;

        state.selected = [];
        state.query = '';
        if (config?.search) config.search.value = '';
        if (config?.mode) config.mode.value = 'include';
        renderSearchableMultiSelect(select, false);
    }

    function summarizeSelectedItems(values) {
        if (!values.length) return '';
        if (values.length <= 2) return values.join(', ');
        return `${values[0]}, ${values[1]} +${values.length - 2}`;
    }
});

// js/store.js — Central data processing & statistics

// ─────────────────────────────────────────────
//  ZIP PROCESSING
// ─────────────────────────────────────────────
import { formatDate, formatDateTime } from './utils.js';

const DEFAULT_CONFIG = Object.freeze({
    minPlayMs: 30000,
    skipMode: 'both',
    skipThresholdMs: 30000,
    includePodcasts: true,
    includeOffline: true,
    includeIncognito: true,
    topN: 10,
    streakGapDays: 1,
    f1MinutesWeight: 50,
    mergeTrackVersions: false,
    excludeAfkLikeSessions: true,
    afkDetectionMode: 'balanced',
});

// Config is set per-load and used by processEntry via closure
let _cfg = { ...DEFAULT_CONFIG };

let _forecastData = [];
export function getForecastData() { return _forecastData; }
export function getConfig() { return { ..._cfg }; }
export function setF1Weight(minutesWeight) {
    const value = Number(minutesWeight);
    _cfg.f1MinutesWeight = Number.isFinite(value)
        ? Math.max(0, Math.min(100, value))
        : DEFAULT_CONFIG.f1MinutesWeight;
}

export function getArtistNames(entry) {
    const names = Array.isArray(entry?.artistNames) && entry.artistNames.length
        ? entry.artistNames
        : [entry?.artistName];
    return [...new Set(names.map(name => String(name || '').trim()).filter(Boolean))];
}

function assignArtistCredits(entries) {
    const knownArtists = new Set(entries
        .map(entry => String(entry.artistName || '').trim())
        .filter(name => name && !name.includes(',')));

    entries.forEach(entry => {
        const artist = String(entry.artistName || '').trim();
        const splitArtists = artist.split(',').map(name => name.trim()).filter(Boolean);
        entry.artistNames = splitArtists.length > 1 && splitArtists.every(name => knownArtists.has(name))
            ? [...new Set(splitArtists)]
            : artist ? [artist] : [];
    });
}

function formatLocalDate(dateObj) {
    const year = dateObj.getFullYear();
    const month = String(dateObj.getMonth() + 1).padStart(2, '0');
    const day = String(dateObj.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function normalizeTrackVersionName(trackName) {
    const original = String(trackName || '').trim();
    const versionSuffix = /\s*(?:[-–—:]\s*|\(\s*|\s+)(?:remaster(?:ed)?(?:\s+\d{4})?|taylor['’]s\s+version|live(?:\s+(?:version|concert|at\b|from\b|in\b|on\b|session\b|performance\b|recording\b).*)?|remix(?:\s+.*)?|version(?:\s+.*)?|acoustic(?:\s+version)?|radio\s+edit|edit|demo|instrumental)\s*\)?$/i;
    let normalized = original;
    let previous;
    do {
        previous = normalized;
        normalized = normalized.replace(versionSuffix, '').trim();
    } while (normalized !== previous);
    return normalized || original;
}

function normalizeTrackTitleForMatch(trackName) {
    return String(trackName || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Short titles such as "Love" are too ambiguous for containment-based matching.
const MIN_CONTAINED_TITLE_LENGTH = 7;

function getTrackArtistKey(entry) {
    return getArtistNames(entry).map(name => name.toLowerCase()).sort().join('\u0000');
}

function mergeContainedTrackTitles(entries) {
    const titlesByArtist = new Map();
    entries.forEach(entry => {
        if (!entry.trackName) return;
        const artistKey = getTrackArtistKey(entry);
        const title = normalizeTrackVersionName(entry.trackName);
        if (!artistKey || !title) return;
        if (!titlesByArtist.has(artistKey)) titlesByArtist.set(artistKey, new Map());
        titlesByArtist.get(artistKey).set(normalizeTrackTitleForMatch(title), title);
    });

    entries.forEach(entry => {
        if (!entry.trackName) return;
        const artistTitles = titlesByArtist.get(getTrackArtistKey(entry));
        if (!artistTitles) return;
        const title = normalizeTrackVersionName(entry.trackName);
        const normalizedTitle = normalizeTrackTitleForMatch(title);
        const paddedTitle = ` ${normalizedTitle} `;
        const candidates = [...artistTitles.entries()]
            .filter(([candidate]) => candidate.length >= MIN_CONTAINED_TITLE_LENGTH
                && candidate !== normalizedTitle
                && paddedTitle.includes(` ${candidate} `))
            .sort(([first], [second]) => first.length - second.length);
        if (candidates.length) entry.trackName = candidates[0][1];
        else entry.trackName = title;
    });
}

export async function processSpotifyZip(zipFile, config = {}, onProgress = null) {
    _forecastData = [];
    _cfg = {
        ...DEFAULT_CONFIG,
        ...config,
        minPlayMs: clampNumber(config.minPlayMs, 0, 86400000, DEFAULT_CONFIG.minPlayMs),
        skipThresholdMs: clampNumber(config.skipThresholdMs, 0, 86400000, DEFAULT_CONFIG.skipThresholdMs),
        topN: clampNumber(config.topN, 1, 100, DEFAULT_CONFIG.topN),
        streakGapDays: clampNumber(config.streakGapDays, 1, 30, DEFAULT_CONFIG.streakGapDays),
        f1MinutesWeight: clampNumber(config.f1MinutesWeight, 0, 100, DEFAULT_CONFIG.f1MinutesWeight),
        skipMode: ['reason', 'time', 'both'].includes(config.skipMode) ? config.skipMode : DEFAULT_CONFIG.skipMode,
        excludeAfkLikeSessions: config.excludeAfkLikeSessions !== false,
        afkDetectionMode: ['light', 'balanced', 'strong'].includes(config.afkDetectionMode)
            ? config.afkDetectionMode
            : DEFAULT_CONFIG.afkDetectionMode
    };

    const report = (pct, msg) => {
        if (typeof onProgress === 'function') onProgress(pct, msg);
    };

    report(5, 'Opening ZIP archive...');
    const jszip = new JSZip();
    const zip = await jszip.loadAsync(zipFile);

    report(12, 'Scanning files inside ZIP...');
    const historyFiles = [];
    zip.forEach((relativePath, zipEntry) => {
        const fileName = relativePath.split(/[\\/]/).pop();
        const isAccountHistory = /^StreamingHistory(?:_(?:music|podcast)_)?\d+\.json$/i.test(fileName);
        if (
            (relativePath.includes('Streaming_History_Audio_') ||
                relativePath.includes('Streaming_History_Video_') ||
                relativePath.includes('endsong_') ||
                isAccountHistory)
            && relativePath.endsWith('.json')
        ) {
            historyFiles.push({ file: zipEntry, isAccountHistory });
        }
    });
    if (historyFiles.length === 0) {
        throw new Error('No Spotify streaming history JSON files found in the ZIP.');
    }

    report(16, `Found ${historyFiles.length} history files. Reading JSON...`);

    const processedData = [];
    const forecastEntries = [];
    let rawCount = 0;
    for (let i = 0; i < historyFiles.length; i++) {
        const { file, isAccountHistory } = historyFiles[i];
        const filePct = 16 + Math.round(((i + 1) / historyFiles.length) * 54);
        report(filePct, `Parsing file ${i + 1}/${historyFiles.length}: ${file.name}`);
        await new Promise(resolve => setTimeout(resolve, 0));

        let parsed;
        try {
            const text = await file.async('string');
            parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
        } catch (err) {
            throw new Error(`Failed to parse ${file.name}: ${err.message}`);
        }
        if (!Array.isArray(parsed)) {
            throw new Error(`Failed to parse ${file.name}: expected an array of streaming entries.`);
        }
        for (let offset = 0; offset < parsed.length; offset += 5000) {
            const end = Math.min(offset + 5000, parsed.length);
            for (let index = offset; index < end; index++) {
                rawCount++;
                const entry = isAccountHistory ? normalizeAccountHistoryEntry(parsed[index]) : parsed[index];
                const processed = processEntry(entry, 0);
                if (processed) {
                    forecastEntries.push(processed);
                    if (processed.msPlayed >= _cfg.minPlayMs) processedData.push(processed);
                }
            }
            await new Promise(resolve => setTimeout(resolve, 0));
        }
    }

    if (!rawCount) {
        throw new Error('The history files do not contain any streaming entries.');
    }
    assignArtistCredits(forecastEntries);
    if (_cfg.mergeTrackVersions) mergeContainedTrackTitles(forecastEntries);
    if (!processedData.length) {
        throw new Error('No plays match the current analysis settings. Lower the minimum play time or include the excluded content types.');
    }

    const forecastData = _cfg.excludeAfkLikeSessions
        ? filterAfkLikeSessions(forecastEntries, _cfg.afkDetectionMode)
        : forecastEntries;
    const retainedEntries = _cfg.excludeAfkLikeSessions ? new Set(forecastData) : null;
    const filteredData = retainedEntries
        ? processedData.filter(entry => retainedEntries.has(entry))
        : processedData;
    if (!filteredData.length) {
        throw new Error('No plays remain after excluding AFK-like sessions. Disable the detector or adjust the analysis settings.');
    }

    report(80, 'Sorting timeline and finalizing data...');
    await new Promise(resolve => setTimeout(resolve, 0));
    const sorted = filteredData.sort(compareEntries);
    _forecastData = forecastData.sort(compareEntries);

    report(90, 'Data processing complete. Preparing dashboard...');
    return sorted;
}

function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, number));
}

function compareEntries(first, second) {
    return first.ts - second.ts;
}

function normalizePlatform(raw) {
    if (!raw) return 'Unknown';
    const p = raw.toLowerCase();
    if (p.includes('iphone') || p.includes('ios')) return 'iPhone';
    if (p.includes('ipad')) return 'iPad';
    if (p.includes('mac') || p.includes('osx') || p.includes('os x') || p.includes('macos')) return 'Mac';
    if (p.includes('android')) return 'Android';
    if (p.includes('windows')) return 'Windows';
    if (p.includes('linux')) return 'Linux';
    if (p.includes('chromebook') || p.includes('chrome os') || p.includes('chromeos')) return 'ChromeOS';
    if (p.includes('web') || p.includes('browser')) return 'Web Player';
    if (p.includes('cast') || p.includes('chromecast') || p.includes('google home') || p.includes('nest')) return 'Cast';
    if (p.includes('sonos')) return 'Sonos';
    if (p.includes('alexa') || p.includes('echo') || p.includes('amazon')) return 'Alexa';
    if (p.includes('playstation') || p.includes('ps4') || p.includes('ps5')) return 'PlayStation';
    if (p.includes('xbox')) return 'Xbox';
    if (p.includes('samsung') || p.includes('smart tv') || p.includes('smarttv') || p.includes('tv')) return 'Smart TV';
    if (p.includes('car') || p.includes('carplay')) return 'Car';
    if (p.includes('watch') || p.includes('wearos') || p.includes('wear')) return 'Wearable';
    return raw.charAt(0).toUpperCase() + raw.slice(1).split(/[\s_-]/)[0];
}

function normalizeAccountHistoryEntry(entry) {
    if (!entry || typeof entry !== 'object' || typeof entry.endTime !== 'string'
        || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(entry.endTime)) return null;
    const timestamp = `${entry.endTime.replace(' ', 'T')}:00.000Z`;
    const ts = new Date(timestamp);
    if (!Number.isFinite(ts.getTime()) || ts.toISOString() !== timestamp) return null;
    return {
        ts: timestamp,
        ms_played: entry.msPlayed,
        master_metadata_track_name: entry.trackName,
        master_metadata_album_artist_name: entry.artistName,
        episode_name: entry.episodeName,
        episode_show_name: entry.podcastName
    };
}

function processEntry(entry, minPlayMs = _cfg.minPlayMs) {
    if (!entry || typeof entry !== 'object') return null;
    const msPlayed = Number(entry.ms_played ?? 0);
    if (!Number.isFinite(msPlayed) || msPlayed < minPlayMs || msPlayed < 0) return null;
    const ts = new Date(entry.ts);
    if (!Number.isFinite(ts.getTime())) return null;

    const isPodcast = !!(entry.episode_name && entry.episode_show_name);
    if (isPodcast && !_cfg.includePodcasts) return null;

    const isOffline = !!(entry.offline);
    if (isOffline && !_cfg.includeOffline) return null;

    const isIncognito = !!(entry.incognito_mode);
    if (isIncognito && !_cfg.includeIncognito) return null;

    const month = ts.getMonth();
    const season = month >= 2 && month <= 4 ? 'spring'
        : month >= 5 && month <= 7 ? 'summer'
            : month >= 8 && month <= 10 ? 'autumn'
                : 'winter';

    const hour = ts.getHours();
    const timeOfDay = hour >= 6 && hour < 12 ? 'morning'
        : hour >= 12 && hour < 18 ? 'afternoon'
            : hour >= 18 ? 'evening'
                : 'night';

    return {
        ts,
        date: formatLocalDate(ts),
        trackName: entry.master_metadata_track_name || null,
        artistName: entry.master_metadata_album_artist_name || null,
        albumName: entry.master_metadata_album_album_name || null,
        episodeName: entry.episode_name || null,
        episodeShowName: entry.episode_show_name || null,
        isPodcast,
        msPlayed,
        durationMin: msPlayed / 60000,
        year: ts.getFullYear(),
        month,
        hour,
        weekday: (ts.getDay() + 6) % 7,
        reasonEnd: entry.reason_end || 'unknown',
        reasonStart: entry.reason_start || 'unknown',
        platform: normalizePlatform(entry.platform),
        country: entry.conn_country || 'unknown',
        season,
        timeOfDay,
        skipped: (() => {
            const byReason = !!(entry.reason_end && entry.reason_end !== 'trackdone' && entry.reason_end !== 'endplay');
            const byTime = msPlayed < _cfg.skipThresholdMs;
            if (_cfg.skipMode === 'reason') return byReason;
            if (_cfg.skipMode === 'time') return byTime;
            return byReason || byTime;
        })()
    };
}

// ─────────────────────────────────────────────
//  GLOBAL KPIs
// ─────────────────────────────────────────────

export function calculateGlobalKPIs(data) {
    if (!data?.length) {
        return {
            totalMinutes: 0, totalHours: 0, totalDays: 0, musicMinutes: 0,
            uniqueTracks: 0, uniqueArtists: 0, uniqueAlbums: 0, activeDays: 0,
            avgPerDay: 0, maxDayMinutes: 0, maxDay: null, totalPlays: 0,
            skipped: 0, skipRate: '0.0', years: [], firstDate: null, lastDate: null
        };
    }
    const music = data.filter(d => !d.isPodcast && d.trackName);

    const totalMinutes = data.reduce((s, d) => s + d.durationMin, 0);
    const musicMinutes = music.reduce((s, d) => s + d.durationMin, 0);

    const uniqueTracks = new Set(music.map(d => JSON.stringify([d.trackName, d.artistName]))).size;
    const uniqueArtists = new Set(music.flatMap(getArtistNames)).size;
    const uniqueAlbums = new Set(music.map(d => `${d.albumName}__${d.artistName}`).filter(a => !a.startsWith('null'))).size;

    // Daily minutes map
    const dailyMin = {};
    data.forEach(d => { dailyMin[d.date] = (dailyMin[d.date] || 0) + d.durationMin; });
    const dailyValues = Object.values(dailyMin);
    const activeDays = dailyValues.length;
    const avgPerDay = totalMinutes / (activeDays || 1);
    const maxDayMinutes = Math.max(...dailyValues);
    const maxDay = Object.keys(dailyMin).find(k => dailyMin[k] === maxDayMinutes);

    const totalPlays = data.length;
    const skipped = data.filter(d => d.skipped).length;
    const skipRate = ((skipped / totalPlays) * 100).toFixed(1);

    const years = [...new Set(data.map(d => d.year))].sort();

    return {
        totalMinutes: Math.round(totalMinutes),
        totalHours: Math.round(totalMinutes / 60),
        totalDays: Math.round(totalMinutes / 1440),
        musicMinutes: Math.round(musicMinutes),
        uniqueTracks,
        uniqueArtists,
        uniqueAlbums,
        activeDays,
        avgPerDay: Math.round(avgPerDay),
        maxDayMinutes: Math.round(maxDayMinutes),
        maxDay,
        totalPlays,
        skipped,
        skipRate,
        years,
        firstDate: data[0].date,
        lastDate: data[data.length - 1].date
    };
}

// ─────────────────────────────────────────────
//  TOP ITEMS
// ─────────────────────────────────────────────

export function calculateTopItems(data, key, metric = 'plays', topN = 10) {
    const music = data.filter(d => !d.isPodcast && d.trackName);
    const grouped = {};
    const F1_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

    const getItemIdentity = (d) => {
        if (key === 'albumName') {
            const album = d.albumName ? String(d.albumName).trim() : '';
            const artist = d.artistName ? String(d.artistName).trim() : '';
            if (!album || !artist || album.toLowerCase() === 'null') return null;
            return {
                itemKey: `${album}|||${artist}`,
                displayName: album,
                artistName: artist,
                albumName: album
            };
        }

        if (key === 'trackName') {
            const track = d.trackName ? String(d.trackName).trim() : '';
            if (!track || track.toLowerCase() === 'null') return null;
            return {
                itemKey: `${track}|||${d.artistName || ''}`,
                displayName: track,
                artistName: d.artistName || '',
                albumName: d.albumName || ''
            };
        }

        const val = d[key] ? String(d[key]).trim() : '';
        if (!val || val.toLowerCase() === 'null') return null;
        return {
            itemKey: val,
            displayName: val,
            artistName: d.artistName || '',
            albumName: ''
        };
    };

    const getItemIdentities = d => key === 'artistName'
        ? getArtistNames(d).map(name => ({ itemKey: name, displayName: name, artistName: name, albumName: '' }))
        : [getItemIdentity(d)].filter(Boolean);

    music.forEach(d => {
        getItemIdentities(d).forEach(({ itemKey, displayName, artistName, albumName }) => {
            if (!grouped[itemKey]) {
                grouped[itemKey] = {
                    name: displayName,
                    artistName,
                    albumName: albumName || '',
                    plays: 0,
                    minutes: 0,
                    skipped: 0,
                    points: 0
                };
            }
            grouped[itemKey].plays++;
            grouped[itemKey].minutes += d.durationMin;
            if (d.skipped) grouped[itemKey].skipped++;
        });
    });

    // F1-style weekly points: weekly ranking by 50% minutes + 50% plays, top 10 score 25..1
    const weekMap = {};
    music.forEach(d => {
        const identities = getItemIdentities(d);
        if (!identities.length) return;
        const wk = getStartOfWeek(d.ts);
        if (!weekMap[wk]) weekMap[wk] = {};
        identities.forEach(({ itemKey }) => {
            if (!weekMap[wk][itemKey]) weekMap[wk][itemKey] = { minutes: 0, plays: 0 };
            weekMap[wk][itemKey].minutes += d.durationMin;
            weekMap[wk][itemKey].plays += 1;
        });
    });

    Object.values(weekMap).forEach(weekValues => {
        const rows = Object.entries(weekValues).map(([itemKey, vals]) => ({
            itemKey,
            minutes: vals.minutes || 0,
            plays: vals.plays || 0
        }));
        const maxMinutes = Math.max(...rows.map(r => r.minutes), 1);
        const maxPlays = Math.max(...rows.map(r => r.plays), 1);
        const wMin = _cfg.f1MinutesWeight / 100;
        const wPlay = 1 - wMin;

        rows.forEach(r => {
            r.weekScore = ((r.minutes / maxMinutes) * wMin) + ((r.plays / maxPlays) * wPlay);
        });

        rows
            .sort((a, b) => {
                if (b.weekScore !== a.weekScore) return b.weekScore - a.weekScore;
                if (b.minutes !== a.minutes) return b.minutes - a.minutes;
                if (b.plays !== a.plays) return b.plays - a.plays;
                return a.itemKey.localeCompare(b.itemKey);
            })
            .slice(0, 10)
            .forEach(({ itemKey }, idx) => {
                if (grouped[itemKey]) grouped[itemKey].points += (F1_POINTS[idx] || 0);
            });
    });

    return Object.values(grouped)
        .map(v => ({
            ...v,
            minutes: Math.round(v.minutes),
            points: Math.round(v.points || 0),
            skipRate: v.plays > 0 ? ((v.skipped / v.plays) * 100).toFixed(1) : '0.0'
        }))
        .sort((a, b) => {
            const metricDiff = (b[metric] || 0) - (a[metric] || 0);
            if (metricDiff !== 0) return metricDiff;
            return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
        })
        .slice(0, topN);
}

// ─────────────────────────────────────────────
//  TEMPORAL DISTRIBUTIONS
// ─────────────────────────────────────────────

function listeningPeriodStart(ts, unit) {
    if (!['week', 'month', 'year'].includes(unit)) throw new Error(`Unsupported listening period: ${unit}`);
    if (unit === 'week') return new Date(`${getStartOfWeek(ts)}T00:00:00`);
    const date = new Date(ts);
    date.setHours(0, 0, 0, 0);
    date.setDate(1);
    if (unit === 'year') date.setMonth(0);
    return date;
}

function shiftListeningPeriod(start, unit, amount) {
    const date = new Date(start);
    if (unit === 'week') date.setDate(date.getDate() + 7 * amount);
    else if (unit === 'month') date.setMonth(date.getMonth() + amount);
    else date.setFullYear(date.getFullYear() + amount);
    return date;
}

function rankedMusicItems(data, key, metric) {
    let rank = 0;
    let previousValue;
    return calculateTopItems(data, key, metric, Infinity).map((item, index) => {
        if (index === 0 || item[metric] !== previousValue) rank = index + 1;
        previousValue = item[metric];
        return { ...item, rank, key: JSON.stringify(key === 'artistName' ? [item.name] : [item.name, item.artistName]) };
    });
}

function isRelevantMovement(rank, previousRank) {
    return (rank !== null && rank <= 25) || (previousRank !== null && previousRank <= 25);
}

export function calculateRankingMovement(data, key = 'artistName', metric = 'plays', options = {}) {
    const { period = 'month', mode = 'accumulated', year = null, topN = 10 } = options;
    if (!['trackName', 'artistName', 'albumName'].includes(key)) throw new Error(`Unsupported ranking entity: ${key}`);
    if (!['plays', 'minutes', 'points'].includes(metric)) throw new Error(`Unsupported ranking metric: ${metric}`);
    if (!['accumulated', 'period'].includes(mode)) throw new Error(`Unsupported ranking mode: ${mode}`);
    const music = data.filter(row => !row.isPodcast && row.trackName);
    const snapshotRows = year === null ? music : music.filter(row => row.year === Number(year));
    if (!snapshotRows.length) return null;
    const asOf = snapshotRows.reduce((last, row) => row.ts > last ? row.ts : last, snapshotRows[0].ts);
    const start = listeningPeriodStart(asOf, period);
    const previousStart = shiftListeningPeriod(start, period, -1);
    const annualStart = year === null ? null : new Date(Number(year), 0, 1);
    const currentRows = music.filter(row => row.ts <= asOf && (mode === 'period' ? row.ts >= start : !annualStart || row.ts >= annualStart));
    const previousRows = music.filter(row => row.ts < start && (mode === 'period' ? row.ts >= previousStart : !annualStart || row.ts >= annualStart));
    const previous = new Map(rankedMusicItems(previousRows, key, metric).map(row => [row.key, row]));
    const current = rankedMusicItems(currentRows, key, metric);
    const movements = current.map(item => {
        const old = previous.get(item.key);
        return { ...item, previousRank: old?.rank ?? null, change: old ? old.rank - item.rank : null, movement: old ? 'ranked' : previous.size ? 'new' : 'no-baseline' };
    });
    const currentKeys = new Set(current.map(item => item.key));
    previous.forEach(old => {
        if (!currentKeys.has(old.key)) movements.push({ ...old, [metric]: 0, rank: null,
            previousRank: old.rank, change: null, movement: 'out' });
    });
    const relevant = movements.filter(item => isRelevantMovement(item.rank, item.previousRank));
    const risers = relevant.filter(item => item.change > 0)
        .sort((a, b) => b.change - a.change || a.rank - b.rank || a.name.localeCompare(b.name)).slice(0, 3);
    const fallers = relevant.filter(item => item.change < 0 || item.movement === 'out')
        .sort((a, b) => Number(b.movement === 'out') - Number(a.movement === 'out')
            || (a.movement === 'out' ? a.previousRank - b.previousRank : a.change - b.change)
            || a.name.localeCompare(b.name)).slice(0, 3);
    return {
        items: movements.slice(0, current.length).slice(0, topN), risers, fallers,
        asOf: formatLocalDate(new Date(asOf)), start: formatLocalDate(start),
        previousStart: formatLocalDate(previousStart), baselineAvailable: previous.size > 0,
        period, mode, year
    };
}

export function calculateRecentListeningInsights(data, period = 'month') {
    const music = data.filter(row => !row.isPodcast && row.trackName);
    if (!music.length) return null;
    const asOf = music.reduce((last, row) => row.ts > last ? row.ts : last, music[0].ts);
    const start = listeningPeriodStart(asOf, period);
    const previousStart = shiftListeningPeriod(start, period, -1);
    const currentRows = music.filter(row => row.ts >= start && row.ts <= asOf);
    const previousRows = music.filter(row => row.ts >= previousStart && row.ts < start);
    const current = rankedMusicItems(currentRows, 'artistName', 'plays');
    const previous = rankedMusicItems(previousRows, 'artistName', 'plays');
    const previousByKey = new Map(previous.map(row => [row.key, row]));
    const currentByKey = new Map(current.map(row => [row.key, row]));
    const shares = [...new Set([...currentByKey.keys(), ...previousByKey.keys()])].map(key => {
        const row = currentByKey.get(key), old = previousByKey.get(key);
        return {
            ...(row || old), rank: row?.rank ?? null, previousRank: old?.rank ?? null,
            plays: row?.plays || 0, share: (row?.plays || 0) / currentRows.length * 100,
            previousShare: previousRows.length ? (old?.plays || 0) / previousRows.length * 100 : null
        };
    }).map(row => ({ ...row, gain: row.previousShare === null ? null : row.share - row.previousShare }))
        .filter(row => isRelevantMovement(row.rank, row.previousRank));
    const risers = shares.filter(row => row.gain > 0)
        .sort((a, b) => b.gain - a.gain || b.plays - a.plays || a.name.localeCompare(b.name)).slice(0, 3);
    const fallers = shares.filter(row => row.gain < 0)
        .sort((a, b) => a.gain - b.gain || a.previousRank - b.previousRank || a.name.localeCompare(b.name)).slice(0, 3);
    const song = calculateTopItems(currentRows, 'trackName', 'plays', 1)[0];
    const leaders = current.filter(row => row.rank === 1);
    const previousLeaders = previous.filter(row => row.rank === 1);
    return {
        asOf: formatLocalDate(new Date(asOf)), start: formatLocalDate(start), previousStart: formatLocalDate(previousStart),
        baselineAvailable: previousRows.length > 0, rising: risers[0] || null, risers, fallers,
        obsession: song ? { ...song, share: song.plays / currentRows.length * 100 } : null,
        leader: leaders.length === 1 ? leaders[0] : null, tiedLeaders: leaders.length > 1,
        leaderChanged: previousRows.length > 0 && leaders.length === 1 && !previousLeaders.some(row => row.key === leaders[0].key),
        previousLeaders: previousLeaders.map(row => row.name)
    };
}

function getStartOfWeek(d) {
    const date = new Date(d);
    date.setHours(0, 0, 0, 0);
    const dayFromMonday = (date.getDay() + 6) % 7;
    date.setDate(date.getDate() - dayFromMonday);
    return formatLocalDate(date);
}

function dateKeyToDayNumber(dateKey) {
    const match = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return NaN;
    return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000);
}

function dateDiffDays(first, second) {
    return dateKeyToDayNumber(first) - dateKeyToDayNumber(second);
}

function countLongestStreak(dates, maxGap = _cfg.streakGapDays) {
    if (!dates.length) return 0;
    let longest = 1;
    let current = 1;
    for (let i = 1; i < dates.length; i++) {
        if (dateDiffDays(dates[i], dates[i - 1]) <= maxGap) {
            current++;
            longest = Math.max(longest, current);
        } else {
            current = 1;
        }
    }
    return longest;
}

export function calculateAggregatedTimeline(data, unit = 'week', metric = 'minutes') {
    if (!['plays', 'minutes', 'points'].includes(metric)) throw new Error(`Unsupported timeline metric: ${metric}`);
    if (!data || !data.length) return [];
    const buckets = new Map();
    data.forEach(d => {
        if (metric === 'points' && (d.isPodcast || !d.trackName)) return;
        let key;
        switch (unit) {
            case 'year': key = `${d.year}-01-01`; break;
            case 'month': key = `${d.year}-${String(d.month + 1).padStart(2, '0')}-01`; break;
            case 'week': key = getStartOfWeek(d.ts); break;
            default: key = d.date;
        }
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(d);
    });
    return [...buckets]
        .map(([date, entries]) => {
            const value = metric === 'plays' ? entries.length
                : metric === 'points' ? calculateTopItems(entries, 'trackName', 'points', Infinity).reduce((sum, item) => sum + item.points, 0)
                    : entries.reduce((sum, entry) => sum + entry.durationMin, 0);
            return { x: date, y: Math.round(value) };
        })
        .sort((a, b) => new Date(a.x) - new Date(b.x));
}

export function calculateSkipRateTrend(data, unit = 'week') {
    if (!data || !data.length) return [];

    const map = {};

    data.forEach(d => {
        let key;
        switch (unit) {
            case 'year':
                key = `${d.year}-01-01`;
                break;
            case 'month':
                key = `${d.year}-${String(d.month + 1).padStart(2, '0')}-01`;
                break;
            case 'week':
                key = getStartOfWeek(d.ts);
                break;
            case 'day':
            default:
                key = d.date;
                break;
        }

        if (!map[key]) map[key] = { plays: 0, skipped: 0 };
        map[key].plays += 1;
        if (d.skipped) map[key].skipped += 1;
    });

    return Object.entries(map)
        .sort((a, b) => new Date(a[0]) - new Date(b[0]))
        .map(([x, v]) => ({
            x,
            y: +((v.skipped / (v.plays || 1)) * 100).toFixed(1),
            plays: v.plays,
            skipped: v.skipped
        }));
}

export function calculateTemporalDistribution(data, groupBy) {
    const groups = {
        hour: Array(24).fill(0),
        weekday: Array(7).fill(0),
        month: Array(12).fill(0),
        year: {}
    };
    data.forEach(d => {
        groups.hour[d.hour] += d.durationMin;
        groups.weekday[d.weekday] += d.durationMin;
        groups.month[d.month] += d.durationMin;
        groups.year[d.year] = (groups.year[d.year] || 0) + d.durationMin;
    });
    if (groupBy === 'year') {
        return Object.entries(groups.year)
            .sort((a, b) => a[0] - b[0])
            .map(([year, minutes]) => ({ year, minutes: Math.round(minutes) }));
    }
    return groups[groupBy].map(v => Math.round(v));
}

export function calculateSeasonDistribution(data) {
    const seasons = { spring: 0, summer: 0, autumn: 0, winter: 0 };
    data.forEach(d => { if (d.season) seasons[d.season] += d.durationMin; });
    return [
        { label: 'Spring', value: Math.round(seasons.spring) },
        { label: 'Summer', value: Math.round(seasons.summer) },
        { label: 'Autumn', value: Math.round(seasons.autumn) },
        { label: 'Winter', value: Math.round(seasons.winter) }
    ];
}

export function calculateDistributionPercent(data, key) {
    const total = data.length;
    if (!total) return [];
    const counts = {};
    data.forEach(d => {
        const v = d[key] || 'Unknown';
        counts[v] = (counts[v] || 0) + 1;
    });
    return Object.entries(counts)
        .map(([value, count]) => ({ value, percent: +((count / total) * 100).toFixed(2), count }))
        .sort((a, b) => b.percent - a.percent);
}

export function getViewerEntities(data, entityType = 'artist', topN = 250) {
    const music = (data || []).filter(d => !d.isPodcast && d.trackName);
    const map = {};

    const buildKey = (d) => {
        if (entityType === 'artist') {
            return getArtistNames(d).map(artist => ({ key: artist, name: artist, subtitle: '' }));
        }

        if (entityType === 'album') {
            const album = d.albumName ? String(d.albumName).trim() : '';
            const artist = d.artistName ? String(d.artistName).trim() : '';
            if (!album || !artist || album.toLowerCase() === 'null') return null;
            return { key: `${album}|||${artist}`, name: album, subtitle: artist };
        }

        const track = d.trackName ? String(d.trackName).trim() : '';
        const artist = d.artistName ? String(d.artistName).trim() : '';
        if (!track || track.toLowerCase() === 'null') return null;
        return { key: `${track}|||${artist}`, name: track, subtitle: artist };
    };

    music.forEach(d => {
        const bases = buildKey(d);
        for (const base of Array.isArray(bases) ? bases : bases ? [bases] : []) {
            if (!map[base.key]) map[base.key] = { ...base, plays: 0, minutes: 0 };
            map[base.key].plays += 1;
            map[base.key].minutes += d.durationMin;
        }
    });

    return Object.values(map)
        .map(v => ({ ...v, minutes: Math.round(v.minutes) }))
        .sort((a, b) => b.minutes - a.minutes)
        .slice(0, topN);
}

export function calculateViewerAccumulatedSeries(data, options = {}) {
    const {
        entityType = 'artist',
        metric = 'minutes',
        granularity = 'month',
        fromDate = '',
        toDate = '',
        topX = 8,
        valueMode = 'accum',
        rollingWindow = 4
    } = options;

    const parseKey = (d) => {
        if (entityType === 'artist') return d.artistName || '';
        if (entityType === 'album') return `${d.albumName || ''}|||${d.artistName || ''}`;
        return `${d.trackName || ''}|||${d.artistName || ''}`;
    };

    const parseLabel = (key) => {
        if (entityType === 'artist') return { name: key, subtitle: '' };
        const [name, subtitle] = String(key).split('|||');
        return { name: name || key, subtitle: subtitle || '' };
    };

    const music = (data || []).filter(d => {
        if (d.isPodcast || !d.trackName) return false;
        if (fromDate && d.date < fromDate) return false;
        if (toDate && d.date > toDate) return false;
        if (!parseKey(d)) return false;
        return true;
    });

    if (!music.length) return { labels: [], entities: [], seriesByKey: {}, totalsByKey: {} };

    const bucketOf = (d) => {
        switch (granularity) {
            case 'year': return `${d.year}-01-01`;
            case 'month': return `${d.year}-${String(d.month + 1).padStart(2, '0')}-01`;
            case 'week': return getStartOfWeek(d.ts);
            case 'day':
            default: return d.date;
        }
    };

    const bucketMap = {};
    music.forEach(d => {
        const b = bucketOf(d);
        const key = parseKey(d);

        if (!bucketMap[b]) bucketMap[b] = {};
        if (!bucketMap[b][key]) bucketMap[b][key] = { minutes: 0, plays: 0 };

        bucketMap[b][key].minutes += d.durationMin;
        bucketMap[b][key].plays += 1;
    });

    const buckets = Object.keys(bucketMap).sort((a, b) => new Date(a) - new Date(b));

    const metricTotals = {};
    const periodMetricByBucket = {};

    if (metric === 'points') {
        // Per bucket, assign F1 points by minutes ranking (Top 10): 25..1.
        const pointsScale = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

        buckets.forEach(bucket => {
            const rows = Object.entries(bucketMap[bucket] || {})
                .map(([key, v]) => ({ key, minutes: v.minutes || 0, plays: v.plays || 0 }))
                .sort((a, b) => {
                    if (b.minutes !== a.minutes) return b.minutes - a.minutes;
                    if (b.plays !== a.plays) return b.plays - a.plays;
                    return a.key.localeCompare(b.key);
                });

            const ptsMap = {};
            rows.slice(0, 10).forEach((row, idx) => {
                ptsMap[row.key] = pointsScale[idx] || 0;
            });

            periodMetricByBucket[bucket] = ptsMap;

            Object.entries(ptsMap).forEach(([key, pts]) => {
                metricTotals[key] = (metricTotals[key] || 0) + pts;
            });
        });
    } else {
        buckets.forEach(bucket => {
            const vals = {};
            Object.entries(bucketMap[bucket] || {}).forEach(([key, v]) => {
                const metricVal = metric === 'plays' ? (v.plays || 0) : (v.minutes || 0);
                vals[key] = metricVal;
                metricTotals[key] = (metricTotals[key] || 0) + metricVal;
            });
            periodMetricByBucket[bucket] = vals;
        });
    }

    const rankedKeys = Object.entries(metricTotals)
        .sort((a, b) => b[1] - a[1])
        .slice(0, Math.max(1, topX))
        .map(([k]) => k);

    if (!rankedKeys.length) return { labels: [], entities: [], seriesByKey: {}, totalsByKey: {} };

    const formatLabel = (bucket) => {
        if (granularity === 'year') return String(bucket).slice(0, 4);
        if (granularity === 'month') return String(bucket).slice(0, 7);
        if (granularity === 'week') return bucket;
        return bucket;
    };

    const labels = buckets.map(formatLabel);
    const periodSeriesByKey = {};
    const seriesByKey = {};
    const totalsByKey = {};
    const entities = rankedKeys.map(key => ({ key, ...parseLabel(key) }));

    rankedKeys.forEach(key => {
        periodSeriesByKey[key] = buckets.map(b => periodMetricByBucket[b]?.[key] || 0);
    });

    const w = Math.max(1, parseInt(rollingWindow, 10) || 1);
    rankedKeys.forEach(key => {
        const raw = periodSeriesByKey[key] || [];

        if (valueMode === 'accum') {
            let cumulative = 0;
            seriesByKey[key] = raw.map(v => {
                cumulative += v;
                if (metric === 'plays' || metric === 'points') return cumulative;
                return Math.round(cumulative);
            });
        } else if (valueMode === 'rolling') {
            seriesByKey[key] = raw.map((_, idx) => {
                const start = Math.max(0, idx - w + 1);
                const windowVals = raw.slice(start, idx + 1);
                const avg = windowVals.reduce((s, v) => s + v, 0) / (windowVals.length || 1);
                if (metric === 'plays' || metric === 'points') return +avg.toFixed(2);
                return +avg.toFixed(1);
            });
        } else {
            // 'period' and 'simple' both show raw values for each bucket.
            seriesByKey[key] = raw.map(v => {
                if (metric === 'plays' || metric === 'points') return v;
                return Math.round(v);
            });
        }

        const finalVal = seriesByKey[key][seriesByKey[key].length - 1] || 0;
        if (metric === 'plays' || metric === 'points') totalsByKey[key] = finalVal;
        else totalsByKey[key] = Math.round(finalVal);
    });

    return {
        labels,
        entities,
        seriesByKey,
        totalsByKey
    };
}

export function calculateWeekdayHourMatrix(data) {
    // Returns array of {x: hour, y: weekday, count}
    const matrix = {};
    data.forEach(d => {
        const key = `${d.weekday}_${d.hour}`;
        matrix[key] = (matrix[key] || 0) + 1;
    });
    return Object.entries(matrix).map(([key, count]) => {
        const [weekday, hour] = key.split('_').map(Number);
        return { x: hour, y: weekday, r: Math.min(Math.sqrt(count) * 1.5, 18), count };
    });
}

// ─────────────────────────────────────────────
//  STREAKS
// ─────────────────────────────────────────────

export function getLatestListeningDate(data) {
    return data.reduce((latest, row) => !latest || row.date > latest ? row.date : latest, null);
}

function streakPeriod(date, period) {
    return period === 'week' ? getStartOfWeek(new Date(`${date}T00:00:00`)) : date;
}

export function calculateListeningStreaks(data, referenceDate = getLatestListeningDate(data), period = 'day') {
    if (!['day', 'week'].includes(period)) throw new Error(`Unsupported streak period: ${period}`);
    const dateSet = new Set(data.map(d => d.date));
    const dates = [...dateSet].sort();
    if (!dates.length) return { longest: 0, current: 0, longestStart: null, longestEnd: null };

    const periods = new Map();
    dates.forEach(date => {
        const key = streakPeriod(date, period);
        if (!periods.has(key)) periods.set(key, { first: date, last: date });
        else periods.get(key).last = date;
    });
    const keys = [...periods.keys()].sort();
    const maxGap = period === 'week' ? 7 : Math.max(1, _cfg.streakGapDays);
    let longest = 1, current = 1;
    let longestStart = dates[0], longestEnd = periods.get(keys[0]).last;
    let streakStart = dates[0];

    for (let i = 1; i < keys.length; i++) {
        const diff = dateDiffDays(keys[i], keys[i - 1]);
        if (diff <= maxGap) {
            current++;
            if (current > longest) {
                longest = current;
                longestStart = streakStart;
                longestEnd = periods.get(keys[i]).last;
            }
        } else {
            streakStart = periods.get(keys[i]).first;
            current = 1;
        }
    }

    const referencePeriod = referenceDate && streakPeriod(referenceDate, period);
    return { longest, longestStart, longestEnd, current: keys[keys.length - 1] === referencePeriod ? current : 0 };
}

export function calculateArtistDailyStreaks(data, topN = 15, referenceDate = getLatestListeningDate(data), options = {}) {
    return _calcItemStreaks(data, d => getArtistNames(d), topN, referenceDate, options);
}

export function calculateTrackDailyStreaks(data, topN = 15, referenceDate = getLatestListeningDate(data), options = {}) {
    return _calcItemStreaks(data, d => d.trackName, topN, referenceDate, options);
}

export function calculateAlbumDailyStreaks(data, topN = 15, referenceDate = getLatestListeningDate(data), options = {}) {
    return _calcItemStreaks(data, d => d.albumName, topN, referenceDate, options);
}

function _calcItemStreaks(data, keyFn, topN, referenceDate, { period = 'day', currentOnly = false } = {}) {
    if (!['day', 'week'].includes(period)) throw new Error(`Unsupported streak period: ${period}`);
    const datesByItem = {};
    data.forEach(d => {
        const keys = keyFn(d);
        for (const k of Array.isArray(keys) ? keys : keys ? [keys] : []) {
            if (!datesByItem[k]) datesByItem[k] = new Set();
            datesByItem[k].add(d.date);
        }
    });

    const plays = {};
    data.forEach(d => {
        const keys = keyFn(d);
        for (const k of Array.isArray(keys) ? keys : keys ? [keys] : []) plays[k] = (plays[k] || 0) + 1;
    });
    const topItems = Object.entries(plays).sort((a, b) => b[1] - a[1]).map(a => a[0]);

    const result = [];
    const maxGap = period === 'week' ? 7 : Math.max(1, _cfg.streakGapDays);
    const referencePeriod = referenceDate && streakPeriod(referenceDate, period);
    topItems.forEach(item => {
        const dates = [...(datesByItem[item] || [])].sort();
        const periods = new Map();
        dates.forEach(date => {
            const key = streakPeriod(date, period);
            if (!periods.has(key)) periods.set(key, { first: date, last: date });
            else periods.get(key).last = date;
        });
        const keys = [...periods.keys()];
        let longest = 0, cur = 0, tempStart = null, bestStart = null, bestEnd = null;
        let bestIsCurrent = false;
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i], datesInPeriod = periods.get(key);
            if (cur === 0) tempStart = datesInPeriod.first;
            const diff = i > 0 ? dateDiffDays(key, keys[i - 1]) : 1;
            if (diff > maxGap && cur > 0) { cur = 1; tempStart = datesInPeriod.first; }
            else cur++;
            if (cur > longest || (cur === longest && key === referencePeriod)) {
                longest = cur; bestStart = tempStart; bestEnd = datesInPeriod.last;
                bestIsCurrent = key === referencePeriod;
            }
        }
        if (currentOnly) {
            if (keys[keys.length - 1] === referencePeriod) {
                result.push({ name: item, streak: cur, from: tempStart, to: periods.get(keys[keys.length - 1]).last, isCurrent: true });
            }
        } else if (longest > 1) {
            result.push({ name: item, streak: longest, from: bestStart, to: bestEnd, isCurrent: bestIsCurrent });
        }
    });

    return result.sort((a, b) => b.streak - a.streak).slice(0, topN);
}

// Longest GAP (consecutive listening days WITHOUT each item) for top items
export function calculateItemGapStreaks(data, keyFn, topN = 15, referenceDate = getLatestListeningDate(data), { currentOnly = false } = {}) {
    if (!data.length) return [];

    const datesByItem = {};
    const totals = {};
    data.forEach(d => {
        const keys = keyFn(d);
        for (const k of Array.isArray(keys) ? keys : keys ? [keys] : []) {
            if (!datesByItem[k]) datesByItem[k] = new Set();
            datesByItem[k].add(d.date);
            totals[k] = (totals[k] || 0) + d.durationMin;
        }
    });
    const rankedItems = Object.entries(totals).sort((a, b) => b[1] - a[1]).map(a => a[0]);
    const topItems = currentOnly ? rankedItems : rankedItems.slice(0, topN);

    const result = [];
    topItems.forEach(item => {
        const activeDays = [...datesByItem[item]].sort();
        if (!activeDays.length) return;
        let longest = 0;
        let bestStart = null;
        let bestEnd = null;
        for (let i = 1; i < activeDays.length; i++) {
            const firstDayNumber = dateKeyToDayNumber(activeDays[i - 1]);
            const secondDayNumber = dateKeyToDayNumber(activeDays[i]);
            const gap = secondDayNumber - firstDayNumber - 1;
            if (gap > longest) {
                longest = gap;
                bestStart = new Date((firstDayNumber + 1) * 86400000).toISOString().slice(0, 10);
                bestEnd = new Date((secondDayNumber - 1) * 86400000).toISOString().slice(0, 10);
            }
        }
        const trailingGap = dateDiffDays(referenceDate, activeDays[activeDays.length - 1]);
        if (trailingGap > 0 && (currentOnly || trailingGap >= longest)) {
            longest = trailingGap;
            bestStart = new Date((dateKeyToDayNumber(activeDays[activeDays.length - 1]) + 1) * 86400000).toISOString().slice(0, 10);
            bestEnd = referenceDate;
        }
        if (longest > 0 && (!currentOnly || bestEnd === referenceDate)) {
            result.push({ name: item, gap: longest, from: bestStart, to: bestEnd, isCurrent: bestEnd === referenceDate });
        }
    });

    return result.slice(0, topN).sort((a, b) => b.gap - a.gap);
}

export function calculateArtistGapStreaks(data, topN = 15, referenceDate = getLatestListeningDate(data), options = {}) {
    return calculateItemGapStreaks(data, d => getArtistNames(d), topN, referenceDate, options);
}
export function calculateTrackGapStreaks(data, topN = 15, referenceDate = getLatestListeningDate(data), options = {}) {
    return calculateItemGapStreaks(data, d => d.trackName, topN, referenceDate, options);
}
export function calculateAlbumGapStreaks(data, topN = 15, referenceDate = getLatestListeningDate(data), options = {}) {
    return calculateItemGapStreaks(data, d => d.albumName, topN, referenceDate, options);
}

export function calculateBestPeriods(data) {
    if (!data.length) return {};

    // Best day
    const dayMap = {};
    data.forEach(d => { dayMap[d.date] = (dayMap[d.date] || 0) + d.durationMin; });
    const bestDayEntry = Object.entries(dayMap).sort((a, b) => b[1] - a[1])[0] || [null, 0];

    // Best week
    const weekMap = {};
    data.forEach(d => { const w = getStartOfWeek(d.ts); weekMap[w] = (weekMap[w] || 0) + d.durationMin; });
    const bestWeekEntry = Object.entries(weekMap).sort((a, b) => b[1] - a[1])[0] || [null, 0];

    // Best month
    const monthMap = {};
    data.forEach(d => {
        const k = `${d.year}-${String(d.month + 1).padStart(2, '0')}`;
        monthMap[k] = (monthMap[k] || 0) + d.durationMin;
    });
    const bestMonthEntry = Object.entries(monthMap).sort((a, b) => b[1] - a[1])[0] || [null, 0];

    // Best year
    const yearMap = {};
    data.forEach(d => { yearMap[d.year] = (yearMap[d.year] || 0) + d.durationMin; });
    const bestYearEntry = Object.entries(yearMap).sort((a, b) => b[1] - a[1])[0] || [null, 0];

    return {
        bestDay: { date: bestDayEntry[0], minutes: Math.round(bestDayEntry[1]) },
        bestWeek: { date: bestWeekEntry[0], minutes: Math.round(bestWeekEntry[1]) },
        bestMonth: { date: bestMonthEntry[0], minutes: Math.round(bestMonthEntry[1]) },
        bestYear: { year: bestYearEntry[0], minutes: Math.round(bestYearEntry[1]) }
    };
}

export function buildCalendarData(data) {
    // Returns map date -> minutes (for heatmap)
    const map = {};
    data.forEach(d => { map[d.date] = (map[d.date] || 0) + d.durationMin; });
    return map;
}

// ─────────────────────────────────────────────
//  DEEP DIVE INSIGHTS
// ─────────────────────────────────────────────

export function calculateArtistYearLoyalty(data, { metric = 'plays', minimum = 0 } = {}) {
    if (!['plays', 'minutes'].includes(metric)) throw new Error(`Unsupported artist threshold metric: ${metric}`);
    if (!Number.isFinite(minimum) || minimum < 0) throw new Error('Artist threshold must be a non-negative number.');
    const artistYears = new Map();
    data.filter(d => !d.isPodcast && d.trackName).forEach(d => {
        getArtistNames(d).forEach(artist => {
            if (!artistYears.has(artist)) artistYears.set(artist, new Map());
            const years = artistYears.get(artist);
            const totals = years.get(d.year) || { plays: 0, minutes: 0 };
            totals.plays++;
            totals.minutes += d.durationMin;
            years.set(d.year, totals);
        });
    });
    return [...artistYears]
        .map(([artist, years]) => {
            const yearList = [...years].filter(([, totals]) => totals[metric] >= minimum).map(([year]) => year).sort();
            return { artist, years: yearList.length, yearList };
        })
        .filter(row => row.years)
        .sort((a, b) => b.years - a.years)
        .slice(0, 10);
}

export function calculateDeepInsights(data, loyaltyOptions = {}) {
    const music = data.filter(d => !d.isPodcast && d.trackName);

    // 1. Personality: morning vs night
    const timeMap = { morning: 0, afternoon: 0, evening: 0, night: 0 };
    music.forEach(d => { if (d.timeOfDay) timeMap[d.timeOfDay] += d.durationMin; });
    const dominantTime = Object.entries(timeMap).sort((a, b) => b[1] - a[1])[0];

    // 2. Most loyal artist (listened in most different years)
    const loyalArtists = calculateArtistYearLoyalty(music, loyaltyOptions);

    // 3. Hidden gems: at least 20 plays but each play < 3 min avg
    const trackStats = {};
    const trackSkipCounts = {};
    music.forEach(d => {
        if (!d.trackName) return;
        const k = `${d.trackName}|||${d.artistName}`;
        if (!trackStats[k]) trackStats[k] = { name: d.trackName, artist: d.artistName, plays: 0, minutes: 0 };
        trackStats[k].plays++;
        trackStats[k].minutes += d.durationMin;
        if (d.skipped) trackSkipCounts[k] = (trackSkipCounts[k] || 0) + 1;
    });

    const hiddenGems = Object.values(trackStats)
        .filter(t => t.plays >= 20 && (t.minutes / t.plays) < 2.5)
        .sort((a, b) => b.plays - a.plays)
        .slice(0, 10)
        .map(t => ({ ...t, minutes: Math.round(t.minutes) }));

    // 4. Most abandoned (high skip rate) — min 10 plays
    const abandonedTracks = Object.entries(trackStats)
        .filter(([, t]) => t.plays >= 10)
        .map(([key, t]) => {
            const skips = trackSkipCounts[key] || 0;
            return { name: t.name, artist: t.artist, plays: t.plays, skipRate: (skips / t.plays) * 100 };
        })
        .filter(t => t.skipRate >= 50)
        .sort((a, b) => b.skipRate - a.skipRate || b.plays - a.plays)
        .slice(0, 10)
        .map(t => ({ ...t, skipRate: +t.skipRate.toFixed(1) }));

    // 5. One-hit wonders (artists heard only 1 unique track)
    const artistTracks = {};
    music.forEach(d => {
        getArtistNames(d).forEach(artist => {
            if (!artistTracks[artist]) artistTracks[artist] = new Set();
            artistTracks[artist].add(d.trackName);
        });
    });
    const oneHitWonders = Object.entries(artistTracks)
        .filter(([, ts]) => ts.size === 1)
        .map(([artist, ts]) => ({ artist, track: [...ts][0] }))
        .slice(0, 10);

    // 6. Replay kings: days where same song played 3+ times
    const dayTrackMap = {};
    music.forEach(d => {
        const k = `${d.date}|||${d.trackName}|||${d.artistName}`;
        dayTrackMap[k] = (dayTrackMap[k] || 0) + 1;
    });
    const replayKings = Object.entries(dayTrackMap)
        .filter(([, c]) => c >= 3)
        .map(([k, c]) => {
            const [date, track, artist] = k.split('|||');
            return { date, track, artist, count: c };
        })
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);

    // 7. Discovery rate: new artists per month
    const artistsByMonth = {};
    music.forEach(d => {
        const month = `${d.year}-${String(d.month + 1).padStart(2, '0')}`;
        if (!artistsByMonth[month]) artistsByMonth[month] = new Set();
        getArtistNames(d).forEach(artist => artistsByMonth[month].add(artist));
    });
    const monthsSorted = Object.keys(artistsByMonth).sort();
    const seenArtists = new Set();
    const discoveryByMonth = monthsSorted.map(m => {
        let newCount = 0;
        artistsByMonth[m].forEach(a => { if (!seenArtists.has(a)) { seenArtists.add(a); newCount++; } });
        return { month: m, newArtists: newCount };
    });

    // 8. Most productive listening day(s) ever
    const dayPlays = {};
    music.forEach(d => { dayPlays[d.date] = (dayPlays[d.date] || 0) + 1; });
    const topPlayDays = Object.entries(dayPlays)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([date, plays]) => ({ date, plays }));

    // 9. Artist diversity over time
    const yearDiversity = {};
    music.forEach(d => {
        if (!yearDiversity[d.year]) yearDiversity[d.year] = new Set();
        getArtistNames(d).forEach(artist => yearDiversity[d.year].add(artist));
    });
    const diversityByYear = Object.entries(yearDiversity)
        .sort((a, b) => a[0] - b[0])
        .map(([year, artists]) => ({ year: Number(year), uniqueArtists: artists.size }));

    return {
        dominantTime: dominantTime ? dominantTime[0] : 'evening',
        timeMap,
        loyalArtists,
        hiddenGems,
        abandonedTracks,
        oneHitWonders,
        replayKings,
        discoveryByMonth,
        topPlayDays,
        diversityByYear
    };
}

// ─────────────────────────────────────────────
//  COMPARISONS
// ─────────────────────────────────────────────

export function getComparisonOptions(data, type) {
    if (!['artist', 'track', 'album', 'year'].includes(type)) throw new Error(`Unsupported comparison type: ${type}`);
    const music = data.filter(row => !row.isPodcast && row.trackName);
    if (type === 'year') return [...new Set(music.map(row => row.year))].sort((a, b) => b - a)
        .map(year => ({ key: String(year), name: String(year), label: String(year) }));
    const field = { artist: 'artistName', track: 'trackName', album: 'albumName' }[type];
    return calculateTopItems(music, field, 'plays', Infinity).map(row => ({
        key: type === 'artist' ? row.name : JSON.stringify([row.name, row.artistName]),
        name: row.name, artistName: row.artistName,
        label: type === 'artist' ? row.name : `${row.name} - ${row.artistName}`
    }));
}

export function calculateEntityComparison(data, type, keyA, keyB) {
    const entities = getComparisonOptions(data, type);
    const a = entities.find(row => row.key === keyA), b = entities.find(row => row.key === keyB);
    if (!a || !b || a.key === b.key) return null;
    const music = data.filter(row => !row.isPodcast && row.trackName);
    const matches = (row, entity) => type === 'year' ? String(row.year) === entity.key
        : type === 'artist' ? getArtistNames(row).includes(entity.name)
            : row[type === 'track' ? 'trackName' : 'albumName']?.trim() === entity.name
                && (type === 'album' ? (row.artistName || '').trim() : row.artistName || '') === entity.artistName;
    const aRows = music.filter(row => matches(row, a)).sort((x, y) => x.ts - y.ts);
    const bRows = music.filter(row => matches(row, b)).sort((x, y) => x.ts - y.ts);
    const monthKey = row => type === 'year' ? String(row.month + 1).padStart(2, '0') : `${row.year}-${String(row.month + 1).padStart(2, '0')}`;
    let labels;
    if (type === 'year') labels = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'));
    else {
        const months = [...aRows, ...bRows].map(monthKey).sort();
        const [year, month] = months[0].split('-').map(Number);
        const cursor = new Date(year, month - 1, 1);
        labels = [];
        while (formatLocalDate(cursor).slice(0, 7) <= months[months.length - 1]) {
            labels.push(formatLocalDate(cursor).slice(0, 7));
            cursor.setMonth(cursor.getMonth() + 1);
        }
    }
    const series = rows => {
        const buckets = new Map();
        rows.forEach(row => {
            const key = monthKey(row);
            if (!buckets.has(key)) buckets.set(key, { plays: 0, minutes: 0 });
            buckets.get(key).plays++;
            buckets.get(key).minutes += row.durationMin;
        });
        const result = {};
        for (const metric of ['plays', 'minutes']) {
            let total = 0;
            result[metric] = { monthly: [], cumulative: [] };
            for (const key of labels) {
                const value = buckets.get(key)?.[metric] || 0;
                total += value;
                result[metric].monthly.push(Math.round(value));
                result[metric].cumulative.push(Math.round(total));
            }
        }
        return result;
    };
    const trackKeys = rows => new Set(rows.map(row => JSON.stringify([row.trackName, row.artistName])));
    const tracksA = trackKeys(aRows), tracksB = trackKeys(bRows);
    return {
        a, b, summaryA: calculateGlobalKPIs(aRows), summaryB: calculateGlobalKPIs(bRows),
        labels: type === 'year' ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] : labels.map(key => `${key}-01`),
        seriesA: series(aRows), seriesB: series(bRows),
        sharedTracks: [...tracksA].filter(key => tracksB.has(key)).length
    };
}

export function calculateArtistComparison(data, artistA, artistB, options = {}) {
    const cleanA = String(artistA || '').trim();
    const cleanB = String(artistB || '').trim();
    if (!cleanA || !cleanB || cleanA === cleanB) return null;

    const strictWinnerMode = !!options.strictWinnerMode;
    const customWeights = options.weights || {};

    const music = (data || []).filter(d => !d.isPodcast && d.trackName);
    const aRows = music.filter(d => getArtistNames(d).includes(cleanA));
    const bRows = music.filter(d => getArtistNames(d).includes(cleanB));
    if (!aRows.length || !bRows.length) return null;

    const allDates = [...new Set(music.map(d => d.date))].sort();
    const monthLabels = [...new Set(music.map(d => `${d.year}-${String(d.month + 1).padStart(2, '0')}`))].sort();

    const summarize = (rows) => {
        const totalMinutesRaw = rows.reduce((s, d) => s + d.durationMin, 0);
        const totalMinutes = Math.round(totalMinutesRaw);
        const plays = rows.length;
        const skipped = rows.filter(r => r.skipped).length;
        const skipRate = +(((skipped / (plays || 1)) * 100).toFixed(1));

        const uniqueTracks = new Set(rows.map(r => r.trackName).filter(Boolean));
        const uniqueAlbums = new Set(rows.map(r => `${r.albumName || ''}|||${r.artistName || ''}`).filter(v => !v.startsWith('|||')));
        const activeDays = new Set(rows.map(r => r.date));

        const dayMinutes = {};
        const dayPlays = {};
        const dayTrackCounts = {};
        const hourMinutes = Array(24).fill(0);
        const weekdayMinutes = Array(7).fill(0);
        const timeOfDayMinutes = { morning: 0, afternoon: 0, evening: 0, night: 0 };
        const platformMinutes = {};
        const trackPlaysMap = {};
        const albumPlaysMap = {};

        rows.forEach(r => {
            dayMinutes[r.date] = (dayMinutes[r.date] || 0) + r.durationMin;
            dayPlays[r.date] = (dayPlays[r.date] || 0) + 1;

            const dayTrackKey = `${r.date}|||${r.trackName || ''}`;
            dayTrackCounts[dayTrackKey] = (dayTrackCounts[dayTrackKey] || 0) + 1;

            hourMinutes[r.hour] += r.durationMin;
            weekdayMinutes[r.weekday] += r.durationMin;
            if (r.timeOfDay && timeOfDayMinutes[r.timeOfDay] !== undefined) {
                timeOfDayMinutes[r.timeOfDay] += r.durationMin;
            }
            platformMinutes[r.platform || 'unknown'] = (platformMinutes[r.platform || 'unknown'] || 0) + r.durationMin;

            if (r.trackName) trackPlaysMap[r.trackName] = (trackPlaysMap[r.trackName] || 0) + 1;
            if (r.albumName) {
                const aKey = `${r.albumName}|||${r.artistName || ''}`;
                albumPlaysMap[aKey] = (albumPlaysMap[aKey] || 0) + 1;
            }
        });

        const avgMinutesPerPlay = +((totalMinutesRaw / (plays || 1)).toFixed(2));
        const avgPlaysPerActiveDay = +((plays / (activeDays.size || 1)).toFixed(2));
        const avgMinutesPerActiveDay = +((totalMinutesRaw / (activeDays.size || 1)).toFixed(2));
        const bestDay = Object.entries(dayMinutes).sort((a, b) => b[1] - a[1])[0] || null;

        const weekMinutes = {};
        rows.forEach(r => {
            const wk = getStartOfWeek(r.ts);
            weekMinutes[wk] = (weekMinutes[wk] || 0) + r.durationMin;
        });
        const bestWeek = Object.entries(weekMinutes).sort((a, b) => b[1] - a[1])[0] || null;

        const monthMinutes = {};
        rows.forEach(r => {
            const mk = `${r.year}-${String(r.month + 1).padStart(2, '0')}`;
            monthMinutes[mk] = (monthMinutes[mk] || 0) + r.durationMin;
        });
        const bestMonth = Object.entries(monthMinutes).sort((a, b) => b[1] - a[1])[0] || null;

        const streaks = calculateListeningStreaks([...activeDays].map(date => ({ date })), getLatestListeningDate(data));

        const totalHourMinutes = hourMinutes.reduce((s, v) => s + v, 0) || 1;
        const hourPct = hourMinutes.map(v => +((v / totalHourMinutes) * 100).toFixed(2));
        const totalWeekdayMinutes = weekdayMinutes.reduce((s, v) => s + v, 0) || 1;
        const weekdayPct = weekdayMinutes.map(v => +((v / totalWeekdayMinutes) * 100).toFixed(2));

        const repeatedSameDayCount = Object.values(dayTrackCounts).filter(c => c >= 2).reduce((s, c) => s + c, 0);
        const repeatedSameDayEvents = Object.values(dayTrackCounts).filter(c => c >= 2).length;

        const varietyTrackPct = +(((uniqueTracks.size / (plays || 1)) * 100).toFixed(1));
        const varietyAlbumPct = +(((uniqueAlbums.size / (plays || 1)) * 100).toFixed(1));

        const topTracks = Object.entries(trackPlaysMap)
            .map(([name, v]) => ({ name, plays: v }))
            .sort((a, b) => b.plays - a.plays)
            .slice(0, 10);

        const topAlbums = Object.entries(albumPlaysMap)
            .map(([k, v]) => {
                const [name] = k.split('|||');
                return { name, plays: v };
            })
            .sort((a, b) => b.plays - a.plays)
            .slice(0, 10);

        const sessionLike = Object.values(dayMinutes).map(v => +(v.toFixed(2))).sort((a, b) => a - b);

        return {
            totalMinutes,
            plays,
            skipped,
            skipRate,
            uniqueTracks: uniqueTracks.size,
            uniqueAlbums: uniqueAlbums.size,
            activeDays: activeDays.size,
            avgMinutesPerPlay,
            avgPlaysPerActiveDay,
            avgMinutesPerActiveDay,
            bestDay: bestDay ? { date: bestDay[0], minutes: Math.round(bestDay[1]) } : null,
            bestWeek: bestWeek ? { week: bestWeek[0], minutes: Math.round(bestWeek[1]) } : null,
            bestMonth: bestMonth ? { month: bestMonth[0], minutes: Math.round(bestMonth[1]) } : null,
            longestStreak: streaks.longest,
            currentStreak: streaks.current,
            repeatedSameDayCount,
            repeatedSameDayEvents,
            varietyTrackPct,
            varietyAlbumPct,
            hourMinutes: hourMinutes.map(v => Math.round(v)),
            hourPct,
            weekdayMinutes: weekdayMinutes.map(v => Math.round(v)),
            weekdayPct,
            timeOfDayMinutes: Object.fromEntries(
                Object.entries(timeOfDayMinutes).map(([k, v]) => [k, Math.round(v)])
            ),
            platformMinutes: Object.fromEntries(
                Object.entries(platformMinutes)
                    .sort((a, b) => b[1] - a[1])
                    .map(([k, v]) => [k, Math.round(v)])
            ),
            topTracks,
            topAlbums,
            dailyMinutesSorted: sessionLike,
            dayMinutesRaw: dayMinutes,
            dayPlaysRaw: dayPlays
        };
    };

    const A = summarize(aRows);
    const B = summarize(bRows);

    // Monthly trends
    const buildMonthlyMinutes = (rows) => {
        const map = {};
        rows.forEach(r => {
            const k = `${r.year}-${String(r.month + 1).padStart(2, '0')}`;
            map[k] = (map[k] || 0) + r.durationMin;
        });
        return monthLabels.map(m => Math.round(map[m] || 0));
    };

    const monthlyA = buildMonthlyMinutes(aRows);
    const monthlyB = buildMonthlyMinutes(bRows);

    // Trim monthly series so charts start at first non-zero point.
    let monthStart = 0;
    while (monthStart < monthLabels.length && (monthlyA[monthStart] || 0) === 0 && (monthlyB[monthStart] || 0) === 0) {
        monthStart += 1;
    }
    const trimmedMonthLabels = monthLabels.slice(monthStart);
    const trimmedMonthlyA = monthlyA.slice(monthStart);
    const trimmedMonthlyB = monthlyB.slice(monthStart);

    // Cumulative race by date
    const dayMinutesA = A.dayMinutesRaw;
    const dayMinutesB = B.dayMinutesRaw;
    const dayPlaysA = A.dayPlaysRaw;
    const dayPlaysB = B.dayPlaysRaw;

    let accumA = 0;
    let accumB = 0;
    const raceLabels = [];
    const raceA = [];
    const raceB = [];
    const racePlaysA = [];
    const racePlaysB = [];
    let accumPlaysA = 0;
    let accumPlaysB = 0;

    allDates.forEach((date, idx) => {
        accumA += dayMinutesA[date] || 0;
        accumB += dayMinutesB[date] || 0;
        accumPlaysA += dayPlaysA[date] || 0;
        accumPlaysB += dayPlaysB[date] || 0;

        // Keep series readable for long histories.
        const keepStep = allDates.length > 260 ? Math.ceil(allDates.length / 260) : 1;
        const isLast = idx === allDates.length - 1;
        if (idx % keepStep === 0 || isLast) {
            raceLabels.push(date);
            raceA.push(Math.round(accumA));
            raceB.push(Math.round(accumB));
            racePlaysA.push(Math.round(accumPlaysA));
            racePlaysB.push(Math.round(accumPlaysB));
        }
    });

    // Trim cumulative race so it starts when at least one side is non-zero.
    let raceStart = 0;
    while (raceStart < raceLabels.length && (raceA[raceStart] || 0) === 0 && (raceB[raceStart] || 0) === 0) {
        raceStart += 1;
    }
    const trimmedRaceLabels = raceLabels.slice(raceStart);
    const trimmedRaceA = raceA.slice(raceStart);
    const trimmedRaceB = raceB.slice(raceStart);
    const trimmedRacePlaysA = racePlaysA.slice(raceStart);
    const trimmedRacePlaysB = racePlaysB.slice(raceStart);

    // Week-based duel points and wins
    const byWeekA = {};
    const byWeekB = {};
    aRows.forEach(r => {
        const wk = getStartOfWeek(r.ts);
        byWeekA[wk] = (byWeekA[wk] || 0) + r.durationMin;
    });
    bRows.forEach(r => {
        const wk = getStartOfWeek(r.ts);
        byWeekB[wk] = (byWeekB[wk] || 0) + r.durationMin;
    });

    const weeks = [...new Set([...Object.keys(byWeekA), ...Object.keys(byWeekB)])].sort();
    let duelPointsA = 0;
    let duelPointsB = 0;
    let winsA = 0;
    let winsB = 0;
    let ties = 0;
    const weeklyDuel = weeks.map(w => {
        const aMin = byWeekA[w] || 0;
        const bMin = byWeekB[w] || 0;
        let winner = 'tie';
        if (aMin > bMin) {
            winner = 'A';
            winsA += 1;
            duelPointsA += 3;
        } else if (bMin > aMin) {
            winner = 'B';
            winsB += 1;
            duelPointsB += 3;
        } else {
            ties += 1;
            duelPointsA += 1;
            duelPointsB += 1;
        }
        return {
            week: w,
            aMinutes: Math.round(aMin),
            bMinutes: Math.round(bMin),
            winner
        };
    });

    const pointsRace = { labels: [], a: [], b: [] };
    let cumPtsA = 0;
    let cumPtsB = 0;
    weeklyDuel.forEach((w, idx) => {
        cumPtsA += w.winner === 'A' ? 3 : w.winner === 'tie' ? 1 : 0;
        cumPtsB += w.winner === 'B' ? 3 : w.winner === 'tie' ? 1 : 0;
        pointsRace.labels.push(w.week);
        pointsRace.a.push(cumPtsA);
        pointsRace.b.push(cumPtsB);
    });

    // Device comparison matrix
    const allPlatforms = [...new Set([...Object.keys(A.platformMinutes), ...Object.keys(B.platformMinutes)])]
        .sort((x, y) => ((B.platformMinutes[y] || 0) + (A.platformMinutes[y] || 0)) - ((B.platformMinutes[x] || 0) + (A.platformMinutes[x] || 0)));

    const platformRows = allPlatforms.slice(0, 2).map(p => ({
        platform: p,
        aMinutes: A.platformMinutes[p] || 0,
        bMinutes: B.platformMinutes[p] || 0
    }));

    // Shared vs exclusive catalogue
    const aTrackSet = new Set(aRows.map(r => r.trackName).filter(Boolean));
    const bTrackSet = new Set(bRows.map(r => r.trackName).filter(Boolean));
    const aAlbumSet = new Set(aRows.map(r => r.albumName).filter(Boolean));
    const bAlbumSet = new Set(bRows.map(r => r.albumName).filter(Boolean));

    let sharedTracks = 0;
    aTrackSet.forEach(t => { if (bTrackSet.has(t)) sharedTracks += 1; });
    let sharedAlbums = 0;
    aAlbumSet.forEach(a => { if (bAlbumSet.has(a)) sharedAlbums += 1; });

    const trackUnion = aTrackSet.size + bTrackSet.size - sharedTracks;
    const albumUnion = aAlbumSet.size + bAlbumSet.size - sharedAlbums;

    const sessionDistribution = {
        A: quantilesFromSorted(A.dailyMinutesSorted),
        B: quantilesFromSorted(B.dailyMinutesSorted)
    };

    const defaultWeights = {
        totalMinutes: 3,
        plays: 2,
        uniqueTracks: 1.5,
        uniqueAlbums: 0.6,
        activeDays: 1.5,
        duelPoints: 3,
        weeklyWins: 2,
        longestStreak: 2,
        currentStreak: 1.5,
        bestDayMinutes: 1,
        bestWeekMinutes: 1,
        bestMonthMinutes: 1,
        avgPlaysPerActiveDay: 1,
        avgMinPerActiveDay: 1.5,
        skipRate: 5,
        varietyTrackPct: 2,
        varietyAlbumPct: 1,
        repeatSameDay: strictWinnerMode ? 2 : 1,
        repeatSameDayEvents: strictWinnerMode ? 2 : 1,
    };

    const scorecard = [
        { key: 'totalMinutes', label: 'Total minutes', a: A.totalMinutes, b: B.totalMinutes, higherWins: true },
        { key: 'plays', label: 'Total plays', a: A.plays, b: B.plays, higherWins: true },
        { key: 'uniqueTracks', label: 'Unique tracks', a: A.uniqueTracks, b: B.uniqueTracks, higherWins: true },
        { key: 'uniqueAlbums', label: 'Unique albums', a: A.uniqueAlbums, b: B.uniqueAlbums, higherWins: true },
        { key: 'activeDays', label: 'Active days', a: A.activeDays, b: B.activeDays, higherWins: true },
        { key: 'duelPoints', label: 'Head-to-head points', a: duelPointsA, b: duelPointsB, higherWins: true },
        { key: 'weeklyWins', label: 'Weekly wins', a: winsA, b: winsB, higherWins: true },
        { key: 'longestStreak', label: 'Longest streak (days)', a: A.longestStreak, b: B.longestStreak, higherWins: true },
        { key: 'currentStreak', label: 'Current streak (days)', a: A.currentStreak, b: B.currentStreak, higherWins: true },
        { key: 'bestDayMinutes', label: 'Best day minutes', a: A.bestDay?.minutes || 0, b: B.bestDay?.minutes || 0, higherWins: true },
        { key: 'bestWeekMinutes', label: 'Best week minutes', a: A.bestWeek?.minutes || 0, b: B.bestWeek?.minutes || 0, higherWins: true },
        { key: 'bestMonthMinutes', label: 'Best month minutes', a: A.bestMonth?.minutes || 0, b: B.bestMonth?.minutes || 0, higherWins: true },
        { key: 'avgPlaysPerActiveDay', label: 'Avg plays / active day', a: A.avgPlaysPerActiveDay, b: B.avgPlaysPerActiveDay, higherWins: true },
        { key: 'avgMinPerActiveDay', label: 'Avg min / active day', a: A.avgMinutesPerActiveDay, b: B.avgMinutesPerActiveDay, higherWins: true },
        { key: 'skipRate', label: 'Skip rate (lower better)', a: A.skipRate, b: B.skipRate, higherWins: false },
        { key: 'varietyTrackPct', label: 'Track variety %', a: A.varietyTrackPct, b: B.varietyTrackPct, higherWins: true },
        { key: 'varietyAlbumPct', label: 'Album variety %', a: A.varietyAlbumPct, b: B.varietyAlbumPct, higherWins: true },
        {
            key: 'repeatSameDay',
            label: strictWinnerMode ? 'Same-day repetition count (lower better)' : 'Same-day repetition count',
            a: A.repeatedSameDayCount,
            b: B.repeatedSameDayCount,
            higherWins: !strictWinnerMode
        },
        {
            key: 'repeatSameDayEvents',
            label: strictWinnerMode ? 'Repeated-track day events (lower better)' : 'Repeated-track day events',
            a: A.repeatedSameDayEvents,
            b: B.repeatedSameDayEvents,
            higherWins: !strictWinnerMode
        }
    ].map(row => ({
        ...row,
        weight: Math.max(0, Number(customWeights[row.key] ?? defaultWeights[row.key] ?? 1))
    }));

    let scoreA = 0;
    let scoreB = 0;
    let draws = 0;
    let weightedA = 0;
    let weightedB = 0;
    let weightedDraw = 0;

    scorecard.forEach(row => {
        if (row.a === row.b) {
            draws += 1;
            row.winner = 'draw';
            weightedDraw += row.weight;
            weightedA += row.weight / 2;
            weightedB += row.weight / 2;
            return;
        }
        if (row.higherWins) {
            if (row.a > row.b) {
                scoreA += 1;
                row.winner = 'A';
                weightedA += row.weight;
            } else {
                scoreB += 1;
                row.winner = 'B';
                weightedB += row.weight;
            }
        } else {
            if (row.a < row.b) {
                scoreA += 1;
                row.winner = 'A';
                weightedA += row.weight;
            } else {
                scoreB += 1;
                row.winner = 'B';
                weightedB += row.weight;
            }
        }
    });

    const weightedWinner = weightedA === weightedB ? 'tie' : (weightedA > weightedB ? 'A' : 'B');

    return {
        artistA: cleanA,
        artistB: cleanB,
        summaryA: A,
        summaryB: B,
        monthlyLabels: trimmedMonthLabels,
        monthlyA: trimmedMonthlyA,
        monthlyB: trimmedMonthlyB,
        raceLabels: trimmedRaceLabels,
        raceA: trimmedRaceA,
        raceB: trimmedRaceB,
        raceSeries: {
            minutes: {
                labels: trimmedRaceLabels,
                a: trimmedRaceA,
                b: trimmedRaceB,
                yTitle: 'Cumulative Minutes'
            },
            plays: {
                labels: trimmedRaceLabels,
                a: trimmedRacePlaysA,
                b: trimmedRacePlaysB,
                yTitle: 'Cumulative Plays'
            },
            points: {
                labels: pointsRace.labels,
                a: pointsRace.a,
                b: pointsRace.b,
                yTitle: 'Cumulative Duel Points'
            }
        },
        duel: {
            pointsA: duelPointsA,
            pointsB: duelPointsB,
            winsA,
            winsB,
            ties,
            weekly: weeklyDuel
        },
        platformRows,
        overlap: {
            sharedTracks,
            sharedAlbums,
            onlyATracks: Math.max(0, aTrackSet.size - sharedTracks),
            onlyBTracks: Math.max(0, bTrackSet.size - sharedTracks),
            onlyAAlbums: Math.max(0, aAlbumSet.size - sharedAlbums),
            onlyBAlbums: Math.max(0, bAlbumSet.size - sharedAlbums),
            trackJaccardPct: +(((sharedTracks / (trackUnion || 1)) * 100).toFixed(1)),
            albumJaccardPct: +(((sharedAlbums / (albumUnion || 1)) * 100).toFixed(1))
        },
        sessionDistribution,
        scorecard,
        strictWinnerMode,
        winner: scoreA === scoreB ? 'tie' : (scoreA > scoreB ? 'A' : 'B'),
        weightedWinner,
        winsByMetrics: {
            A: scoreA,
            B: scoreB,
            draws,
            weightedA: +weightedA.toFixed(2),
            weightedB: +weightedB.toFixed(2),
            weightedDraw: +weightedDraw.toFixed(2)
        }
    };
}

function quantilesFromSorted(sortedVals) {
    if (!sortedVals || !sortedVals.length) return { q10: 0, q25: 0, q50: 0, q75: 0, q90: 0 };

    const q = (p) => {
        const idx = (sortedVals.length - 1) * p;
        const lo = Math.floor(idx);
        const hi = Math.ceil(idx);
        if (lo === hi) return +sortedVals[lo].toFixed(1);
        const t = idx - lo;
        return +(sortedVals[lo] + (sortedVals[hi] - sortedVals[lo]) * t).toFixed(1);
    };

    return {
        q10: q(0.1),
        q25: q(0.25),
        q50: q(0.5),
        q75: q(0.75),
        q90: q(0.9)
    };
}

// ─────────────────────────────────────────────
//  F1 CHAMPIONSHIP
// ─────────────────────────────────────────────

const F1_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

export function calculateF1Championship(data, mode = 'artists', selectedYear = null, topN = 15) {
    const music = data.filter(d => !d.isPodcast && d.trackName);
    if (!music.length) return null;

    const getKeys = (d) => {
        if (mode === 'artists') {
            return getArtistNames(d);
        }
        if (mode === 'tracks') {
            const t = d.trackName ? String(d.trackName).trim() : '';
            const a = d.artistName ? String(d.artistName).trim() : '';
            return t ? [`${t}|||${a}`] : [];
        }
        const al = d.albumName ? String(d.albumName).trim() : '';
        const a = d.artistName ? String(d.artistName).trim() : '';
        return al ? [`${al}|||${a}`] : [];
    };

    const getLabel = (key) => {
        if (mode === 'artists') return { name: key, subtitle: '' };
        const [name, artist] = key.split('|||');
        return { name, subtitle: artist || '' };
    };

    const weekMap = {};
    music.forEach(d => {
        const wk = getStartOfWeek(d.ts);
        const keys = getKeys(d);
        if (!keys.length) return;
        if (!weekMap[wk]) weekMap[wk] = {};
        keys.forEach(key => {
            if (!weekMap[wk][key]) weekMap[wk][key] = { totalMinutes: 0, plays: 0, bestSessionMinutes: 0 };
            weekMap[wk][key].totalMinutes += d.durationMin;
            weekMap[wk][key].plays += 1;
            weekMap[wk][key].bestSessionMinutes = Math.max(weekMap[wk][key].bestSessionMinutes, d.durationMin);
        });
    });

    const years = [...new Set(music.map(d => d.year))].sort((a, b) => a - b);
    const activeYear = selectedYear && years.includes(selectedYear) ? selectedYear : years[years.length - 1];

    const yearStandingMap = {};
    const weeklyByYear = {};

    Object.entries(weekMap).sort((a, b) => a[0].localeCompare(b[0])).forEach(([weekStart, values]) => {
        const year = Number(weekStart.split('-')[0]);
        if (!yearStandingMap[year]) yearStandingMap[year] = {};
        if (!weeklyByYear[year]) weeklyByYear[year] = [];

        const ranking = Object.entries(values)
            .map(([key, agg]) => ({
                key,
                minutes: agg.totalMinutes,
                plays: agg.plays || 0,
                bestSessionMinutes: agg.bestSessionMinutes
            }));

        const maxMinutes = Math.max(...ranking.map(r => r.minutes), 1);
        const maxPlays = Math.max(...ranking.map(r => r.plays), 1);
        const wMin = _cfg.f1MinutesWeight / 100;
        const wPlay = 1 - wMin;

        ranking.forEach(r => {
            r.weekScore = ((r.minutes / maxMinutes) * wMin) + ((r.plays / maxPlays) * wPlay);
        });

        ranking.sort((a, b) => {
            if (b.weekScore !== a.weekScore) return b.weekScore - a.weekScore;
            if (b.minutes !== a.minutes) return b.minutes - a.minutes;
            if (b.plays !== a.plays) return b.plays - a.plays;
            return a.key.localeCompare(b.key);
        });

        // Fastest lap: biggest single listening session in the week (not total weekly winner).
        const fastestCandidate = ranking.reduce((best, row) => {
            if (!best || row.bestSessionMinutes > best.bestSessionMinutes) return row;
            return best;
        }, null);
        const topWeekKeys = new Set(ranking.slice(0, 10).map(r => r.key));
        const fastestLapKey = fastestCandidate && topWeekKeys.has(fastestCandidate.key) ? fastestCandidate.key : null;
        const fastestLapMinutes = fastestCandidate ? fastestCandidate.bestSessionMinutes : 0;

        const topWeek = ranking.slice(0, 10).map((r, idx) => {
            const pts = F1_POINTS[idx] || 0;
            let bonusPoints = 0;

            // Fastest lap bonus: +1 point
            if (r.key === fastestLapKey) {
                bonusPoints = 1;
            }

            const totalPoints = pts + bonusPoints;

            if (!yearStandingMap[year][r.key]) {
                yearStandingMap[year][r.key] = { points: 0, weeksWon: 0, podiums: 0, minutes: 0, plays: 0, fastestLaps: 0 };
            }
            yearStandingMap[year][r.key].points += totalPoints;
            yearStandingMap[year][r.key].minutes += r.minutes;
            yearStandingMap[year][r.key].plays += r.plays;
            if (idx === 0) yearStandingMap[year][r.key].weeksWon += 1;
            if (bonusPoints > 0) yearStandingMap[year][r.key].fastestLaps += 1;
            if (idx < 3) yearStandingMap[year][r.key].podiums += 1;

            return {
                rank: idx + 1,
                key: r.key,
                points: totalPoints,
                basePoints: pts,
                bonusPoints: bonusPoints,
                minutes: Math.round(r.minutes),
                plays: r.plays,
                weightedScore: +r.weekScore.toFixed(4),
                fastestLap: r.key === fastestLapKey,
                ...getLabel(r.key)
            };
        });

        weeklyByYear[year].push({ weekStart, topWeek, fastestLapKey, fastestLapMinutes });
    });

    const yearStreaks = {};
    Object.entries(weeklyByYear).forEach(([y, weeks]) => {
        const yearKeys = Object.keys(yearStandingMap[y] || {});
        const streakMap = {};
        yearKeys.forEach(key => {
            streakMap[key] = {
                currentTop10: 0,
                bestTop10: 0,
                currentPodium: 0,
                bestPodium: 0
            };
        });

        weeks.forEach(week => {
            const top10Keys = new Set(week.topWeek.map(r => r.key));
            const podiumKeys = new Set(week.topWeek.slice(0, 3).map(r => r.key));

            yearKeys.forEach(key => {
                const s = streakMap[key];
                if (top10Keys.has(key)) {
                    s.currentTop10 += 1;
                } else {
                    s.currentTop10 = 0;
                }
                s.bestTop10 = Math.max(s.bestTop10, s.currentTop10);

                if (podiumKeys.has(key)) {
                    s.currentPodium += 1;
                } else {
                    s.currentPodium = 0;
                }
                s.bestPodium = Math.max(s.bestPodium, s.currentPodium);
            });
        });

        yearStreaks[y] = streakMap;
    });

    const standingsByYear = {};
    Object.entries(yearStandingMap).forEach(([y, map]) => {
        standingsByYear[y] = Object.entries(map)
            .map(([key, val]) => ({
                key,
                ...getLabel(key),
                points: val.points,
                weeksWon: val.weeksWon,
                podiums: val.podiums,
                fastestLaps: val.fastestLaps || 0,
                // Kept name for UI compatibility: now means best consecutive Top 10 weeks.
                bestWinStreak: yearStreaks[y]?.[key]?.bestTop10 || 0,
                bestPodiumStreak: yearStreaks[y]?.[key]?.bestPodium || 0,
                minutes: Math.round(val.minutes),
                plays: val.plays || 0
            }))
            .sort((a, b) => b.points - a.points);
    });

    const selectedStandings = (standingsByYear[activeYear] || []).slice(0, topN);
    const selectedWeekly = weeklyByYear[activeYear] || [];

    // Evolution for top contenders of selected year
    const contenders = selectedStandings.slice(0, 8).map(s => s.key);

    // Month-by-month cumulative points
    const monthPoints = {};
    contenders.forEach(c => { monthPoints[c] = Array(12).fill(0); });

    selectedWeekly.forEach(w => {
        const month = Number(w.weekStart.split('-')[1]) - 1;
        if (isNaN(month) || month < 0 || month > 11) return;
        w.topWeek.forEach(row => {
            if (monthPoints[row.key]) monthPoints[row.key][month] += row.points;
        });
    });

    const evolutionSeries = contenders.map(key => {
        let cum = 0;
        const data = monthPoints[key].map(v => { cum += v; return cum; });
        const label = getLabel(key);
        return { key, name: label.name, subtitle: label.subtitle, data };
    });

    // Week-by-week cumulative points
    const weekLabels = selectedWeekly.map((_, idx) => `W${idx + 1}`);
    const evolutionWeekSeries = contenders.map(key => {
        let cum = 0;
        const data = selectedWeekly.map(w => {
            const row = w.topWeek.find(r => r.key === key);
            cum += row ? row.points : 0;
            return cum;
        });
        const label = getLabel(key);
        return { key, name: label.name, subtitle: label.subtitle, data };
    });

    const winners = Object.entries(standingsByYear)
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([y, standings]) => ({
            year: Number(y),
            winner: standings[0] || null
        }))
        .filter(w => w.winner);

    const yearlyTop3 = Object.entries(standingsByYear)
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([y, standings]) => ({
            year: Number(y),
            top3: standings.slice(0, 3)
        }))
        .filter(row => row.top3.length > 0);

    const yearlyTop5 = Object.entries(standingsByYear)
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([y, standings]) => ({
            year: Number(y),
            top5: standings.slice(0, 5)
        }))
        .filter(row => row.top5.length > 0);

    // Calculate all-time records: count medals and Top 5 season finishes for each contender.
    const allTimeRecords = {};
    Object.entries(standingsByYear).forEach(([y, standings]) => {
        standings.forEach((record, idx) => {
            const key = record.key;
            if (!allTimeRecords[key]) {
                allTimeRecords[key] = {
                    key,
                    ...getLabel(key),
                    golds: 0,      // 1st place finishes
                    silvers: 0,    // 2nd place finishes
                    bronzes: 0,    // 3rd place finishes
                    top5Finishes: 0,
                    totalWins: 0,
                    totalPodiums: 0,
                    totalFastestLaps: 0,
                    bestWinStreak: 0,
                    bestPodiumStreak: 0,
                    totalPoints: 0,
                    yearsActive: new Set()
                };
            }
            allTimeRecords[key].yearsActive.add(Number(y));
            allTimeRecords[key].totalWins += record.weeksWon;
            allTimeRecords[key].totalPodiums += record.podiums;
            allTimeRecords[key].totalFastestLaps += record.fastestLaps;
            allTimeRecords[key].bestWinStreak = Math.max(allTimeRecords[key].bestWinStreak, record.bestWinStreak || 0);
            allTimeRecords[key].bestPodiumStreak = Math.max(allTimeRecords[key].bestPodiumStreak, record.bestPodiumStreak || 0);
            allTimeRecords[key].totalPoints += record.points;

            if (idx < 5) allTimeRecords[key].top5Finishes++;
            if (idx === 0) allTimeRecords[key].golds++;
            else if (idx === 1) allTimeRecords[key].silvers++;
            else if (idx === 2) allTimeRecords[key].bronzes++;
        });
    });

    const allTimeList = Object.values(allTimeRecords)
        .filter(r => r.top5Finishes > 0)
        .sort((a, b) => b.totalPoints - a.totalPoints);

    const top10Appearances = new Map();
    const oneWeekWinners = new Map();
    Object.values(weeklyByYear).flat().forEach(week => {
        week.topWeek.forEach(row => top10Appearances.set(row.key, (top10Appearances.get(row.key) || 0) + 1));
        const winner = week.topWeek[0];
        if (winner) {
            oneWeekWinners.set(winner.key, { ...winner, weekStart: week.weekStart });
        }
    });

    return {
        mode,
        years,
        selectedYear: activeYear,
        standings: selectedStandings,
        weekly: selectedWeekly,
        evolution: {
            month: {
                labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
                series: evolutionSeries
            },
            week: {
                labels: weekLabels,
                series: evolutionWeekSeries
            }
        },
        winners,
        yearlyTop3,
        yearlyTop5,
        allTimeList,
        oneWeekWinners: [...oneWeekWinners.values()].filter(row => top10Appearances.get(row.key) === 1).reverse()
    };
}

// ─────────────────────────────────────────────
//  DETAIL PAGE STATS
// ─────────────────────────────────────────────

export function calculateDayDetail(dateKey, fullData) {
    const entries = fullData.filter(entry => entry.date === dateKey).sort((first, second) => first.ts - second.ts);
    if (!entries.length) return null;

    const music = entries.filter(entry => !entry.isPodcast && entry.trackName);
    const totalMinutes = entries.reduce((sum, entry) => sum + entry.durationMin, 0);
    const byHour = Array(24).fill(0);
    entries.forEach(entry => { byHour[entry.ts.getHours()]++; });
    const time = date => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

    return {
        type: 'day',
        name: formatDate(dateKey),
        subtitle: entries[0].ts.toLocaleDateString('en-GB', { weekday: 'long' }),
        totalPlays: entries.length,
        totalMinutes: Math.round(totalMinutes),
        skipRate: ((entries.filter(entry => entry.skipped).length / entries.length) * 100).toFixed(1),
        uniqueTracks: new Set(music.map(entry => JSON.stringify([entry.trackName, entry.artistName]))).size,
        uniqueArtists: new Set(music.flatMap(getArtistNames)).size,
        firstPlay: time(entries[0].ts),
        lastPlay: time(entries[entries.length - 1].ts),
        podcastPlays: entries.filter(entry => entry.isPodcast).length,
        byHour,
        topTracks: calculateTopItems(music, 'trackName', 'plays', 10),
        topArtists: calculateTopItems(music, 'artistName', 'plays', 10),
        topAlbums: calculateTopItems(music, 'albumName', 'plays', 10),
        history: entries.map(entry => ({
            name: entry.isPodcast ? (entry.episodeName || 'Podcast') : (entry.trackName || 'Unknown'),
            artistName: entry.isPodcast ? (entry.episodeShowName || '') : (entry.artistName || ''),
            detailName: entry.isPodcast ? entry.episodeShowName : entry.trackName,
            type: entry.isPodcast ? 'podcast' : 'track',
            time: time(entry.ts),
            minutes: Math.round(entry.durationMin * 10) / 10,
            skipped: entry.skipped
        }))
    };
}

export function calculateDetailEvolution(name, type, extra, fullData, granularity = 'month') {
    const keys = { track: 'trackName', artist: 'artistName', album: 'albumName' };
    if (!Object.hasOwn(keys, type)) throw new Error(`Unsupported detail type: ${type}`);
    if (!['year', 'month', 'week'].includes(granularity)) throw new Error(`Unsupported detail period: ${granularity}`);

    const matches = row => row.name === name.trim()
        && (type === 'artist' || row.artistName === (extra || '').trim());
    const summarize = rows => {
        const row = rows.find(matches);
        const result = { plays: 0, minutes: 0, points: 0, skipRate: '0.0', ranks: {}, shares: {} };
        for (const metric of ['plays', 'minutes', 'points']) {
            result[metric] = row?.[metric] || 0;
            result.ranks[metric] = row ? 1 + rows.filter(other => other[metric] > row[metric]).length : null;
            const total = rows.reduce((sum, other) => sum + other[metric], 0);
            result.shares[metric] = total ? result[metric] / total * 100 : 0;
        }
        result.skipRate = row?.skipRate || '0.0';
        return result;
    };
    const periodKey = ts => {
        if (granularity === 'week') return getStartOfWeek(ts);
        const date = formatLocalDate(new Date(ts));
        return date.slice(0, granularity === 'year' ? 4 : 7);
    };
    const music = fullData.filter(entry => !entry.isPodcast && entry.trackName);
    const buckets = new Map();
    for (const entry of music) {
        const key = periodKey(entry.ts);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(entry);
    }
    const overall = summarize(calculateTopItems(music, keys[type], 'plays', Infinity));
    const entityEntries = music.filter(entry => type === 'artist'
        ? getArtistNames(entry).includes(name.trim())
        : (entry[keys[type]] || '').trim() === name.trim() && (entry.artistName || '').trim() === (extra || '').trim());
    overall.activeDays = new Set(entityEntries.map(entry => formatLocalDate(new Date(entry.ts)))).size;
    const periods = [];
    const sortedKeys = [...buckets.keys()].sort();
    const year = getLatestListeningDate(fullData)?.slice(0, 4) || null;
    if (!sortedKeys.length) return { overall, periods, latestYear: { year, ranks: { ...overall.ranks } } };

    const first = sortedKeys[0].split('-').map(Number);
    const cursor = new Date(first[0], (first[1] || 1) - 1, first[2] || 1);
    const lastKey = sortedKeys[sortedKeys.length - 1];
    while (periodKey(cursor) <= lastKey) {
        const period = periodKey(cursor);
        const rows = calculateTopItems(buckets.get(period) || [], keys[type], 'plays', Infinity);
        periods.push({ period, ...summarize(rows) });
        if (granularity === 'year') cursor.setFullYear(cursor.getFullYear() + 1);
        else if (granularity === 'month') cursor.setMonth(cursor.getMonth() + 1);
        else cursor.setDate(cursor.getDate() + 7);
    }
    const annual = granularity === 'year' ? periods.find(row => row.period === year)
        : summarize(calculateTopItems(music.filter(entry => String(entry.year) === year), keys[type], 'plays', Infinity));
    return { overall, periods, latestYear: { year, ranks: annual?.ranks || { plays: null, minutes: null, points: null } } };
}

export function calculateTrackDetail(trackName, artistName, fullData) {
    const d = fullData.filter(e => e.trackName === trackName && e.artistName === artistName);
    if (!d.length) return null;

    const totalPlays = d.length;
    const totalMinutes = d.reduce((s, e) => s + e.durationMin, 0);
    const skipped = d.filter(e => e.skipped).length;
    const skipRate = ((skipped / totalPlays) * 100).toFixed(1);

    const sorted = [...d].sort((a, b) => a.ts - b.ts);
    const firstPlay = sorted[0].ts;
    const lastPlay = sorted[sorted.length - 1].ts;

    // Year breakdown
    const byYear = {};
    d.forEach(e => { byYear[e.year] = (byYear[e.year] || 0) + 1; });
    const yearBreakdown = Object.entries(byYear).sort((a, b) => a[0] - b[0]).map(([year, plays]) => ({ year: Number(year), plays }));

    // Hour distribution
    const byHour = Array(24).fill(0);
    d.forEach(e => { byHour[e.hour]++; });

    // Day of week
    const byWeekday = Array(7).fill(0);
    d.forEach(e => { byWeekday[e.weekday]++; });

    // Monthly timeline (aggregated)
    const byMonth = {};
    d.forEach(e => { const k = `${e.year}-${String(e.month + 1).padStart(2, '0')}`; byMonth[k] = (byMonth[k] || 0) + 1; });
    const monthlyTimeline = Object.entries(byMonth).sort((a, b) => a[0].localeCompare(b[0])).map(([m, plays]) => ({ month: m, plays }));

    // Streak
    const maxStreak = countLongestStreak([...new Set(d.map(e => e.date))].sort());

    // Recent plays
    const recent = sorted.slice(-20).reverse().map(e => ({
        date: formatDateTime(e.ts),
        minutes: Math.round(e.durationMin * 10) / 10,
        skipped: e.skipped
    }));

    return {
        type: 'track',
        name: trackName,
        subtitle: artistName,
        totalPlays,
        totalMinutes: Math.round(totalMinutes),
        skipRate,
        firstPlay: formatDate(firstPlay),
        lastPlay: formatDate(lastPlay),
        avgMinPerPlay: Math.round((totalMinutes / totalPlays) * 10) / 10,
        maxStreakDays: maxStreak,
        yearBreakdown,
        byHour,
        byWeekday,
        monthlyTimeline,
        recent
    };
}

export function calculateArtistDetail(artistName, fullData) {
    const d = fullData.filter(e => getArtistNames(e).includes(artistName) && !e.isPodcast);
    if (!d.length) return null;

    const totalPlays = d.length;
    const totalMinutes = d.reduce((s, e) => s + e.durationMin, 0);
    const skipped = d.filter(e => e.skipped).length;
    const skipRate = ((skipped / totalPlays) * 100).toFixed(1);

    const uniqueTracks = new Set(d.map(e => e.trackName).filter(Boolean)).size;
    const uniqueAlbums = new Set(d.map(e => e.albumName).filter(Boolean)).size;

    const sorted = [...d].sort((a, b) => a.ts - b.ts);
    const firstPlay = sorted[0].ts;
    const lastPlay = sorted[sorted.length - 1].ts;

    // Top tracks for this artist
    const trackMap = {};
    d.forEach(e => {
        if (!e.trackName) return;
        if (!trackMap[e.trackName]) trackMap[e.trackName] = { plays: 0, minutes: 0 };
        trackMap[e.trackName].plays++;
        trackMap[e.trackName].minutes += e.durationMin;
    });
    const topTracks = Object.entries(trackMap)
        .map(([name, v]) => ({ name, plays: v.plays, minutes: Math.round(v.minutes) }))
        .sort((a, b) => b.plays - a.plays).slice(0, 15);

    // Top albums
    const albumMap = {};
    d.forEach(e => {
        if (!e.albumName) return;
        if (!albumMap[e.albumName]) albumMap[e.albumName] = { plays: 0, minutes: 0 };
        albumMap[e.albumName].plays++;
        albumMap[e.albumName].minutes += e.durationMin;
    });
    const topAlbums = Object.entries(albumMap)
        .map(([name, v]) => ({ name, plays: v.plays, minutes: Math.round(v.minutes) }))
        .sort((a, b) => b.plays - a.plays).slice(0, 10);

    // Year breakdown
    const byYear = {};
    d.forEach(e => { byYear[e.year] = (byYear[e.year] || 0) + e.durationMin; });
    const yearBreakdown = Object.entries(byYear)
        .sort((a, b) => a[0] - b[0])
        .map(([year, minutes]) => ({ year: Number(year), minutes: Math.round(minutes) }));

    // Hour distribution
    const byHour = Array(24).fill(0);
    d.forEach(e => { byHour[e.hour]++; });

    // Weekday distribution
    const byWeekday = Array(7).fill(0);
    d.forEach(e => { byWeekday[e.weekday]++; });

    // Monthly timeline
    const byMonth = {};
    d.forEach(e => { const k = `${e.year}-${String(e.month + 1).padStart(2, '0')}`; byMonth[k] = (byMonth[k] || 0) + e.durationMin; });
    const monthlyTimeline = Object.entries(byMonth).sort((a, b) => a[0].localeCompare(b[0])).map(([m, mins]) => ({ month: m, minutes: Math.round(mins) }));

    // Streak
    const maxStreak = countLongestStreak([...new Set(d.map(e => e.date))].sort());

    return {
        type: 'artist',
        name: artistName,
        subtitle: `${uniqueTracks} tracks · ${uniqueAlbums} albums`,
        totalPlays,
        totalMinutes: Math.round(totalMinutes),
        skipRate,
        firstPlay: formatDate(firstPlay),
        lastPlay: formatDate(lastPlay),
        uniqueTracks,
        uniqueAlbums,
        maxStreakDays: maxStreak,
        yearBreakdown,
        byHour,
        byWeekday,
        monthlyTimeline,
        topTracks,
        topAlbums
    };
}

export function calculateAlbumDetail(albumName, artistName, fullData) {
    const d = fullData.filter(e => e.albumName === albumName && e.artistName === artistName && !e.isPodcast);
    if (!d.length) return null;

    const totalPlays = d.length;
    const totalMinutes = d.reduce((s, e) => s + e.durationMin, 0);
    const skipped = d.filter(e => e.skipped).length;
    const skipRate = ((skipped / totalPlays) * 100).toFixed(1);
    const uniqueTracks = new Set(d.map(e => e.trackName).filter(Boolean)).size;

    const sorted = [...d].sort((a, b) => a.ts - b.ts);
    const firstPlay = sorted[0].ts;
    const lastPlay = sorted[sorted.length - 1].ts;

    // Per-track breakdown
    const trackMap = {};
    d.forEach(e => {
        if (!e.trackName) return;
        if (!trackMap[e.trackName]) trackMap[e.trackName] = { plays: 0, minutes: 0, skipped: 0 };
        trackMap[e.trackName].plays++;
        trackMap[e.trackName].minutes += e.durationMin;
        if (e.skipped) trackMap[e.trackName].skipped++;
    });
    const trackList = Object.entries(trackMap)
        .map(([name, v]) => ({
            name,
            plays: v.plays,
            minutes: Math.round(v.minutes),
            skipRate: +((v.skipped / v.plays) * 100).toFixed(1)
        }))
        .sort((a, b) => b.plays - a.plays);

    // Year breakdown
    const byYear = {};
    d.forEach(e => { byYear[e.year] = (byYear[e.year] || 0) + e.durationMin; });
    const yearBreakdown = Object.entries(byYear)
        .sort((a, b) => a[0] - b[0])
        .map(([year, minutes]) => ({ year: Number(year), minutes: Math.round(minutes) }));

    // Hour distribution
    const byHour = Array(24).fill(0);
    d.forEach(e => { byHour[e.hour]++; });

    // Weekday
    const byWeekday = Array(7).fill(0);
    d.forEach(e => { byWeekday[e.weekday]++; });

    return {
        type: 'album',
        name: albumName,
        subtitle: artistName,
        totalPlays,
        totalMinutes: Math.round(totalMinutes),
        skipRate,
        firstPlay: formatDate(firstPlay),
        lastPlay: formatDate(lastPlay),
        uniqueTracks,
        yearBreakdown,
        byHour,
        byWeekday,
        trackList
    };
}

export function calculatePodcastDetail(showName, fullData) {
    const d = fullData.filter(e => e.isPodcast && e.episodeShowName === showName);
    if (!d.length) return null;

    const totalPlays = d.length;
    const totalMinutes = d.reduce((s, e) => s + e.durationMin, 0);
    const skipped = d.filter(e => e.skipped).length;
    const skipRate = ((skipped / totalPlays) * 100).toFixed(1);
    const uniqueEpisodes = new Set(d.map(e => e.episodeName).filter(Boolean)).size;

    const sorted = [...d].sort((a, b) => a.ts - b.ts);
    const firstPlay = sorted[0].ts;
    const lastPlay = sorted[sorted.length - 1].ts;

    const episodeMap = {};
    d.forEach(e => {
        const ep = e.episodeName || 'Unknown Episode';
        if (!episodeMap[ep]) episodeMap[ep] = { plays: 0, minutes: 0, skipped: 0 };
        episodeMap[ep].plays++;
        episodeMap[ep].minutes += e.durationMin;
        if (e.skipped) episodeMap[ep].skipped++;
    });

    const topEpisodes = Object.entries(episodeMap)
        .map(([name, v]) => ({
            name,
            plays: v.plays,
            minutes: Math.round(v.minutes),
            skipRate: +((v.skipped / v.plays) * 100).toFixed(1)
        }))
        .sort((a, b) => b.minutes - a.minutes)
        .slice(0, 15);

    const byYear = {};
    d.forEach(e => { byYear[e.year] = (byYear[e.year] || 0) + e.durationMin; });
    const yearBreakdown = Object.entries(byYear)
        .sort((a, b) => a[0] - b[0])
        .map(([year, minutes]) => ({ year: Number(year), minutes: Math.round(minutes) }));

    const byHour = Array(24).fill(0);
    d.forEach(e => { byHour[e.hour]++; });

    const byWeekday = Array(7).fill(0);
    d.forEach(e => { byWeekday[e.weekday]++; });

    const byMonth = {};
    d.forEach(e => {
        const k = `${e.year}-${String(e.month + 1).padStart(2, '0')}`;
        byMonth[k] = (byMonth[k] || 0) + e.durationMin;
    });
    const monthlyTimeline = Object.entries(byMonth)
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([m, mins]) => ({ month: m, minutes: Math.round(mins) }));

    return {
        type: 'podcast',
        name: showName,
        subtitle: `${uniqueEpisodes} episodes listened`,
        totalPlays,
        totalMinutes: Math.round(totalMinutes),
        skipRate,
        firstPlay: formatDate(firstPlay),
        lastPlay: formatDate(lastPlay),
        uniqueEpisodes,
        avgMinPerPlay: Math.round((totalMinutes / totalPlays) * 10) / 10,
        yearBreakdown,
        byHour,
        byWeekday,
        monthlyTimeline,
        topEpisodes
    };
}

// ─────────────────────────────────────────────
//  WRAPPED
// ─────────────────────────────────────────────

export function calculateWrappedStats(year, fullData) {
    const yearData = fullData.filter(d => d.year === year && !d.isPodcast && d.trackName);
    if (!yearData.length) return null;

    const prevData = fullData.filter(d => d.year < year && !d.isPodcast);
    const prevTracks = new Set(prevData.filter(d => d.trackName).map(d => JSON.stringify([d.trackName, d.artistName])));
    const prevArtists = new Set(prevData.flatMap(getArtistNames));

    const uniqueTracks = new Set(yearData.map(d => JSON.stringify([d.trackName, d.artistName])));
    const uniqueArtists = new Set(yearData.flatMap(getArtistNames));
    const uniqueAlbums = new Set(yearData.filter(d => d.albumName).map(d => JSON.stringify([d.albumName, d.artistName])));

    const isFirst = prevArtists.size === 0;
    const newTracks = isFirst ? uniqueTracks.size : [...uniqueTracks].filter(t => !prevTracks.has(t)).length;
    const newArtists = isFirst ? uniqueArtists.size : [...uniqueArtists].filter(a => !prevArtists.has(a)).length;

    const monthlyMinutes = Array(12).fill(0);
    const skipped = yearData.filter(d => d.skipped).length;
    yearData.forEach(d => { monthlyMinutes[d.month] += d.durationMin; });

    // Peak month
    const peakMonth = monthlyMinutes.indexOf(Math.max(...monthlyMinutes));
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    // Top hour
    const hourCounts = Array(24).fill(0);
    yearData.forEach(d => { hourCounts[d.hour]++; });
    const topHour = hourCounts.indexOf(Math.max(...hourCounts));

    // Top weekday
    const weekdayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const weekdayCounts = Array(7).fill(0);
    yearData.forEach(d => { weekdayCounts[d.weekday]++; });
    const topWeekdayIndex = weekdayCounts.indexOf(Math.max(...weekdayCounts));

    // Top day (minutes and plays)
    const dayMap = {};
    yearData.forEach(d => {
        if (!dayMap[d.date]) dayMap[d.date] = { minutes: 0, plays: 0 };
        dayMap[d.date].minutes += d.durationMin;
        dayMap[d.date].plays += 1;
    });
    const topDayEntry = Object.entries(dayMap).sort((a, b) => b[1].minutes - a[1].minutes)[0] || null;

    // Longest daily streak inside selected year
    const uniqueDates = [...new Set(yearData.map(d => d.date))].sort();
    const longestStreak = countLongestStreak(uniqueDates);

    // Compare with previous year
    const prevYearData = fullData.filter(d => d.year === (year - 1) && !d.isPodcast && d.trackName);
    const prevMonthlyMinutes = Array(12).fill(0);
    prevYearData.forEach(d => { prevMonthlyMinutes[d.month] += d.durationMin; });
    const prevSkipped = prevYearData.filter(d => d.skipped).length;
    const prevSkipRate = prevYearData.length ? (prevSkipped / prevYearData.length) * 100 : null;
    const prevMinutes = prevYearData.reduce((s, d) => s + d.durationMin, 0);
    const prevPlays = prevYearData.length;
    const prevArtistsCount = new Set(prevYearData.flatMap(getArtistNames)).size;
    const currentMinutes = yearData.reduce((s, d) => s + d.durationMin, 0);
    const currentPlays = yearData.length;
    const currentArtists = uniqueArtists.size;

    const deltaPct = (curr, prev) => {
        if (!prev) return null;
        return +((((curr - prev) / prev) * 100).toFixed(1));
    };

    // Time persona / aura
    const buckets = { morning: 0, afternoon: 0, evening: 0, night: 0 };
    yearData.forEach(d => { buckets[d.timeOfDay] = (buckets[d.timeOfDay] || 0) + d.durationMin; });
    const dominantTime = Object.entries(buckets).sort((a, b) => b[1] - a[1])[0]?.[0] || 'evening';
    const personaMap = {
        morning: 'Early Energy',
        afternoon: 'Daytime Flow',
        evening: 'Sunset Mood',
        night: 'Night Drive'
    };

    // Weekend share
    let weekendMinutes = 0;
    yearData.forEach(d => {
        if (d.weekday >= 5) weekendMinutes += d.durationMin;
    });
    const weekendShare = currentMinutes > 0 ? +((weekendMinutes / currentMinutes) * 100).toFixed(1) : 0;

    const topSong = calculateTopItems(yearData, 'trackName', 'plays', 10);
    const topArtist = calculateTopItems(yearData, 'artistName', 'plays', 10);
    const topAlbum = calculateTopItems(yearData, 'albumName', 'plays', 10);
    const yearPodcasts = fullData.filter(d => d.year === year && d.isPodcast && d.episodeShowName);
    const podcastMap = new Map();
    yearPodcasts.forEach(d => {
        const show = podcastMap.get(d.episodeShowName) || { name: d.episodeShowName, plays: 0, minutes: 0 };
        show.plays++;
        show.minutes += d.durationMin;
        podcastMap.set(d.episodeShowName, show);
    });
    const topPodcasts = [...podcastMap.values()]
        .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name))
        .slice(0, 5);
    const podcastMinutes = yearPodcasts.reduce((sum, d) => sum + d.durationMin, 0);
    const monthlyTopSongs = monthNames.map((month, index) => ({
        month,
        songs: calculateTopItems(yearData.filter(d => d.month === index), 'trackName', 'plays', 5)
    }));
    const monthlyTopArtists = monthNames.map((month, index) => ({
        month,
        artists: calculateTopItems(yearData.filter(d => d.month === index), 'artistName', 'plays', 5)
    }));

    // Quarters and year arc
    const quarterMinutes = [0, 0, 0, 0];
    const firstHalfMonths = new Set([0, 1, 2, 3, 4, 5]);
    let firstHalfMinutes = 0;
    let secondHalfMinutes = 0;
    yearData.forEach(d => {
        const q = Math.floor(d.month / 3);
        quarterMinutes[q] += d.durationMin;
        if (firstHalfMonths.has(d.month)) firstHalfMinutes += d.durationMin;
        else secondHalfMinutes += d.durationMin;
    });

    // Monthly play density
    const monthlyPlays = Array(12).fill(0);
    yearData.forEach(d => { monthlyPlays[d.month] += 1; });

    // Active-day metrics
    const activeDays = uniqueDates.length;
    const playsPerActiveDay = activeDays > 0 ? +(currentPlays / activeDays).toFixed(1) : 0;
    const minutesPerActiveDay = activeDays > 0 ? +(currentMinutes / activeDays).toFixed(1) : 0;

    // Obsession and loyalty
    const topSongMain = topSong[0] || null;
    const topArtistMain = topArtist[0] || null;
    const topAlbumMain = topAlbum[0] || null;
    const obsessionShare = topSongMain ? +((topSongMain.plays / currentPlays) * 100).toFixed(1) : 0;
    const top5ArtistMinutes = topArtist.slice(0, 5).reduce((sum, a) => sum + (a.minutes || 0), 0);
    const loyaltyTop5Share = currentMinutes > 0 ? +((top5ArtistMinutes / currentMinutes) * 100).toFixed(1) : 0;

    // Discovery rhythm by month
    const seenArtists = new Set(prevArtists);
    const monthlyNewArtists = Array(12).fill(0);
    for (let m = 0; m < 12; m++) {
        const monthArtists = new Set(yearData.filter(d => d.month === m).flatMap(getArtistNames));
        monthArtists.forEach(a => {
            if (!seenArtists.has(a)) {
                monthlyNewArtists[m] += 1;
                seenArtists.add(a);
            }
        });
    }

    // Year progression tags
    const yearArc = secondHalfMinutes >= firstHalfMinutes ? 'Stronger Second Half' : 'Front-Loaded Year';
    const quarterPeakIndex = quarterMinutes.indexOf(Math.max(...quarterMinutes));
    const quarterLabels = ['Q1', 'Q2', 'Q3', 'Q4'];

    const daypartTotal = Object.values(buckets).reduce((a, b) => a + b, 0) || 1;
    const daypartPct = {
        morning: +((buckets.morning / daypartTotal) * 100).toFixed(1),
        afternoon: +((buckets.afternoon / daypartTotal) * 100).toFixed(1),
        evening: +((buckets.evening / daypartTotal) * 100).toFixed(1),
        night: +((buckets.night / daypartTotal) * 100).toFixed(1),
    };

    const mood = daypartPct.night >= 35 ? 'Late-night heavy' : daypartPct.morning >= 35 ? 'Morning-focused' : daypartPct.evening >= 35 ? 'Evening-driven' : 'Balanced listener';

    return {
        totalMinutes: Math.round(currentMinutes),
        totalPlays: currentPlays,
        totalHours: Math.round(currentMinutes / 60),
        topSong,
        topArtist,
        topAlbum,
        topPodcasts,
        podcastPlays: yearPodcasts.length,
        podcastMinutes: Math.round(podcastMinutes),
        topSongMain,
        topArtistMain,
        topAlbumMain,
        monthlyMinutes: monthlyMinutes.map(m => Math.round(m)),
        prevMonthlyMinutes: prevMonthlyMinutes.map(m => Math.round(m)),
        monthlyPlays,
        monthlyTopSongs,
        monthlyTopArtists,
        quarterMinutes: quarterMinutes.map(v => Math.round(v)),
        uniques: { tracks: uniqueTracks.size, artists: uniqueArtists.size, albums: uniqueAlbums.size },
        discoveries: {
            tracks: Math.round((newTracks / uniqueTracks.size) * 100),
            artists: Math.round((newArtists / uniqueArtists.size) * 100)
        },
        monthlyNewArtists,
        newArtists,
        newTracks,
        skipped,
        skipRate: ((skipped / yearData.length) * 100).toFixed(1),
        peakMonth: monthNames[peakMonth],
        peakMonthMinutes: Math.round(monthlyMinutes[peakMonth] || 0),
        topHour: `${topHour}:00`,
        topWeekday: weekdayNames[topWeekdayIndex],
        topDay: topDayEntry ? {
            date: topDayEntry[0],
            minutes: Math.round(topDayEntry[1].minutes),
            plays: topDayEntry[1].plays
        } : null,
        longestStreak,
        activeDays,
        playsPerActiveDay,
        minutesPerActiveDay,
        persona: personaMap[dominantTime] || 'Music Lover',
        timeBuckets: buckets,
        daypartPct,
        mood,
        weekendShare,
        obsessionShare,
        loyaltyTop5Share,
        yearArc,
        quarterPeak: quarterLabels[quarterPeakIndex],
        firstHalfMinutes: Math.round(firstHalfMinutes),
        secondHalfMinutes: Math.round(secondHalfMinutes),
        comparePrev: {
            available: prevYearData.length > 0,
            minutesPct: deltaPct(currentMinutes, prevMinutes),
            playsPct: deltaPct(currentPlays, prevPlays),
            artistsPct: deltaPct(currentArtists, prevArtistsCount),
            skipsPct: deltaPct(skipped, prevSkipped),
            skipsDelta: prevYearData.length ? skipped - prevSkipped : null,
            skipRatePoints: prevSkipRate === null ? null : +((skipped / currentPlays) * 100 - prevSkipRate).toFixed(1)
        }
    };
}

// ─────────────────────────────────────────────
//  LISTENING CHAINS & SESSIONS
// ─────────────────────────────────────────────

const SESSION_GAP_MS = 30 * 60 * 1000; // 30 min

export function calculateListeningSessions(data, gapMinutes = 30) {
    const gapMs = gapMinutes * 60 * 1000;
    const sorted = [...data].filter(d => !d.isPodcast && d.trackName).sort((a, b) => a.ts - b.ts);
    if (!sorted.length) return [];

    const sessions = [];
    let currentSession = { tracks: [sorted[0]], startDate: sorted[0].date, durationMin: sorted[0].durationMin };

    for (let i = 1; i < sorted.length; i++) {
        const gap = sorted[i].ts - sorted[i - 1].ts;
        if (gap <= gapMs) {
            currentSession.tracks.push(sorted[i]);
            currentSession.durationMin += sorted[i].durationMin;
        } else {
            currentSession.trackCount = currentSession.tracks.length;
            sessions.push(currentSession);
            currentSession = { tracks: [sorted[i]], startDate: sorted[i].date, durationMin: sorted[i].durationMin };
        }
    }
    currentSession.trackCount = currentSession.tracks.length;
    sessions.push(currentSession);

    return sessions;
}

export function getTransitionEntity(entry, type) {
    if (!['track', 'artist', 'album'].includes(type)) throw new Error(`Unsupported transition type: ${type}`);
    const name = type === 'track' ? entry.trackName : type === 'album' ? entry.albumName : entry.artistName;
    if (!name) return null;
    const artist = type === 'artist' ? '' : entry.artistName || '';
    return { key: JSON.stringify([name, artist]), name, artist };
}

export function calculateTransitionTree(sessions, type, rootKey, { depth = 3, branches = 5 } = {}) {
    if (!['track', 'artist', 'album'].includes(type)) throw new Error(`Unsupported transition type: ${type}`);
    if (!Number.isInteger(depth) || depth < 1 || !Number.isInteger(branches) || branches < 1) {
        throw new Error('Transition tree depth and branch limit must be positive integers.');
    }
    const root = { children: new Map() };
    for (const session of sessions) {
        const entities = session.tracks.map(entry => getTransitionEntity(entry, type));
        for (let start = 0; start < entities.length; start++) {
            if (entities[start]?.key !== rootKey) continue;
            let node = root;
            for (let offset = 1; offset <= depth && start + offset < entities.length; offset++) {
                const previous = entities[start + offset - 1], next = entities[start + offset];
                if (!next || next.key === previous.key) break;
                if (!node.children.has(next.key)) node.children.set(next.key, { ...next, count: 0, children: new Map() });
                node = node.children.get(next.key);
                node.count++;
            }
        }
    }
    const serialize = node => {
        const children = [...node.children.values()];
        const total = children.reduce((sum, child) => sum + child.count, 0);
        return {
            total,
            children: children.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.artist.localeCompare(b.artist))
                .slice(0, branches)
                .map(child => ({ key: child.key, name: child.name, artist: child.artist, count: child.count,
                    pct: +((child.count / total) * 100).toFixed(1), ...serialize(child) }))
        };
    };
    return serialize(root);
}

const AFK_MODE_PRESETS = Object.freeze({
    light: { minSessionMinutes: 90, scoreThreshold: 82 },
    balanced: { minSessionMinutes: 45, scoreThreshold: 75 },
    strong: { minSessionMinutes: 30, scoreThreshold: 65 }
});
const AFK_CONTINUOUS_GAP_MS = 2 * 60 * 1000;

export function filterAfkLikeSessions(data, mode = 'balanced') {
    if (!data?.length) return data;

    const preset = ['light', 'balanced', 'strong'].includes(mode)
        ? AFK_MODE_PRESETS[mode]
        : AFK_MODE_PRESETS.balanced;
    const excludedEntries = new Set();
    for (const session of calculateListeningSessions(data)) {
        if (session.durationMin < preset.minSessionMinutes || session.trackCount < 3) continue;

        const skipRate = session.tracks.filter(track => track.skipped).length / session.trackCount;
        const artistCounts = new Map();
        for (const track of session.tracks) {
            if (track.artistName) artistCounts.set(track.artistName, (artistCounts.get(track.artistName) || 0) + 1);
        }
        let dominantArtistCount = 0;
        for (const count of artistCounts.values()) dominantArtistCount = Math.max(dominantArtistCount, count);
        const artistShare = dominantArtistCount / session.trackCount;

        let continuousTransitions = 0;
        for (let i = 1; i < session.tracks.length; i++) {
            const previous = session.tracks[i - 1];
            const gap = Math.max(0, session.tracks[i].ts - previous.ts - previous.msPlayed);
            if (gap <= AFK_CONTINUOUS_GAP_MS) continuousTransitions++;
        }
        const continuity = continuousTransitions / (session.trackCount - 1);
        const durationScore = Math.min(session.durationMin / 120, 1);
        const listeningInertiaScore = 100 * (
            0.30 * continuity +
            0.30 * (1 - skipRate) +
            0.25 * durationScore +
            0.15 * artistShare
        );

        if (listeningInertiaScore >= preset.scoreThreshold) {
            for (const track of session.tracks) excludedEntries.add(track);
        }
    }

    return data.filter(entry => !excludedEntries.has(entry));
}

export function calculateListeningChains(data) {
    const sorted = [...data].filter(d => !d.isPodcast && d.trackName).sort((a, b) => a.ts - b.ts);
    if (!sorted.length) return { trackChains: [], artistChains: [], albumChains: [], sessions: [] };

    // Build transitions (only count within session = gap < 30 min)
    const trackTransitions = {};
    const artistTransitions = {};
    const albumTransitions = {};
    const trackFromCounts = {};
    const artistFromCounts = {};
    const albumFromCounts = {};

    for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        const gap = curr.ts - prev.ts;
        if (gap > SESSION_GAP_MS) continue;

        // Track chains
        const previousTrack = JSON.stringify([prev.trackName, prev.artistName || '']);
        const currentTrack = JSON.stringify([curr.trackName, curr.artistName || '']);
        if (previousTrack !== currentTrack) {
            const key = JSON.stringify([prev.trackName, prev.artistName || '', curr.trackName, curr.artistName || '']);
            trackTransitions[key] = (trackTransitions[key] || 0) + 1;
            trackFromCounts[previousTrack] = (trackFromCounts[previousTrack] || 0) + 1;
        }

        // Artist chains
        if (prev.artistName && curr.artistName && prev.artistName !== curr.artistName) {
            const key = `${prev.artistName}|||${curr.artistName}`;
            artistTransitions[key] = (artistTransitions[key] || 0) + 1;
            artistFromCounts[prev.artistName] = (artistFromCounts[prev.artistName] || 0) + 1;
        }

        // Album chains
        const previousAlbum = JSON.stringify([prev.albumName, prev.artistName || '']);
        const currentAlbum = JSON.stringify([curr.albumName, curr.artistName || '']);
        if (prev.albumName && curr.albumName && previousAlbum !== currentAlbum) {
            const key = JSON.stringify([prev.albumName, prev.artistName || '', curr.albumName, curr.artistName || '']);
            albumTransitions[key] = (albumTransitions[key] || 0) + 1;
            albumFromCounts[previousAlbum] = (albumFromCounts[previousAlbum] || 0) + 1;
        }
    }

    const trackChains = Object.entries(trackTransitions)
        .map(([key, count]) => {
            const [from, fromArtist, to, toArtist] = JSON.parse(key);
            const total = trackFromCounts[JSON.stringify([from, fromArtist])];
            return { from, fromArtist, to, toArtist, count, pct: +((count / total) * 100).toFixed(1) };
        })
        .sort((a, b) => b.count - a.count)
        .slice(0, 30);

    const artistChains = Object.entries(artistTransitions)
        .map(([key, count]) => {
            const [from, to] = key.split('|||');
            const total = artistFromCounts[from] || 1;
            return { from, fromArtist: '', to, toArtist: '', count, pct: +((count / total) * 100).toFixed(1) };
        })
        .sort((a, b) => b.count - a.count)
        .slice(0, 30);

    const albumChains = Object.entries(albumTransitions)
        .map(([key, count]) => {
            const [from, fromArtist, to, toArtist] = JSON.parse(key);
            const total = albumFromCounts[JSON.stringify([from, fromArtist])];
            return { from, fromArtist, to, toArtist, count, pct: +((count / total) * 100).toFixed(1) };
        })
        .sort((a, b) => b.count - a.count)
        .slice(0, 30);

    const sessions = calculateListeningSessions(data, 30);

    return { trackChains, artistChains, albumChains, sessions };
}

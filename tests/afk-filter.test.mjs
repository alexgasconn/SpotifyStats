import test from 'node:test';
import assert from 'node:assert/strict';
import { filterAfkLikeSessions, getConfig, getForecastData, processSpotifyZip } from '../js/store.js';

function rawTrack(index, { artist = 'Artist', skipped = false, durationMs = 4 * 60 * 1000 } = {}) {
    return {
        ts: new Date(Date.UTC(2025, 0, 1, 0, 4 + index * 4)).toISOString(),
        ms_played: durationMs,
        master_metadata_track_name: `Track ${index}`,
        master_metadata_album_artist_name: artist,
        master_metadata_album_album_name: 'Album',
        reason_end: skipped ? 'fwdbtn' : 'trackdone'
    };
}

function processedEntry(index, options) {
    const raw = rawTrack(index, options);
    return {
        ts: new Date(raw.ts),
        date: '2025-01-01',
        trackName: raw.master_metadata_track_name,
        artistName: raw.master_metadata_album_artist_name,
        isPodcast: false,
        msPlayed: raw.ms_played,
        durationMin: raw.ms_played / 60000,
        skipped: Boolean(options?.skipped)
    };
}

test('excludes long, continuous, low-skip sessions but keeps short or interactive sessions', () => {
    const backgroundSession = Array.from({ length: 15 }, (_, index) => processedEntry(index));
    const shortSession = Array.from({ length: 10 }, (_, index) =>
        processedEntry(index + 30, { artist: 'Another Artist' }));
    const interactiveSession = Array.from({ length: 15 }, (_, index) =>
        processedEntry(index + 60, {
            artist: index % 2 ? 'Another Artist' : 'Different Artist',
            skipped: index < 8
        }));
    const data = [...backgroundSession, ...shortSession, ...interactiveSession];

    const filtered = filterAfkLikeSessions(data);

    assert.equal(filtered.length, 25);
    assert.ok(filtered.every(entry => !backgroundSession.includes(entry)));
    assert.ok(shortSession.every(entry => filtered.includes(entry)));
    assert.ok(interactiveSession.every(entry => filtered.includes(entry)));
    assert.equal(data.length, 40);
});

test('AFK intensity increases exclusions from light to balanced to strong', () => {
    const longSession = Array.from({ length: 15 }, (_, index) => processedEntry(index));
    const mediumSession = Array.from({ length: 10 }, (_, index) => processedEntry(index + 30));
    const data = [...longSession, ...mediumSession];

    const light = filterAfkLikeSessions(data, 'light');
    const balanced = filterAfkLikeSessions(data, 'balanced');
    const strong = filterAfkLikeSessions(data, 'strong');

    assert.equal(light.length, 25);
    assert.equal(balanced.length, 10);
    assert.equal(strong.length, 0);
});

test('applies the setting consistently to imported and forecast data', async () => {
    const originalJSZip = globalThis.JSZip;
    const tracks = [
        ...Array.from({ length: 15 }, (_, index) => rawTrack(index)),
        rawTrack(30, { artist: 'Other Artist', durationMs: 2 * 60 * 1000 })
    ];
    globalThis.JSZip = class {
        async loadAsync() {
            return {
                forEach(callback) {
                    callback('Streaming_History_Audio_1.json', {
                        async: async () => JSON.stringify(tracks)
                    });
                }
            };
        }
    };

    try {
        const config = { minPlayMs: 0 };
        const filteredByDefault = await processSpotifyZip({}, config);
        assert.equal(filteredByDefault.length, 1);
        assert.equal(getForecastData().length, 1);
        assert.equal(getConfig().excludeAfkLikeSessions, true);
        assert.equal(getConfig().afkDetectionMode, 'balanced');

        const light = await processSpotifyZip({}, { ...config, afkDetectionMode: 'light' });
        assert.equal(light.length, 16);

        const unfiltered = await processSpotifyZip({}, { ...config, excludeAfkLikeSessions: false });
        assert.equal(unfiltered.length, 16);

        const filtered = await processSpotifyZip({}, { ...config, excludeAfkLikeSessions: true });
        assert.equal(filtered.length, 1);
        assert.equal(getForecastData().length, 1);
    } finally {
        if (originalJSZip === undefined) delete globalThis.JSZip;
        else globalThis.JSZip = originalJSZip;
    }
});

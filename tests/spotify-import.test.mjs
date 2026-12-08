import test from 'node:test';
import assert from 'node:assert/strict';
import { processSpotifyZip, getForecastData, getArtistNames } from '../js/store.js';

async function withZip(files, run) {
    const previous = globalThis.JSZip;
    globalThis.JSZip = class {
        async loadAsync() {
            return { forEach(callback) {
                Object.entries(files).forEach(([name, contents]) =>
                    callback(name, { name, async: async () => contents }));
            } };
        }
    };
    try {
        await run();
    } finally {
        if (previous === undefined) delete globalThis.JSZip;
        else globalThis.JSZip = previous;
    }
}

const music = (endTime, trackName = 'Song', artistName = 'Artist', msPlayed = 60000) =>
    ({ endTime, trackName, artistName, msPlayed });
const options = { minPlayMs: 0, excludeAfkLikeSessions: false };

test('imports nested account music and podcasts alongside unchanged extended history', async () => {
    await withZip({
        'Spotify Account Data/StreamingHistory_music_0.json': JSON.stringify([music('2025-03-30 01:30')]),
        'Spotify Account Data/StreamingHistory_podcast_0.json': JSON.stringify([
            { endTime: '2025-03-30 02:30', msPlayed: 120000, episodeName: 'Episode', podcastName: 'Show' }
        ]),
        'endsong_0.json': JSON.stringify([{
            ts: '2025-03-30T00:30:15Z', ms_played: 180000,
            master_metadata_track_name: 'Extended', master_metadata_album_artist_name: 'Artist',
            master_metadata_album_album_name: 'Album', platform: 'windows', reason_end: 'fwdbtn'
        }]),
        'Spotify Account Data/Identity.json': 'not streaming history'
    }, async () => {
        const data = await processSpotifyZip({}, options);
        assert.equal(data.length, 3);
        assert.deepEqual(data.map(row => row.ts.toISOString()), [
            '2025-03-30T00:30:15.000Z', '2025-03-30T01:30:00.000Z', '2025-03-30T02:30:00.000Z'
        ]);
        assert.equal(data[0].albumName, 'Album');
        assert.equal(data[0].platform, 'Windows');
        assert.equal(data[0].skipped, true);
        assert.equal(data[1].trackName, 'Song');
        assert.equal(data[1].artistName, 'Artist');
        assert.equal(data[1].albumName, null);
        assert.equal(data[1].platform, 'Unknown');
        assert.equal(data[1].reasonEnd, 'unknown');
        assert.equal(data[1].durationMin, 1);
        assert.equal(data[2].isPodcast, true);
        assert.equal(data[2].episodeName, 'Episode');
        assert.equal(data[2].episodeShowName, 'Show');
        assert.equal(getForecastData().length, 3);
    });
});

test('account history reuses thresholds, podcast filtering, skip detection and artist credits', async () => {
    await withZip({
        'StreamingHistory0.json': JSON.stringify([
            music('2025-01-01 12:00', 'Song - Remastered', 'A, B'),
            music('2025-01-01 12:05', 'A song', 'A'),
            music('2025-01-01 12:10', 'B song', 'B', 10000),
            { endTime: '2025-01-01 12:15', msPlayed: 120000, episodeName: 'Episode', podcastName: 'Show' }
        ])
    }, async () => {
        const data = await processSpotifyZip({}, {
            ...options, minPlayMs: 30000, includePodcasts: false, mergeTrackVersions: true
        });
        assert.equal(data.length, 2);
        assert.equal(data[0].trackName, 'Song');
        assert.deepEqual(getArtistNames(data[0]), ['A', 'B']);
        assert.equal(getForecastData().length, 3);
        assert.equal(getForecastData()[2].skipped, true);
        const reasonOnly = await processSpotifyZip({}, { ...options, skipMode: 'reason' });
        assert.equal(reasonOnly[2].skipped, false);
    });
});

test('account import drops malformed timestamps and durations without losing valid zero plays', async () => {
    await withZip({
        'StreamingHistory_music_0.json': JSON.stringify([
            null, music('invalid'), music('2025-02-30 12:00'), music('2025-01-01 24:00'),
            music('2025-01-01 12:00', 'Bad duration', 'Artist', 'invalid'),
            music('2025-01-01 12:00', 'Negative', 'Artist', -1),
            music('2025-01-01 12:00', 'Zero', 'Artist', 0)
        ])
    }, async () => {
        const data = await processSpotifyZip({}, options);
        assert.equal(data.length, 1);
        assert.equal(data[0].trackName, 'Zero');
        assert.equal(data[0].msPlayed, 0);
    });
});

test('account history reports malformed JSON and non-array history files explicitly', async () => {
    for (const [contents, message] of [['bad JSON', /Failed to parse/], ['{}', /expected an array/]]) {
        await withZip({ 'StreamingHistory_music_0.json': contents }, async () => {
            await assert.rejects(processSpotifyZip({}, options), message);
            assert.equal(getForecastData().length, 0);
        });
    }
});

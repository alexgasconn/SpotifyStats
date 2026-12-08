import { getArtistNames } from './store.js';

export function buildLibrarySearchIndex(data) {
    const items = new Map();
    function add(name, type, artist = '') {
        if (!name) return;
        const key = JSON.stringify([type, name, artist]);
        if (!items.has(key)) items.set(key, { name, type, artist, plays: 0 });
        items.get(key).plays++;
    }
    data.forEach(row => {
        if (row.isPodcast || !row.trackName) return;
        getArtistNames(row).forEach(name => add(name, 'artist'));
        add(row.trackName, 'track', row.artistName || '');
        add(row.albumName, 'album', row.artistName || '');
    });
    return [...items.values()].sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name) || a.artist.localeCompare(b.artist));
}

export function searchLibrary(index, query, type = 'all') {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return { items: [], total: 0 };
    const matches = index.filter(item => (type === 'all' || item.type === type)
        && `${item.name} ${item.artist}`.toLocaleLowerCase().includes(needle))
        .sort((a, b) => Number(b.name.toLocaleLowerCase() === needle) - Number(a.name.toLocaleLowerCase() === needle));
    return { items: matches.slice(0, 20), total: matches.length };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as store from '../js/store.js';
import { esc, escAttr, formatDate } from '../js/utils.js';
import { createTransitionTreeSvg } from '../js/transition-tree-image.js';

function entry(minute, name = 'Shared', artist = 'A') {
    const ts = new Date(2020, 0, 1, 12, minute);
    return { ts, date: '2020-01-01', year: 2020, month: 0, hour: ts.getHours(), weekday: 2,
        timeOfDay: 'afternoon', trackName: name, artistName: artist, albumName: name, durationMin: 2, skipped: false };
}

test('transition percentages qualify sources by artist and include changes between same-named entities', () => {
    const data = [
        entry(0), entry(1), entry(2, 'Other', 'Z'),
        entry(40, 'Shared', 'B'), entry(42, 'Third', 'Y'),
        entry(80), entry(82, 'Next', 'Y'),
        entry(120), entry(122, 'Shared', 'B')
    ];
    const result = store.calculateListeningChains(data);
    for (const chains of [result.trackChains, result.albumChains]) {
        const fromA = chains.filter(chain => chain.from === 'Shared' && chain.fromArtist === 'A');
        assert.equal(fromA.length, 3);
        assert.equal(fromA.every(chain => chain.count === 1 && chain.pct === 33.3), true);
        assert.equal(fromA.some(chain => chain.to === 'Shared' && chain.toArtist === 'B'), true);
        assert.equal(chains.find(chain => chain.fromArtist === 'B').pct, 100);
    }
    assert.equal(result.sessions.length, 4);
});

test('single-play sessions survive, while empty music and out-of-session transitions do not invent patterns', () => {
    const single = store.calculateListeningChains([entry(0)]);
    assert.equal(single.sessions.length, 1);
    assert.equal(single.sessions[0].trackCount, 1);
    assert.deepEqual(single.trackChains, []);
    assert.equal(store.calculateListeningChains([{ ...entry(0), isPodcast: true }]).sessions.length, 0);
    assert.equal(store.calculateListeningChains([entry(0), entry(30, 'At boundary')]).trackChains.length, 1);
    assert.equal(store.calculateListeningChains([entry(0), entry(31, 'Outside')]).trackChains.length, 0);
});

test('artist loyalty applies plays or minutes separately to each year before ranking', () => {
    const data = [
        { ...entry(0, 'Song', 'A'), year: 2020, durationMin: 1.5 },
        { ...entry(1, 'Song', 'A'), year: 2020, durationMin: 1.5 },
        { ...entry(2, 'Song', 'A'), year: 2021, durationMin: 5 },
        { ...entry(3, 'Song', 'A, B'), artistNames: ['A', 'B'], year: 2022, durationMin: 2 },
        ...Array.from({ length: 11 }, (_, i) => ({ ...entry(4, 'Song', `Other ${i}`), year: 2020 }))
    ];
    const byPlays = store.calculateArtistYearLoyalty(data, { metric: 'plays', minimum: 2 });
    assert.deepEqual(byPlays, [{ artist: 'A', years: 1, yearList: [2020] }]);
    const byMinutes = store.calculateArtistYearLoyalty(data, { metric: 'minutes', minimum: 2 });
    assert.deepEqual(byMinutes.find(row => row.artist === 'A').yearList, [2020, 2021, 2022]);
    assert.deepEqual(byMinutes.find(row => row.artist === 'B').yearList, [2022]);
    const lateArtist = [...data.slice(4), entry(5, 'Song', 'Last'), entry(6, 'Song', 'Last')];
    assert.equal(store.calculateArtistYearLoyalty(lateArtist).some(row => row.artist === 'Last'), false);
    assert.equal(store.calculateArtistYearLoyalty(lateArtist, { metric: 'plays', minimum: 2 })[0].artist, 'Last');
    assert.throws(() => store.calculateArtistYearLoyalty(data, { metric: 'plays', minimum: -1 }), /non-negative/);
});

test('transition tree follows actual paths, counts all outgoing choices and preserves qualified identities', () => {
    const session = (...tracks) => ({ tracks });
    const a = entry(0, 'Root', 'A'), b = entry(1, 'Shared', 'B'), c = entry(1, 'Shared', 'C');
    const x = entry(2, 'X', 'X'), y = entry(2, 'Y', 'Y');
    const sessions = [session(a, b, x), session(a, b, x), session(a, c, y), session(a, a)];
    for (const type of ['track', 'album', 'artist']) {
        const key = store.getTransitionEntity(a, type).key;
        const tree = store.calculateTransitionTree(sessions, type, key, { branches: 1 });
        assert.equal(tree.total, 3);
        assert.equal(tree.children.length, 1);
        assert.equal(tree.children[0].count, 2);
        assert.equal(tree.children[0].pct, 66.7);
        assert.equal(tree.children[0].children[0].name, 'X');
        assert.equal(tree.children[0].children[0].pct, 100);
        assert.equal(tree.children[0].children.some(child => child.name === 'Y'), false);
    }
    const all = store.calculateTransitionTree(sessions, 'track', store.getTransitionEntity(a, 'track').key);
    assert.deepEqual(all.children.map(child => child.artist), ['B', 'C']);
    assert.equal(store.calculateTransitionTree([session(a)], 'track', store.getTransitionEntity(a, 'track').key).total, 0);
    const many = Array.from({ length: 35 }, (_, i) => session(a, entry(1, `Destination ${i}`, 'Artist')));
    const limited = store.calculateTransitionTree(many, 'track', store.getTransitionEntity(a, 'track').key);
    assert.equal(limited.total, 35);
    assert.equal(limited.children.length, 5);
    assert.equal(limited.children[0].pct, 2.9);
    assert.throws(() => store.calculateTransitionTree(sessions, 'track', 'x', { depth: 0 }), /positive integers/);
});

function setup(data) {
    const source = readFileSync(new URL('../js/tabs/deepdive.js', import.meta.url), 'utf8')
        .replace(/^import .*$/gm, '').replace(/^export /gm, '');
    const elements = new Map();
    for (const id of ['deepdive-chain-type', 'deepdive-chains', 'deepdive-short-listens', 'deepdive-session-details', 'deepdive-history',
        'deepdive-loyalty-metric', 'deepdive-loyalty-minimum', 'deepdive-loyalty-list', 'deepdive-tree-type',
        'deepdive-tree-search', 'deepdive-tree-root', 'deepdive-tree-options-note', 'deepdive-tree',
        'deepdive-tree-panel', 'deepdive-tree-fullscreen', 'deepdive-tree-download', 'deepdive-tree-error']) {
        elements.set(id, { id, listeners: {}, open: false, innerHTML: '', value: id === 'deepdive-loyalty-metric' ? 'plays' : id === 'deepdive-loyalty-minimum' ? '0' : '',
            addEventListener(type, handler) { this.listeners[type] = handler; }, querySelector: () => null, querySelectorAll: () => [],
            setCustomValidity(message) { this.validationMessage = message; }, reportValidity() {}, focus() {} });
    }
    const container = { innerHTML: '', querySelector: selector => elements.get(selector.slice(1)),
        querySelectorAll: selector => selector === 'details.deepdive-section' ? ['deepdive-short-listens', 'deepdive-session-details', 'deepdive-history'].map(id => elements.get(id)) : [] };
    const context = { store, esc, escAttr, formatDate, createTransitionTreeSvg, openDetail() {},
        document: { getElementById: () => container }, window: { spotifyData: { full: data, filtered: data } } };
    vm.runInNewContext(source, context);
    return { container, elements, context, render: () => context.renderDeepDiveTab() };
}

test('Deep Dive controls update yearly thresholds and searchable tree, preserving selections', () => {
    const app = setup([entry(0, 'Root', 'A'), entry(1, 'Other', 'B'), entry(2, 'Last', 'C')]);
    app.render();
    const get = id => app.elements.get(`deepdive-${id}`);
    get('loyalty-minimum').value = '2';
    get('loyalty-minimum').listeners.change();
    assert.match(get('loyalty-list').innerHTML, /No qualifying/);
    get('loyalty-minimum').value = '-1';
    get('loyalty-minimum').listeners.change();
    assert.match(get('loyalty-minimum').validationMessage, /non-negative/);
    get('tree-search').listeners.input({ target: { value: 'root' } });
    assert.match(get('tree-root').innerHTML, /Root/);
    assert.doesNotMatch(get('tree-root').innerHTML, /Other/);
    const root = store.getTransitionEntity(entry(0, 'Root', 'A'), 'track').key;
    get('tree-root').listeners.change({ target: { value: root } });
    assert.match(get('tree').innerHTML, /role="region" aria-label="Transition tree" tabindex="0"/);
    assert.match(get('tree').innerHTML, /<ul class="deepdive-tree"><li>[\s\S]*deepdive-tree-root[\s\S]*<ul><li>[\s\S]*deepdive-tree-node[\s\S]*<ul><li>/);
    assert.match(get('tree').innerHTML, /Other/);
    assert.match(get('tree').innerHTML, /100%/);
    assert.match(get('tree').innerHTML, /Last/);
    get('tree-type').listeners.change({ target: { value: 'artist' } });
    assert.match(get('tree').innerHTML, /Choose a starting item/);
    app.render();
    assert.match(app.container.innerHTML, /value="artist" selected/);
    assert.match(app.container.innerHTML, /value="root"/);
    assert.match(app.container.innerHTML, /value="2"/);
});

test('branches become roots across all item types, clearing search and recalculating all occurrences', () => {
    const data = [
        entry(0, 'Root', 'A'), entry(1, 'Shared & song', 'B'), entry(2, 'Last', 'L'),
        entry(40, 'Shared & song', 'B'), entry(41, 'New', 'N'),
        entry(80, 'Shared & song', 'C'), entry(81, 'Wrong', 'W')
    ];
    for (const type of ['track', 'artist', 'album']) {
        const app = setup(data);
        app.render();
        const get = id => app.elements.get(`deepdive-${id}`);
        get('tree-type').listeners.change({ target: { value: type } });
        get('tree-search').value = type === 'artist' ? 'A' : 'Root';
        get('tree-search').listeners.input({ target: { value: get('tree-search').value } });
        get('tree-root').listeners.change({ target: { value: store.getTransitionEntity(data[0], type).key } });
        const key = store.getTransitionEntity(data[1], type).key;
        assert.match(get('tree').innerHTML, /Set as root/);
        assert.ok(get('tree').innerHTML.includes(`data-tree-root="${escAttr(key)}"`));
        get('tree').listeners.click({ target: { closest: () => ({ dataset: { treeRoot: key } }) } });
        assert.equal(get('tree-search').value, '');
        assert.equal(get('tree-root').value, key);
        assert.match(get('tree').innerHTML, /50%/);
        assert.doesNotMatch(get('tree').innerHTML, /Wrong/);
        if (type !== 'artist') {
            assert.match(get('tree').innerHTML, /Last/);
            assert.match(get('tree').innerHTML, /New/);
            assert.match(get('tree').innerHTML, /Shared &amp; song/);
        }
        app.render();
        assert.equal(get('tree-root').value, key);
        assert.match(get('tree').innerHTML, /50%/);
    }
});

test('tree SVG contains every visible branch and fits long, escaped labels without viewport clipping', () => {
    const root = store.getTransitionEntity(entry(0, 'Root & <start>', 'A'), 'track');
    const sessions = Array.from({ length: 5 }, (_, i) => ({
        tracks: [entry(0, root.name, 'A'), entry(1, `Destination ${i}`, 'B'),
            entry(2, `A long destination name ${'with more words '.repeat(8)}${i}`, 'C')]
    }));
    const tree = store.calculateTransitionTree(sessions, 'track', root.key);
    const svg = createTransitionTreeSvg(root, tree);
    assert.match(svg, /<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assert.match(svg, /Root &amp; &lt;start&gt;/);
    assert.equal((svg.match(/<g><title>/g) || []).length, 11);
    assert.equal((svg.match(/<path d=/g) || []).length, 10);
    assert.match(svg, /20% - 1 change/);
    assert.match(svg, /100% - 1 change/);
    const [, width, height] = svg.match(/width="(\d+)" height="(\d+)"/);
    assert.ok(Number(width) >= 1200);
    const textPositions = [...svg.matchAll(/<text x="[^"]+" y="(\d+)"/g)].map(match => Number(match[1]));
    assert.ok(textPositions.length > 30);
    assert.ok(textPositions.every(y => y < Number(height)));
    assert.doesNotMatch(svg, /<button|foreignObject/);
});

test('fullscreen toggles and image download follows a newly selected root', async () => {
    const app = setup([entry(0, 'Root', 'A'), entry(1, 'Other', 'B'), entry(2, 'Last', 'C')]);
    const doc = app.context.document;
    doc.fullscreenEnabled = true;
    const panel = app.elements.get('deepdive-tree-panel');
    panel.requestFullscreen = async () => { doc.fullscreenElement = panel; panel.listeners.fullscreenchange(); };
    doc.exitFullscreen = async () => { doc.fullscreenElement = null; panel.listeners.fullscreenchange(); };
    let blob;
    let clicked = false;
    app.context.Blob = Blob;
    app.context.URL = { createObjectURL(value) { blob = value; return 'blob:tree'; }, revokeObjectURL() {} };
    app.context.setTimeout = callback => callback();
    const link = { click() { clicked = true; } };
    doc.createElement = () => link;
    app.render();
    const download = app.elements.get('deepdive-tree-download');
    assert.equal(download.disabled, true);
    const fullscreen = app.elements.get('deepdive-tree-fullscreen');
    await fullscreen.listeners.click();
    assert.equal(doc.fullscreenElement, panel);
    assert.equal(fullscreen.textContent, 'Exit fullscreen');
    await fullscreen.listeners.click();
    assert.equal(doc.fullscreenElement, null);
    const key = store.getTransitionEntity(entry(1, 'Other', 'B'), 'track').key;
    app.elements.get('deepdive-tree-root').listeners.change({ target: { value: key } });
    assert.equal(download.disabled, false);
    download.listeners.click();
    assert.equal(clicked, true);
    assert.equal(link.download, 'spotify-transition-tree.svg');
    assert.match(await blob.text(), /Transition tree - Other/);
    assert.match(await blob.text(), /Last/);
});

test('Deep Dive groups existing insights, explains denominators, and preserves flow and disclosure choices', () => {
    const app = setup([entry(0, '<Shared & song>'), entry(2, 'Other', 'B')]);
    app.render();
    const html = app.container.innerHTML;
    for (const title of ['Listening rhythm', 'Session snapshot', 'Artists across the years', 'On repeat', 'Frequently skipped', 'Frequent short listens', 'Artist variety by year', 'Busiest music days', 'Session openers', 'Session closers']) {
        assert.equal(html.split(`<h4>${title}</h4>`).length - 1, 1, title);
    }
    assert.equal((html.match(/<details /g) || []).length, 3);
    assert.doesNotMatch(html, /<details [^>]*\bopen\b/);
    assert.doesNotMatch(html, /Hidden Gems|Your Listening Personality|Track Chains|Album Transitions/);
    assert.match(html, /outgoing changes, not all listening/);
    assert.match(html, /&lt;Shared &amp; song&gt;/);
    assert.match(html, /data-detail-extra="A"/);
    app.elements.get('deepdive-chain-type').listeners.change({ target: { value: 'album' } });
    assert.match(app.elements.get('deepdive-chains').innerHTML, /data-detail-type="album"/);
    const details = app.elements.get('deepdive-session-details');
    details.open = true;
    details.listeners.toggle();
    app.render();
    assert.match(app.container.innerHTML, /value="album" selected/);
    assert.match(app.container.innerHTML, /id="deepdive-session-details" open/);
});

test('empty filtered music gives one actionable empty state instead of fabricated personality and empty cards', () => {
    const app = setup([{ ...entry(0), isPodcast: true }]);
    app.render();
    assert.match(app.container.innerHTML, /No music within the current filters/);
    assert.doesNotMatch(app.container.innerHTML, /Morning|Session snapshot|<details/);
});

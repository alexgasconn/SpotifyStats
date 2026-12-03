import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as store from '../js/store.js';
import { esc, escAttr, formatDate } from '../js/utils.js';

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

function setup(data) {
    const source = readFileSync(new URL('../js/tabs/deepdive.js', import.meta.url), 'utf8')
        .replace(/^import .*$/gm, '').replace(/^export /gm, '');
    const elements = new Map();
    for (const id of ['deepdive-chain-type', 'deepdive-chains', 'deepdive-short-listens', 'deepdive-session-details', 'deepdive-history']) {
        elements.set(id, { id, listeners: {}, open: false, innerHTML: '',
            addEventListener(type, handler) { this.listeners[type] = handler; }, querySelectorAll: () => [] });
    }
    const container = { innerHTML: '', querySelector: selector => elements.get(selector.slice(1)),
        querySelectorAll: selector => selector === 'details.deepdive-section' ? [...elements.values()].slice(2) : [] };
    const context = { store, esc, escAttr, formatDate, openDetail() {},
        document: { getElementById: () => container }, window: { spotifyData: { full: data, filtered: data } } };
    vm.runInNewContext(source, context);
    return { container, elements, context, render: () => context.renderDeepDiveTab() };
}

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

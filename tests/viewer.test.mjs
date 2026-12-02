import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../js/tabs/viewer.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace('export function renderViewerTab()', 'function renderViewerTab()');

class Element {
    constructor(id = '') {
        this.id = id;
        this.children = [];
        this.dataset = {};
        this.listeners = {};
        this.style = { setProperty(name, value) { this[name] = value; } };
        this.classList = { toggle() {}, contains: () => true };
        this.value = '';
        this.checked = false;
        this.hidden = false;
    }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    fire(type) { this.listeners[type]?.({ target: this }); }
    append(...children) { this.children.push(...children); }
    appendChild(child) { this.children.push(child); }
    replaceChildren() { this.children = []; }
    get firstChild() { return this.children[0]; }
    getContext() { return {}; }
    closest() { return this; }
    setCustomValidity() {}
    reportValidity() {}
}

function viewer(seriesOverride) {
    const controls = new Map();
    const container = new Element('viewer-content');
    container.querySelector = selector => {
        if (!controls.has(selector)) controls.set(selector, new Element(selector));
        return controls.get(selector);
    };
    const values = {
        '#viewer-entity-type': 'artist', '#viewer-topx': '2', '#viewer-metric': 'plays',
        '#viewer-value-mode': 'accum', '#viewer-rolling-window': '4', '#viewer-granularity': 'month',
        '#viewer-chart-type': 'line', '#viewer-from': '2025-01-01', '#viewer-to': '2025-03-01',
        '#viewer-speed': '100'
    };
    for (const [selector, value] of Object.entries(values)) container.querySelector(selector).value = value;
    container.querySelector('#viewer-lock-camera').checked = true;
    const frames = new Map();
    let nextFrame = 0;
    const charts = [];
    class Chart {
        constructor(_context, config) { Object.assign(this, config); charts.push(this); }
        update() { this.updates = (this.updates || 0) + 1; }
        destroy() { this.destroyed = true; }
    }
    const series = seriesOverride || {
        labels: ['2025-01-01', '2025-02-01', '2025-03-01'],
        entities: [{ key: 'A', name: 'A' }, { key: 'B', name: 'B' }],
        seriesByKey: { A: [10, 20, 30], B: [0, 30, 40] }
    };
    const context = {
        Chart, store: { calculateViewerAccumulatedSeries: () => series },
        formatDate: value => value, parseDateInput: value => value,
        document: { getElementById: () => container, createElement: () => new Element() },
        window: { spotifyData: { filtered: [
            { date: '2025-01-01', trackName: 'one' }, { date: '2025-03-01', trackName: 'two' }
        ] } },
        requestAnimationFrame: callback => { const id = ++nextFrame; frames.set(id, callback); return id; },
        cancelAnimationFrame: id => frames.delete(id)
    };
    vm.runInNewContext(source, context);
    context.renderViewerTab();
    return {
        get: selector => container.querySelector(selector), charts, frames,
        tick(time) {
            const [id, callback] = frames.entries().next().value;
            frames.delete(id);
            callback(time);
        }
    };
}

test('line playback extends a single chart continuously and pause and seek retain position', () => {
    const v = viewer();
    const chart = v.charts[0];
    v.get('#viewer-play-btn').fire('click');
    v.tick(0);
    v.tick(50);
    assert.equal(v.charts.length, 1);
    const a = chart.data.datasets.find(dataset => dataset.label.includes('A'));
    assert.equal(a.data.at(-1).x, 0.5);
    assert.equal(a.data.at(-1).y, 15);
    assert.equal(chart.options.scales.y.max, 42);
    v.get('#viewer-pause-btn').fire('click');
    assert.equal(v.frames.size, 0);
    v.get('#viewer-play-btn').fire('click');
    v.tick(1000);
    v.tick(1050);
    assert.equal(chart.data.datasets.find(dataset => dataset.label.includes('A')).data.at(-1).y, 20);
    v.get('#viewer-scrub').value = '3';
    v.get('#viewer-scrub').fire('input');
    assert.equal(v.frames.size, 0);
    assert.equal(chart.data.datasets.find(dataset => dataset.label.includes('A')).data.at(-1).y, 30);
});

test('bar race interpolates values and rank with stable rows', () => {
    const v = viewer();
    v.get('#viewer-chart-type').value = 'bar';
    v.get('#viewer-chart-type').fire('change');
    v.get('#viewer-play-btn').fire('click');
    v.tick(0);
    const bars = v.get('#viewer-bars');
    const a = bars.children.find(row => row.dataset.key === 'A');
    const b = bars.children.find(row => row.dataset.key === 'B');
    v.tick(50);
    assert.equal(bars.children.find(row => row.dataset.key === 'A'), a);
    assert.equal(a.style.top, '25%');
    assert.equal(b.style.top, '25%');
    assert.equal(a.children[2].textContent, '15 plays');
    assert.equal(b.children[2].textContent, '15 plays');
    v.get('#viewer-reset-btn').fire('click');
    assert.equal(v.frames.size, 0);
    assert.equal(a.style.top, '0%');
    assert.equal(a.children[2].textContent, '10 plays');
});

test('changing speed during playback keeps the current position and completes at the last period', () => {
    const v = viewer();
    v.get('#viewer-play-btn').fire('click');
    v.tick(0);
    v.tick(50);
    v.get('#viewer-speed').value = '200';
    v.get('#viewer-speed').fire('input');
    v.tick(150);
    assert.equal(v.charts[0].data.datasets.find(dataset => dataset.label.includes('A')).data.at(-1).y, 20);
    v.tick(350);
    assert.equal(v.frames.size, 0);
    assert.equal(v.get('#viewer-scrub').value, '3');
});

test('a single period renders without scheduling playback', () => {
    const v = viewer({
        labels: ['2025-01-01'],
        entities: [{ key: 'A', name: 'A' }],
        seriesByKey: { A: [10] }
    });
    v.get('#viewer-play-btn').fire('click');
    assert.equal(v.frames.size, 0);
    assert.equal(v.charts[0].data.datasets[0].data[0].y, 10);
});

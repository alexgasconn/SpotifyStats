import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { readCalendarDate, setupCalendarInput } from '../js/utils.js';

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
    setAttribute() {}
    remove() {}
    setCustomValidity(message) { this.validationMessage = message; }
    reportValidity() { this.reported = true; }
}

function viewer(seriesOverride, options = {}) {
    const controls = new Map();
    const container = new Element('viewer-content');
    container.querySelector = selector => {
        if (!controls.has(selector)) controls.set(selector, new Element(selector));
        return controls.get(selector);
    };
    container.querySelectorAll = () => [...controls.values()];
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
    const builds = [];
    const text = [];
    const stoppedTracks = [];
    const downloads = [];
    let activeRecorder;
    const canvasContext = {
        fillRect() {}, drawImage() {},
        fillText(value) { text.push(value); }
    };
    const track = { stop: () => stoppedTracks.push(true), requestFrame() {} };
    const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
    class Recorder {
        static isTypeSupported(type) { return options.unsupported ? false : type === 'video/webm;codecs=vp8'; }
        constructor() { this.state = 'inactive'; activeRecorder = this; }
        start() { if (options.startError) throw new Error('test failure'); this.state = 'recording'; }
        stop() {
            this.state = 'inactive';
            if (options.delayedStop) return;
            this.flush();
        }
        flush() {
            this.ondataavailable?.({ data: new Blob(['video']) });
            this.onstop?.();
        }
    }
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
        Chart, store: { calculateViewerAccumulatedSeries: (_data, options) => { builds.push(options); return series; } },
        formatDate: value => value, readCalendarDate, setupCalendarInput,
        document: {
            getElementById: () => container,
            createElement: tag => {
                const element = new Element();
                if (tag === 'canvas' && options.recording) {
                    element.getContext = () => canvasContext;
                    element.captureStream = () => stream;
                }
                if (tag === 'a') element.click = () => downloads.push(element.download);
                return element;
            },
            addEventListener() {}, removeEventListener() {}
        },
        window: { spotifyData: { filtered: [
            { date: '2025-01-01', trackName: 'one' }, { date: '2025-03-01', trackName: 'two' }
        ] } },
        requestAnimationFrame: callback => { const id = ++nextFrame; frames.set(id, callback); return id; },
        cancelAnimationFrame: id => frames.delete(id),
        MediaRecorder: Recorder, Blob,
        URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
        setTimeout() {}
    };
    vm.runInNewContext(source, context);
    context.renderViewerTab();
    return {
        get: selector => container.querySelector(selector), charts, frames, downloads, stoppedTracks, text, builds,
        flushRecording: () => activeRecorder.flush(),
        tick(time) {
            const [id, callback] = frames.entries().next().value;
            frames.delete(id);
            callback(time);
        }
    };
}

test('viewer rejects reversed date ranges and keeps the existing chart', () => {
    const v = viewer();
    const previousBuilds = v.builds.length;
    v.get('#viewer-from').value = '2025-03-01';
    v.get('#viewer-to').value = '2025-01-01';
    v.get('#viewer-build-btn').fire('click');
    assert.equal(v.builds.length, previousBuilds);
    assert.match(v.get('#viewer-from').validationMessage, /cannot be after/);
    assert.equal(v.charts[0].destroyed, undefined);
});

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

test('exports a complete bar animation and restores the previous playback position', () => {
    const v = viewer(undefined, { recording: true });
    v.get('#viewer-chart-type').value = 'bar';
    v.get('#viewer-chart-type').fire('change');
    v.get('#viewer-scrub').value = '2';
    v.get('#viewer-scrub').fire('input');
    v.get('#viewer-export-btn').fire('click');
    assert.equal(v.get('#viewer-export-cancel').hidden, false);
    v.tick(0);
    v.tick(550);
    assert.ok(v.text.includes('15 plays'));
    v.tick(1200);
    assert.deepEqual(v.downloads, ['spotify-viewer.webm']);
    assert.equal(v.stoppedTracks.length, 1);
    assert.equal(v.get('#viewer-scrub').value, '2');
    assert.equal(v.get('#viewer-export-cancel').hidden, true);
});

test('cancelling an export stops recording without downloading', () => {
    const v = viewer(undefined, { recording: true });
    v.get('#viewer-export-btn').fire('click');
    v.get('#viewer-export-cancel').fire('click');
    assert.equal(v.frames.size, 0);
    assert.deepEqual(v.downloads, []);
    assert.equal(v.stoppedTracks.length, 1);
    assert.match(v.get('#viewer-export-status').textContent, /cancelled/);
});

test('recorded tracks stay live until the recorder delivers its final data', () => {
    const v = viewer(undefined, { recording: true, delayedStop: true });
    v.get('#viewer-export-btn').fire('click');
    v.tick(0);
    v.tick(1200);
    assert.equal(v.stoppedTracks.length, 0);
    assert.equal(v.get('#viewer-export-btn').disabled, true);
    assert.deepEqual(v.downloads, []);
    v.flushRecording();
    assert.equal(v.stoppedTracks.length, 1);
    assert.deepEqual(v.downloads, ['spotify-viewer.webm']);
    assert.equal(v.get('#viewer-export-btn').disabled, undefined);
});

test('unsupported or failed recording reports an error without starting playback', () => {
    for (const options of [{}, { recording: true, unsupported: true }, { recording: true, startError: true }]) {
        const v = viewer(undefined, options);
        v.get('#viewer-export-btn').fire('click');
        assert.match(v.get('#viewer-export-status').textContent, /not supported|cannot record|Could not start/);
        assert.equal(v.frames.size, 0);
        assert.deepEqual(v.downloads, []);
        if (options.startError) assert.equal(v.stoppedTracks.length, 1);
    }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { escAttr, formatDate, formatDateTime, parseDateInput, readCalendarDate, setupCalendarInput } from '../js/utils.js';

test('dates use dd/mm/yyyy regardless of input representation', () => {
    assert.equal(formatDate('2025-01-02'), '02/01/2025');
    assert.equal(formatDate('2025-01'), '01/01/2025');
    assert.equal(formatDate(new Date(2025, 0, 2)), '02/01/2025');
    assert.equal(formatDateTime(new Date(2025, 0, 2, 3, 4)), '02/01/2025 03:04');
});

test('date filters parse valid dd/mm/yyyy and reject impossible dates', () => {
    assert.equal(parseDateInput('29/02/2024'), '2024-02-29');
    assert.equal(parseDateInput('29/02/2025'), null);
    assert.equal(parseDateInput('31/04/2025'), null);
    assert.equal(parseDateInput(''), '');
});

test('calendar inputs reject invalid dates and manual edits while allowing navigation and clearing', () => {
    const listeners = {};
    const input = {
        value: '2024-02-29',
        addEventListener(type, callback) { listeners[type] = callback; },
        setCustomValidity(message) { this.message = message; },
        dispatchEvent(event) { this.events.push(event.type); },
        events: []
    };
    const clear = { addEventListener(_type, callback) { this.click = callback; } };
    setupCalendarInput(input, clear);
    assert.equal(readCalendarDate(input), '2024-02-29');
    input.value = '2025-02-29';
    assert.equal(readCalendarDate(input), null);
    input.value = '0000-01-01';
    assert.equal(readCalendarDate(input), null);
    for (const key of ['1', 'Backspace', 'Delete', 'ArrowUp']) {
        let prevented = false;
        listeners.keydown({ key, preventDefault() { prevented = true; } });
        assert.ok(prevented, key);
    }
    let prevented = false;
    listeners.keydown({ key: 'Tab', preventDefault() { prevented = true; } });
    assert.equal(prevented, false);
    clear.click();
    assert.equal(input.value, '');
    assert.deepEqual(input.events, ['input', 'change']);
});

test('attribute escaping preserves entity-like text without allowing HTML injection', () => {
    const value = 'A &quot; & <tag> "song"';
    assert.equal(
        escAttr(value),
        'A &amp;quot; &amp; &lt;tag&gt; &quot;song&quot;'
    );
});
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../src/ui.js');

const { toastDuration, TOAST_TIMING } = globalThis.PaymentUI;

test('short message stays for the minimum time', () => {
  assert.equal(toastDuration('저장했어요.'), TOAST_TIMING.minMs);
});

test('long message stays longer, by length, up to the cap', () => {
  const medium = '가'.repeat(60);
  assert.equal(toastDuration(medium), 60 * TOAST_TIMING.msPerChar);
  assert.ok(toastDuration(medium) > TOAST_TIMING.minMs);
  assert.equal(toastDuration('가'.repeat(500)), TOAST_TIMING.maxMs);
});

test('message with an undo button gets time to press it', () => {
  assert.equal(toastDuration('기록을 지웠어요.', { hasAction: true }), TOAST_TIMING.actionMs);
  assert.ok(TOAST_TIMING.actionMs > TOAST_TIMING.minMs);
});

test('long message with an action never gets less than its reading time', () => {
  const long = '가'.repeat(100);
  assert.equal(toastDuration(long, { hasAction: true }), TOAST_TIMING.maxMs);
});

test('empty or missing message falls back to the minimum', () => {
  assert.equal(toastDuration(''), TOAST_TIMING.minMs);
  assert.equal(toastDuration(undefined), TOAST_TIMING.minMs);
});

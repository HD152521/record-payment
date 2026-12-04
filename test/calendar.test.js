const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/lib/calendar.js');

test('monthGrid fills six Sunday-first weeks around the month', () => {
  const days = C.monthGrid(2026, 11); // 2026년 12월 1일은 화요일
  assert.equal(days.length, 42);
  assert.deepEqual(days[0], { key: '2026-11-29', day: 29, inMonth: false });
  assert.deepEqual(days[2], { key: '2026-12-01', day: 1, inMonth: true });
  assert.equal(days.filter((d) => d.inMonth).length, 31);
});

test('parseKey accepts real calendar days only', () => {
  assert.equal(C.parseKey('2028-02-29').getDate(), 29);
  assert.equal(C.parseKey('2026-02-29'), null);
  assert.equal(C.parseKey(''), null);
});

test('addMonths keeps the day inside the target month', () => {
  assert.equal(C.toKey(C.addMonths(C.parseKey('2026-01-31'), 1)), '2026-02-28');
  assert.equal(C.toKey(C.addMonths(C.parseKey('2026-01-15'), -1)), '2025-12-15');
});

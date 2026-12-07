const { test } = require('node:test');
const assert = require('node:assert/strict');
const ST = require('../src/lib/settings.js');

test('budget input: digits only, leading zeros dropped, capped at 11 digits', () => {
  assert.equal(ST.budgetDigits('10,000'), '10000');
  assert.equal(ST.budgetDigits('1a2b3 원'), '123');
  assert.equal(ST.budgetDigits('000500'), '500');
  assert.equal(ST.budgetDigits('0'), '0');
  assert.equal(ST.budgetDigits(''), '');
  assert.equal(ST.budgetDigits('abc'), '');
  assert.equal(ST.budgetDigits('123456789012345'), '12345678901');
});

test('formatBudgetInput shows commas, accepts numbers and strings', () => {
  assert.equal(ST.formatBudgetInput(10000), '10,000');
  assert.equal(ST.formatBudgetInput('1250000'), '1,250,000');
  assert.equal(ST.formatBudgetInput('12a3'), '123');
  assert.equal(ST.formatBudgetInput(null), '');
  assert.equal(ST.formatBudgetInput(''), '');
});

test('parseBudgetInput returns a plain number or null for empty', () => {
  assert.equal(ST.parseBudgetInput('10,000'), 10000);
  assert.equal(ST.parseBudgetInput(' 1,250,000 '), 1250000);
  assert.equal(ST.parseBudgetInput(''), null);
  assert.equal(ST.parseBudgetInput('원'), null);
});

test('caret stays after the same number of digits once commas move', () => {
  // "1000|" + "0" typed → "10000|" → "10,000|"
  assert.equal(ST.budgetCaret('10,000', 5), 6);
  // caret after the first digit of "12,345": 1 digit before it
  assert.equal(ST.budgetCaret('12,345', 1), 1);
  assert.equal(ST.budgetCaret('12,345', 2), 2);
  assert.equal(ST.budgetCaret('12,345', 3), 4);
  assert.equal(ST.budgetCaret('12,345', 0), 0);
  assert.equal(ST.budgetCaret('', 0), 0);
});

test('saved value through normalizeSettings stays a number (save / load / backup path)', () => {
  const saved = ST.normalizeSettings({ budgetKRW: ST.parseBudgetInput('300,000') });
  assert.equal(saved.budgetKRW, 300000);
  assert.equal(typeof saved.budgetKRW, 'number');
  assert.equal(ST.formatBudgetInput(saved.budgetKRW), '300,000');
  assert.equal(ST.normalizeSettings({ budgetKRW: ST.parseBudgetInput('') }).budgetKRW, null);
});

test('budgetSaveMessage: 저장할 수 없는 예산은 정했다고 하지 않는다', () => {
  assert.deepEqual(ST.budgetSaveMessage(null), { ok: true, text: '예산을 껐어요.' });
  assert.deepEqual(ST.budgetSaveMessage(250000), { ok: true, text: '월 예산을 250,000원으로 정했어요.' });
  assert.equal(ST.budgetSaveMessage(0).ok, false);
  assert.match(ST.budgetSaveMessage(0).text, /1원 이상/);
  assert.equal(ST.budgetSaveMessage(ST.MAX_BUDGET + 1).ok, false);
  assert.match(ST.budgetSaveMessage(ST.MAX_BUDGET + 1).text, /100억 원까지/);
  assert.equal(ST.budgetSaveMessage(ST.MAX_BUDGET).ok, true);
});

test('visitOffers defaults to on and only an explicit false turns it off', () => {
  assert.equal(ST.normalizeSettings(undefined).visitOffers, true);
  assert.equal(ST.normalizeSettings({ visitOffers: 'no' }).visitOffers, true);
  assert.equal(ST.normalizeSettings({ visitOffers: false }).visitOffers, false);
});

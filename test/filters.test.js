const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/lib/ledger.js');
const F = require('../src/lib/filters.js');

const NOW = new Date(2026, 10, 12, 12).getTime(); // 2026-11-12
const day = (m, d, y = 2026) => new Date(y, m - 1, d).getTime();
const rec = (fields) => L.createRecord({
  site: 'netflix.com', kind: 'subscription', cycle: 'monthly', amount: 10000, currency: 'KRW',
  review: 'confirmed', startedAt: day(9, 5), card: { brand: '신한', last4: '1111' }, ...fields,
}, day(9, 5));
const catOf = (r) => ({ 'netflix.com': 'life', 'cursor.com': 'dev' }[r.site] || null);
const opts = { now: NOW, categoryOf: catOf };
const filter = (f) => ({ ...F.EMPTY, ...f });

test('날짜 문자열은 올바른 날짜만 받는다', () => {
  assert.equal(F.parseDay('2026-11-12'), day(11, 12));
  assert.equal(F.parseDay('2026-02-30'), null);
  assert.equal(F.parseDay('abc'), null);
  assert.equal(F.parseDay(''), null);
});

test('기간은 끝나는 날을 포함하고, 거꾸로 적어도 바로잡는다', () => {
  assert.deepEqual(F.rangeOf(filter({ from: '2026-11-01', to: '2026-11-30' })), { from: day(11, 1), to: day(12, 1) });
  assert.deepEqual(F.rangeOf(filter({ from: '2026-11-30', to: '2026-11-01' })), { from: day(11, 1), to: day(12, 1) });
  assert.deepEqual(F.rangeOf(F.EMPTY), { from: null, to: null });
});

test('기간 단축 선택: 이번 달·지난달·최근 3개월', () => {
  const p = F.presets(NOW);
  assert.deepEqual(p.this, { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(p.last, { from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(p.last3, { from: '2026-09-01', to: '2026-11-30' });
  assert.deepEqual(F.monthBounds('2024-02'), { from: '2024-02-01', to: '2024-02-29' });
});

test('결제 내역은 구독의 결제일마다 한 줄, 일회성은 결제한 날 한 줄', () => {
  const list = [
    rec({}),
    rec({ site: 'shop.com', kind: 'one_time', cycle: null, amount: 30000, startedAt: day(10, 3) }),
  ];
  const events = F.payments(list, filter({ from: '2026-10-01', to: '2026-11-30' }), opts);
  assert.deepEqual(events.map((e) => [new Date(e.ts).getMonth() + 1, new Date(e.ts).getDate(), e.record.site]),
    [[11, 5, 'netflix.com'], [10, 5, 'netflix.com'], [10, 3, 'shop.com']]);
});

test('기간을 안 정하면 첫 결제일부터 이번 달 끝까지', () => {
  const events = F.payments([rec({})], F.EMPTY, opts);
  assert.equal(events.length, 3); // 9월·10월·11월
});

test('해지한 구독은 해지 뒤 결제가 안 생긴다', () => {
  const canceled = rec({ status: 'canceled', canceledAt: day(10, 20) });
  const events = F.payments([canceled], F.EMPTY, opts);
  assert.equal(events.length, 2);
});

test('카드·분류·유형·검색으로 거른다', () => {
  const list = [
    rec({}),
    rec({ id: 'b', site: 'cursor.com', card: { brand: '국민', last4: '2222' }, amount: 28000 }),
    rec({ id: 'c', site: 'shop.com', kind: 'one_time', cycle: null, card: null, startedAt: day(11, 2) }),
  ];
  const sites = (f) => F.payments(list, filter(f), opts).map((e) => e.record.site).filter((s, i, a) => a.indexOf(s) === i).sort();
  assert.deepEqual(sites({ card: '2222' }), ['cursor.com']);
  assert.deepEqual(sites({ card: F.NO_CARD }), ['shop.com']);
  assert.deepEqual(sites({ category: 'life' }), ['netflix.com']);
  assert.deepEqual(sites({ category: 'other' }), ['shop.com']);
  assert.deepEqual(sites({ kind: 'one_time' }), ['shop.com']);
  assert.deepEqual(sites({ q: 'CURSOR' }), ['cursor.com']);
});

test('확인 대기·연결 값에 포함된 결제는 보이되 합계에서 뺀다', () => {
  const pending = rec({ id: 'p', review: 'pending', userEdited: false });
  const covered = rec({ id: 'c', site: 'aws.amazon.com' });
  const events = F.payments([rec({}), pending, covered], filter({ from: '2026-11-01', to: '2026-11-30' }), {
    ...opts, isCovered: (r) => r.id === 'c',
  });
  assert.equal(events.length, 3);
  const t = F.totals(events, 1400);
  assert.equal(t.count, 3);
  assert.equal(t.countedCount, 1);
  assert.equal(t.krw, 10000);
});

test('합계: 달러는 환율로 원화에 합치고 환율이 없으면 따로 남긴다', () => {
  const events = F.payments([rec({ currency: 'USD', amount: 20 }), rec({ id: 'k', amount: 5000 })], filter({ from: '2026-11-01', to: '2026-11-30' }), opts);
  assert.equal(F.totals(events, 1400).krw, 33000);
  const noFx = F.totals(events, 0);
  assert.equal(noFx.krw, 5000);
  assert.deepEqual(noFx.unconverted, { USD: 20 });
});

test('기록 목록: 기간을 정하면 그 기간에 결제가 있는 기록만', () => {
  const old = rec({ id: 'o', site: 'old.com', kind: 'one_time', cycle: null, startedAt: day(1, 3) });
  const list = [rec({}), old];
  assert.deepEqual(F.recordsIn(list, filter({ from: '2026-11-01', to: '2026-11-30' }), opts).map((r) => r.site), ['netflix.com']);
  assert.equal(F.recordsIn(list, F.EMPTY, opts).length, 2);
});

test('묶기: 날짜별·월별은 최근이 위, 카드별·분류별은 큰 금액이 위', () => {
  const list = [rec({}), rec({ id: 'b', site: 'cursor.com', card: { brand: '국민', last4: '2222' }, amount: 28000, startedAt: day(10, 20) })];
  const events = F.payments(list, filter({ from: '2026-10-01', to: '2026-11-30' }), opts);
  const names = { cardLabel: (l4) => `카드 ${l4}`, categoryLabel: (k) => k };
  assert.deepEqual(F.group(events, 'day', names).map((g) => g.key), ['2026-11-20', '2026-11-05', '2026-10-20', '2026-10-05']);
  assert.deepEqual(F.group(events, 'month', names).map((g) => [g.key, g.krw]), [['2026-11', 38000], ['2026-10', 38000]]);
  const byCard = F.group(events, 'card', names);
  assert.deepEqual(byCard.map((g) => [g.label, g.krw]), [['카드 2222', 56000], ['카드 1111', 20000]]);
  assert.equal(F.group(events, 'none', names).length, 1);
});

test('주소 글자로 저장하고 되살린다. 이상한 값은 버린다', () => {
  const f = filter({ from: '2026-11-01', to: '2026-11-30', card: '1111', kind: 'subscription', q: '넷플' });
  assert.deepEqual(F.fromQuery(F.toQuery(f)), f);
  assert.equal(F.toQuery(F.EMPTY), '');
  const bad = F.fromQuery('from=nope&card=%3Cx%3E&kind=evil&category=A%20B&q=' + 'a'.repeat(200));
  assert.equal(bad.from, '');
  assert.equal(bad.card, '');
  assert.equal(bad.kind, 'all');
  assert.equal(bad.category, '');
  assert.equal(bad.q.length, 60);
});

test('걸러진 조건이 있는지 알려 준다', () => {
  assert.equal(F.isActive(F.EMPTY), false);
  assert.equal(F.isActive(filter({ card: '1111' })), true);
  assert.equal(F.isActive(filter({ kind: 'one_time' })), true);
});

test('목록 순서: 확인할 것 → 다음 결제가 가까운 구독 → 그 밖(최신순) → 해지', () => {
  const list = [
    rec({ site: 'canceled', status: 'canceled' }),
    rec({ site: 'once-old', kind: 'one_time', cycle: null, startedAt: day(9, 1) }),
    rec({ site: 'later', startedAt: day(9, 28) }),
    rec({ site: 'once-new', kind: 'one_time', cycle: null, startedAt: day(11, 1) }),
    rec({ site: 'soon', startedAt: day(9, 15) }),
    rec({ site: 'check', review: 'pending' }),
  ];
  const before = list.map((r) => r.site);
  assert.deepEqual(F.sortForList(list, NOW).map((r) => r.site), ['check', 'soon', 'later', 'once-new', 'once-old', 'canceled']);
  assert.deepEqual(list.map((r) => r.site), before); // 원본은 그대로
});

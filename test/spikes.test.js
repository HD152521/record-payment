const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/lib/spikes.js');

const at = (d) => Date.UTC(2026, 11, d, 3);
const entry = (fields) => ({ provider: 'openai', label: 'OpenAI', month: '2026-12', currency: 'USD', lastMonth: 20, monthToDate: 22, projected: 45, ...fields });
const find = (costs, d = 10, usdKrw = 1000) => S.find(costs, at(d), { usdKrw, billingKey: '2026-12' });

test('월말 예상이 지난달의 1.5배 이상이고 1만 원 넘게 늘면 알린다', () => {
  const [s] = find({ a: entry({}) });
  assert.equal(s.key, 'a:2026-12');
  assert.equal(s.reached, false);
  assert.equal(s.title, 'OpenAI 사용료가 지난달의 2.3배가 될 것 같아요');
  assert.equal(s.message, '지난달 20,000원 → 이번 달 월말 예상 45,000원');
});

test('배수만 크고 금액이 작거나, 금액만 늘고 배수가 작으면 알리지 않는다', () => {
  assert.deepEqual(find({ a: entry({ lastMonth: 2, monthToDate: 3, projected: 9 }) }), []);
  assert.deepEqual(find({ a: entry({ lastMonth: 100, monthToDate: 110, projected: 140 }) }), []);
});

test('월초에는 예상이 흔들려서 알리지 않지만, 이미 쓴 돈이 넘었으면 알린다', () => {
  assert.deepEqual(find({ a: entry({}) }, 2), []);
  const [s] = find({ a: entry({ monthToDate: 40, projected: 600 }) }, 2);
  assert.equal(s.reached, true);
  assert.equal(s.title, 'OpenAI 사용료가 벌써 지난달의 2배예요');
});

test('지난달 값이 없거나, 다른 달 값이거나, 환율이 없으면 건너뛴다', () => {
  assert.deepEqual(find({ a: entry({ lastMonth: 0 }) }), []);
  assert.deepEqual(find({ a: entry({ month: '2026-11' }) }), []);
  assert.deepEqual(find({ a: entry({}) }, 10, 0), []);
  assert.deepEqual(find(undefined), []);
});

test('월초에 한 번에 청구된 고정비처럼 아직 지난달만큼 안 썼으면 예상만으로는 알리지 않는다', () => {
  assert.deepEqual(find({ a: entry({ lastMonth: 25, monthToDate: 20, projected: 140 }) }), []);
});

test('월초에 가져온 예상은 나중에 확인해도 알리지 않는다', () => {
  assert.deepEqual(find({ a: entry({ fetchedAt: at(3) }) }, 10), []);
});

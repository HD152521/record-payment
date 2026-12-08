const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/lib/ledger.js');
const A = require('../src/lib/ai-spend.js');

const NOW = Date.UTC(2026, 11, 8, 3);
const day = (m, d) => new Date(2026, m - 1, d).getTime();
const rec = (fields) => L.createRecord({
  site: 'chatgpt.com', kind: 'subscription', cycle: 'monthly', amount: 20, currency: 'USD',
  review: 'confirmed', startedAt: day(10, 5), ...fields,
}, day(10, 5));
const opts = { usdKrw: 1000 };

test('AI 구독만 한 달 금액으로 합친다(연간은 12로 나눔)', () => {
  const s = A.summary([
    rec({}),
    rec({ site: 'claude.ai', amount: 240, cycle: 'yearly' }),
    rec({ site: 'netflix.com', amount: 13500, currency: 'KRW' }),
  ], NOW, opts);
  assert.equal(s.totalKRW, 40000);
  assert.deepEqual(s.items.map((i) => [i.name, i.krw]), [['ChatGPT', 20000], ['Claude', 20000]]);
});

test('확인 전·해지·일회성·아직 체험 중인 것은 세지 않는다', () => {
  const s = A.summary([
    rec({ review: 'pending' }),
    rec({ status: 'canceled' }),
    rec({ kind: 'one_time', cycle: null }),
    rec({ trial: true, startedAt: NOW + 5 * 86_400_000 }),
  ], NOW, opts);
  assert.equal(s.totalKRW, 0);
  assert.deepEqual(s.items, []);
});

test('같은 쓰임이 둘 이상이면 겹침으로 알려 준다', () => {
  const s = A.summary([rec({}), rec({ site: 'claude.ai' }), rec({ site: 'cursor.com' })], NOW, opts);
  assert.deepEqual(s.overlaps.map((g) => [g.label, g.names]), [['대화형', ['ChatGPT', 'Claude']]]);
});

test('GitHub는 메모에 Copilot이 있을 때만 AI(코딩)로 본다', () => {
  assert.deepEqual(A.summary([rec({ site: 'github.com', note: 'Pro' })], NOW, opts).items, []);
  assert.equal(A.summary([rec({ site: 'github.com', note: 'Copilot Pro' })], NOW, opts).items[0].name, 'GitHub Copilot');
});

test('OpenAI 사용료는 월말 예상을 더하고, 연결에 포함된 구독 기록은 두 번 세지 않는다', () => {
  const records = [rec({ site: 'platform.openai.com', amount: 50 })];
  const costs = {
    a: { provider: 'openai', month: '2026-12', currency: 'USD', monthToDate: 3, projected: 12 },
    b: { provider: 'aws', month: '2026-12', currency: 'USD', monthToDate: 100, projected: 300 },
    c: { provider: 'openai', month: '2026-11', currency: 'USD', monthToDate: 99, projected: 99 },
  };
  const s = A.summary(records, NOW, { ...opts, costs, billingKey: '2026-12', isCovered: () => true });
  assert.equal(s.totalKRW, 12000);
  assert.deepEqual(s.groups.map((g) => g.key), ['api']);
});

test('환율이 없어 못 바꾼 금액이 있으면 알린다', () => {
  const s = A.summary([rec({})], NOW, { usdKrw: 0 });
  assert.equal(s.hasUnconverted, true);
});

test('영수증: 서비스 이름과 금액만 담고, 가리면 숫자가 하나도 남지 않는다', () => {
  const s = A.summary([rec({ note: '비밀 메모', card: { brand: '신한', last4: '9876' } })], NOW, opts);
  const open = A.receipt(s, NOW, {});
  assert.deepEqual(open.lines, [{ name: 'ChatGPT', amount: '20,000원' }]);
  assert.equal(open.total, '20,000원');
  assert.equal(open.yearly, '240,000원');
  const hidden = A.receipt(s, NOW, { hideAmounts: true });
  assert.doesNotMatch(JSON.stringify([hidden.lines, hidden.total, hidden.yearly]), /\d/);
  assert.doesNotMatch(JSON.stringify(open), /비밀 메모|9876|신한/);
});

test('월초라 예상이 없으면 지난달과 지금까지 중 큰 값을 쓴다', () => {
  const costs = { a: { provider: 'openai', month: '2026-12', currency: 'USD', monthToDate: 0, lastMonth: 300, projected: null } };
  assert.equal(A.summary([], NOW, { ...opts, costs, billingKey: '2026-12' }).totalKRW, 300000);
});

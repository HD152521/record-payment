/* 빠른 추가: 목록에서 여러 곳을 골라 요금제·카드·결제일만 칩으로 정하고 한 번에 기록한다. 타자 입력을 줄이는 게 목적. */
(function (root) {
  'use strict';

  const L = root.PaymentLedger || (typeof require === 'function' ? require('./ledger.js') : null);
  const K = root.PaymentCatalog || (typeof require === 'function' ? require('./catalog.js') : null);
  const MAX_BATCH = 30;
  const DAY = 24 * 60 * 60 * 1000;

  const midnight = (ts) => {
    const d = new Date(ts);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };

  /** 결제일 칩: 오늘 · 어제 · 이번 달 1일 (같은 날은 한 번만) */
  function dateChoices(now) {
    const today = midnight(now);
    const yesterday = midnight(today - DAY / 2);
    const d = new Date(today);
    const first = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const all = [
      { id: 'today', label: '오늘', ts: today },
      { id: 'yesterday', label: '어제', ts: yesterday },
      { id: 'first', label: '이번 달 1일', ts: first },
    ];
    return all.filter((c, i) => all.findIndex((x) => x.ts === c.ts) === i);
  }

  /** 먼저 골라 둘 카드(끝 4자리): 확인된 사용 중 구독에 가장 많이 쓴 카드, 없으면 등록 카드가 한 장일 때 그 카드.
      카드 칩(cardSummary)도 확인된 기록만 보니 여기서도 같은 기준이어야 칩 없는 값이 나오지 않는다. */
  function preferredCard(records, cards) {
    const counts = records
      .filter((r) => L.isActiveSubscription(r) && L.isConfirmed(r) && r.card && r.card.last4)
      .reduce((acc, r) => ({ ...acc, [r.card.last4]: (acc[r.card.last4] || 0) + 1 }), {});
    const [best] = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    if (best) return best[0];
    return cards.length === 1 ? cards[0].last4 : null;
  }

  function parseAmount(raw) {
    if (raw == null || String(raw).trim() === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  /**
   * 줄마다 card(null이면 카드 없음)·startedAt을 정했으면 그 값을, 정하지 않았으면(undefined) 공통 값을 쓴다.
   * @param {{ item: object, planIndex?: number|null, amount?: string|number, card?: object|null, startedAt?: number }[]} selections
   * @param {{ card: {brand:string,last4:string}|null, startedAt: number, now?: number }} opts
   */
  function buildRecords(selections, { card, startedAt, now = Date.now() }) {
    if (selections.length > MAX_BATCH) throw new Error(`한 번에 ${MAX_BATCH}개까지 추가할 수 있어요.`);
    return selections.map(({ item, planIndex = null, amount, ...own }, i) => {
      const rowCard = own.card !== undefined ? own.card : card;
      const plan = item.plans && planIndex != null ? item.plans[planIndex] || null : null;
      const fields = K.recordFields(item, plan);
      return L.createRecord({
        ...fields,
        amount: plan ? fields.amount : parseAmount(amount),
        card: rowCard ? { brand: rowCard.brand || '카드', last4: rowCard.last4 } : null,
        startedAt: Number.isFinite(own.startedAt) ? own.startedAt : startedAt,
        review: 'confirmed',
        userEdited: true,
      }, now + i); // 같은 밀리초에 만들어도 id가 겹치지 않게
    });
  }

  // IT인이 많이 쓰는 것: 처음 화면에 먼저 보여 준다(연결 화면으로 가는 곳은 제외)
  const POPULAR_IDS = ['chatgpt', 'claude', 'cursor', 'midjourney', 'notion', 'figma', 'docker', 'netflix', 'youtube', 'spotify'];

  function popularItems() {
    return POPULAR_IDS.map((id) => K.ITEMS.find((i) => i.id === id)).filter((i) => i && !i.connect);
  }

  /** 누르면 바로 담기는 기본값: 첫 요금제(없으면 금액 비움) */
  function defaultSelection(item) {
    return { item, planIndex: item.plans && item.plans.length ? 0 : null, amount: '' };
  }

  /** 고른 것의 월 환산 합계(원). 달러는 환율로 바꾸고, 금액을 모르는 것은 0으로 둔다. */
  function monthlyTotalKRW(selections, usdKrw) {
    const byCurrency = selections.reduce((acc, { item, planIndex = null, amount }) => {
      const plan = item.plans && planIndex != null ? item.plans[planIndex] || null : null;
      const f = K.recordFields(item, plan);
      const value = plan ? f.amount : parseAmount(amount);
      const monthly = L.monthlyEquivalent({ kind: 'subscription', status: 'active', cycle: f.cycle, amount: value });
      return monthly ? { ...acc, [f.currency]: (acc[f.currency] || 0) + monthly } : acc;
    }, {});
    return L.krwTotal(byCurrency, usdKrw).krw;
  }

  /** 주 버튼 문구 */
  function submitLabel(selections, usdKrw) {
    if (!selections.length) return '추가';
    const total = monthlyTotalKRW(selections, usdKrw);
    const count = `${selections.length}개 추가`;
    return total > 0 ? `${count} · 월 ${L.formatMoney(total, 'KRW')}` : count;
  }

  /** 줄마다 첫 결제일 칸이 비었을 때 흐리게 보일, 아래에서 고른 날짜. 올해가 아니면 연도도 붙인다 */
  function sharedDateHint(ts, now = Date.now()) {
    if (!Number.isFinite(ts)) return '아래에서 고른 날짜';
    const d = new Date(ts);
    const year = d.getFullYear() === new Date(now).getFullYear() ? '' : `${d.getFullYear()}년 `;
    return `${year}${d.getMonth() + 1}월 ${d.getDate()}일 (아래 날짜)`;
  }

  /** 줄마다 카드 칸의 기본값 문구. 아래에서 고른 카드 이름(없으면 빈 값)을 받는다 */
  function sharedCardOption(label) {
    return label ? `아래 카드 (${label})` : '아래에서 고른 카드';
  }

  const api = { MAX_BATCH, POPULAR_IDS, dateChoices, preferredCard, buildRecords, popularItems, defaultSelection, monthlyTotalKRW, submitLabel, sharedDateHint, sharedCardOption };
  root.PaymentQuickAdd = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);

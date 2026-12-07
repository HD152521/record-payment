/* 기록 화면의 두 가지 보기: 기록(구독·결제 하나에 한 줄)과 결제 내역(실제 결제일마다 한 줄, 날짜·월·카드·분류로 묶기).
   위에 걸린 조건(기간·카드·분류·유형·검색)을 그대로 따르고, 바로 아래에 걸러진 합계를 한 줄로 알려 준다. */
(() => {
  'use strict';

  const F = globalThis.PaymentFilters;
  const L = globalThis.PaymentLedger;
  const H = globalThis.PaymentHistory;
  const { el, recordAvatar, serviceName } = globalThis.PaymentUI;
  const FB = () => globalThis.PaymentFilterBar;
  const D = () => globalThis.PaymentDashboard;
  const $ = (id) => document.getElementById(id);

  const PAGE_SIZE = 200; // 결제 내역이 아주 길 때 한 번에 그리는 줄 수
  const KIND_LABELS = { subscription: '구독', one_time: '일회성', card_registered: '결제수단 등록', unknown: '미확인' };
  let shown = PAGE_SIZE;
  let lastSignature = '';

  const monthDay = (ts) => `${new Date(ts).getMonth() + 1}월 ${new Date(ts).getDate()}일`;
  const dayText = (key) => { const ts = F.parseDay(key); return ts == null ? '' : monthDay(ts); };

  function cardLabelOf(last4) {
    const card = D().getCards().find((c) => c.last4 === last4);
    return card && card.label ? (card.label.includes(last4) ? card.label : `${card.label} ····${last4}`) : `카드 ····${last4}`;
  }

  /** 걸린 조건을 사람 말로: "11월 1일 ~ 11월 30일 · 신한 ····1111 · 구독" */
  function describe(f) {
    const range = f.from || f.to ? `${f.from ? dayText(f.from) : '처음'} ~ ${f.to ? dayText(f.to) : '이번 달 끝'}` : '';
    const card = f.card ? (f.card === F.NO_CARD ? '카드 안 정함' : cardLabelOf(f.card)) : '';
    const category = f.category ? (H.CATEGORY_LABELS[f.category] || f.category) : '';
    const kind = f.kind !== 'all' ? KIND_LABELS[f.kind] : '';
    const q = f.q ? `"${f.q}"` : '';
    return [range, card, category, kind, q].filter(Boolean).join(' · ');
  }

  function options() {
    const dash = D();
    return {
      now: Date.now(),
      isCovered: dash.isCovered,
      categoryOf: FB().categoryOf,
      usdKrw: dash.getCloud().meta.usdKrw,
      cardLabel: cardLabelOf,
      categoryLabel: (key) => H.CATEGORY_LABELS[key] || key,
    };
  }

  function moneyOf(t) {
    return D().joinMoney(t.krw, t.unconverted);
  }

  function paymentRow(e, withDate) {
    const r = e.record;
    const upcoming = e.ts > Date.now();
    const pending = !L.isConfirmed(r);
    const flags = [
      upcoming && el('span', { class: 'badge upcoming' }, '예정'),
      pending && el('span', { class: 'badge pending' }, '확인 대기'),
      e.covered && el('span', { class: 'badge covered', title: '사용료 연결 값에 이미 들어 있어 합계에서 뺐어요' }, '연결 값에 포함'),
    ];
    const card = r.card ? `${r.card.brand} ····${r.card.last4}` : '';
    return el('li', { class: `pay${e.counted ? '' : ' is-excluded'}` },
      recordAvatar(r),
      el('button', { type: 'button', class: 'pay-name', 'aria-label': `${r.site} 수정`, onclick: () => D().openEditor(r) },
        serviceName(r.site), r.note && el('small', {}, r.note)),
      el('span', { class: 'pay-meta muted' }, [withDate && monthDay(e.ts), card].filter(Boolean).join(' · ')),
      el('span', { class: 'pay-flags' }, ...flags),
      el('b', { class: 'num pay-amount' }, e.amount == null ? '—' : L.formatMoney(e.amount, e.currency)));
  }

  function groupBlock(g, by, budget) {
    const rows = g.events.slice(0, budget.left).map((e) => paymentRow(e, by !== 'day'));
    budget.left -= rows.length;
    const head = by === 'none' ? null : el('header', { class: 'pay-head' },
      el('h3', {}, g.label), el('span', { class: 'muted' }, `${g.count}건`), el('b', { class: 'num' }, moneyOf(g)));
    return rows.length ? el('section', { class: 'pay-group' }, head, el('ul', { class: 'pay-list' }, ...rows)) : null;
  }

  function summaryText(view, f, events, list) {
    const where = describe(f);
    if (view === 'records') return `${where ? `${where} · ` : ''}기록 ${list.length}개`;
    const t = F.totals(events, D().getCloud().meta.usdKrw);
    const skipped = t.count - t.countedCount;
    const hasUpcoming = events.some((e) => e.counted && e.ts > Date.now());
    return [where, `결제 ${t.count}건`, `합계 ${moneyOf(t)}${hasUpcoming ? ' (예정 포함)' : ''}`,
      skipped && `확인 대기·연결 값에 포함 ${skipped}건은 합계에서 뺐어요`].filter(Boolean).join(' · ');
  }

  function render() {
    if (!D() || !FB()) return;
    const view = FB().view();
    const by = FB().group();
    const f = FB().get();
    const o = options();
    for (const b of $('ledger-view').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
    $('payments-group').value = by;
    $('group-field').hidden = view !== 'payments';
    $('records-table').hidden = view !== 'records';
    $('payments').hidden = view !== 'payments';

    const list = D().visibleRecords();
    const events = view === 'payments' ? F.payments(list, { ...f, kind: 'all', card: '', category: '', q: '' }, o) : [];
    $('ledger-summary').textContent = summaryText(view, f, events, list);
    if (view !== 'payments') return;

    const signature = JSON.stringify([f, by]);
    if (signature !== lastSignature) { shown = PAGE_SIZE; lastSignature = signature; }
    const budget = { left: shown };
    const blocks = F.group(events, by, o).map((g) => groupBlock(g, by, budget)).filter(Boolean);
    const more = events.length > shown
      ? el('button', { type: 'button', class: 'btn ghost pay-more', onclick: () => { shown += PAGE_SIZE; render(); } }, `더 보기 (${events.length - shown}건 남음)`) : null;
    const empty = !events.length && el('p', { class: 'empty' },
      F.isActive(f) ? '이 조건에 맞는 결제가 없어요. 조건을 바꾸거나 지워 보세요.' : '아직 결제 내역이 없어요. 구독이나 일회성 결제가 기록되면 결제일마다 여기에 나와요.');
    // replaceChildren은 null·false를 글자로 넣으므로 빈 값은 거른다
    $('payments').replaceChildren(...[...blocks, more, empty].filter(Boolean));
  }

  $('ledger-view').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-view]');
    if (btn) FB().setView(btn.dataset.view);
  });
  $('payments-group').addEventListener('change', () => FB().setGroup($('payments-group').value));
  document.addEventListener('filters-changed', render);
  document.addEventListener('records-rendered', render);
  document.addEventListener('page-shown', render);
})();

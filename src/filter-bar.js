/* 기록·달마다 화면이 같이 쓰는 필터 막대. 조건은 한 곳(state)에 두고, 막대는 두 화면에 각각 그려진다.
   조건이 바뀌면 주소(#records?card=1111 …)에도 남겨서 새로고침·링크로 같은 화면을 다시 볼 수 있다. */
(() => {
  'use strict';

  const F = globalThis.PaymentFilters;
  const L = globalThis.PaymentLedger;
  const H = globalThis.PaymentHistory;
  const K = globalThis.PaymentCatalog;
  const { el } = globalThis.PaymentUI;
  const D = () => globalThis.PaymentDashboard;

  const VIEWS = ['records', 'payments'];
  const GROUPS = ['day', 'month', 'card', 'category', 'none'];
  const FILTER_PAGES = ['records', 'trends'];
  const KIND_LABELS = { all: '전체 유형', subscription: '구독', one_time: '일회성', card_registered: '결제수단 등록', unknown: '미확인' };
  const PERIODS = [['all', '전체'], ['this', '이번 달'], ['last', '지난달'], ['last3', '최근 3개월']];

  let state = { filter: { ...F.EMPTY }, view: 'records', group: 'day' };
  const hosts = [];

  const router = () => globalThis.PaymentRouter;
  const categoryOf = (r) => { const item = K.findBySite(r.site); return item ? item.category : null; };

  const encode = (s) => {
    const extra = [s.view !== 'records' && `view=${s.view}`, s.group !== 'day' && `group=${s.group}`].filter(Boolean);
    return [F.toQuery(s.filter), ...extra].filter(Boolean).join('&');
  };

  function decode(text) {
    const params = new URLSearchParams(text);
    const view = params.get('view');
    const group = params.get('group');
    return { filter: F.fromQuery(text), view: VIEWS.includes(view) ? view : 'records', group: GROUPS.includes(group) ? group : 'day' };
  }

  const onFilterPage = () => router() && FILTER_PAGES.includes(router().current());

  function commit(next) {
    state = next;
    if (onFilterPage()) router().setQuery(encode(state));
    refresh();
    document.dispatchEvent(new Event('filters-changed'));
  }

  function cardOptions() {
    const dash = D();
    if (!dash) return [];
    return L.cardSummary(dash.getRecords(), dash.getCards())
      // 이름 없이 끝 4자리만 등록한 카드도 있다
      .map((c) => ({ value: c.last4, label: !c.label ? `카드 ····${c.last4}` : c.label.includes(c.last4) ? c.label : `${c.label} ····${c.last4}` }));
  }

  function categoryOptions() {
    const dash = D();
    const present = new Set((dash ? dash.getRecords() : []).map((r) => categoryOf(r) || 'other'));
    return Object.entries(H.CATEGORY_LABELS).filter(([key]) => present.has(key)).map(([value, label]) => ({ value, label }));
  }

  function fillSelect(select, first, options, value) {
    const list = value && !options.some((o) => o.value === value) ? [...options, { value, label: value }] : options;
    const all = [{ value: '', label: first }, ...list];
    const signature = JSON.stringify(all);
    // 목록이 그대로면 다시 그리지 않는다(열려 있는 선택창이 닫히지 않게).
    if (select.dataset.signature !== signature) {
      select.replaceChildren(...all.map((o) => el('option', { value: o.value }, o.label)));
      select.dataset.signature = signature;
    }
    select.value = value;
  }

  const periodKey = (f, now) => {
    if (!f.from && !f.to) return 'all';
    const p = F.presets(now);
    return Object.keys(p).find((k) => p[k].from === f.from && p[k].to === f.to) || 'custom';
  };

  function build(host) {
    const parts = host.dataset.filterbar === 'records' ? ['period', 'card', 'category'] : ['card', 'category', 'kind'];
    const refs = {};
    const field = (label, control) => el('label', { class: 'fb-field' }, el('span', { class: 'fb-label' }, label), control);
    const nodes = [];
    if (parts.includes('period')) {
      refs.periods = el('div', { class: 'filters fb-periods', role: 'group', 'aria-label': '기간' },
        ...PERIODS.map(([key, label]) => el('button', { type: 'button', 'data-period': key, 'aria-pressed': 'false' }, label)));
      refs.from = el('input', { type: 'date', 'aria-label': '시작 날짜' });
      refs.to = el('input', { type: 'date', 'aria-label': '끝 날짜' });
      nodes.push(refs.periods, el('div', { class: 'fb-range' }, refs.from, el('span', { 'aria-hidden': 'true' }, '~'), refs.to));
    }
    refs.card = el('select', { 'aria-label': '카드' });
    refs.category = el('select', { 'aria-label': '분류' });
    nodes.push(field('카드', refs.card), field('분류', refs.category));
    if (parts.includes('kind')) {
      refs.kind = el('select', { 'aria-label': '유형' }, ...F.KINDS.map((k) => el('option', { value: k }, KIND_LABELS[k])));
      nodes.push(field('유형', refs.kind));
    }
    refs.clear = el('button', { type: 'button', class: 'btn link fb-clear', hidden: true }, '조건 지우기');
    nodes.push(refs.clear);
    host.replaceChildren(...nodes);
    host.classList.add('filterbar');

    refs.card?.addEventListener('change', () => set({ card: refs.card.value }));
    refs.category.addEventListener('change', () => set({ category: refs.category.value }));
    refs.kind?.addEventListener('change', () => set({ kind: refs.kind.value }));
    refs.from?.addEventListener('change', () => set({ from: refs.from.value }));
    refs.to?.addEventListener('change', () => set({ to: refs.to.value }));
    refs.periods?.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-period]');
      if (!btn) return;
      set(btn.dataset.period === 'all' ? { from: '', to: '' } : F.presets(Date.now())[btn.dataset.period]);
    });
    refs.clear.addEventListener('click', clear);
    hosts.push({ host, refs });
  }

  function refresh() {
    const f = state.filter;
    const cards = [...cardOptions(), { value: F.NO_CARD, label: '카드 안 정함' }];
    const cats = categoryOptions();
    const period = periodKey(f, Date.now());
    for (const { refs } of hosts) {
      fillSelect(refs.card, '전체 카드', cards, f.card);
      fillSelect(refs.category, '전체 분류', cats, f.category);
      if (refs.kind) refs.kind.value = f.kind;
      if (refs.from) {
        refs.from.value = f.from;
        refs.to.value = f.to;
        for (const b of refs.periods.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.period === period));
      }
      // 기록 화면의 유형은 따로 있는 칩 줄이 맡는다. 조건이 하나라도 있으면 지우기 단추를 보인다.
      refs.clear.hidden = !F.isActive(f);
    }
  }

  function set(patch) {
    commit({ ...state, filter: { ...state.filter, ...patch } });
  }
  function clear() {
    commit({ ...state, filter: { ...F.EMPTY } });
  }

  const stateFor = (patch, extra) => ({ filter: { ...F.EMPTY, ...patch }, view: extra.view || 'records', group: extra.group || 'day' });

  /** 다른 화면에서 조건을 걸어 이동한다(달마다 막대). */
  function open(page, patch = {}, extra = {}) {
    router().go(page, encode(stateFor(patch, extra)));
  }

  /** 홈 타일 링크용 주소 */
  const href = (page, patch = {}, extra = {}) => `#${page}?${encode(stateFor(patch, extra))}`;

  document.addEventListener('page-shown', (event) => {
    if (!FILTER_PAGES.includes(event.detail.page)) return;
    const text = router().query();
    if (text) {
      state = decode(text);
      refresh();
      document.dispatchEvent(new Event('filters-changed'));
    } else {
      router().setQuery(encode(state));
    }
  });
  document.addEventListener('records-rendered', refresh);

  for (const host of document.querySelectorAll('[data-filterbar]')) build(host);
  refresh();

  globalThis.PaymentFilterBar = {
    get: () => state.filter,
    view: () => state.view,
    group: () => state.group,
    categoryOf,
    set,
    clear,
    open,
    href,
    setView: (view) => VIEWS.includes(view) && commit({ ...state, view }),
    setGroup: (group) => GROUPS.includes(group) && commit({ ...state, group }),
  };
})();

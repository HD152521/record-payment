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

  /** 알약 줄: 첫 칸은 "전체", 누른 칸을 다시 누르면 풀린다. 목록이 그대로면 다시 그리지 않는다(포커스 유지). */
  function fillChips(box, items, value) {
    const list = value && !items.some((o) => o.value === value) ? [...items, { value, label: value }] : items;
    const all = [{ value: '', label: '전체' }, ...list];
    const signature = JSON.stringify(all);
    if (box.dataset.signature !== signature) {
      box.replaceChildren(...all.map((o) => el('button', { type: 'button', class: 'fchip', 'data-value': o.value },
        o.plate && el('span', { class: 'fplate', 'aria-hidden': 'true' }, o.plate), o.label)));
      box.dataset.signature = signature;
    }
    for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.value === value));
  }

  const periodKey = (f, now) => {
    if (!f.from && !f.to) return 'all';
    const p = F.presets(now);
    return Object.keys(p).find((k) => p[k].from === f.from && p[k].to === f.to) || 'custom';
  };

  const row = (label, ...content) => [el('span', { class: 'flabel' }, label), el('div', { class: 'frow-body' }, ...content)];
  const chipBox = (label) => el('div', { class: 'fchips', role: 'group', 'aria-label': label });

  function build(host) {
    const isRecords = host.dataset.filterbar === 'records';
    const kindBox = host.querySelector('#filters'); // 기록 화면의 유형 칩은 html에 있다
    const refs = { card: chipBox('카드'), category: chipBox('분류'), customOpen: false, panelOpen: false };
    const nodes = [];
    const top = [];
    if (isRecords) {
      refs.periods = el('div', { class: 'fchips', role: 'group', 'aria-label': '기간' },
        ...PERIODS.map(([key, label]) => el('button', { type: 'button', class: 'fchip', 'data-period': key, 'aria-pressed': 'false' }, label)),
        el('button', { type: 'button', class: 'fchip', 'data-period': 'custom', 'aria-pressed': 'false' }, '직접 고르기'));
      refs.from = el('input', { type: 'date', 'aria-label': '시작 날짜' });
      refs.to = el('input', { type: 'date', 'aria-label': '끝 날짜' });
      refs.range = el('div', { class: 'fb-range', hidden: true }, refs.from, el('span', { 'aria-hidden': 'true' }, '~'), refs.to);
      top.push(refs.periods);
    }
    nodes.push(...row('카드', refs.card), ...row('분류', refs.category));
    if (isRecords && kindBox) nodes.push(...row('유형', kindBox));
    if (!isRecords) {
      refs.kind = chipBox('유형');
      // 유형 '전체'(all)는 첫 칸 "전체"(값 '')가 맡는다. 'all'을 값으로 넘기면 목록에 없는 값이라 "all" 칸이 덧붙는다.
      fillChips(refs.kind, F.KINDS.filter((k) => k !== 'all').map((k) => ({ value: k, label: L.KIND_LABEL[k] })), '');
      nodes.push(...row('유형', refs.kind));
    }
    refs.clear = el('button', { type: 'button', class: 'btn link fb-clear', hidden: true }, '조건 지우기');
    // 자주 안 바꾸는 조건(카드·분류·유형)은 접어 두고, 걸어 둔 것만 윗줄에 알약으로 남긴다
    refs.toggle = el('button', { type: 'button', class: 'fchip fb-toggle', 'aria-expanded': 'false' }, '필터');
    refs.tags = el('div', { class: 'fb-tags' });
    refs.panel = el('div', { class: 'fb-panel', hidden: true }, ...nodes);
    host.replaceChildren(...[el('div', { class: 'fb-top' }, ...top, refs.toggle, refs.tags, refs.clear), refs.range, refs.panel].filter(Boolean));
    host.classList.add('filterbar');

    refs.toggle.addEventListener('click', () => { refs.panelOpen = !refs.panelOpen; refresh(); });
    refs.tags.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-key]');
      if (!btn) return;
      set({ [btn.dataset.key]: btn.dataset.key === 'kind' ? 'all' : '' });
      refs.toggle.focus();
    });

    const pick = (key) => (event) => {
      const btn = event.target.closest('button[data-value]');
      if (!btn) return;
      const value = btn.getAttribute('aria-pressed') === 'true' ? '' : btn.dataset.value;
      set({ [key]: key === 'kind' && !value ? 'all' : value });
    };
    refs.card.addEventListener('click', pick('card'));
    refs.category.addEventListener('click', pick('category'));
    refs.kind?.addEventListener('click', pick('kind'));
    refs.from?.addEventListener('change', () => set({ from: refs.from.value }));
    refs.to?.addEventListener('change', () => set({ to: refs.to.value }));
    refs.periods?.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-period]');
      if (!btn) return;
      if (btn.dataset.period === 'custom') {
        refs.customOpen = !refs.customOpen;
        refresh();
        if (refs.customOpen) refs.from.focus();
        return;
      }
      refs.customOpen = false;
      set(btn.dataset.period === 'all' ? { from: '', to: '' } : F.presets(Date.now())[btn.dataset.period]);
    });
    refs.clear.addEventListener('click', () => { refs.customOpen = false; clear(); });
    hosts.push({ host, refs });
  }

  function refresh() {
    const f = state.filter;
    const cards = [...cardOptions().map((c) => ({ ...c, plate: c.value })), { value: F.NO_CARD, label: '카드 안 정함' }];
    const cats = categoryOptions();
    const period = periodKey(f, Date.now());
    for (const { refs } of hosts) {
      fillChips(refs.card, cards.map((c) => ({ ...c, label: c.plate ? c.label.replace(/\s*[·•∙.]{2,}\s*\d{4}$/, '').trim() || '카드' : c.label })), f.card);
      fillChips(refs.category, cats, f.category);
      if (refs.kind) for (const b of refs.kind.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.value === (f.kind === 'all' ? '' : f.kind)));
      if (refs.from) {
        refs.from.value = f.from;
        refs.to.value = f.to;
        const custom = period === 'custom' || refs.customOpen;
        refs.range.hidden = !custom;
        for (const b of refs.periods.querySelectorAll('button')) {
          const key = b.dataset.period;
          b.setAttribute('aria-pressed', String(key === 'custom' ? custom : !refs.customOpen && key === period));
        }
      }
      refs.clear.hidden = !F.isActive(f);
      showApplied(refs, applied(f, cards, cats));
    }
  }

  /** 접어 둔 조건 가운데 걸린 것: [{ key, text }] */
  function applied(f, cards, cats) {
    const labelOf = (list, value) => (list.find((o) => o.value === value) || { label: value }).label;
    return [
      f.card && { key: 'card', text: labelOf(cards, f.card) },
      f.category && { key: 'category', text: labelOf(cats, f.category) },
      f.kind !== 'all' && { key: 'kind', text: L.KIND_LABEL[f.kind] },
    ].filter(Boolean);
  }

  function showApplied(refs, list) {
    const signature = JSON.stringify(list);
    refs.toggle.textContent = list.length ? `필터 ${list.length}` : '필터';
    refs.toggle.setAttribute('aria-expanded', String(refs.panelOpen));
    refs.panel.hidden = !refs.panelOpen;
    if (refs.tags.dataset.signature === signature) return;
    refs.tags.replaceChildren(...list.map((t) => el('button', { type: 'button', class: 'ftag', 'data-key': t.key, 'aria-label': `${t.text} 조건 빼기` },
      t.text, el('span', { 'aria-hidden': 'true' }, '✕'))));
    refs.tags.dataset.signature = signature;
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

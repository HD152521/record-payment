(() => {
  'use strict';

  const L = globalThis.PaymentLedger;
  const S = globalThis.PaymentStore;
  const K = globalThis.PaymentCatalog;
  const { el, recordAvatar, serviceName, siteInitial, formatTotals, amountText, kindBadge, formatDate, cloudOverview, toast, radioChip, checkedValue, checkRadio, withFallbackFx } = globalThis.PaymentUI;
  const Q = globalThis.PaymentQuickAdd;
  const $ = (id) => document.getElementById(id);
  const H = globalThis.PaymentHistory;
  const ST = globalThis.PaymentSettings;
  const F = globalThis.PaymentFilters;
  const FB = () => globalThis.PaymentFilterBar;

  const NEW_CARD = '__new';

  let records = [];
  let cards = [];
  let cloud = { costs: {}, meta: withFallbackFx({}), history: {} };
  let settings = ST.DEFAULT_SETTINGS;
  let editingId = null;
  let pendingFocusId = null; // 저장 뒤 줄을 다시 그리면 포커스를 돌려줄 기록

  // 원화 합계 + 원화로 못 바꾼 금액. 환율이 없어 달러만 남으면 "0원 + $100.00"이 아니라 "$100.00"만.
  function joinMoney(krw, unconverted) {
    const rest = Object.keys(unconverted).length ? formatTotals(unconverted) : '';
    if (!rest) return L.formatMoney(krw, 'KRW');
    return krw ? `${L.formatMoney(krw, 'KRW')} + ${rest}` : rest;
  }

  // 달러 구독은 원화로 합친다. 환율이 없을 때만 통화별로 나눠 보여 준다.
  function moneyLine(byCurrency, usdKrw) {
    const { krw, unconverted } = L.krwTotal(byCurrency, usdKrw);
    return joinMoney(krw, unconverted);
  }

  // 사용료는 UTC 달로 묶인다. 매달 1일 0~9시(한국)처럼 로컬 달과 UTC 달이 다르면 이번 달 값이 아니니 합계에 넣지 않는다.
  const cloudView = () => {
    const view = cloudOverview(cloud.costs, cloud.meta);
    const now = Date.now();
    const aligned = H.monthKey(now) === globalThis.PaymentCloudCosts.billingWindow(now).thisKey;
    return aligned ? view : { ...view, total: { ...view.total, projected: 0, monthToDate: 0 } };
  };
  // 사용료 연결이 이미 포함한 서비스의 직접 기록은 합계에서 뺀다(같은 돈 두 번 방지).
  // 이번 달은 지금 연결 상태로, 지난 달들은 그 달 사용료 기록이 있었는지로 본다(연결을 끊어도 과거 달이 두 번 세지지 않게).
  const isCovered = (r, month) => (month && !month.isCurrent
    ? K.coveredBy(r, H.providersIn(cloud.history, month.key)) != null
    : K.coveredBy(r, cloudView().connected) != null);
  const summarize = () => L.summarize(records, Date.now(), { isCovered });

  const cloudParts = () => globalThis.PaymentForecast.cloudParts(
    cloudOverview(cloud.costs, cloud.meta), Date.now(), globalThis.PaymentCloudCosts.billingWindow(Date.now()).thisKey);

  // 무료 체험은 감지한 날이 아니라 체험 끝나는 날이 첫 결제일이라, "맞아요"를 눌러도 날짜를 받으러 편집기를 연다.
  function confirmPending(r) {
    if (r.trial) {
      openEditor(r);
      $('editor-form').elements.startedAt.focus();
      return;
    }
    S.upsertRecord(L.markConfirmed(r)).catch(showError);
  }

  const cardText = (r) => (r.card ? `${r.card.brand || '카드'} ····${r.card.last4}` : '');

  // 글자 모양의 단추: 누르면 관련 화면·동작으로 넘어간다
  const linkButton = (cls, text, title, onclick) => el('button', { type: 'button', class: `textlink ${cls}`, title, onclick }, text);

  // 카드 칸: 카드가 있으면 그 카드 결제만 걸러 보고, 없으면 바로 정할 수 있게 수정 창을 연다
  function cardCell(r) {
    const text = cardText(r);
    const pg = r.pg && r.pg !== text ? r.pg : '';
    const main = r.card && r.card.last4
      ? linkButton('', text, `${text} 결제만 보기`, () => FB().set({ card: r.card.last4 }))
      : linkButton('warn', '카드 정하기', '이 기록에 쓴 카드를 정해요', () => openEditor(r));
    return [main, pg && el('span', {}, ` · ${pg}`)];
  }

  const pendingBadge = (r) => el('button', { type: 'button', class: 'badge pending is-link', title: '맞는지 확인하거나 고쳐요', onclick: () => openEditor(r) }, '확인 대기');
  const coveredBadge = () => el('a', { class: 'badge covered is-link', href: '#cloud', title: '사용료 연결 값에 이미 들어 있어 합계에서 뺐어요. 눌러서 서버·API 연결 보기' }, '사용료에 포함');

  // 구독은 다음에 나갈 날, 그 밖의 기록은 결제한 날. 해지한 것은 더 나갈 날이 없다.
  function dateCell(r) {
    if (r.status === 'canceled') return ['—'];
    const next = L.nextChargeDate(r);
    if (!next) return [formatDate(r.startedAt)];
    const days = L.daysUntil(next, Date.now());
    return [formatDate(next.getTime()), el('small', {}, days === 0 ? '오늘' : `${days}일 뒤`)];
  }

  function renderRow(r) {
    const isPending = !L.isConfirmed(r);
    const covered = !isPending && isCovered(r);
    const flags = [
      isPending && pendingBadge(r),
      covered && coveredBadge(),
      r.trial && el('span', { class: 'badge trial' }, '무료 체험'),
      r.status === 'canceled' && el('span', { class: 'badge canceled' }, '해지함'),
    ];
    const classes = [r.status === 'canceled' && 'is-canceled', (isPending || covered) && 'is-excluded'].filter(Boolean).join(' ');
    return el('tr', { class: classes || null },
      el('td', { class: 'site' },
        el('div', { class: 'site-cell' },
          recordAvatar(r),
          el('span', { class: 'site-name' }, r.site, r.note && el('small', {}, r.note)))),
      el('td', { class: 'kind' }, kindBadge(r), ...flags),
      el('td', { class: 'num' }, amountText(r)),
      el('td', { class: 'muted card' }, ...cardCell(r)),
      el('td', { class: 'muted date' }, ...dateCell(r)),
      el('td', { class: 'edit' }, el('button', { type: 'button', class: 'link', 'data-id': r.id, 'aria-label': `${r.site} 수정`, onclick: () => openEditor(r) }, '수정')));
  }

  const currentFilter = () => (FB() ? FB().get() : F.EMPTY);
  const filterOptions = () => ({ now: Date.now(), isCovered, categoryOf: FB() && FB().categoryOf });

  // 기간·카드·분류·유형·검색을 모두 적용한 기록 (기록 화면과 결제 내역이 같이 쓴다)
  const visibleRecords = () => F.recordsIn(records, currentFilter(), filterOptions());

  function renderRows() {
    const f = currentFilter();
    for (const btn of $('filters').querySelectorAll('button')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.filter === f.kind));
    }
    const visible = F.sortForList(visibleRecords());
    const keepId = focusedRowId();
    $('rows').replaceChildren(...visible.map(renderRow));
    restoreRowFocus(keepId);
    renderEmptyKind(records.length === 0);
    $('ledger-count').textContent = String(visible.length);
    // 결제 내역 보기에서는 아래 목록이 빈 상태를 알린다
    $('empty').hidden = visible.length > 0 || (FB() && FB().view() === 'payments');
  }

  // 기록이 하나도 없을 때와 필터·검색 결과만 없을 때는 이유도, 할 수 있는 일도 다르다
  function renderEmptyKind(isNoData) {
    $('empty-title').textContent = isNoData ? '아직 기록이 없어요' : '조건에 맞는 기록이 없어요';
    $('empty-why').textContent = isNoData
      ? '크롬에서 결제하거나 카드를 등록하면 여기에 자동으로 쌓여요. 이미 쓰는 구독은 직접 담을 수도 있어요.'
      : '검색어를 바꾸거나 「조건 지우기」를 눌러 보세요.';
    $('empty-actions').hidden = !isNoData;
  }

  // data-proxy="id" 버튼은 그 id의 버튼을 대신 눌러 준다(빈 상태의 다음 행동)
  document.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-proxy]');
    if (btn) $(btn.dataset.proxy).click();
  });

  const focusedRowId = () => {
    const a = document.activeElement;
    return a && $('rows').contains(a) && a.dataset.id ? a.dataset.id : null;
  };

  // 줄을 다시 그리면 포커스가 있던 "수정" 버튼이 사라져 포커스가 body로 떨어진다. 같은 기록의 새 버튼으로 옮긴다.
  // 저장 뒤 창을 닫을 때(크롬이 사라진 옛 버튼으로 돌려줌)도 pendingFocusId로 같은 일을 한다. 창이 열려 있으면 건드리지 않는다.
  function restoreRowFocus(keepId = null) {
    const id = keepId || pendingFocusId;
    if (!id || $('editor').open) return;
    const lost = document.activeElement === document.body || $('editor').contains(document.activeElement);
    const again = lost && [...$('rows').querySelectorAll('button[data-id]')].find((b) => b.dataset.id === id);
    if (!again) return;
    again.focus();
    pendingFocusId = null;
  }

  // 저장소 응답이 뒤 스크립트(home-page.js 등)가 듣기 전에 오면 첫 알림을 놓친다 → 문서를 다 읽은 뒤 한 번 보낸다.
  let announceQueued = false;
  function announceRendered() {
    if (document.readyState !== 'loading') {
      document.dispatchEvent(new Event('records-rendered'));
      return;
    }
    if (announceQueued) return;
    announceQueued = true;
    document.addEventListener('DOMContentLoaded', () => document.dispatchEvent(new Event('records-rendered')), { once: true });
  }

  function render() {
    renderRows();
    announceRendered();
  }

  const toDateInput = (ts) => {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  const knownCards = () => L.cardSummary(records, cards);
  const form = () => $('editor-form');

  // 결제 카드 칩: 등록한 카드 + 기록에서 본 카드 + "새 카드". 새 기록이면 자주 쓰는 카드를 먼저 골라 둔다.
  // 카드 없는 기존 기록에는 저절로 붙이지 않는다.
  function fillCardChips(current, isNew) {
    const list = knownCards();
    const extra = current && !list.some((c) => c.last4 === current.last4)
      ? [{ last4: current.last4, label: `${current.brand || '카드'} ····${current.last4}` }] : [];
    const chips = [
      radioChip('cardKey', '', '선택 안 함'),
      ...[...list, ...extra].map((c) => radioChip('cardKey', c.last4, c.label.includes(c.last4) ? c.label : `${c.label} ····${c.last4}`)),
      radioChip('cardKey', NEW_CARD, '＋ 새 카드'),
    ];
    $('card-chips').replaceChildren(...chips);
    const preferred = isNew ? Q.preferredCard(records, cards) : null;
    checkRadio(form(), 'cardKey', current ? current.last4 : (preferred || ''));
    syncLast4Row();
  }

  function syncLast4Row() {
    const f = form().elements;
    const isNew = checkedValue(form(), 'cardKey') === NEW_CARD;
    $('last4-row').hidden = !isNew;
    f.last4.required = isNew;
    if (!isNew) f.last4.value = '';
  }

  const planLabel = (p) => `${p.name} · ${L.formatMoney(p.amount, p.currency)}/${L.CYCLE_LABEL[p.cycle]}`;
  const currentItem = () => K.findBySite(form().elements.site.value.trim());

  // 사이트가 목록에 있는 곳이면 요금제를 칩으로 골라 금액·주기를 채운다.
  function fillPlanChips(planIndex = null) {
    const item = currentItem();
    const plans = (item && item.plans) || [];
    $('plan-row').hidden = plans.length === 0;
    $('plan-chips').replaceChildren(...plans.map((p, i) => radioChip('plan', String(i), planLabel(p))), radioChip('plan', '', '직접 입력'));
    checkRadio(form(), 'plan', planIndex != null && plans[planIndex] ? String(planIndex) : '');
    $('plan-hint').textContent = plans.length ? `${K.PRICES_AS_OF} 기준 참고 가격이에요. 실제 결제액과 다르면 금액을 고쳐 주세요.` : '';
    $('editor-avatar').textContent = siteInitial(form().elements.site.value);
  }

  function applyPlan() {
    const f = form().elements;
    const item = currentItem();
    const chosen = checkedValue(form(), 'plan');
    const plan = item && item.plans && chosen ? item.plans[Number(chosen)] : null;
    if (!plan) return;
    const planNames = item.plans.map((p) => p.name);
    checkRadio(form(), 'kind', 'subscription');
    checkRadio(form(), 'cycle', plan.cycle);
    checkRadio(form(), 'currency', plan.currency);
    f.amount.value = plan.amount;
    if (!f.note.value.trim() || planNames.includes(f.note.value.trim())) f.note.value = plan.name;
    syncCycleRow();
  }

  // 결제일 칩: 누르면 날짜 칸이 채워진다. 날짜 칸을 직접 바꾸면 맞는 칩만 켜진다.
  function fillDateChips() {
    $('date-chips').replaceChildren(...Q.dateChoices(Date.now()).map((c) => radioChip('dateChip', toDateInput(c.ts), c.label)));
    syncDateChips();
  }
  const syncDateChips = () => checkRadio(form(), 'dateChip', form().elements.startedAt.value);
  // 구독이 아니면 주기를 고를 일이 없다.
  const syncCycleRow = () => { $('cycle-row').hidden = checkedValue(form(), 'kind') !== 'subscription'; };

  function openEditor(record, prefill = null) {
    const r = record || L.createRecord({ kind: 'subscription', cycle: 'monthly', currency: 'KRW', ...(prefill && prefill.fields) });
    editingId = record ? record.id : null;
    pendingFocusId = null;
    const f = form().elements;
    form().reset();
    f.site.value = r.site;
    checkRadio(form(), 'kind', r.kind);
    checkRadio(form(), 'cycle', r.cycle || '');
    checkRadio(form(), 'currency', r.currency || 'KRW');
    checkRadio(form(), 'status', r.status);
    f.amount.value = r.amount ?? '';
    f.pg.value = r.pg || '';
    f.startedAt.value = toDateInput(r.startedAt);
    f.trial.checked = Boolean(r.trial);
    f.note.value = r.note || '';
    fillCardChips(r.card, !record);
    fillPlanChips(prefill ? prefill.planIndex : K.matchPlanIndex(currentItem(), r));
    fillDateChips();
    syncCycleRow();
    $('editor-title').textContent = record ? '기록 수정' : `${(prefill && prefill.title) || '직접'} 추가`;
    $('delete-btn').hidden = !record;
    $('editor-evidence').textContent = r.evidence && r.evidence.length ? `감지 근거: ${r.evidence.join(' → ')}` : '';
    $('editor-more').open = Boolean(r.pg || r.status === 'canceled' || (r.evidence && r.evidence.length));
    $('editor').showModal();
  }

  function cardFromForm() {
    const f = form().elements;
    const key = checkedValue(form(), 'cardKey');
    if (key === NEW_CARD) {
      const last4 = f.last4.value.trim();
      return /^\d{4}$/.test(last4) ? { brand: '카드', last4 } : null;
    }
    if (!key) return null;
    const known = knownCards().find((c) => c.last4 === key);
    const base = records.find((r) => r.id === editingId);
    const brand = (known && known.brand) || (base && base.card && base.card.brand) || '카드';
    return { brand, last4: key };
  }

  function recordFromForm(base) {
    const f = form().elements;
    const amount = f.amount.value === '' ? null : Number(f.amount.value);
    const kind = checkedValue(form(), 'kind') || 'unknown';
    const status = checkedValue(form(), 'status') || 'active';
    return {
      ...base,
      site: f.site.value.trim(),
      kind,
      cycle: kind === 'subscription' ? checkedValue(form(), 'cycle') || null : null,
      amount: Number.isFinite(amount) ? amount : null,
      currency: checkedValue(form(), 'currency') || 'KRW',
      card: cardFromForm(),
      pg: f.pg.value.trim() || null,
      startedAt: new Date(`${f.startedAt.value}T00:00:00`).getTime(),
      status,
      canceledAt: status === 'canceled' ? (base.status === 'canceled' && base.canceledAt) || Date.now() : null,
      trial: f.trial.checked,
      note: f.note.value.trim(),
      review: 'confirmed',
      userEdited: true,
      updatedAt: Date.now(),
    };
  }

  async function saveEditor(event) {
    event.preventDefault();
    if (!form().reportValidity()) return;
    const existing = records.find((r) => r.id === editingId);
    const record = recordFromForm(existing || L.createRecord({}));
    const isNewCard = checkedValue(form(), 'cardKey') === NEW_CARD && record.card
      && !knownCards().some((c) => c.last4 === record.card.last4);
    await S.upsertRecord(record);
    editingId = record.id; // 아래 카드 저장이 실패해 다시 눌러도 기록이 두 번 생기지 않게
    pendingFocusId = existing ? record.id : null;
    $('editor').close();
    toast(`${serviceName(record.site)} 기록을 ${existing ? '저장' : '추가'}했어요.`);
    // 새로 입력한 카드는 다음부터 고르기만 하면 되게 "내 카드"에도 넣는다. 실패해도 기록은 이미 저장됐다.
    if (isNewCard) await S.saveCard({ last4: record.card.last4 }).catch((err) => console.error('[결제 기록장] 카드 저장', err));
  }

  // 삭제는 묻지 않고 바로 하고, 토스트의 "되돌리기"로 살린다.
  async function removeRecord(record) {
    await S.deleteRecord(record.id);
    const name = serviceName(record.site);
    toast(`${name} 기록을 지웠어요.`, {
      actionLabel: '되돌리기',
      onAction: () => S.upsertRecord(record),
      doneMessage: `${name} 기록을 되돌렸어요.`,
      onError: showError,
    });
  }

  async function deleteEditing() {
    const record = records.find((r) => r.id === editingId);
    if (!record) return;
    $('editor').close();
    await removeRecord(record);
  }

  function exportCsv() {
    const blob = new Blob(['﻿', L.toCsv(records)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: `결제기록_${toDateInput(Date.now())}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  $('filters').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-filter]');
    if (!btn) return;
    FB().set({ kind: btn.dataset.filter });
  });
  // 검색어는 조건 하나로 합쳐 두 검색칸과 주소에 같이 남긴다.
  $('record-search').addEventListener('input', () => FB().set({ q: $('record-search').value.trim() }));
  document.addEventListener('filters-changed', () => {
    const q = currentFilter().q;
    for (const id of ['record-search', 'global-search']) if ($(id).value.trim() !== q) $(id).value = q;
    renderRows();
  });
  // 위 막대 찾기칸: 기록 화면으로 가서 같은 검색을 건다. '/'를 누르면 찾기칸으로.
  $('global-search').addEventListener('input', () => {
    FB().set({ q: $('global-search').value.trim() });
    if (globalThis.PaymentRouter && globalThis.PaymentRouter.current() !== 'records') globalThis.PaymentRouter.go('records');
  });
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest && e.target.closest('input, textarea, select, [contenteditable]');
    if (e.key !== '/' || typing || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    $('global-search').focus();
  });
  $('editor-form').addEventListener('change', (e) => {
    const { name, value } = e.target;
    if (name === 'cardKey') syncLast4Row();
    else if (name === 'plan') applyPlan();
    else if (name === 'site') fillPlanChips();
    else if (name === 'kind') syncCycleRow();
    else if (name === 'dateChip') form().elements.startedAt.value = value;
    else if (name === 'startedAt') syncDateChips();
  });
  $('csv-btn').addEventListener('click', exportCsv);
  $('editor-form').addEventListener('submit', (e) => saveEditor(e).catch(showError));
  $('delete-btn').addEventListener('click', () => deleteEditing().catch(showError));
  $('cancel-btn').addEventListener('click', () => $('editor').close());
  // 창이 열린 채로 줄을 먼저 다시 그린 경우는 닫힐 때 옮긴다.
  $('editor').addEventListener('close', () => restoreRowFocus());

  function showError(err) {
    console.error('[결제 기록장]', err);
    toast('저장하지 못했어요. 다시 시도해 주세요.', { isError: true });
  }

  S.onRecordsChanged((next) => {
    records = next;
    render();
  });
  S.onCardsChanged((next) => { cards = next; render(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[ST.KEY]) settings = ST.normalizeSettings(changes[ST.KEY].newValue);
    if (!(changes.cloudCosts || changes.cloudMeta || changes.cloudHistory || changes[ST.KEY])) return;
    cloud = {
      costs: changes.cloudCosts ? changes.cloudCosts.newValue || {} : cloud.costs,
      meta: changes.cloudMeta ? withFallbackFx(changes.cloudMeta.newValue) : cloud.meta,
      history: changes.cloudHistory ? changes.cloudHistory.newValue || {} : cloud.history,
    };
    render();
  });
  chrome.storage.local.get(['cloudCosts', 'cloudMeta', 'cloudHistory', ST.KEY]).then((stored) => {
    cloud = { costs: stored.cloudCosts || {}, meta: withFallbackFx(stored.cloudMeta), history: stored.cloudHistory || {} };
    settings = ST.normalizeSettings(stored[ST.KEY]);
    render();
  }).catch(showError);
  // 환율은 12시간마다 한 번만 새로 받는다(이미 있으면 background가 건너뜀).
  chrome.runtime.sendMessage({ type: 'cloud:fx', payload: {} }).catch((err) => console.error('[결제 기록장]', err));
  Promise.all([S.loadRecords(), S.loadCards()]).then(([loadedRecords, loadedCards]) => {
    records = loadedRecords;
    cards = loadedCards;
    render();
  }).catch(showError);

  globalThis.PaymentDashboard = {
    openEditor,
    getRecords: () => records,
    cardCell,
    pendingBadge,
    coveredBadge,
    visibleRecords,
    getCloud: () => cloud,
    getSettings: () => settings,
    getCards: () => cards,
    isCovered,
    cloudView,
    cloudParts,
    summarize,
    joinMoney,
    moneyLine,
    confirmPending,
    removeRecord: (r) => removeRecord(r).catch(showError),
    showError,
    exportCsv,
  };
})();

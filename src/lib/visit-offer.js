/* 목록에 있는 구독 사이트를 열었을 때 "이미 구독 중이면 추가할까요?"를 물을지 정한다.
   기록이 하나도 없는 서비스에만 묻는다(결제하면 자동으로 기록되므로, 이 안내는 예전에 이미 구독한 사람용). */
(function (root) {
  'use strict';

  const K = root.PaymentCatalog || (typeof require === 'function' ? require('./catalog.js') : null);
  const R = root.PaymentAccountReader || (typeof require === 'function' ? require('./account-reader.js') : null);
  const L = root.PaymentLedger || (typeof require === 'function' ? require('./ledger.js') : null);

  const DAY_MS = 24 * 60 * 60 * 1000;
  const SNOOZE_DAYS = 7;
  const REST_MS = DAY_MS; // 안내를 띄운 뒤 고르지 않고 닫았을 때 다시 묻기까지
  const MAX_PLAN_CHOICES = 4;
  const EVIDENCE = '목록 사이트 방문에서 추가';
  // 이미 결제·가입 중인 화면이다. 결제는 자동 기록이 맡는다.
  const FLOW_PATH = /(checkout|billing|payment|subscribe|signup|sign-up|register|upgrade|pricing|plans?|account|결제)/i;

  function parseUrl(url) {
    try {
      const u = new URL(url);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
    } catch {
      return null;
    }
  }

  /** 월·연 요금이 알려진 서비스만. 사용료 연결 서비스(AWS·GitHub 등)는 연결 화면이 맡는다. */
  function itemForUrl(url) {
    const u = parseUrl(url);
    const item = u && K.findBySite(u.hostname);
    if (!item || item.connect || !(item.plans && item.plans.length)) return null;
    if (FLOW_PATH.test(u.pathname) || R.siteFor(u.hostname, u.pathname)) return null;
    return item;
  }

  const planChoices = (item) => item.plans.slice(0, MAX_PLAN_CHOICES)
    .map((p, index) => ({ index, label: `${p.name} · ${L.formatMoney(p.amount, p.currency)}/${L.CYCLE_LABEL[p.cycle]}` }));

  function quiet(state, now) {
    if (!state) return null;
    if (state.never) return 'never';
    if (Number.isFinite(state.snoozedAt) && now - state.snoozedAt < SNOOZE_DAYS * DAY_MS) return 'snoozed';
    if (Number.isFinite(state.shownAt) && now - state.shownAt < REST_MS) return 'recent';
    return null;
  }

  function decideVisit({ url, records, state, enabled, now = Date.now() }) {
    if (!enabled) return { show: false, reason: 'off' };
    const item = itemForUrl(url);
    if (!item) return { show: false, reason: 'unknown' };
    if ((records || []).some((r) => K.findBySite(r.site) === item)) return { show: false, reason: 'exists' };
    const reason = quiet(state && state[item.id], now);
    if (reason) return { show: false, reason };
    return { show: true, reason: null, item, plans: planChoices(item) };
  }

  const ACTION_FIELD = { shown: ['shownAt', true], snooze: ['snoozedAt', true], never: ['never', true] };

  /** 사용자의 선택을 상태에 적는다. 원래 상태는 바꾸지 않는다. */
  function nextState(state, itemId, action, now = Date.now()) {
    const field = ACTION_FIELD[action];
    if (!field) return { ...state };
    const value = field[0] === 'never' ? true : now;
    return { ...state, [itemId]: { ...(state && state[itemId]), [field[0]]: value } };
  }

  /** 고른 요금제로 "확인할 기록"을 만든다. 첫 결제일은 모르니 오늘로 두고, 확인 때 맞추게 한다. */
  function buildRecord(item, planIndex, now, tabUrl) {
    const plan = item.plans[Number.isInteger(planIndex) && item.plans[planIndex] ? planIndex : 0];
    const u = parseUrl(tabUrl);
    return L.createRecord({ ...K.recordFields(item, plan), siteUrl: u ? L.originOnly(u.origin) : undefined, evidence: [EVIDENCE], startedAt: now }, now);
  }

  const api = { SNOOZE_DAYS, itemForUrl, planChoices, decideVisit, nextState, buildRecord };
  root.PaymentVisitOffer = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);

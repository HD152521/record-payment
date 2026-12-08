/* 사용료 급증 판정: 지난달의 1.5배 이상이면서 1만 원 넘게 늘었을 때. 이미 쓴 돈이 넘었으면 바로 알린다.
   월말 예상만 넘었으면 5일 이후에 가져온 값이고 이미 지난달만큼 썼을 때만(월초에 한 번에 청구되는 고정비를
   날짜로 늘리면 급증처럼 보인다). */
(function (root) {
  'use strict';

  const L = root.PaymentLedger || (typeof require === 'function' ? require('./ledger.js') : null);

  const RATIO = 1.5;
  const MIN_INCREASE_KRW = 10_000;
  const MIN_FORECAST_DAY = 5;

  const ratioText = (ratio) => `${Math.round(ratio * 10) / 10}배`;

  function judge(id, entry, day, usdKrw) {
    const krw = (amount) => L.krwTotal({ [entry.currency || 'USD']: amount }, usdKrw).krw;
    const last = krw(entry.lastMonth);
    if (!(last > 0)) return null;
    const isSpike = (value) => value >= last * RATIO && value - last >= MIN_INCREASE_KRW;
    const spent = krw(entry.monthToDate);
    const forecast = krw(entry.projected ?? entry.monthToDate);
    const reached = isSpike(spent);
    if (!reached && !(day >= MIN_FORECAST_DAY && spent >= last && isSpike(forecast))) return null;
    const value = reached ? spent : forecast;
    const name = entry.label || entry.provider;
    const won = (n) => L.formatMoney(n, 'KRW');
    return {
      key: `${id}:${entry.month}`,
      id,
      reached,
      title: reached
        ? `${name} 사용료가 벌써 지난달의 ${ratioText(value / last)}예요`
        : `${name} 사용료가 지난달의 ${ratioText(value / last)}가 될 것 같아요`,
      message: `지난달 ${won(last)} → ${reached ? '이번 달 지금까지' : '이번 달 월말 예상'} ${won(value)}`,
    };
  }

  /**
   * @param {object} costs cloudCosts(연결 id → 사용료)
   * @param {number} now
   * @param {{usdKrw: number, billingKey: string}} o billingKey: 사용료의 이번 달(UTC, YYYY-MM)
   */
  function find(costs, now, { usdKrw, billingKey }) {
    // 예상은 가져온 날 기준으로 계산된 값이다(조회가 실패하면 옛 값이 남는다)
    const dayOf = (e) => new Date(e.fetchedAt || now).getUTCDate();
    return Object.entries(costs || {})
      .filter(([, e]) => e && e.month === billingKey)
      .map(([id, e]) => judge(id, e, dayOf(e), usdKrw))
      .filter(Boolean);
  }

  const api = { find };
  root.PaymentSpikes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);

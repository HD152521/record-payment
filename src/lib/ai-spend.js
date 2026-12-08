/* AI에 한 달에 얼마 나가는지: AI 구독(한 달 금액)과 OpenAI 사용료(월말 예상)를 합치고, 쓰임이 겹치는 것을 묶는다.
   공유용 영수증 내용도 여기서 만든다. 영수증에는 목록에 있는 서비스 이름과 금액만 담는다(메모·카드·사이트 주소 없음). */
(function (root) {
  'use strict';

  const L = root.PaymentLedger || (typeof require === 'function' ? require('./ledger.js') : null);
  const K = root.PaymentCatalog || (typeof require === 'function' ? require('./catalog.js') : null);

  const GROUP_LABELS = { chat: '대화형', coding: '코딩', image: '이미지', api: 'API 사용료', other: '그 밖' };
  const GROUP_OF = {
    chatgpt: 'chat', claude: 'chat', gemini: 'chat', perplexity: 'chat',
    cursor: 'coding', midjourney: 'image', openai: 'api', 'anthropic-api': 'api',
  };
  const OVERLAP_GROUPS = new Set(['chat', 'coding', 'image']); // API는 여럿 써도 겹친다고 말하지 않는다
  const MASK = '•••원';

  /** 기록이 가리키는 AI 서비스. AI가 아니면 null. */
  function serviceOf(record) {
    const item = K.findBySite(record.site);
    if (!item) return null;
    if (item.id === 'github') {
      return /copilot|코파일럿/i.test(record.note || '') ? { id: 'copilot', name: 'GitHub Copilot', group: 'coding' } : null;
    }
    return item.category === 'ai' ? { id: item.id, name: item.name, group: GROUP_OF[item.id] || 'other' } : null;
  }

  function subscriptionCharges(records, now, isCovered) {
    return records
      .filter((r) => L.isConfirmed(r) && L.isActiveSubscription(r) && !isCovered(r) && r.amount != null)
      .filter((r) => !(r.trial && r.startedAt > now)) // 아직 돈이 안 나가는 체험
      .map((r) => ({ service: serviceOf(r), amount: L.monthlyEquivalent(r), currency: r.currency || 'KRW' }))
      .filter((c) => c.service);
  }

  function usageCharges(costs, billingKey) {
    return Object.values(costs || {})
      .filter((e) => e.provider === 'openai' && e.month === billingKey)
      .map((e) => ({ service: { id: 'openai-usage', name: 'OpenAI API 사용료(예상)', group: 'api' }, // 월초(1~2일)에는 예상이 없다. 지금까지 값만 쓰면 한 달 금액이 터무니없이 작아진다
      amount: e.projected ?? Math.max(e.monthToDate || 0, e.lastMonth || 0), currency: e.currency || 'USD' }))
      .filter((c) => c.amount > 0);
  }

  function groupsOf(items) {
    return Object.entries(GROUP_LABELS)
      .map(([key, label]) => {
        const mine = items.filter((i) => i.group === key);
        return { key, label, krw: mine.reduce((sum, i) => sum + i.krw, 0), names: mine.map((i) => i.name) };
      })
      .filter((g) => g.names.length)
      .sort((a, b) => b.krw - a.krw);
  }

  function summary(records, now = Date.now(), { usdKrw = 0, isCovered = () => false, costs = {}, billingKey = '' } = {}) {
    const charges = [...subscriptionCharges(records, now, isCovered), ...usageCharges(costs, billingKey)];
    const converted = charges.map((c) => ({ ...c.service, ...L.krwTotal({ [c.currency]: c.amount }, usdKrw) }));
    const byId = converted.reduce((acc, c) => ({
      ...acc, [c.id]: { id: c.id, name: c.name, group: c.group, krw: (acc[c.id] ? acc[c.id].krw : 0) + c.krw },
    }), {});
    const items = Object.values(byId).filter((i) => i.krw > 0).sort((a, b) => b.krw - a.krw);
    const groups = groupsOf(items);
    return {
      totalKRW: items.reduce((sum, i) => sum + i.krw, 0),
      items,
      groups,
      overlaps: groups.filter((g) => OVERLAP_GROUPS.has(g.key) && g.names.length >= 2),
      hasUnconverted: converted.some((c) => Object.keys(c.unconverted).length > 0),
    };
  }

  /** 영수증에 적을 글자. hideAmounts면 금액 자리에 숫자가 하나도 남지 않는다. */
  function receipt(sum, now = Date.now(), { hideAmounts = false } = {}) {
    const money = (n) => (hideAmounts ? MASK : L.formatMoney(n, 'KRW'));
    const d = new Date(now);
    return {
      title: '나의 AI 구독 영수증',
      month: `${d.getFullYear()}년 ${d.getMonth() + 1}월`,
      lines: sum.items.map((i) => ({ name: i.name, amount: money(i.krw) })),
      count: sum.items.length,
      total: money(sum.totalKRW),
      yearly: money(sum.totalKRW * 12),
      footer: '결제 기록장',
    };
  }

  const api = { summary, receipt, serviceOf };
  root.PaymentAiSpend = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);

/* background 전용. 사용료가 새로 들어올 때마다 지난달보다 크게 늘었는지 보고 알림을 띄운다.
   같은 연결은 한 달에 한 번만(spikesSent). 설정에서 끌 수 있다. */
(function (root) {
  'use strict';

  const SENT_KEY = 'spikesSent';
  const NOTIFY_PREFIX = 'pay-spike:';

  const notify = (spike) => chrome.notifications.create(`${NOTIFY_PREFIX}${spike.key}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
    title: spike.title,
    message: spike.message,
    priority: 0,
  });

  async function checkOnce(now) {
    const settings = await root.PaymentSettings.loadSettings();
    if (!settings.spikeAlerts) return { sent: 0 };
    const stored = await chrome.storage.local.get(['cloudCosts', 'cloudMeta', SENT_KEY]);
    const billingKey = root.PaymentCloudCosts.billingWindow(now).thisKey;
    const found = root.PaymentSpikes.find(stored.cloudCosts, now, { usdKrw: stored.cloudMeta && stored.cloudMeta.usdKrw, billingKey });
    // 지난 달에 보낸 표시는 버린다(키가 "연결:YYYY-MM")
    const sent = Object.fromEntries(Object.entries(stored[SENT_KEY] || {}).filter(([key]) => key.endsWith(billingKey)));
    const due = found.filter((s) => !sent[s.key]);
    const results = await Promise.allSettled(due.map(notify));
    const delivered = due.filter((_, i) => results[i].status === 'fulfilled');
    if (delivered.length) await chrome.storage.local.set({ [SENT_KEY]: { ...sent, ...Object.fromEntries(delivered.map((s) => [s.key, now])) } });
    return { sent: delivered.length };
  }

  // 사용료 저장이 연달아 일어나도 한 번에 하나씩(보낸 표시를 서로 덮지 않게)
  let running = Promise.resolve();
  function check(now = Date.now()) {
    const run = running.then(() => checkOnce(now));
    running = run.catch(() => {});
    return run;
  }

  function install() {
    chrome.storage.onChanged.addListener((changes, area) => {
      // 환율은 사용료보다 늦게 저장될 수 있다. 같은 연결은 한 달에 한 번이라 두 번 확인해도 괜찮다
      if (area !== 'local' || !(changes.cloudCosts || changes.cloudMeta)) return;
      check().catch((err) => console.error('[결제 기록장] 사용료 급증 알림', err));
    });
    chrome.notifications.onClicked.addListener((id) => {
      if (!id.startsWith(NOTIFY_PREFIX)) return;
      chrome.tabs.create({ url: chrome.runtime.getURL('src/dashboard.html#cloud') });
      chrome.notifications.clear(id);
    });
  }

  root.PaymentSpikeService = { install, check };
})(globalThis);

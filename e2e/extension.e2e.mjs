// 실제 Chromium에 확장프로그램을 올려 결제 흐름 3가지를 재현한다. 네트워크는 전부 route로 가짜 응답.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOT_DIR = path.join(ROOT, 'e2e', 'screenshots');

const PAGES = {
  'https://saas.example/checkout': `<h1>Pro 플랜</h1><p>월 9,900원</p><p>매월 자동 결제됩니다</p>
    <form onsubmit="event.preventDefault()"><input autocomplete="cc-number" name="cardnumber">
    <button type="submit">구독 시작하기</button></form>`,
  'https://shop.example/order': `<h1>주문/결제</h1><p>상품금액</p><p>25,000원</p><p>배송비</p><p>3,000원</p>
    <p>총 결제금액</p><p>26,000원</p>
    <button onclick="window.open('https://pay.toss.im/checkout','pg','width=400,height=600')">결제하기</button>`,
  'https://pay.toss.im/checkout': '<p>토스페이 결제</p><p>결제금액 26,000원</p><button>다음</button>',
  'https://blog.example/post': '<p>오늘의 일기</p><button>확인</button>',
  'https://video.example/watch': '<p>재미있는 영상</p><button>구독</button>',
  'https://portal.example/': '<a href="https://news.example/pay" target="_blank">뉴스 구독하러 가기</a>',
  'https://news.example/pay': `<p>디지털 구독 결제</p><p>연 99,000원</p><input autocomplete="cc-number" name="cardnumber">
    <button>결제하기</button>`,
};

const html = (body) => `<!doctype html><html lang="ko"><meta charset="utf-8"><body>${body}</body></html>`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 감지 스크립트는 document_idle에 붙는다. 새 창을 열자마자 누르면 클릭이 감지 전에 지나가므로 붙을 틈을 준다.
const settle = async (page) => { await page.waitForLoadState('load'); await wait(500); };

const context = await chromium.launchPersistentContext('', {
  reducedMotion: 'reduce', // 금액 카운트업이 끝나기 전 글자를 읽지 않게
  channel: 'chromium',
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`],
});
await context.route('https://*/**', (route) => {
  const url = route.request().url().split('?')[0];
  const body = PAGES[url];
  return body ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: html(body) }) : route.fulfill({ status: 404 });
});

const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
const extId = worker.url().split('/')[2];
const records = () => worker.evaluate(async () => (await chrome.storage.local.get('records')).records || []);
/** 기록 저장은 background에서 비동기로 끝난다 → 고정 대기 대신 조건이 맞을 때까지 기다린다 */
async function recordsWhen(ok, ms = 5000) {
  const until = Date.now() + ms;
  let list = await records();
  while (!ok(list) && Date.now() < until) {
    await wait(100);
    list = await records();
  }
  return list;
}

try {
  // 1) 구독: 카드 입력 후 구독 버튼
  const saas = await context.newPage();
  await saas.goto('https://saas.example/checkout');
  await settle(saas);
  await saas.fill('input[name=cardnumber]', '4242 4242 4242 4242');
  await saas.locator('input').blur();
  await wait(700);
  await saas.click('button');
  await wait(700);

  // 2) 일회성: 쇼핑몰에서 결제하기 → 토스 팝업에서 다음
  const shop = await context.newPage();
  await shop.goto('https://shop.example/order');
  await settle(shop);
  const [popup] = await Promise.all([shop.waitForEvent('popup'), shop.click('button')]);
  await settle(popup);
  await popup.click('button');
  await wait(700);

  // 3) 결제와 무관한 페이지의 "확인" 버튼은 기록되면 안 된다
  const blog = await context.newPage();
  await blog.goto('https://blog.example/post');
  await settle(blog);
  await blog.click('button');
  await wait(700);

  // 4) 영상 사이트의 "구독" 버튼은 결제가 아니다
  const video = await context.newPage();
  await video.goto('https://video.example/watch');
  await settle(video);
  await video.click('button');
  await wait(700);

  // 5) 다른 사이트에서 새 탭으로 연 결제 페이지는 그 페이지 사이트로 기록돼야 한다
  const portal = await context.newPage();
  await portal.goto('https://portal.example/');
  await settle(portal);
  const [news] = await Promise.all([context.waitForEvent('page'), portal.click('a')]);
  await settle(news);
  await news.fill('input[name=cardnumber]', '5555555555554444');
  await news.locator('input').blur();
  await wait(700);
  await news.click('button');
  await wait(700);

  const list = await recordsWhen((l) => l.length >= 3 && l.some((r) => r.site === 'shop.example' && r.pg));
  console.log(JSON.stringify(list.map(({ site, kind, cycle, amount, currency, card, pg, evidence }) => ({ site, kind, cycle, amount, currency, card, pg, evidence })), null, 2));

  assert.equal(list.length, 3, '기록은 3개여야 한다 (블로그·영상 구독 제외)');
  const newsRecord = list.find((r) => r.site === 'news.example');
  assert.ok(newsRecord, '새 탭 결제는 portal.example이 아니라 news.example로 기록');
  assert.deepEqual([newsRecord.kind, newsRecord.cycle, newsRecord.amount, newsRecord.card.brand], ['subscription', 'yearly', 99000, 'Mastercard']);
  const sub = list.find((r) => r.site === 'saas.example');
  assert.deepEqual([sub.kind, sub.cycle, sub.amount, sub.currency], ['subscription', 'monthly', 9900, 'KRW']);
  assert.deepEqual(sub.card, { brand: 'VISA', last4: '4242' });
  const order = list.find((r) => r.site === 'shop.example');
  assert.deepEqual([order.kind, order.amount, order.pg], ['one_time', 26000, '토스페이']);
  assert.ok(!list.some((r) => r.site === 'pay.toss.im'), 'PG 도메인이 사이트로 잡히면 안 된다');

  // 대시보드 렌더 확인
  const dash = await context.newPage();
  await dash.setViewportSize({ width: 1280, height: 800 });
  await dash.goto(`chrome-extension://${extId}/src/dashboard.html`);
  await dash.waitForSelector('#rows tr', { state: 'attached' });
  // 자동 감지는 결제 "시도"라 확인 전에는 합계에 안 들어가고 확인할 기록에 모인다
  assert.equal(await dash.textContent('#monthly-total'), '0원');
  assert.equal(await dash.locator('#pending-list li').count(), 3);
  // 챙길 일 칸 안에 또 회색 박스를 두지 않는다(왼쪽 선 + 들여쓰기)
  assert.equal(await dash.$eval('#pending-list li', (li) => getComputedStyle(li).backgroundColor), 'rgba(0, 0, 0, 0)');

  // 고쳐서 저장하면 확인된 기록 → 오늘이 첫 결제일이라 이번 달 금액에 들어간다
  await dash.click('#tabs a[data-page=records]');
  await dash.locator('#rows tr', { hasText: 'saas.example' }).getByRole('button', { name: '수정' }).click();
  await dash.fill('#editor-form input[name=amount]', '12000');
  await dash.click('#editor-form button[type=submit]');
  await dash.click('#tabs a[data-page=home]');
  await dash.waitForFunction(() => document.querySelector('#monthly-total').textContent === '12,000원');
  const edited = (await records()).find((r) => r.site === 'saas.example');
  assert.deepEqual([edited.amount, edited.userEdited, edited.review], [12000, true, 'confirmed']);

  // "맞아요"는 그대로 확인. 연간 99,000원은 결제일이 이번 달이라 전액이 들어간다
  await dash.locator('#pending-list li', { hasText: 'news.example' }).getByRole('button', { name: '맞아요' }).click();
  await dash.waitForFunction(() => document.querySelector('#monthly-total').textContent === '111,000원');
  // "아니에요"는 기록을 지운다
  await dash.locator('#pending-list li', { hasText: 'shop.example' }).getByRole('button', { name: '아니에요' }).click();
  await dash.waitForFunction(() => document.querySelectorAll('#pending-list li').length === 0);
  assert.equal(await dash.isVisible('#pending'), false);
  assert.ok(!(await records()).some((r) => r.site === 'shop.example'));
  await dash.screenshot({ path: path.join(SHOT_DIR, 'dashboard.png'), fullPage: true });
  await dash.setViewportSize({ width: 375, height: 800 });
  await dash.screenshot({ path: path.join(SHOT_DIR, 'dashboard-mobile.png'), fullPage: true });

  // 1년 구독만 있으면 곧 나갈 돈 목록은 비고, 빈 자리에 다음 결제일을 알려 준다(다음 결제가 265일 뒤라 실행 날짜와 무관)
  const kept = await records();
  await worker.evaluate(async () => {
    const { records: all = [] } = await chrome.storage.local.get('records');
    const base = all.find((r) => r.site === 'news.example');
    const yearly = { ...base, id: 'e2e-yearly', cycle: 'yearly', startedAt: Date.now() - 100 * 86400000, updatedAt: Date.now() };
    await chrome.storage.local.set({ records: [yearly] });
  });
  const NEXT_TEXT = /^다음 결제는 .+일이에요\.$/;
  const yPop = await context.newPage();
  await yPop.goto(`chrome-extension://${extId}/src/popup.html`);
  await yPop.waitForSelector('#upcoming li.empty');
  const popEmpty = (await yPop.textContent('#upcoming li.empty')).trim();
  assert.match(popEmpty, NEXT_TEXT, `팝업 빈 목록 문구: ${popEmpty}`);
  assert.ok(!(await yPop.textContent('body')).includes('30일 안에'), '팝업에 예전 "30일 안에" 문구가 없다');
  await yPop.close();
  const yDash = await context.newPage();
  await yDash.goto(`chrome-extension://${extId}/src/dashboard.html`);
  await yDash.waitForSelector('#upcoming-empty:not([hidden])');
  const dashEmpty = (await yDash.textContent('#upcoming-empty')).trim();
  assert.match(dashEmpty, NEXT_TEXT, `대시보드 빈 목록 문구: ${dashEmpty}`);
  assert.ok(!(await yDash.textContent('body')).includes('30일 안에'), '대시보드에 예전 "30일 안에" 문구가 없다');
  await yDash.close();
  await worker.evaluate(async (all) => chrome.storage.local.set({ records: all }), kept);

  // 오늘 시작한 월 구독은 31일 달이라 다음 결제가 31일 뒤여도 팝업의 곧 나갈 돈 목록에 보여야 한다
  await worker.evaluate(async () => {
    const { records: all = [] } = await chrome.storage.local.get('records');
    const base = all.find((r) => r.site === 'saas.example');
    const soon = { ...base, id: 'e2e-soon', site: 'soon.example', cycle: 'monthly', startedAt: Date.now(), updatedAt: Date.now() };
    await chrome.storage.local.set({ records: [...all, soon] });
  });
  const pop = await context.newPage();
  await pop.setViewportSize({ width: 360, height: 420 });
  await pop.goto(`chrome-extension://${extId}/src/popup.html`);
  await pop.waitForSelector('#upcoming li:not(.empty)');
  assert.equal(await pop.locator('#upcoming li', { hasText: /soon/i }).count(), 1, '오늘 시작한 월 구독의 다음 결제가 목록에 있다');
  await pop.screenshot({ path: path.join(SHOT_DIR, 'popup.png') });

  // 움직임을 켠 사람: 팝업 금액도 같은 끝값에서 멈추고, 목록은 차례로 나타난다
  const finalTotal = await pop.textContent('#total');
  await pop.emulateMedia({ reducedMotion: 'no-preference' });
  // 저장값이 바뀌면 목록을 다시 그리고, 다시 그린 줄은 일부러 안 움직인다 → 지금 붙은 클래스가 아니라 한 번이라도 나타났는지 본다
  await pop.addInitScript(() => {
    window.__staggered = false;
    document.addEventListener('DOMContentLoaded', () => {
      const list = document.querySelector('#upcoming');
      if (!list) return;
      new MutationObserver(() => {
        if (list.querySelector('li.stagger-in')) window.__staggered = true;
      }).observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    });
  });
  await pop.reload();
  await pop.waitForFunction((t) => document.querySelector('#total').textContent === t, finalTotal);
  await pop.waitForFunction(() => window.__staggered === true);

  console.log('E2E 통과');
} finally {
  await context.close();
}

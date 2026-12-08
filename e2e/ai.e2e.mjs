// AI에 쓰는 돈 칸, 영수증 만들기·금액 가리기·저장, 사용료 급증 알림과 챙길 일, 설정에서 끄기.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, reducedMotion: 'reduce',
  viewport: { width: 1100, height: 900 },
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`],
});
const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
const base = `chrome-extension://${worker.url().split('/')[2]}/src/dashboard.html`;
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const shots = process.argv[2];
const month = new Date().toISOString().slice(0, 7);
const read = (key) => page.evaluate((k) => chrome.storage.local.get(k).then((v) => v[k]), key);
async function eventually(get, ok, what) {
  for (let i = 0; i < 60; i += 1) {
    const value = await get();
    if (ok(value)) return value;
    await page.waitForTimeout(100);
  }
  throw new Error(`기다렸지만 안 됨: ${what}`);
}

try {
  await page.goto(base);
  await page.evaluate(() => {
    const L = globalThis.PaymentLedger;
    const mk = (f) => L.createRecord({ review: 'confirmed', userEdited: true, kind: 'subscription', cycle: 'monthly', currency: 'USD', startedAt: Date.now() - 40 * 86400000, ...f });
    return chrome.storage.local.set({ records: [
      mk({ id: 'a', site: 'chatgpt.com', amount: 20, note: '비밀 메모' }),
      mk({ id: 'b', site: 'claude.ai', amount: 20 }),
      mk({ id: 'c', site: 'cursor.com', amount: 20 }),
      mk({ id: 'd', site: 'netflix.com', amount: 13500, currency: 'KRW' }),
    ] });
  });
  await page.reload();

  // 1) AI 서비스만 합치고, 대화형 둘은 겹친다고 알려 준다
  await page.locator('#ai-spend').waitFor();
  assert.match(await page.locator('#ai-groups').innerText(), /ChatGPT[\s\S]*Claude|Claude[\s\S]*ChatGPT/);
  assert.doesNotMatch(await page.locator('#ai-spend').innerText(), /Netflix/);
  assert.match(await page.locator('#ai-overlap').innerText(), /대화형 2개/);

  // 2) 사용료가 크게 늘면: 알림을 한 번 보내고 챙길 일에도 보인다
  await page.evaluate((m) => chrome.storage.local.set({
    cloudMeta: { usdKrw: 1400, fxAt: Date.now() },
    cloudCosts: { x: { provider: 'openai', label: 'OpenAI', month: m, currency: 'USD', lastMonth: 20, monthToDate: 50, projected: 90, services: [], warnings: [], fetchedAt: Date.now(), error: null, createdAt: 1 } },
  }), month);
  await eventually(() => read('spikesSent'), (v) => v && v[`x:${month}`], '급증 알림을 보냄');
  await eventually(() => page.locator('#todo-list').innerText(), (t) => /벌써 지난달의 2\.5배/.test(t), '챙길 일에 급증');
  assert.match(await page.locator('#ai-groups').innerText(), /API 사용료/);
  if (shots) await page.screenshot({ path: `${shots}/ai-home.png`, fullPage: true });

  // 3) 영수증: 금액을 가리면 그림 설명에 금액 숫자가 없고, PNG로 저장된다
  await page.click('#ai-share');
  const canvas = page.locator('#receipt-canvas');
  assert.match(await canvas.getAttribute('aria-label'), /ChatGPT [\d,]+원/); // 금액은 실행 중에 받아 오는 환율에 따라 다르다
  assert.match(await canvas.getAttribute('aria-label'), /합계 [\d,]+원/);
  assert.doesNotMatch(await canvas.getAttribute('aria-label'), /비밀 메모/);
  if (shots) await canvas.screenshot({ path: `${shots}/receipt.png` });
  await page.check('#receipt-hide');
  assert.doesNotMatch(await canvas.getAttribute('aria-label'), /\d원|\d,\d{3}/);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#receipt-save')]);
  assert.match(download.suggestedFilename(), /^ai-receipt-\d{4}-\d{2}-\d{2}\.png$/);
  await page.click('#receipt-close');

  // 4) 설정에서 끄면 저장된다
  await page.goto(`${base}#settings`);
  assert.equal(await page.locator('#spike-form input').isChecked(), true);
  await page.uncheck('#spike-form input');
  await eventually(() => read('settings'), (v) => v && v.spikeAlerts === false, '설정 저장');

  assert.deepEqual(errors, []);
  process.stdout.write('ai e2e ok\n');
} catch (err) {
  process.stderr.write(`${err.stack}\n`);
  process.exitCode = 1;
} finally {
  await Promise.race([context.close(), new Promise((resolve) => setTimeout(resolve, 5000))]);
  process.exit(process.exitCode ?? 0);
}

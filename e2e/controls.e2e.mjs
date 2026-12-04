// 화면에 맞춘 입력 부품: 달력(고르기·닫힘·스크롤)과 확인창.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, reducedMotion: 'reduce',
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`],
});
await context.route('https://open.er-api.com/**', (route) => route.fulfill({ contentType: 'application/json', body: '{"rates":{"KRW":1400}}' }));
const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
const extId = worker.url().split('/')[2];
const errors = [];

try {
  const dash = await context.newPage();
  dash.on('pageerror', (err) => errors.push(err.message));
  await dash.setViewportSize({ width: 1000, height: 560 });
  await dash.goto(`chrome-extension://${extId}/src/dashboard.html#records`);
  const date = '#editor-form [name=startedAt]';
  const openEditor = () => dash.evaluate(() => PaymentDashboard.openEditor(null));
  const panels = () => dash.locator('.datepicker').count();

  // 1) 누르면 열리고, 날짜를 고르면 값이 들어가고 닫힌다
  await openEditor();
  await dash.click(date);
  await dash.click('.datepicker .dp-day:not(.is-out) >> nth=9');
  assert.match(await dash.inputValue(date), /^\d{4}-\d{2}-10$/);
  assert.equal(await panels(), 0);

  // 2) 키보드 포커스가 다른 곳으로 가면 닫힌다
  await dash.click(date);
  await dash.focus('#editor-form [name=trial]');
  assert.equal(await panels(), 0, '포커스가 벗어나면 닫힌다');

  // 3) 스크롤하면 달력이 입력칸을 따라간다
  await dash.click(date);
  const gap = () => dash.evaluate((s) => {
    const input = document.querySelector(s).getBoundingClientRect();
    const panel = document.querySelector('.datepicker').getBoundingClientRect();
    return Math.min(Math.abs(panel.top - input.bottom), Math.abs(input.top - panel.bottom));
  }, date);
  await dash.evaluate(() => { document.querySelector('#editor').scrollTop -= 40; });
  await dash.screenshot(); // 화면 없는 크롬은 프레임을 그려야 scroll 이벤트를 보낸다
  await dash.waitForTimeout(100);
  assert.ok(await gap() <= 8, `입력칸 옆에 있어야 한다: ${await gap()}px`);

  // 4) 대화상자가 닫히면 달력도 없어진다
  await dash.evaluate(() => document.querySelector('#editor').close());
  await dash.waitForFunction(() => !document.querySelector('.datepicker'));

  // 5) 확인창: 취소·Esc는 false, 확인은 true
  const ask = () => dash.evaluate(() => { window.__answer = PaymentUI.confirmDialog({ title: '지울까요?', message: '확인' }); });
  const answer = () => dash.evaluate(() => window.__answer);
  await ask();
  await dash.click('.confirm-dialog [data-confirm=no]');
  assert.equal(await answer(), false);
  await ask();
  await dash.keyboard.press('Escape');
  assert.equal(await answer(), false);
  await ask();
  await dash.click('.confirm-dialog [data-confirm=yes]');
  assert.equal(await answer(), true);

  assert.deepEqual(errors, []);
  process.stdout.write('controls e2e ok\n');
} finally {
  await context.close();
}

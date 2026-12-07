// 목록 사이트 방문 안내: 기록이 없을 때만 묻고, 추가·나중에·다시 묻지 않기·설정 끄기가 동작한다.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, reducedMotion: 'reduce',
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`],
});
// 어떤 https 사이트로 가도 같은 빈 페이지를 준다(실제 사이트에는 요청하지 않는다)
await context.route('https://**/*', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>t</title><p>hello</p>' }));
const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
const ext = await context.newPage();
await ext.goto(`chrome-extension://${worker.url().split('/')[2]}/src/dashboard.html`);
const store = (key) => ext.evaluate((k) => chrome.storage.local.get(k).then((s) => s[k]), key);
const errors = [];
const PROMPT_WAIT_MS = 15000;
// 저장은 안내창이 닫힌 뒤에 끝나므로 값이 나올 때까지 기다린다
async function eventually(read, ok, what) {
  for (let i = 0; i < 100; i += 1) {
    const value = await read();
    if (ok(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`기다렸지만 안 됨: ${what}`);
}

async function visit(host, pathname = '/') {
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`https://${host}${pathname}`);
  return page;
}
const hasPrompt = (page) => page.evaluate(() => [...document.documentElement.children].some((n) => n.shadowRoot && n.shadowRoot.textContent.includes('구독 중이세요')));
async function waitPrompt(page) { await page.waitForFunction(() => [...document.documentElement.children].some((n) => n.shadowRoot && n.shadowRoot.textContent.includes('구독 중이세요')), null, { timeout: PROMPT_WAIT_MS }); }
const click = (page, label) => page.evaluate((text) => {
  const host = [...document.documentElement.children].find((n) => n.shadowRoot && n.shadowRoot.textContent.includes('구독 중이세요'));
  [...host.shadowRoot.querySelectorAll('button')].find((b) => b.textContent === text).click();
}, label);

try {
  // 1) 기록이 없는 목록 사이트 → 묻는다. 목록에 없는 사이트는 묻지 않는다
  const unlisted = await visit('example.com');
  await unlisted.waitForTimeout(2500);
  assert.equal(await hasPrompt(unlisted), false, '목록에 없는 사이트');
  await unlisted.close();

  const netflix = await visit('www.netflix.com', '/browse');
  await waitPrompt(netflix);
  const text = await netflix.evaluate(() => [...document.documentElement.children].find((n) => n.shadowRoot).shadowRoot.textContent);
  assert.match(text, /Netflix 구독 중이세요\?/);

  // 2) 요금제를 골라 추가 → 확인할 기록(pending)으로 들어간다
  await netflix.evaluate(() => {
    const host = [...document.documentElement.children].find((n) => n.shadowRoot);
    host.shadowRoot.querySelectorAll('button.chip')[1].click();
  });
  await click(netflix, '추가하기');
  await netflix.waitForFunction(() => [...document.documentElement.children].some((n) => n.shadowRoot && n.shadowRoot.textContent.includes('확인할 기록에 넣었어요')));
  const records = await store('records');
  assert.equal(records.length, 1);
  assert.equal(records[0].site, 'netflix.com');
  assert.equal(records[0].review, 'pending');
  assert.equal(records[0].note, '스탠다드');
  assert.equal(records[0].siteUrl, 'https://www.netflix.com');
  await netflix.close();

  // 3) 기록이 생겼으니 같은 사이트에서는 더 묻지 않는다
  const again = await visit('www.netflix.com', '/browse');
  await again.waitForTimeout(2500);
  assert.equal(await hasPrompt(again), false, '기록이 있는 사이트');
  await again.close();

  // 4) 나중에 → 7일 쉼, 다시 묻지 않기 → 그 사이트만 영구
  const spotify = await visit('www.spotify.com');
  await waitPrompt(spotify);
  await click(spotify, '나중에');
  assert.equal(await hasPrompt(spotify), false, '닫힌다');
  await eventually(() => store('visitOffers'), (v) => v && v.spotify && v.spotify.snoozedAt, '나중에 저장');
  await spotify.close();

  const cursor = await visit('cursor.com');
  await waitPrompt(cursor);
  await click(cursor, '다시 묻지 않기');
  await eventually(() => store('visitOffers'), (v) => v && v.cursor && v.cursor.never === true, '다시 묻지 않기 저장');
  await cursor.close();
  const cursorAgain = await visit('cursor.com');
  await cursorAgain.waitForTimeout(2500);
  assert.equal(await hasPrompt(cursorAgain), false, '다시 묻지 않기');
  await cursorAgain.close();

  // 5) 결제·가입 화면과 서버·API 서비스에서는 묻지 않는다
  for (const [host, p] of [['www.notion.so', '/pricing'], ['github.com', '/'], ['aws.amazon.com', '/']]) {
    const page = await visit(host, p);
    await page.waitForTimeout(1800);
    assert.equal(await hasPrompt(page), false, `${host}${p}`);
    await page.close();
  }

  // 6) 설정에서 끄면 어떤 사이트에서도 묻지 않는다
  await ext.evaluate(() => chrome.storage.local.set({ settings: { visitOffers: false } }));
  const off = await visit('claude.ai');
  await off.waitForTimeout(2500);
  assert.equal(await hasPrompt(off), false, '설정에서 끔');
  await off.close();

  assert.deepEqual(errors, []);
  process.stdout.write('visit e2e ok\n');
} catch (err) {
  process.stderr.write(`${err.stack}
`);
  process.exitCode = 1;
} finally {
  // 실패했을 때 브라우저 종료가 걸려 오류를 가리지 않게 시간을 둔다
  await Promise.race([context.close(), new Promise((resolve) => setTimeout(resolve, 5000))]);
  process.exit(process.exitCode ?? 0);
}

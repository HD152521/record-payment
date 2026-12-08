// 공통 필터: 기록의 결제 내역·카드/유형 거르기·주소 유지, 달마다 일별·막대 눌러 들어가기, 홈 타일 링크.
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

const now = new Date();
const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
const at = (d) => new Date(now.getFullYear(), now.getMonth(), d).getTime();
const summary = () => page.locator('#ledger-summary').innerText();
const hash = () => page.evaluate(() => location.hash);
async function eventually(read, ok, what) {
  for (let i = 0; i < 60; i += 1) {
    const value = await read();
    if (ok(value)) return value;
    await page.waitForTimeout(100);
  }
  throw new Error(`기다렸지만 안 됨: ${what} (마지막 값: ${JSON.stringify(await read())})`);
}

try {
  await page.goto(base);
  await page.evaluate(({ a, b, c }) => {
    const L = globalThis.PaymentLedger;
    const mk = (f) => L.createRecord({ review: 'confirmed', userEdited: true, currency: 'KRW', ...f });
    return chrome.storage.local.set({
      records: [
        mk({ id: 'a', site: 'netflix.com', kind: 'subscription', cycle: 'monthly', amount: 13500, startedAt: a, card: { brand: '신한', last4: '1111' } }),
        mk({ id: 'b', site: 'cursor.com', kind: 'subscription', cycle: 'monthly', amount: 28000, startedAt: b, card: { brand: '국민', last4: '2222' } }),
        mk({ id: 'c', site: 'shop.example.com', kind: 'one_time', amount: 30000, startedAt: c, card: null }),
      ],
    });
  }, { a: at(2), b: at(10), c: at(3) });

  // 1) 이번 달 결제 내역: 3건, 71,500원, 날짜별로 묶임
  await page.goto(`${base}#records?view=payments&from=${ym}-01&to=${ym}-${lastDay}`);
  await eventually(summary, (t) => t.includes('결제 3건'), '결제 3건');
  assert.match(await summary(), /71,500원/);
  assert.equal(await page.locator('.pay-group').count(), 3, '날짜별 3묶음');

  // 2) 카드·분류·유형은 접혀 있다가 '필터'를 누르면 나온다. 카드로 거르기 → 1건, 주소에 남음
  const bar = page.locator('[data-filterbar="records"]');
  assert.equal(await bar.locator('.fb-panel').isHidden(), true, '필터는 접혀서 시작');
  await bar.locator('.fb-toggle').click();
  await page.locator('[data-filterbar="records"] [aria-label="카드"] button[data-value="1111"]').click();
  await eventually(summary, (t) => t.includes('결제 1건') && t.includes('13,500원'), '카드 1111');
  assert.match(await hash(), /card=1111/);
  assert.match(await hash(), /view=payments/);

  // 접어도 걸린 조건은 윗줄에 남고, 누르면 빠진다
  await bar.locator('.fb-toggle').click();
  assert.equal(await bar.locator('.fb-toggle').innerText(), '필터 1');
  await bar.locator('.ftag', { hasText: '1111' }).click();
  await eventually(summary, (t) => t.includes('결제 3건'), '알약으로 빼기');
  await bar.locator('.fb-toggle').click();
  await bar.locator('[aria-label="카드"] button[data-value="1111"]').click();
  await eventually(summary, (t) => t.includes('결제 1건'), '다시 거르기');

  // 3) 조건 지우기 → 다시 3건
  await page.locator('[data-filterbar="records"] .fb-clear').click();
  await eventually(summary, (t) => t.includes('결제 3건'), '지운 뒤');
  assert.doesNotMatch(await hash(), /card=/);

  // 4) 유형 칩(일회성)과 묶기(카드별)
  await page.locator('#filters button[data-filter="one_time"]').click();
  await eventually(summary, (t) => t.includes('결제 1건') && t.includes('30,000원'), '일회성');
  await page.locator('#filters button[data-filter="all"]').click();
  await page.locator('#payments-group button[data-group="card"]').click();
  await eventually(() => page.locator('.pay-head h3').allInnerTexts(), (l) => l.length === 3 && l.includes('카드 안 정함'), '카드별 묶음');
  assert.equal(await page.locator('.pay-meta button', { hasText: '카드 정하기' }).count(), 1, '카드별에서도 카드를 정할 수 있다');

  // 5) 기록 보기로 돌아가면 표가 보이고, 기간 밖 조건에서는 빈 상태 문구
  await page.locator('#ledger-view button[data-view="records"]').click();
  await eventually(() => page.locator('#rows tr').count(), (n) => n === 3, '기록 3줄');
  assert.equal(await page.locator('#payments').isHidden(), true);
  await page.locator('#ledger-view button[data-view="payments"]').click();
  await page.fill('#record-search', '없는사이트');
  await eventually(() => page.locator('#payments .empty').count(), (n) => n === 1, '결제 내역 빈 상태');
  await page.fill('#record-search', '');

  // 6) 새로고침해도 주소의 조건이 그대로
  await page.goto(`${base}#records?view=payments&card=2222`);
  await page.reload();
  await eventually(summary, (t) => t.includes('결제 1건') && t.includes('28,000원'), '새로고침 뒤 카드 조건');
  assert.equal(await page.locator('[data-filterbar="records"] [aria-label="카드"] button[data-value="2222"]').getAttribute('aria-pressed'), 'true');
  // 누른 칩을 다시 누르면 풀린다
  await page.locator('[data-filterbar="records"] .fb-toggle').click();
  await page.locator('[data-filterbar="records"] [aria-label="카드"] button[data-value="2222"]').click();
  await eventually(hash, (h) => !h.includes('card='), '칩 다시 누르면 해제');

  // 7) 달마다: 일별로 바꾸면 그 달 날수만큼 막대, 막대를 누르면 그날의 결제 내역
  await page.goto(`${base}#trends`);
  await page.locator('#trend-unit button[data-unit="day"]').click();
  await eventually(() => page.locator('#trend-chart .bar').count(), (n) => n === lastDay, `일별 막대 ${lastDay}개`);
  await page.locator(`#trend-chart .bar[data-key="${ym}-10"]`).click();
  await eventually(hash, (h) => h.startsWith('#records') && h.includes(`from=${ym}-10`) && h.includes(`to=${ym}-10`), '막대 누르면 기록으로');
  await eventually(summary, (t) => t.includes('결제 1건') && t.includes('28,000원'), '그날 결제');

  // 8) 달마다 필터: 카드를 걸면 총합이 줄고, 월별로 돌아가 막대를 누르면 그 달
  await page.goto(`${base}#trends?card=1111`);
  await page.locator('#trend-unit button[data-unit="month"]').click();
  await eventually(() => page.locator('#trend-stats dd').first().innerText(), (t) => t.includes('원'), '월별 합계');
  await page.locator('#trend-chart .bar').last().click();
  await eventually(hash, (h) => h.includes('card=1111') && h.includes(`from=${ym}-01`), '월 막대 → 카드 조건 유지');

  // 9) 홈 타일에서 카드·분류 결제 내역으로
  await page.goto(`${base}#home`);
  const link = page.locator('#cardsum-list a.drill').first();
  await link.waitFor();
  assert.match(await link.getAttribute('href'), /^#records\?.*view=payments/);
  await link.click();
  await eventually(hash, (h) => h.startsWith('#records') && /card=/.test(h), '홈 카드 링크');
  await eventually(summary, (t) => t.includes('결제'), '링크 뒤 요약');

  // 10) 달마다 필터 줄: 유형 '전체'가 눌려 있고 "all" 칸이 덧붙지 않는다. 카드 칸에 끝 4자리가 두 번 나오지 않는다.
  await page.goto(`${base}#trends`);
  const trendBar = page.locator('[data-filterbar="trends"]');
  await trendBar.locator('.fb-toggle').click();
  await trendBar.locator('[aria-label="유형"] button').first().waitFor();
  assert.deepEqual(await trendBar.locator('[aria-label="유형"] button').allInnerTexts(), ['전체', '구독', '일회성', '카드 등록만', '종류 모름']);
  assert.equal(await trendBar.locator('[aria-label="유형"] button[aria-pressed="true"]').innerText(), '전체');
  const cardChip = (await trendBar.locator('[aria-label="카드"] button[data-value="1111"]').innerText()).replace(/\s+/g, ' ');
  assert.equal((cardChip.match(/1111/g) || []).length, 1, `카드 칸에 1111이 한 번만: ${cardChip}`);
  // 유형 칩을 눌렀다 다시 누르면 '전체'로 돌아온다
  await trendBar.locator('[aria-label="유형"] button[data-value="subscription"]').click();
  await eventually(hash, (h) => h.includes('kind=subscription'), '유형 구독');
  await trendBar.locator('[aria-label="유형"] button[data-value="subscription"]').click();
  await eventually(hash, (h) => !h.includes('kind='), '유형 다시 누르면 전체');
  assert.equal(await trendBar.locator('[aria-label="유형"] button[aria-pressed="true"]').innerText(), '전체');

  // 11) 확인 대기 기록만 있으면: 조건이 「전체」여도 그래프는 그대로, 0원인 이유를 알려 준다
  await page.evaluate(() => chrome.storage.local.get('records').then(({ records }) =>
    chrome.storage.local.set({ records: records.map((r) => ({ ...r, review: 'pending' })) })));
  await page.goto(`${base}#trends`);
  await page.reload();
  const clear = page.locator('[data-filterbar="trends"] .fb-clear');
  if (await clear.isVisible()) await clear.click(); // 앞 단계에서 건 조건(공통 필터)이 남아 있으면 푼다
  await eventually(() => page.locator('#trend-hint').innerText().catch(() => ''), (t) => /확인 대기 3개/.test(t), `확인 대기 안내 (${await hash()})`);
  assert.equal(await page.locator('#trend-chart').isVisible(), true, '「전체」에서도 그래프가 보인다');
  assert.equal(await page.locator('#trend-empty').isVisible(), false);

  assert.deepEqual(errors, []);
  process.stdout.write('filters e2e ok\n');
} catch (err) {
  process.stderr.write(`${err.stack}\n`);
  process.exitCode = 1;
} finally {
  await Promise.race([context.close(), new Promise((resolve) => setTimeout(resolve, 5000))]);
  process.exit(process.exitCode ?? 0);
}

// 화면 나누기 + 달마다 그래프 + 설정(예산·알림·백업/복원) 흐름.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOT_DIR = path.join(ROOT, 'e2e', 'screenshots');

const context = await chromium.launchPersistentContext('', {
  reducedMotion: 'reduce', // 금액 카운트업이 끝나기 전 글자를 읽지 않게
  channel: 'chromium',
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  acceptDownloads: true,
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`],
});
await context.route('https://open.er-api.com/**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ rates: { KRW: 1400 } }) }));
const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
const extId = worker.url().split('/')[2];
const errors = [];

// 날짜는 오늘 기준으로 만든다: 넷플릭스는 5달 전부터 매달, 일회성은 2달 전, 지난달 서버 사용료 $30
const seed = await worker.evaluate(() => {
  const now = new Date();
  // 결제일은 내일(28일 넘으면 1일)로 둬서 '곧 나갈 돈' 목록이 날짜와 상관없이 늘 차 있게 한다
  const payDay = now.getDate() < 28 ? now.getDate() + 1 : 1;
  const monthsAgo = (n, d = payDay) => new Date(now.getFullYear(), now.getMonth() - n, d).getTime();
  const pad = (n) => String(n).padStart(2, '0');
  const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const base = { card: null, pg: null, trial: false, status: 'active', canceledAt: null, note: '', review: 'confirmed', userEdited: true, evidence: [] };
  const records = [
    { ...base, id: 'netflix', site: 'netflix.com', kind: 'subscription', cycle: 'monthly', amount: 13500, currency: 'KRW', startedAt: monthsAgo(5), createdAt: monthsAgo(5), updatedAt: monthsAgo(5) },
    { ...base, id: 'macbook', site: 'apple.com', kind: 'one_time', cycle: null, amount: 50000, currency: 'KRW', startedAt: monthsAgo(2, 10), createdAt: monthsAgo(2, 10), updatedAt: monthsAgo(2, 10) },
    { ...base, id: 'pending', site: 'auto.example', kind: 'subscription', cycle: 'monthly', amount: 999999, currency: 'KRW', review: 'pending', startedAt: monthsAgo(3), createdAt: monthsAgo(3), updatedAt: monthsAgo(3) },
  ];
  const cloudHistory = { [`${last.getFullYear()}-${pad(last.getMonth() + 1)}`]: { a1: { amount: 30, currency: 'USD', final: true } } };
  return chrome.storage.local.set({ records, cloudHistory, cloudMeta: { usdKrw: 1400, fxAt: Date.now() } }).then(() => ({ records: records.length }));
});
assert.equal(seed.records, 3);

try {
  const dash = await context.newPage();
  dash.on('pageerror', (err) => errors.push(err.message));
  await dash.setViewportSize({ width: 1280, height: 900 });
  await dash.goto(`chrome-extension://${extId}/src/dashboard.html`);

  // 1) 처음은 이번 달 화면 하나만 보인다
  assert.equal(await dash.isVisible('#page-home'), true);
  assert.equal(await dash.isVisible('#page-trends'), false);
  assert.equal(await dash.getAttribute('#tabs a[data-page=home]', 'aria-current'), 'page');
  await dash.waitForFunction(() => document.querySelector('#monthly-total').textContent === '13,500원');
  // 지난달: 넷플릭스 13,500 + 서버 $30 × 1,400 = 55,500 → 이번 달이 42,000원 적다
  await dash.waitForFunction(() => /지난달\(55,500원\)보다 42,000원 적어요/.test(document.querySelector('#month-delta').textContent));
  // 짙은 칸 평균선: 6달 모두 기록 → (13,500×4 + 63,500 + 55,500) ÷ 6 = 28,833원(2.9만), 범례에도 '6달 평균'
  assert.equal(await dash.textContent('#hero-plot .avg span'), '평균 2.9만');
  assert.equal(await dash.locator('#hero-legend .avg-key').count(), 1);

  // 1-0) 예산이 없으면 예산 칸은 한 줄 + "예산 정하기", 짙은 칸이 줄을 다 쓴다. 챙길 일(확인 대기 1건)은 그대로 펼친다
  const emptyBox = await dash.evaluate(() => {
    const h = (s) => document.querySelector(s).getBoundingClientRect();
    return { budgetH: h('#budget').height, heroW: h('.hero').width, bentoW: h('.bento').width, todoH: h('.todo').height };
  });
  assert.ok(emptyBox.budgetH < 80, `예산 없음은 한 줄 높이: ${emptyBox.budgetH}`);
  assert.ok(emptyBox.heroW > emptyBox.bentoW - 2, '예산이 한 줄이면 짙은 칸이 가로를 다 쓴다');
  assert.ok(emptyBox.todoH > 80, '챙길 일이 있으면 펼친다');
  assert.equal(await dash.isVisible('#budget-ring'), false);
  assert.equal(await dash.textContent('#budget-edit'), '예산 정하기');
  assert.equal(await dash.isVisible('#budget-edit'), true);

  // 1-1) 움직임을 켠 사람: 금액은 0에서 올라가 같은 값에서 멈추고, 곧 나갈 돈 목록은 차례로 나타난다
  await dash.emulateMedia({ reducedMotion: 'no-preference' });
  // 600ms 움직임을 폴링으로 잡으면 느린 실행에서 놓친다 → 화면 스크립트보다 먼저 보인 값을 모두 적어 둔다
  await dash.addInitScript(() => {
    window.__totals = [];
    document.addEventListener('DOMContentLoaded', () => {
      const node = document.querySelector('#monthly-total');
      if (!node) return;
      new MutationObserver(() => window.__totals.push(node.textContent)).observe(node, { childList: true, characterData: true, subtree: true });
    });
  });
  await dash.reload();
  await dash.waitForFunction(() => document.querySelector('#monthly-total').textContent === '13,500원');
  // 0원과 끝값 사이의 값이 한 번은 보여야 카운트업이다
  const seen = await dash.evaluate(() => window.__totals);
  assert.ok(seen.some((t) => /^[1-9][\d,]*원$/.test(t) && t !== '13,500원'), `카운트업 중간 값이 보여야 한다: ${seen.slice(0, 5).join(' | ')}`);
  await dash.waitForSelector('#upcoming-list li.stagger-in');
  await dash.emulateMedia({ reducedMotion: 'reduce' });

  // 2) 달마다: 12달 막대, 확인 대기 기록은 빠진다
  await dash.click('#tabs a[data-page=trends]');
  await dash.waitForFunction(() => document.querySelectorAll('#trend-chart .bar').length === 12);
  assert.equal(await dash.locator('#trend-legend li').count(), 3);
  const twoAgo = await dash.locator('#trend-chart .bar').nth(9).getAttribute('aria-label');
  assert.match(twoAgo, /합계 63,500원/, '두 달 전 = 넷플릭스 + 일회성 50,000');
  assert.doesNotMatch(await dash.textContent('#trend-chart'), /999/, '확인 대기 기록은 그래프에 없다');
  await dash.locator('#trend-chart .bar').nth(10).hover();
  await dash.waitForSelector('#trend-tip:not([hidden])');
  assert.match(await dash.textContent('#trend-tip'), /서버·API/);
  await dash.screenshot({ path: path.join(SHOT_DIR, 'trends.png'), fullPage: true });
  await dash.click('#trend-table-btn');
  assert.equal(await dash.locator('#trend-table tbody tr').count(), 12);
  // 2-a) 폰 폭(375px) 12개월: 달 이름이 서로 겹치지 않게 한 칸 걸러 달고, 이번 달 이름은 늘 보인다
  await dash.setViewportSize({ width: 375, height: 800 });
  await dash.waitForFunction(() => document.querySelector('#trend-chart svg').getAttribute('width') < 400);
  const months = await dash.evaluate(() => [...document.querySelectorAll('#trend-chart text.month')].map((t) => {
    const r = t.getBoundingClientRect();
    return { left: r.left, right: r.right, current: t.classList.contains('current') };
  }));
  assert.ok(months.length >= 6 && months.length < 12, `좁은 폭은 달 이름을 걸러 단다: ${months.length}`);
  assert.ok(months.some((m) => m.current), '이번 달 이름은 남는다');
  months.slice(1).forEach((m, i) => assert.ok(m.left >= months[i].right, `달 이름 겹침: ${i}`));
  assert.equal(await dash.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, '폰 폭에서 가로 스크롤 없음');
  await dash.setViewportSize({ width: 1280, height: 900 });
  await dash.waitForFunction(() => document.querySelectorAll('#trend-chart text.month').length === 12);
  await dash.click('#trend-range button[data-months="6"]');
  await dash.waitForFunction(() => document.querySelectorAll('#trend-chart .bar').length === 6);
  assert.match(await dash.textContent('#top-list li:first-child'), /netflix\.com.*81,000원/);
  assert.match(await dash.textContent('#trend-stats'), /6개월 합계/);

  // 2-b) 나눠 보기: 분류별로 바꾸면 계열이 바뀌고 같은 달 합계는 그대로, 새로고침 뒤에도 유지
  const totalBefore = await dash.locator('#trend-chart .bar').nth(3).getAttribute('aria-label').then((s) => s.match(/합계 ([\d,]+원)/)[1]);
  await dash.click('#trend-view button[data-view=category]');
  await dash.waitForFunction(() => /생활 구독/.test(document.querySelector('#trend-legend').textContent));
  assert.match(await dash.textContent('#trend-legend'), /기타/, '카탈로그에 없는 기록은 기타');
  assert.match(await dash.textContent('#trend-legend'), /서버·API/);
  assert.match(await dash.locator('#trend-chart .bar').nth(3).getAttribute('aria-label'), new RegExp(`합계 ${totalBefore}`));
  await dash.locator('#trend-chart .bar').nth(3).hover();
  await dash.waitForSelector('#trend-tip:not([hidden])');
  assert.match(await dash.textContent('#trend-tip'), /생활 구독/);
  await dash.waitForFunction(() => chrome.storage.local.get('settings').then((s) => s.settings && s.settings.trendView === 'category'));
  await dash.reload();
  await dash.click('#tabs a[data-page=trends]');
  await dash.waitForFunction(() => document.querySelector('#trend-view button[data-view=category]').getAttribute('aria-pressed') === 'true');
  await dash.waitForFunction(() => /생활 구독/.test(document.querySelector('#trend-legend').textContent));
  await dash.click('#trend-view button[data-view=card]');
  await dash.waitForFunction(() => /카드 안 정함/.test(document.querySelector('#trend-legend').textContent));
  await dash.click('#trend-view button[data-view=all]');
  await dash.waitForFunction(() => document.querySelectorAll('#trend-legend li').length === 3);

  // 2-c) 사용법 화면: 탭으로 열리고, 안에서 설정 화면으로 갈 수 있다
  await dash.click('#tool-tabs a[data-page=help]');
  await dash.waitForSelector('#page-help', { state: 'visible' });
  assert.equal(await dash.isVisible('#page-trends'), false);
  assert.match(await dash.textContent('#page-help'), /맞아요.*알림이 안 보여요/s);
  await dash.screenshot({ path: path.join(SHOT_DIR, 'help.png'), fullPage: true });
  await dash.click('#page-help a[href="#settings"]');
  await dash.waitForSelector('#page-settings', { state: 'visible' });

  // 3) 예산: 이번 달 13,500원인데 예산 10,000원이면 초과
  await dash.click('#tool-tabs a[data-page=settings]');
  // 설정 설명은 한 줄만 보이고 나머지는 "자세히"에 접힌다. 개인정보 핵심은 접히지 않는다
  const desc = await dash.$$eval('#page-settings .setting > div:first-child', (ds) => ds
    .filter((d) => d.querySelector('h2'))
    .map((d) => ({ line: d.querySelector(':scope > p.muted').textContent, closed: !d.querySelector('details.setting-more')?.open })));
  assert.ok(desc.length >= 6 && desc.every((d) => d.closed), '자세히는 처음에 닫혀 있다');
  assert.ok(desc.every((d) => d.line.length <= 45), `설명은 한 줄 길이: ${desc.map((d) => d.line.length)}`);
  assert.equal(await dash.isVisible('#sync-h ~ details p'), false);
  assert.match(await dash.textContent('#sync-h + p'), /연결 키는 보내지 않아요/);
  assert.match(await dash.textContent('#stmt-h + p'), /저장하지 않아요/);
  await dash.click('#sync-h ~ details summary');
  assert.equal(await dash.isVisible('#sync-h ~ details p'), true, '자세히를 누르면 펼쳐진다');
  assert.match(await dash.textContent('#sync-h ~ details p'), /100KB/);
  const budgetInput = '#budget-form [name=budget]';
  // 치는 동안 쉼표가 붙고, 숫자 아닌 글자는 버리고, 커서는 친 자리 뒤에 남는다
  await dash.fill(budgetInput, '');
  await dash.type(budgetInput, '1a0원0,00');
  assert.equal(await dash.inputValue(budgetInput), '10,000');
  await dash.press(budgetInput, 'Home');
  await dash.press(budgetInput, 'ArrowRight');
  await dash.keyboard.type('5');
  assert.equal(await dash.inputValue(budgetInput), '150,000');
  assert.equal(await dash.$eval(budgetInput, (i) => i.selectionStart), 2, '가운데에 쳐도 커서가 끝으로 튀지 않는다');
  await dash.fill(budgetInput, '10000');
  assert.equal(await dash.inputValue(budgetInput), '10,000');
  await dash.click('#budget-form button[type=submit]');
  await dash.waitForFunction(() => /10,000원/.test((document.querySelector('#toaster')?.textContent || '')));
  await dash.click('#tabs a[data-page=home]');
  await dash.waitForFunction(() => document.querySelector('#budget').dataset.level === 'over');
  assert.match(await dash.textContent('#budget-text'), /예산을 넘었어요.*3,500원 더/);
  // 경고는 예산 칸 안 빨간 박스 대신 왼쪽 색선
  const warnBox = await dash.$eval('#budget-text', (p) => { const s = getComputedStyle(p); return [s.backgroundColor, s.borderLeftWidth]; });
  assert.deepEqual(warnBox, ['rgba(0, 0, 0, 0)', '3px'], '예산 경고는 박스 없이 왼쪽 색선');
  // 탭을 바꾼 직후엔 화면이 아직 안 떠 있을 수 있다 → 보일 때까지 기다린다(안 보이면 시간 초과로 실패)
  await dash.waitForSelector('#budget-ring', { state: 'visible' });

  assert.equal(await dash.isVisible('#sync-now'), false, '동기화를 안 켰으면 "지금 맞추기"는 숨긴다');

  // 4) 결제 알림 켜기 → 설정에 저장된다
  await dash.click('#tool-tabs a[data-page=settings]');
  await dash.selectOption('#remind-form [name=daysBefore]', '3');
  await dash.check('#remind-form [name=enabled]');
  await dash.waitForFunction(() => /알림을 켰어요/.test((document.querySelector('#toaster')?.textContent || '')));
  assert.equal(await dash.textContent('#toaster'), '결제 알림을 켰어요.', '알림 문구는 한 문장');
  const settings = await worker.evaluate(() => chrome.storage.local.get('settings').then((s) => s.settings));
  assert.deepEqual({ budgetKRW: settings.budgetKRW, remind: settings.remind }, { budgetKRW: 10000, remind: { enabled: true, daysBefore: 3 } });
  await dash.reload();
  await dash.waitForFunction(() => document.querySelector('#budget-form [name=budget]').value === '10,000');

  // 5) 백업 받기 → 기록을 비운 뒤 파일에서 가져오기 → 돌아온다. 연결 키는 파일에 없다
  await worker.evaluate(() => chrome.storage.local.set({ cloudAccounts: [{ id: 'a1', credentials: { secretAccessKey: 'SECRET-SHOULD-NOT-LEAK' } }] }));
  const [download] = await Promise.all([dash.waitForEvent('download'), dash.click('#backup-btn')]);
  const file = await download.path();
  const text = await fs.readFile(file, 'utf8');
  assert.ok(!text.includes('SECRET-SHOULD-NOT-LEAK'));
  assert.equal(JSON.parse(text).records.length, 3);
  await worker.evaluate(() => chrome.storage.local.set({ records: [] }));
  await dash.setInputFiles('#restore-file', file);
  await dash.click('.confirm-dialog [data-confirm=yes]');
  await dash.waitForFunction(() => /기록 3개/.test((document.querySelector('#toaster')?.textContent || '')));
  assert.match(await dash.textContent('#toaster'), /^기록 3개, 카드 \d+장을 가져왔어요\.$/);
  const restored = await worker.evaluate(() => chrome.storage.local.get('records').then((s) => s.records.map((r) => r.id).sort()));
  assert.deepEqual(restored, ['macbook', 'netflix', 'pending']);
  assert.equal(await dash.evaluate(() => document.querySelector('#toaster').matches(':popover-open')), true, '안내는 토스트로 뜬다');
  await dash.screenshot({ path: path.join(SHOT_DIR, 'settings.png'), fullPage: true });

  // 6) 기록 화면 검색
  await dash.click('#tabs a[data-page=records]');
  await dash.fill('#record-search', 'netf');
  await dash.waitForFunction(() => document.querySelectorAll('#rows tr').length === 1);

  // 6-a) 흐린 글씨(표 머리·안 고른 필터)도 밝은·어두운 화면 모두 바탕과 4.5:1 이상
  const contrastOf = () => dash.evaluate(() => {
    const rgb = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);
    const lum = (c) => c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (!/rgba\(.*, 0\)|transparent/.test(c)) return rgb(c); } return [255, 255, 255]; };
    const of = (sel) => { const el = document.querySelector(sel); return ratio(rgb(getComputedStyle(el).color), bgOf(el)); };
    return { th: of('table:has(#rows) th'), filter: of('#filters button:not([aria-pressed="true"])') };
  });
  for (const scheme of ['light', 'dark']) {
    await dash.emulateMedia({ colorScheme: scheme });
    const c = await contrastOf();
    assert.ok(c.th >= 4.5 && c.filter >= 4.5, `${scheme} 흐린 글씨 대비: 표 머리 ${c.th.toFixed(2)}, 필터 ${c.filter.toFixed(2)}`);
  }
  await dash.emulateMedia({ colorScheme: 'light' });

  // 모바일
  await dash.setViewportSize({ width: 375, height: 800 });
  await dash.click('#tabs a[data-page=trends]');
  await dash.click('#trend-range button[data-months="6"]');
  await dash.waitForFunction(() => document.querySelectorAll('#trend-chart .bar').length === 6);
  await dash.screenshot({ path: path.join(SHOT_DIR, 'trends-mobile.png'), fullPage: true });

  assert.deepEqual(errors, []);
  process.stdout.write('pages e2e ok\n');
} finally {
  await context.close();
}

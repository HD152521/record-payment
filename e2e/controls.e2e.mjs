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

  // 6) 키보드 규칙: Tab으로 가는 곳마다 같은 파란 선이 보이고, 가로 띠(탭·알약) 안에서는 안쪽에 그려 잘리지 않는다
  await worker.evaluate(() => chrome.storage.local.set({ records: [{
    id: 'kb', site: 'netflix.com', kind: 'subscription', cycle: 'monthly', amount: 13500, currency: 'KRW', card: null, pg: null, trial: false,
    status: 'active', canceledAt: null, note: '', review: 'confirmed', userEdited: true, evidence: [], startedAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(),
  }] }));
  await dash.goto(`chrome-extension://${extId}/src/dashboard.html#records`);
  await dash.waitForSelector('#rows button[data-id=kb]');
  const focusLook = () => dash.evaluate(() => {
    const a = document.activeElement;
    const s = getComputedStyle(a);
    const strip = a.closest('.tabs, .filters');
    const r = a.getBoundingClientRect();
    const box = strip && strip.getBoundingClientRect();
    return {
      name: `${a.tagName} ${(a.textContent || '').trim().slice(0, 8)}`,
      // 입력칸은 글자 칠 때도 보이는 테두리+옅은 링(--ring), 나머지는 파란 선(--focus-line)
      line: a.matches('input:not([type=checkbox]):not([type=radio]), select') && s.boxShadow.includes('0px 0px 0px 3px') ? 'ring' : `${s.outlineStyle} ${s.outlineWidth}`,
      offset: s.outlineOffset,
      inStrip: !!strip, fits: !strip || (r.left >= box.left - 0.5 && r.right <= box.right + 0.5),
    };
  });
  const looks = [];
  for (let i = 0; i < 18; i++) { await dash.keyboard.press('Tab'); looks.push(await focusLook()); }
  for (const look of looks) {
    assert.ok(['solid 2px', 'ring'].includes(look.line), `포커스가 보여야 한다: ${look.name} ${look.line}`);
    if (look.inStrip) assert.equal(look.offset, '-2px', `띠 안은 안쪽 선: ${look.name}`);
  }
  assert.ok(looks.some((l) => l.inStrip), '탭·알약 띠도 거쳐 간다');

  // 7) 좁은 화면: 띠 밖으로 밀려난 탭에 Tab으로 오면 띠가 밀려 보인다
  await dash.setViewportSize({ width: 375, height: 700 });
  await dash.focus('#tabs a[data-page=cards]');
  await dash.keyboard.press('Tab');
  const last = await focusLook();
  assert.match(last.name, /API 사용료/);
  assert.ok(last.fits, '마지막 탭이 띠 안에 보인다');
  // 7-b) 클릭 없이 주소(설명 속 링크)로 옮겨 와도 지금 탭이 띠 안에 보이고, 오른쪽에 남은 탭이 있을 때만 끝이 흐리다
  const tabState = () => dash.evaluate(() => {
    const t = document.querySelector('#tabs');
    const r = t.querySelector('[aria-current=page]').getBoundingClientRect();
    const b = t.getBoundingClientRect();
    return { fits: r.left >= b.left - 0.5 && r.right <= b.right + 0.5, more: t.dataset.more || '', pageX: document.documentElement.scrollWidth > document.documentElement.clientWidth };
  });
  for (const width of [320, 375, 768]) {
    await dash.setViewportSize({ width, height: 700 });
    await dash.evaluate(() => { location.hash = 'home'; });
    await dash.waitForFunction(() => document.querySelector('#tabs').scrollLeft === 0);
    const home = await tabState();
    // 640px 이하에서는 탭이 줄바꿈해 모두 보이므로(가로 스크롤 없음) 끝 흐림도 없다
    assert.equal(home.more, '', `${width}px 첫 탭: 탭이 모두 보여 끝 흐림이 없다`);
    await dash.evaluate(() => { location.hash = 'cloud'; });
    await dash.waitForFunction(() => { const t = document.querySelector('#tabs'); const r = t.querySelector('[aria-current=page]').getBoundingClientRect(); return r.right <= t.getBoundingClientRect().right + 0.5; });
    const help = await tabState();
    assert.ok(help.fits, `${width}px "API 사용료" 탭이 띠 안에 보인다`);
    assert.equal(help.more, '', `${width}px 끝까지 오면 흐림이 없다`);
    assert.equal(help.pageX, false, `${width}px 페이지 가로 스크롤 없음`);
  }
  await dash.evaluate(() => { location.hash = 'records'; });
  await dash.setViewportSize({ width: 1000, height: 560 });

  // 8) 창: Enter로 열고 Esc로 닫으면 연 버튼으로 포커스가 돌아온다
  await dash.focus('#add-btn');
  await dash.keyboard.press('Enter');
  await dash.waitForFunction(() => document.querySelector('#picker').open);
  await dash.keyboard.press('Escape');
  assert.equal(await dash.evaluate(() => document.querySelector('#picker').open), false);
  assert.equal(await dash.evaluate(() => document.activeElement.id), 'add-btn');

  // 9) 수정 창: 금액칸에서 Enter로 저장, 줄을 다시 그려도 포커스는 같은 기록의 "수정"으로 돌아온다
  await dash.focus('#rows button[data-id=kb]');
  await dash.keyboard.press('Enter');
  await dash.waitForFunction(() => document.querySelector('#editor').open);
  // 있는 기록을 열면 금액·통화·주기가 같은 요금제(넷플릭스 스탠다드 13,500원)가 골라져 있다
  assert.equal(await dash.evaluate(() => document.querySelector('#plan-chips input:checked').value), '1');
  // 빠른 추가용 꼬리 문구("모두에 같이 적용")는 수정 창에 없다
  assert.equal(await dash.evaluate(() => document.querySelector('#date-chips').closest('fieldset').querySelector('legend').textContent.trim()), '첫 결제일');
  await dash.fill('#editor-form [name=amount]', '14000');
  await dash.keyboard.press('Enter');
  await dash.waitForFunction(() => !document.querySelector('#editor').open);
  await dash.waitForFunction(() => document.querySelector('#rows').textContent.includes('14,000'));
  await dash.waitForFunction(() => document.activeElement.dataset.id === 'kb', null, { timeout: 3000 });
  // 저장 뒤 다른 저장소 변경으로 줄을 또 그려도 포커스가 남아 있어야 한다
  await dash.evaluate(() => chrome.storage.local.set({ cards: [{ last4: '9999' }] }));
  await dash.waitForFunction(() => PaymentDashboard.getCards().length === 1);
  assert.equal(await dash.evaluate(() => document.activeElement.dataset.id), 'kb');

  assert.deepEqual(errors, []);
  process.stdout.write('controls e2e ok\n');
} finally {
  await context.close();
}

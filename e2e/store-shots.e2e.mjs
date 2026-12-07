// 웹스토어용 스크린샷 5장(1280x800): 이번 달, 빠른 추가, 서버·API, 달마다, 대시보드 위 팝업. 작은 프로모 타일(440x280) 1장도 찍는다.
// 데이터는 전부 가짜(구독 6개·체험 1개·확인할 기록 1개, AWS·OpenAI 가짜 응답, 가짜 키). 실제 계정·키는 쓰지 않는다.
// 각 장은 e2e/store-frame.html 틀에 넣어 위쪽에 한 줄 설명 띠를 붙인다.
// 시계는 이번 달 15일 오전 10시로 고정한다(페이지는 page clock, 서비스워커는 Date 바꿔치기). 날짜에 따라 월말 예상이 부풀지 않게.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'e2e', 'store-shots');
const WIDTH = 1280;
const HEIGHT = 800;
const BAND_HEIGHT = 40; // store-frame.html 의 --band-h 와 같아야 한다
const STAGE = { width: WIDTH, height: HEIGHT - BAND_HEIGHT };
const POPUP_WIDTH = 360;
const SHOTS = [
  { file: '1-home.png', caption: '이번 달 나갈 돈과 예산, 챙길 일을 한 화면에서 봐요' },
  { file: '2-quick-add.png', caption: '자주 쓰는 구독은 골라서 한 번에 추가해요' },
  { file: '3-cloud.png', caption: 'AWS·OpenAI 같은 서버·API 사용료도 같이 모아 봐요' },
  { file: '4-payments.png', caption: '기간·카드로 걸러 실제 결제 내역과 합계를 봐요' },
  { file: '5-popup.png', caption: '툴바 팝업에서 이번 달 예상과 곧 나갈 돈을 바로 확인해요' },
];
// 작은 프로모 타일(440x280): e2e/store-promo.html 을 확장 주소로 열어 테마 토큰·글꼴·아이콘을 그대로 쓴다
const PROMO = { name: 'promo-440x280.png', width: 440, height: 280 };
const FAKE_AWS_KEY = 'AKIAABCDEFGHIJKLMNOP';
const FAKE_OPENAI_KEY = 'sk-admin-fake-store-shot';
const BUDGET_KRW = 250000;

const today = new Date();
const FIXED_NOW = new Date(today.getFullYear(), today.getMonth(), 15, 10).getTime();
const fixed = new Date(FIXED_NOW);
const ymd = (offset) => new Date(Date.UTC(fixed.getUTCFullYear(), fixed.getUTCMonth() + offset, 1)).toISOString().slice(0, 10);
// 15일 기준 이번 달 누적. 월말 예상은 AWS 약 52달러, OpenAI 약 6달러(지난달 기록과 비슷한 수준)
const AWS_RESPONSE = {
  ResultsByTime: [
    { TimePeriod: { Start: ymd(-1) }, Groups: [{ Keys: ['Amazon Elastic Container Service'], Metrics: { UnblendedCost: { Amount: '44', Unit: 'USD' } } }] },
    { TimePeriod: { Start: ymd(0) }, Groups: [
      { Keys: ['Amazon Elastic Container Service'], Metrics: { UnblendedCost: { Amount: '14.2', Unit: 'USD' } } },
      { Keys: ['Amazon Relational Database Service'], Metrics: { UnblendedCost: { Amount: '6.1', Unit: 'USD' } } },
      { Keys: ['Amazon ElastiCache'], Metrics: { UnblendedCost: { Amount: '3.3', Unit: 'USD' } } },
    ] },
  ],
};
const OPENAI_RESPONSE = {
  data: [
    { start_time: Date.parse(`${ymd(-1)}T00:00:00Z`) / 1000, results: [{ amount: { value: 4, currency: 'usd' }, line_item: 'gpt-5, input' }] },
    { start_time: Date.parse(`${ymd(0)}T00:00:00Z`) / 1000, results: [{ amount: { value: 2.7, currency: 'usd' }, line_item: 'gpt-5, input' }] },
  ],
  has_more: false,
};
const SUBSCRIPTIONS = [
  { id: 's1', site: 'netflix.com', amount: 13500, currency: 'KRW', note: '스탠다드' },
  { id: 's2', site: 'spotify.com', amount: 10900, currency: 'KRW', note: '' },
  { id: 's3', site: 'notion.so', amount: 10, currency: 'USD', note: '' },
  { id: 's4', site: 'cursor.com', amount: 20, currency: 'USD', note: 'Pro' },
  { id: 's5', site: 'midjourney.com', amount: 10, currency: 'USD', note: 'Basic' },
  { id: 's6', site: 'adobe.com', amount: 24000, currency: 'KRW', note: '' },
];

function readPngSize(buffer) {
  assert.equal(buffer.subarray(1, 4).toString('ascii'), 'PNG', 'PNG 파일이어야 한다');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// 서비스워커에는 page clock 이 안 먹어서 Date 를 고정 시각으로 바꿔 둔다(사용료 월말 예상·기록 날짜가 이 시각 기준이 된다)
const fixWorkerClock = (worker) => worker.evaluate((at) => {
  const RealDate = Date;
  globalThis.Date = class FixedDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [at])); }
    static now() { return at; }
  };
}, FIXED_NOW);

// 구독 6개(9~11달 전부터 매달, 달마다 그래프가 비지 않게) + 사흘 뒤 끝나는 무료 체험 1개 + 자동으로 찾은(확인 전) 기록 1개, 월 예산
const seedData = (worker) => worker.evaluate(({ subs, budgetKRW }) => {
  const at = (n, d) => new Date(new Date().getFullYear(), new Date().getMonth() - n, d).getTime();
  const DAY = 86400000;
  const base = { kind: 'subscription', cycle: 'monthly', trial: false, status: 'active', canceledAt: null, review: 'confirmed', userEdited: true, evidence: [], pg: null, card: { brand: 'Visa', last4: '4242' } };
  const records = subs.map((s, i) => ({ ...base, ...s, startedAt: at(11 - (i % 3), 3 + i * 4), createdAt: at(11 - (i % 3), 3 + i * 4), updatedAt: at(11 - (i % 3), 3 + i * 4) }));
  const trialEnd = Date.now() + 3 * DAY;
  const trial = { ...base, id: 's7', site: 'disneyplus.com', amount: 9900, currency: 'KRW', note: '', trial: true, startedAt: trialEnd, createdAt: Date.now() - 4 * DAY, updatedAt: Date.now() - 4 * DAY };
  const found = { ...base, id: 'p1', site: 'figma.com', amount: 15, currency: 'USD', note: '', review: 'pending', userEdited: false, startedAt: Date.now() - DAY, createdAt: Date.now() - DAY, updatedAt: Date.now() - DAY };
  // 스토어 사진에는 첫 실행 안내 카드를 빼고 찍는다(이미 다 끝낸 사용자 화면)
  return chrome.storage.local.set({
    records: [...records, trial, found],
    cards: [{ brand: 'Visa', last4: '4242', label: '내 카드' }],
    settings: { onboarding: { started: true, dismissed: true }, budgetKRW },
  });
}, { subs: SUBSCRIPTIONS, budgetKRW: BUDGET_KRW });

// 지난 10달 사용료 최종값을 넣어 달마다 그래프에 서버 사용료가 보이게 한다
const seedCloudHistory = (worker) => worker.evaluate(() => chrome.storage.local.get('cloudAccounts').then(({ cloudAccounts }) => {
  const [aws, openai] = cloudAccounts;
  const pad = (n) => String(n).padStart(2, '0');
  const history = {};
  for (let back = 1; back <= 10; back += 1) {
    const d = new Date(new Date().getFullYear(), new Date().getMonth() - back, 1);
    history[`${d.getFullYear()}-${pad(d.getMonth() + 1)}`] = {
      [aws.id]: { amount: 40 + (back % 4) * 4, currency: 'USD', final: true },
      [openai.id]: { amount: 3 + (back % 3), currency: 'USD', final: true },
    };
  }
  return chrome.storage.local.set({ cloudHistory: history });
}));

async function connect(dash, provider, fill) {
  await dash.click('#cloud-add');
  if (provider !== 'aws') await dash.click(`.provider-grid label:has(input[value=${provider}])`);
  await fill();
  await dash.click('#cloud-submit');
  await dash.waitForFunction(() => !document.querySelector('#cloud-dialog').open);
  await dash.waitForSelector(`.cloud-card.provider-${provider}`);
}

async function connectClouds(dash) {
  await connect(dash, 'aws', async () => {
    await dash.fill('input[name=accessKeyId]', FAKE_AWS_KEY);
    await dash.fill('input[name=secretAccessKey]', 'x'.repeat(40));
    await dash.fill('#cloud-form input[name=label]', '회사 AWS');
  });
  await connect(dash, 'openai', async () => {
    await dash.fill('input[name=adminKey]', FAKE_OPENAI_KEY);
    await dash.fill('#cloud-form input[name=label]', '팀 OpenAI');
  });
}

const dataUrl = (buffer) => `data:image/png;base64,${buffer.toString('base64')}`;

// 틀(store-frame.html)에 설명 띠 문구와 화면 캡처(+겹칠 팝업)를 넣고 1280x800 으로 찍는다
async function compose(frame, { file, caption }, shot, overlay = null) {
  await frame.evaluate(({ caption, shot, overlay }) => {
    document.querySelector('#caption').textContent = caption;
    const main = document.querySelector('#shot');
    const over = document.querySelector('#overlay');
    main.src = shot;
    over.hidden = !overlay;
    if (overlay) over.src = overlay;
    return Promise.all([main.decode(), overlay ? over.decode() : null, document.fonts.ready]);
  }, { caption, shot: dataUrl(shot), overlay: overlay && dataUrl(overlay) });
  await frame.screenshot({ path: path.join(OUT_DIR, file) });
}

async function shootPromo(context, pageErrors) {
  const promo = await context.newPage();
  promo.on('pageerror', (e) => pageErrors.push(e.message));
  await promo.setViewportSize({ width: PROMO.width, height: PROMO.height });
  await promo.goto(`chrome-extension://${extId}/e2e/store-promo.html`);
  await promo.evaluate(() => document.fonts.ready);
  assert.ok(await promo.evaluate(() => document.querySelector('.brand img').naturalWidth > 0), '프로모 타일 아이콘이 떠야 한다');
  const edge = await promo.evaluate(() => {
    const s = getComputedStyle(document.querySelector('.promo'));
    return { border: s.borderTopWidth, radius: s.borderTopLeftRadius };
  });
  assert.deepEqual(edge, { border: '0px', radius: '0px' }, '프로모 타일 가장자리에 테두리·둥근 모서리가 없어야 한다');
  await promo.screenshot({ path: path.join(OUT_DIR, PROMO.name) });
}

await fs.rm(OUT_DIR, { recursive: true, force: true });
await fs.mkdir(OUT_DIR, { recursive: true });

const context = await chromium.launchPersistentContext('', {
  reducedMotion: 'reduce', // 금액 카운트업이 끝나기 전 글자를 읽지 않게
  channel: 'chromium',
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`],
});
await context.clock.setFixedTime(FIXED_NOW);
await context.route('https://ce.us-east-1.amazonaws.com/', (route) =>
  route.fulfill({ contentType: 'application/x-amz-json-1.1', body: JSON.stringify(AWS_RESPONSE) }));
await context.route('https://api.openai.com/**', (route) =>
  route.fulfill({ contentType: 'application/json', body: JSON.stringify(OPENAI_RESPONSE) }));
await context.route('https://open.er-api.com/**', (route) =>
  route.fulfill({ contentType: 'application/json', body: JSON.stringify({ result: 'success', rates: { KRW: 1400 } }) }));
const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
const extId = worker.url().split('/')[2];
const pageErrors = [];
const capture = (page) => page.screenshot();

// 설치 직후 확장이 안내 상태(started)를 저장하므로, 그 저장이 끝난 뒤에 덮어써야 안내 카드가 안 찍힌다.
await worker.evaluate(() => new Promise((resolve) => {
  const check = () => chrome.storage.local.get('settings')
    .then(({ settings }) => (settings && settings.onboarding && settings.onboarding.started ? resolve() : setTimeout(check, 50)));
  check();
}));
await fixWorkerClock(worker);
await seedData(worker);

try {
  const frame = await context.newPage();
  frame.on('pageerror', (e) => pageErrors.push(e.message));
  await frame.setViewportSize({ width: WIDTH, height: HEIGHT });
  await frame.goto(`chrome-extension://${extId}/e2e/store-frame.html`);

  const dash = await context.newPage();
  dash.on('pageerror', (e) => pageErrors.push(e.message));
  await dash.setViewportSize(STAGE);

  // 3) 서버·API 연결(가짜 응답)
  await dash.goto(`chrome-extension://${extId}/src/dashboard.html#cloud`);
  await dash.waitForSelector('#cloud-empty:not([hidden])');
  await connectClouds(dash);
  await seedCloudHistory(worker);
  await dash.waitForFunction(() => /원$/.test(document.querySelector('#cloud-total').textContent) && document.querySelector('#cloud-total').textContent !== '0원');
  await compose(frame, SHOTS[2], await capture(dash));

  // 1) 이번 달: 예산·챙길 일(체험 끝남 + 자동으로 찾은 결제)이 채워진 화면
  await dash.click('#tabs a[data-page=home]');
  await dash.waitForFunction(() => document.querySelector('#monthly-total').textContent !== '0원');
  await dash.waitForSelector('#budget-left:not([hidden])');
  await dash.waitForSelector('#todo-list .todo-row');
  await dash.waitForSelector('#pending:not([hidden])');
  assert.notEqual(await dash.getAttribute('#budget', 'data-level'), 'over', '고정한 15일 기준 예상이 예산 안이어야 한다(부풀지 않게)');
  await compose(frame, SHOTS[0], await capture(dash));

  // 2) 빠른 추가: 이미 담은 구독과 겹치지 않게 다른 서비스를 고른다
  await dash.click('#add-btn');
  await dash.waitForSelector('#picker-list .picker-item');
  await dash.fill('#picker-form [name=q]', '유튜브');
  await dash.click('.picker-item:has-text("YouTube")');
  await dash.fill('#picker-form [name=q]', '');
  await dash.click('#picker-cats button:has-text("AI")');
  await dash.click('.picker-item:has-text("ChatGPT")');
  await dash.waitForFunction(() => /개 추가/.test(document.querySelector('#picker-submit').textContent));
  await compose(frame, SHOTS[1], await capture(dash));
  await dash.keyboard.press('Escape');
  await dash.waitForFunction(() => !document.querySelector('#picker').open);

  // 4) 결제 내역: 최근 3개월을 카드별로 묶어 본다(0.8.0 공통 필터·결제 내역)
  await dash.click('#tabs a[data-page=records]');
  await dash.locator('#ledger-view button[data-view="payments"]').click();
  await dash.locator('#payments-group button[data-group="card"]').click();
  await dash.locator('#page-records button[data-period="last3"]').click();
  await dash.waitForFunction(() => document.querySelectorAll('#payments li, #payments tr').length > 3
    && /합계|건/.test(document.querySelector('#ledger-summary').textContent));
  await compose(frame, SHOTS[3], await capture(dash));

  // 5) 팝업: 실제 팝업 크기(360px)로 찍어 대시보드(이번 달) 오른쪽 위에 겹친다
  const pop = await context.newPage();
  pop.on('pageerror', (e) => pageErrors.push(e.message));
  await pop.setViewportSize({ width: POPUP_WIDTH, height: 100 }); // 낮게 두고 fullPage 로 찍어 팝업 내용 높이만큼만 담는다
  await pop.goto(`chrome-extension://${extId}/src/popup.html`);
  await pop.waitForFunction(() => document.querySelector('#cloud-line').textContent !== '');
  await dash.bringToFront();
  await dash.click('#tabs a[data-page=home]');
  assert.equal(await pop.textContent('#total'), await dash.textContent('#monthly-total'), '팝업과 홈의 이번 달 예상이 같아야 한다');
  const popShot = await pop.screenshot({ fullPage: true });
  assert.ok(readPngSize(popShot).height <= STAGE.height - 24, '팝업이 틀 안에 다 들어와야 한다');
  await compose(frame, SHOTS[4], await capture(dash), popShot);

  // 6) 작은 프로모 타일
  await shootPromo(context, pageErrors);

  // 검증: 5장 모두 1280x800 PNG, 프로모 타일은 440x280 PNG, 서비스워커 시계가 끝까지 고정돼 있었는지
  for (const { file } of SHOTS) {
    const size = readPngSize(await fs.readFile(path.join(OUT_DIR, file)));
    assert.deepEqual(size, { width: WIDTH, height: HEIGHT }, `${file} 크기`);
  }
  const promoSize = readPngSize(await fs.readFile(path.join(OUT_DIR, PROMO.name)));
  assert.deepEqual(promoSize, { width: PROMO.width, height: PROMO.height }, `${PROMO.name} 크기`);
  assert.deepEqual((await fs.readdir(OUT_DIR)).sort(), [...SHOTS.map((s) => s.file), PROMO.name].sort());
  assert.equal(await worker.evaluate(() => Date.now()), FIXED_NOW, '서비스워커 시계가 고정돼 있어야 한다');
  assert.deepEqual(pageErrors, []);
  process.stdout.write('store-shots e2e ok\n');
} finally {
  await context.close();
}

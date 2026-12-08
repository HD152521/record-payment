/* 이번 달 화면의 "AI에 쓰는 돈" 칸과 공유용 영수증 창. 계산은 lib/ai-spend.js, 여기는 그리기와 PNG 저장만.
   영수증은 저장만 하고 어디에도 보내지 않는다. */
(() => {
  'use strict';

  const L = globalThis.PaymentLedger;
  const A = globalThis.PaymentAiSpend;
  const { el, toast } = globalThis.PaymentUI;
  const $ = (id) => document.getElementById(id);
  const won = (n) => L.formatMoney(n, 'KRW');

  const WIDTH = 360;
  const SCALE = 3; // 휴대폰에 올려도 글자가 흐리지 않게
  const PAD = 28;
  const LINE = 26;
  const PAPER = '#fffdf8'; // 영수증은 화면 테마와 상관없이 늘 밝은 종이
  const INK = '#17181c';
  const FAINT = '#6d6f78';

  let current = null;

  function render(ctx) {
    const billingKey = globalThis.PaymentCloudCosts.billingWindow(ctx.now).thisKey;
    current = A.summary(ctx.records, ctx.now, { usdKrw: ctx.usdKrw, isCovered: ctx.isCovered, costs: ctx.cloud.costs, billingKey });
    $('ai-spend').hidden = current.items.length === 0;
    if (!current.items.length) return;
    $('ai-total').textContent = won(current.totalKRW);
    $('ai-yearly').textContent = `1년이면 ${won(current.totalKRW * 12)}${current.hasUnconverted ? ' · 환산 못 한 금액 제외' : ''}`;
    $('ai-groups').replaceChildren(...current.groups.map((g) => el('li', {},
      el('span', { class: 'ai-group' }, g.label, el('b', { class: 'num' }, won(g.krw))),
      el('small', {}, g.names.join(', ')))));
    const notes = current.overlaps.map((g) => `${g.label} ${g.names.length}개`);
    $('ai-overlap').hidden = notes.length === 0;
    $('ai-overlap').textContent = notes.length ? `겹쳐요: ${notes.join(', ')}. 하나만 써도 되는지 살펴보세요.` : '';
  }

  const font = (ctx2d, size, weight) => {
    ctx2d.font = `${weight} ${size}px ${getComputedStyle(document.body).fontFamily}`;
  };

  function text(ctx2d, value, x, y, { size = 13, weight = 500, color = INK, align = 'left', max } = {}) {
    font(ctx2d, size, weight);
    ctx2d.fillStyle = color;
    ctx2d.textAlign = align;
    ctx2d.fillText(value, x, y, max);
  }

  function rule(ctx2d, y) {
    ctx2d.strokeStyle = FAINT;
    ctx2d.setLineDash([4, 4]);
    ctx2d.beginPath();
    ctx2d.moveTo(PAD, y);
    ctx2d.lineTo(WIDTH - PAD, y);
    ctx2d.stroke();
  }

  function draw(canvas, r) {
    const height = 250 + r.lines.length * LINE;
    canvas.width = WIDTH * SCALE;
    canvas.height = height * SCALE;
    const c = canvas.getContext('2d');
    c.scale(SCALE, SCALE);
    c.fillStyle = PAPER;
    c.fillRect(0, 0, WIDTH, height);
    const right = WIDTH - PAD;
    text(c, r.title, WIDTH / 2, 44, { size: 18, weight: 800, align: 'center' });
    text(c, r.month, WIDTH / 2, 66, { size: 12, color: FAINT, align: 'center' });
    rule(c, 86);
    r.lines.forEach((line, i) => {
      const y = 112 + i * LINE;
      text(c, line.name, PAD, y, { max: 190 });
      text(c, line.amount, right, y, { weight: 700, align: 'right' });
    });
    const end = 100 + r.lines.length * LINE;
    rule(c, end);
    text(c, `합계 (${r.count}개 · 한 달)`, PAD, end + 36, { size: 13, weight: 700 });
    text(c, r.total, right, end + 38, { size: 24, weight: 800, align: 'right' });
    text(c, '1년이면', PAD, end + 66, { size: 12, color: FAINT });
    text(c, r.yearly, right, end + 66, { size: 13, color: FAINT, align: 'right' });
    rule(c, end + 90);
    text(c, r.footer, WIDTH / 2, end + 122, { size: 12, weight: 700, color: FAINT, align: 'center' });
    canvas.setAttribute('aria-label', `${r.title}, ${r.month}. ${r.lines.map((l) => `${l.name} ${l.amount}`).join(', ')}. 합계 ${r.total}`);
  }

  const redraw = () => draw($('receipt-canvas'), A.receipt(current, Date.now(), { hideAmounts: $('receipt-hide').checked }));

  async function open() {
    await document.fonts.ready; // 글꼴이 늦으면 첫 그림만 다른 글꼴이 된다
    redraw();
    $('receipt-dialog').showModal();
  }

  function save() {
    $('receipt-canvas').toBlob((blob) => {
      if (!blob) {
        toast('이미지를 만들지 못했어요. 다시 눌러 주세요.', { isError: true });
        return;
      }
      const url = URL.createObjectURL(blob);
      el('a', { href: url, download: `ai-receipt-${L.localDateKey(Date.now())}.png` }).click();
      URL.revokeObjectURL(url);
      toast('영수증 이미지를 저장했어요.');
    }, 'image/png');
  }

  $('ai-share').addEventListener('click', () => open().catch(globalThis.PaymentDashboard.showError));
  $('receipt-hide').addEventListener('change', redraw);
  $('receipt-save').addEventListener('click', save);
  $('receipt-close').addEventListener('click', () => $('receipt-dialog').close());

  globalThis.PaymentAiSpendPage = { render };
})();

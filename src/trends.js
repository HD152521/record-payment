/* 달마다 화면: 달별로 쌓은 막대 그래프 하나가 주인공. 전체(구독·일회성·서버·API)·카드별·분류별로 나눠 같은 색 순서로 쌓는다.
   라이브러리 없이 SVG로 그린다(확장은 밖의 스크립트를 못 불러온다). 표로 보기·키보드 포커스로도 같은 숫자를 읽을 수 있다. */
(() => {
  'use strict';

  const L = globalThis.PaymentLedger;
  const H = globalThis.PaymentHistory;
  const { el, recordAvatar, serviceName } = globalThis.PaymentUI;
  const D = () => globalThis.PaymentDashboard;
  const $ = (id) => document.getElementById(id);
  const NS = 'http://www.w3.org/2000/svg';

  const ST = globalThis.PaymentSettings;
  const C = globalThis.PaymentCatalog;
  const F = globalThis.PaymentFilters;
  const FB = () => globalThis.PaymentFilterBar;
  // 색은 dataviz 검증(light·dark)을 통과한 순서 그대로. 기타는 늘 마지막 색.
  const COLORS = [1, 2, 3, 4, 5].map((n) => `var(--series-${n})`);
  const VIEWS = ['all', 'card', 'category'];

  let series = []; // 지금 보기의 계열 [{ key, label, color }]
  let view = 'all';
  const HEIGHT = 300;
  const PAD = { top: 28, right: 8, bottom: 30, left: 56 };
  const GAP = 2; // 쌓인 칸 사이 바탕색 틈
  const MIN_LABEL_BAND = 30; // 막대 폭이 이보다 좁으면(폰 폭 12개월) 달 이름을 한 칸 걸러 단다
  const won = (n) => L.formatMoney(n, 'KRW');

  let months = 12;
  let showTable = false;
  let unit = 'month'; // 'month' 달마다 · 'day' 한 달을 날마다
  let dayMonth = null; // 날마다 볼 달 'YYYY-MM'(처음엔 이번 달)
  const DAY_RANGE = { before: 24, after: 3 }; // 달 이동 범위(이번 달 기준)
  const nowKey = () => H.monthKey(Date.now());

  function svg(tag, attrs = {}, ...children) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
    for (const c of children.flat()) if (c) node.append(c);
    return node;
  }

  const colorsFor = (list) => {
    let next = 0;
    return list.map((s) => ({ ...s, color: s.key === 'other' ? COLORS[4] : COLORS[next++] }));
  };

  const categoryOf = (r) => { const item = C && C.findBySite(r.site); return item ? item.category : null; };
  const currentFilter = () => (FB() ? FB().get() : F.EMPTY);
  // 공통 필터(카드·분류·유형·검색)를 건 기록. 기간은 이 화면의 6·12개월/날짜 달이 맡는다.
  const filteredRecords = () => D().getRecords().filter((r) => F.matches(r, currentFilter(), { categoryOf }));
  // 서버·API 연결 값은 카드·유형·검색으로는 나눌 수 없어서, 그런 조건이 없을 때만 넣는다(분류는 서버·API일 때만).
  const includesCloud = () => {
    const f = currentFilter();
    return !f.card && !f.q && f.kind === 'all' && (!f.category || f.category === 'cloud');
  };
  const shiftMonth = (key, delta) => {
    const [y, m] = key.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return H.monthKey(d.getTime());
  };
  const monthText = (key) => `${key.slice(0, 4)}년 ${Number(key.slice(5))}월`;

  /** 달별(또는 날별) 원화 금액 [{ key, label, full, isCurrent, parts: { 계열키: 원 }, total }]. 계열은 series에 채운다. */
  function buildData() {
    const { getCloud, getCards, isCovered } = D();
    const records = filteredRecords();
    const cloudOn = includesCloud();
    const cloud = getCloud();
    const usdKrw = cloud.meta.usdKrw;
    const cloudNow = D().cloudView(); // 로컬 달과 UTC 달이 다를 때 이번 달 값을 빼는 처리까지 같은 것
    const cards = getCards ? getCards() : [];
    const result = H.groupedMonthly(records, Date.now(), {
      months, isCovered, usdKrw, by: view,
      daily: unit === 'day' ? dayMonth : null,
      // 이번 달 서버·API는 이번 달 화면과 같은 월말 예상값을 쓴다
      cloudKRW: (key, isCurrent) => {
        if (!cloudOn) return 0;
        return isCurrent && cloudNow.accounts.length ? cloudNow.total.projected : H.cloudMonthKRW(cloud.history, key, usdKrw).krw;
      },
      categoryOf,
      cardLabel: (last4) => { const c = cards.find((x) => x.last4 === last4); return c ? c.label : `카드 ····${last4}`; },
    });
    series = colorsFor(result.series);
    const month = unit === 'day' ? Number(dayMonth.slice(5)) : null;
    return result.months.map((d) => ({ ...d, full: month ? `${month}월 ${Number(d.label)}일` : d.label }));
  }

  // 0부터 시작하는 보기 좋은 눈금(1·2·5 단위)
  function niceMax(max) {
    if (max <= 0) return { top: 10000, step: 5000 };
    const rough = max / 4;
    const mag = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= rough);
    return { top: Math.ceil(max / step) * step, step };
  }

  const shortWon = (n) => (n >= 1e8 ? `${+(n / 1e8).toFixed(1)}억` : n >= 1e4 ? `${+(n / 1e4).toFixed(n >= 1e5 ? 0 : 1)}만` : n.toLocaleString('ko-KR'));

  function barPath(x, y, w, h, roundTop) {
    if (h <= 0) return '';
    const r = Math.min(4, w / 2, h);
    if (!roundTop) return `M${x},${y}h${w}v${h}h${-w}Z`;
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  function axis(width, scaleY, top, step) {
    const ticks = [];
    for (let v = 0; v <= top; v += step) ticks.push(v);
    return ticks.map((v) => svg('g', { class: 'tick' },
      svg('line', { x1: PAD.left, x2: width - PAD.right, y1: scaleY(v), y2: scaleY(v), class: v === 0 ? 'baseline' : 'grid' }),
      svg('text', { x: PAD.left - 8, y: scaleY(v), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, shortWon(v))));
  }

  function stackOf(d, x, w, scaleY) {
    const parts = series.filter((s) => d.parts[s.key] > 0);
    let base = 0;
    return parts.map((s, i) => {
      const y0 = scaleY(base);
      const y1 = scaleY(base + d.parts[s.key]);
      base += d.parts[s.key];
      const isTop = i === parts.length - 1;
      const h = Math.max(0, y0 - y1 - (i > 0 ? GAP : 0));
      return svg('path', { d: barPath(x, y1, w, h, isTop), fill: s.color, class: d.isCurrent ? 'is-forecast' : null });
    });
  }

  function tipText(d) {
    const lines = series.filter((s) => d.parts[s.key] > 0).map((s) => `${s.label} ${won(d.parts[s.key])}`);
    return `${d.full}${d.isCurrent && unit === 'month' ? ' (예정 포함)' : ''} · 합계 ${won(d.total)}${lines.length ? ` — ${lines.join(', ')}` : ''}`;
  }

  function showTip(d, x) {
    const tip = $('trend-tip');
    tip.replaceChildren(
      el('b', {}, `${d.full}${d.isCurrent && unit === 'month' ? ' · 예정 포함' : ''}`),
      el('span', { class: 'tip-total' }, won(d.total)),
      ...series.filter((s) => d.parts[s.key] > 0).map((s) => el('span', { class: 'tip-row', style: `--dot: ${s.color}` }, s.label, el('b', {}, won(d.parts[s.key])))));
    tip.hidden = false;
    const box = $('trend-chart').getBoundingClientRect();
    const left = Math.min(Math.max(x - tip.offsetWidth / 2, 0), box.width - tip.offsetWidth);
    tip.style.transform = `translate(${left}px, 0)`;
  }

  function drawChart(data) {
    const host = $('trend-chart');
    const width = Math.max(320, host.clientWidth || 720);
    const { top, step } = niceMax(Math.max(...data.map((d) => d.total)));
    const plotH = HEIGHT - PAD.top - PAD.bottom;
    const scaleY = (v) => PAD.top + plotH - (v / top) * plotH;
    const band = (width - PAD.left - PAD.right) / data.length;
    const barW = Math.min(44, band * 0.58);
    const maxI = data.reduce((best, d, i) => (d.total > data[best].total ? i : best), 0);

    const bars = data.map((d, i) => {
      const x = PAD.left + band * i + (band - barW) / 2;
      const labelled = d.total > 0 && (i === maxI || d.isCurrent);
      const showMonth = unit === 'day' ? i === 0 || (i + 1) % 5 === 0 : band >= MIN_LABEL_BAND || (data.length - 1 - i) % 2 === 0;
      return svg('g', { class: 'bar', tabindex: '0', role: 'listitem', 'aria-label': `${tipText(d)}. 누르면 이 기간 결제 내역`, 'data-key': d.key },
        svg('rect', { x: PAD.left + band * i, y: PAD.top, width: band, height: plotH, class: 'hit' }),
        stackOf(d, x, barW, scaleY),
        labelled && svg('text', { x: x + barW / 2, y: scaleY(d.total) - 8, 'text-anchor': 'middle', class: 'value' }, shortWon(d.total)),
        showMonth && svg('text', { x: x + barW / 2, y: HEIGHT - 8, 'text-anchor': 'middle', class: d.isCurrent ? 'month current' : 'month' }, d.label));
    });

    const chart = svg('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, width, height: HEIGHT, role: 'group', 'aria-label': unit === 'day' ? `${monthText(dayMonth)} 날마다 나간 돈 막대 그래프. 막대마다 금액을 읽을 수 있고, 표로 보기도 있어요.` : `달마다 나간 돈 막대 그래프, ${data.length}개월. 막대마다 금액을 읽을 수 있고, 표로 보기도 있어요.` },
      axis(width, scaleY, top, step),
      svg('g', { role: 'list' }, bars));
    host.replaceChildren(chart);
    for (const g of host.querySelectorAll('.bar')) {
      const d = data.find((x) => x.key === g.dataset.key);
      const center = () => g.getBoundingClientRect().left - host.getBoundingClientRect().left + g.getBoundingClientRect().width / 2;
      g.addEventListener('pointerenter', () => showTip(d, center()));
      g.addEventListener('focus', () => showTip(d, center()));
      g.addEventListener('pointerleave', () => { $('trend-tip').hidden = true; });
      g.addEventListener('blur', () => { $('trend-tip').hidden = true; });
      g.addEventListener('click', () => drill(d));
      g.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        drill(d);
      });
    }
  }

  // 지금 보고 있는 기간(월별은 그래프 전체, 일별은 그 달)
  const viewRange = () => {
    if (unit === 'day') return F.monthBounds(dayMonth);
    const first = H.monthWindows(Date.now(), months)[0].key;
    return { from: F.monthBounds(first).from, to: F.monthBounds(nowKey()).to };
  };
  const openPayments = (patch) => FB().open('records', { ...currentFilter(), ...viewRange(), ...patch }, { view: 'payments', group: 'day' });

  // 범례의 이름을 누르면 그 계열의 결제 내역으로(묶인 "기타"와 서버·API 연결은 조건으로 못 나타내서 글자만)
  function legendLabel(s) {
    const byView = {
      all: { subscription: { kind: 'subscription' }, one_time: { kind: 'one_time' }, cloud: { category: 'cloud' } },
      card: { [F.NO_CARD]: { card: F.NO_CARD } },
      category: {},
    }[view] || {};
    const patch = view === 'card' && /^\d{4}$/.test(s.key) ? { card: s.key } : view === 'category' && s.key !== 'other' ? { category: s.key } : byView[s.key];
    return patch ? el('button', { type: 'button', class: 'legend-link', title: `${s.label} 결제 내역 보기`, onclick: () => openPayments(patch) }, s.label) : s.label;
  }

  // 막대(달 또는 날)를 누르면 같은 카드·분류·유형 조건으로 그 기간의 결제 내역을 연다.
  function drill(d) {
    const f = currentFilter();
    const range = unit === 'day' ? { from: d.key, to: d.key } : F.monthBounds(d.key);
    FB().open('records', { ...f, ...range }, { view: 'payments', group: unit === 'day' ? 'none' : 'day' });
  }

  function drawTable(data) {
    const head = el('tr', {}, el('th', {}, unit === 'day' ? '날' : '달'), ...series.map((s) => el('th', { class: 'num' }, s.label)), el('th', { class: 'num' }, '합계'));
    const rows = data.map((d) => el('tr', {},
      el('td', {}, d.isCurrent && unit === 'month' ? `${d.full} (예정 포함)` : d.full),
      ...series.map((s) => el('td', { class: 'num' }, won(d.parts[s.key]))),
      el('td', { class: 'num' }, el('b', {}, won(d.total)))));
    $('trend-table').replaceChildren(el('table', {}, el('thead', {}, head), el('tbody', {}, ...rows)));
  }

  function renderDayStats(data) {
    const sum = data.reduce((acc, d) => acc + d.total, 0);
    const paidDays = data.filter((d) => d.total > 0).length;
    const peak = data.reduce((best, d) => (d.total > best.total ? d : best), data[0]);
    const stats = [
      [`${monthText(dayMonth)} 합계`, won(sum)],
      ['결제한 날', `${paidDays}일`],
      ['가장 많이 나간 날', peak.total ? `${peak.full} · ${won(peak.total)}` : '—'],
      ['하루 평균', won(Math.round(sum / data.length))],
    ];
    $('trend-stats').replaceChildren(...stats.map(([k, v]) => el('div', { class: 'stat' }, el('dt', {}, k), el('dd', {}, v))));
    $('trend-sub').textContent = `${monthText(dayMonth)} 날마다 · 원화 환산${dayMonth === nowKey() ? ', 오늘 이후는 남은 결제일' : ''}`;
  }

  function renderStats(data) {
    if (unit === 'day') { renderDayStats(data); return; }
    const done = data.filter((d) => !d.isCurrent);
    const sum = data.reduce((acc, d) => acc + d.total, 0);
    const avg = done.length ? Math.round(done.reduce((acc, d) => acc + d.total, 0) / done.length) : 0;
    const peak = data.reduce((best, d) => (d.total > best.total ? d : best), data[0]);
    const current = data[data.length - 1];
    const vsAvg = avg ? current.total - avg : 0;
    const stats = [
      [`${months}개월 합계`, won(sum)],
      ['지난달까지 월 평균', won(avg)],
      ['가장 많이 쓴 달', peak.total ? `${peak.label} · ${won(peak.total)}` : '—'],
      ['이번 달은 평균보다', avg ? `${won(Math.abs(vsAvg))} ${vsAvg >= 0 ? '많아요' : '적어요'}` : '—'],
    ];
    $('trend-stats').replaceChildren(...stats.map(([k, v]) => el('div', { class: 'stat' }, el('dt', {}, k), el('dd', {}, v))));
    $('trend-sub').textContent = `${data[0].label} ~ ${current.label} · 원화 환산, 이번 달은 남은 결제일까지 포함`;
  }

  // 많이 쓴 곳: 월별이면 최근 몇 달, 일별이면 보고 있는 그 달
  function topSites(records) {
    const { getCloud, isCovered } = D();
    const usdKrw = getCloud().meta.usdKrw;
    if (unit === 'month') return H.topSites(records, Date.now(), usdKrw, { months, limit: 5, isCovered });
    const b = F.monthBounds(dayMonth);
    const events = F.payments(records, { ...F.EMPTY, from: b.from, to: b.to }, { now: Date.now(), isCovered, categoryOf }).filter((e) => e.counted);
    const bySite = events.reduce((acc, e) => ({ ...acc, [e.record.site]: { ...(acc[e.record.site] || {}), [e.currency]: ((acc[e.record.site] || {})[e.currency] || 0) + e.amount } }), {});
    return Object.entries(bySite)
      .map(([site, byCurrency]) => ({ site, krw: L.krwTotal(byCurrency, usdKrw).krw }))
      .sort((a, b2) => b2.krw - a.krw).slice(0, 5);
  }

  function renderTop() {
    const top = topSites(filteredRecords());
    const max = top.length ? top[0].krw : 0;
    $('top-range').textContent = unit === 'day' ? `· ${monthText(dayMonth)}` : `· 최근 ${months}개월`;
    $('top-list').replaceChildren(...top.map((t) => el('li', {},
      recordAvatar({ site: t.site, kind: 'subscription' }),
      el('button', { type: 'button', class: 'rank-site rank-link', title: `${serviceName(t.site)} 결제 내역 보기`, onclick: () => openPayments({ q: t.site }) }, serviceName(t.site), serviceName(t.site) !== t.site && el('small', {}, t.site)),
      el('span', { class: 'rank-bar', 'aria-hidden': 'true' }, el('span', { style: `width: ${max ? Math.max(2, Math.round((t.krw / max) * 100)) : 0}%` })),
      el('span', { class: 'rank-amount' }, won(t.krw)))));
    $('top-empty').hidden = top.length > 0;
  }

  function syncUnit() {
    const isDay = unit === 'day';
    for (const b of $('trend-unit').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.unit === unit));
    $('trend-range').hidden = isDay;
    $('trend-month-nav').hidden = !isDay;
    if (!isDay) return;
    $('trend-month-label').textContent = monthText(dayMonth);
    $('trend-prev').disabled = dayMonth <= shiftMonth(nowKey(), -DAY_RANGE.before);
    $('trend-next').disabled = dayMonth >= shiftMonth(nowKey(), DAY_RANGE.after);
  }

  function render() {
    if (!D() || $('page-trends').hidden) return;
    if (!dayMonth) dayMonth = nowKey();
    const data = buildData();
    $('trend-tip').hidden = true;
    $('trend-legend').replaceChildren(...series.map((s) => el('li', { style: `--dot: ${s.color}` }, legendLabel(s))));
    // 기록이나 연결이 하나라도 있으면 0원이어도 그래프를 그리고 이유를 알려 준다(아무것도 없을 때만 빈 안내).
    // 전에는 조건을 걸었을 때만 빈 그래프가 보여서, 「전체」로 돌리면 그래프가 사라진 것처럼 보였다.
    const records = D().getRecords();
    const filterActive = F.isActive(currentFilter());
    const hasAmount = data.some((d) => d.total > 0);
    const hasData = unit === 'day' || filterActive || hasAmount || records.length > 0 || D().cloudView().accounts.length > 0;
    $('trend-empty').hidden = hasData;
    const hint = hasData ? H.emptyChartHint({ hasAmount, records, filterActive }) : '';
    $('trend-hint').textContent = hint;
    $('trend-hint').hidden = !hint;
    for (const id of ['trend-chart', 'trend-legend', 'trend-note', 'trend-stats', 'trend-table-btn']) $(id).hidden = !hasData;
    drawChart(data);
    drawTable(data);
    $('trend-table').hidden = !showTable || !hasData;
    $('trend-note').textContent = unit === 'day'
      ? '날마다는 구독·일회성만 보여요. 서버·API 사용료는 달 단위로만 쌓여서 여기에는 빠져요. 확인 대기 중인 기록도 빠져 있어요. 막대를 누르면 그날의 결제 내역을 볼 수 있어요.'
      : '기록에서 결제일을 다시 계산했어요. 서버·API는 연결한 뒤부터 달마다 쌓여요. 확인 대기 중인 기록은 빠져 있어요. 막대를 누르면 그 달의 결제 내역을 볼 수 있어요.';
    syncUnit();
    renderStats(data);
    renderTop();
  }

  function syncViewButtons() {
    for (const b of $('trend-view').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  }

  $('trend-view').addEventListener('click', async (event) => {
    const btn = event.target.closest('button[data-view]');
    if (!btn || !VIEWS.includes(btn.dataset.view)) return;
    view = btn.dataset.view;
    syncViewButtons();
    render();
    try {
      await ST.saveSettings({ ...(await ST.loadSettings()), trendView: view });
    } catch (error) {
      console.error('달마다 보기 저장 실패', error);
    }
  });

  $('trend-unit').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-unit]');
    if (!btn) return;
    unit = btn.dataset.unit;
    render();
  });
  const moveMonth = (delta) => { dayMonth = shiftMonth(dayMonth, delta); render(); };
  $('trend-prev').addEventListener('click', () => moveMonth(-1));
  $('trend-next').addEventListener('click', () => moveMonth(1));
  document.addEventListener('filters-changed', render);

  $('trend-range').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-months]');
    if (!btn) return;
    months = Number(btn.dataset.months);
    for (const b of $('trend-range').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === btn));
    render();
  });
  $('trend-table-btn').addEventListener('click', () => {
    showTable = !showTable;
    $('trend-table-btn').setAttribute('aria-pressed', String(showTable));
    $('trend-table-btn').textContent = showTable ? '표 닫기' : '표로 보기';
    $('trend-table').hidden = !showTable;
  });
  document.addEventListener('records-rendered', render);
  document.addEventListener('page-shown', render);
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 120);
  });
  render();
  ST.loadSettings().then((s) => {
    view = s.trendView;
    syncViewButtons();
    render();
  }).catch((error) => console.error('달마다 보기 불러오기 실패', error));
})();

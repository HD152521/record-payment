/* 기록·달마다 화면이 같이 쓰는 필터. 기간·카드·분류·유형·검색으로 거르고, 결제 내역(결제일마다 한 줄)을 만들어 묶는다.
   화면 코드 없이 계산만 한다. 조건은 주소(#records?card=1111&from=…)에 글자로 남긴다. */
(function (root) {
  'use strict';

  const L = root.PaymentLedger || (typeof require === 'function' ? require('./ledger.js') : null);

  const NO_CARD = '__none';
  const KINDS = ['all', 'subscription', 'one_time', 'card_registered', 'unknown'];
  const EMPTY = Object.freeze({ from: '', to: '', card: '', category: '', kind: 'all', q: '' });
  const MAX_QUERY = 60;
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  const pad = (n) => String(n).padStart(2, '0');
  const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const monthKeyOf = (ts) => dateKey(new Date(ts)).slice(0, 7);

  /** 'YYYY-MM-DD' → 그날 0시(로컬). 없는 날짜면 null. */
  function parseDay(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || '');
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return dateKey(d) === text ? d.getTime() : null;
  }

  const nextDay = (ts) => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); };

  /** 조건의 기간 → { from, to }(ms). to는 그 날을 포함하도록 다음날 0시. 안 정했으면 null. */
  function rangeOf(f) {
    let from = parseDay(f.from);
    let to = parseDay(f.to);
    if (from != null && to != null && from > to) [from, to] = [to, from];
    return { from, to: to == null ? null : nextDay(to) };
  }

  /** 'YYYY-MM' → 그 달 첫날·마지막날 */
  function monthBounds(key) {
    const [y, m] = key.split('-').map(Number);
    return { from: `${key}-01`, to: dateKey(new Date(y, m, 0)) };
  }

  function presets(now) {
    const d = new Date(now);
    const key = (offset) => monthKeyOf(new Date(d.getFullYear(), d.getMonth() + offset, 1).getTime());
    return {
      this: monthBounds(key(0)),
      last: monthBounds(key(-1)),
      last3: { from: monthBounds(key(-2)).from, to: monthBounds(key(0)).to },
    };
  }

  const isActive = (f) => Object.keys(EMPTY).some((k) => (f[k] || EMPTY[k]) !== EMPTY[k]);

  function matches(r, f, { categoryOf = () => null } = {}) {
    if (f.kind !== 'all' && r.kind !== f.kind) return false;
    if (f.card === NO_CARD ? r.card && r.card.last4 : f.card && !(r.card && r.card.last4 === f.card)) return false;
    if (f.category && (categoryOf(r) || 'other') !== f.category) return false;
    const q = (f.q || '').trim().toLowerCase();
    return !q || [r.site, r.note, r.pg, r.card && r.card.last4].some((v) => v && String(v).toLowerCase().includes(q));
  }

  const monthOf = (ts, now) => { const key = monthKeyOf(ts); return { key, isCurrent: key === monthKeyOf(now) }; };

  /** 결제 내역: 구독은 결제일마다, 일회성은 결제한 날 한 줄. 최근이 위. 기간이 없으면 처음부터 이번 달 끝까지. */
  function payments(records, f, { now = Date.now(), isCovered = () => false, categoryOf } = {}) {
    const range = rangeOf(f);
    const from = range.from ?? 0;
    const to = range.to ?? L.monthRange(now)[1];
    const out = [];
    for (const r of records) {
      if (!matches(r, f, { categoryOf })) continue;
      const times = r.kind === 'one_time'
        ? (r.startedAt >= from && r.startedAt < to ? [r.startedAt] : [])
        : L.chargeDates(r, from, to).map((d) => d.getTime());
      for (const ts of times) {
        const covered = isCovered(r, monthOf(ts, now));
        out.push({ id: `${r.id}:${ts}`, ts, record: r, amount: r.amount, currency: r.currency || 'KRW', covered, counted: L.isConfirmed(r) && !covered && r.amount != null });
      }
    }
    return out.sort((a, b) => b.ts - a.ts);
  }

  /** 기록 목록: 기간을 정했으면 그 기간에 결제가 있는(결제 없는 유형은 첫 결제일이 든) 기록만. */
  function recordsIn(records, f, o = {}) {
    const range = rangeOf(f);
    const rest = records.filter((r) => matches(r, f, o));
    if (range.from == null && range.to == null) return rest;
    const hit = new Set(payments(rest, f, o).map((e) => e.record.id));
    return rest.filter((r) => hit.has(r.id) || (!['subscription', 'one_time'].includes(r.kind)
      && r.startedAt >= (range.from ?? 0) && r.startedAt < (range.to ?? Infinity)));
  }

  /** 합계. 확인 대기·연결 값에 포함된 줄은 세지 않는다. */
  function totals(events, usdKrw) {
    const counted = events.filter((e) => e.counted);
    const byCurrency = counted.reduce((acc, e) => ({ ...acc, [e.currency]: Math.round(((acc[e.currency] || 0) + e.amount) * 100) / 100 }), {});
    const { krw, unconverted } = L.krwTotal(byCurrency, usdKrw);
    return { count: events.length, countedCount: counted.length, krw, unconverted };
  }

  const dayLabel = (key) => { const d = new Date(parseDay(key)); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[d.getDay()]})`; };
  const monthLabel = (key) => `${key.slice(0, 4)}년 ${Number(key.slice(5))}월`;

  /** 결제 내역을 묶는다. by: none | day | month | card | category. 날짜는 최근이 위, 카드·분류는 큰 금액이 위. */
  function group(events, by, { cardLabel = (l4) => `카드 ····${l4}`, categoryLabel = (k) => k, usdKrw = 0, categoryOf = () => null } = {}) {
    const keyOf = {
      none: () => 'all',
      day: (e) => dateKey(new Date(e.ts)),
      month: (e) => monthKeyOf(e.ts),
      card: (e) => (e.record.card && e.record.card.last4) || NO_CARD,
      category: (e) => categoryOf(e.record) || 'other',
    }[by] || (() => 'all');
    const labelOf = {
      day: dayLabel, month: monthLabel,
      card: (k) => (k === NO_CARD ? '카드 안 정함' : cardLabel(k)),
      category: categoryLabel,
    }[by] || (() => '');
    const buckets = new Map();
    for (const e of events) {
      const k = keyOf(e);
      buckets.set(k, [...(buckets.get(k) || []), e]);
    }
    const groups = [...buckets].map(([key, list]) => ({ key, label: labelOf(key), events: list, ...totals(list, usdKrw) }));
    const byDate = by === 'day' || by === 'month';
    return groups.sort((a, b) => (byDate ? (a.key < b.key ? 1 : -1) : b.krw - a.krw || (a.key < b.key ? -1 : 1)));
  }

  function toQuery(f) {
    return Object.keys(EMPTY).filter((k) => (f[k] || EMPTY[k]) !== EMPTY[k])
      .map((k) => `${k}=${encodeURIComponent(f[k])}`).join('&');
  }

  /** 주소 글자 → 조건. 알아볼 수 없는 값은 비워서 받지 않는다. */
  function fromQuery(text) {
    const params = new URLSearchParams(String(text || '').replace(/^\?/, ''));
    const get = (k) => params.get(k) || '';
    const day = (k) => (parseDay(get(k)) != null ? get(k) : '');
    const card = get('card');
    const category = get('category');
    const kind = get('kind');
    return {
      from: day('from'), to: day('to'),
      card: card === NO_CARD || /^\d{4}$/.test(card) ? card : '',
      category: /^[a-z_]{1,20}$/.test(category) ? category : '',
      kind: KINDS.includes(kind) ? kind : 'all',
      q: get('q').slice(0, MAX_QUERY),
    };
  }

  // 목록에서 궁금한 순서: 확인할 것, 곧 나갈 구독, 지난 기록, 해지한 것
  const listRank = (r, next) => {
    if (r.status === 'canceled') return 3;
    if (!L.isConfirmed(r)) return 0;
    return next ? 1 : 2;
  };

  /** 기록 목록의 표시 순서. 원본 배열은 바꾸지 않는다. */
  function sortForList(records, now = Date.now()) {
    return records
      .map((record) => {
        const next = L.nextChargeDate(record, now);
        const rank = listRank(record, next);
        return { record, rank, key: rank === 1 ? next.getTime() : -(record.startedAt || record.createdAt || 0) };
      })
      .sort((a, b) => a.rank - b.rank || a.key - b.key)
      .map((x) => x.record);
  }

  const api = { sortForList, EMPTY, NO_CARD, KINDS, parseDay, rangeOf, monthBounds, presets, isActive, matches, payments, recordsIn, totals, group, toQuery, fromQuery, monthKeyOf };
  root.PaymentFilters = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);

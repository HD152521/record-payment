/* 날짜 고르기 달력의 날짜 계산. DOM 없이 두어 테스트가 함께 쓴다. 키는 date input 값과 같은 YYYY-MM-DD. */
(function (root) {
  'use strict';

  const GRID_DAYS = 42; // 6주. 달마다 높이가 같아 버튼 위치가 흔들리지 않는다.
  const pad = (n) => String(n).padStart(2, '0');
  const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  /** 실제로 있는 날짜면 그날 0시(로컬), 아니면 null */
  function parseKey(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return toKey(d) === key ? d : null;
  }

  function addMonths(date, count) {
    const first = new Date(date.getFullYear(), date.getMonth() + count, 1);
    const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    return new Date(first.getFullYear(), first.getMonth(), Math.min(date.getDate(), lastDay));
  }

  /** 일요일부터 시작하는 6주. month는 0~11 */
  function monthGrid(year, month) {
    const lead = new Date(year, month, 1).getDay();
    return Array.from({ length: GRID_DAYS }, (_, i) => {
      const d = new Date(year, month, 1 - lead + i);
      return { key: toKey(d), day: d.getDate(), inMonth: d.getMonth() === month };
    });
  }

  const api = { toKey, parseKey, addMonths, monthGrid };
  root.PaymentCalendar = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);

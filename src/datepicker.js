/* 브라우저 기본 달력 대신 화면 모양에 맞춘 달력. date input은 그대로 두어 직접 입력과 값 형식이 바뀌지 않는다. */
(() => {
  'use strict';

  const C = globalThis.PaymentCalendar;
  const { el } = globalThis.PaymentUI;
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  const GAP = 6;
  const KEY_STEPS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

  let panel = null;
  let target = null;
  let cursor = null; // 지금 보고 있는 날짜

  const isDateInput = (node) => node instanceof HTMLInputElement && node.type === 'date' && !node.disabled && !node.readOnly;

  function close() {
    if (!panel) return;
    const old = panel;
    panel = null;
    if (old.matches(':popover-open')) old.hidePopover();
    old.remove();
  }

  function pick(key) {
    const input = target;
    close();
    if (!input.isConnected) return; // 화면을 다시 그려 사라진 칸에는 쓰지 않는다
    input.focus();
    input.value = key;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function dayButton(day, selected, today) {
    const classes = ['dp-day', !day.inMonth && 'is-out', day.key === today && 'is-today'].filter(Boolean).join(' ');
    return el('button', {
      type: 'button', class: classes, 'data-key': day.key,
      tabindex: day.key === C.toKey(cursor) ? '0' : '-1',
      'aria-label': day.key, 'aria-pressed': String(day.key === selected),
      onclick: () => pick(day.key),
    }, String(day.day));
  }

  const navButton = (label, text, months) => el('button', {
    type: 'button', class: 'dp-nav', 'aria-label': label,
    onclick: () => { cursor = C.addMonths(cursor, months); render(); panel.querySelector(`[aria-label="${label}"]`).focus(); },
  }, text);

  function render() {
    const today = C.toKey(new Date());
    const days = C.monthGrid(cursor.getFullYear(), cursor.getMonth());
    panel.replaceChildren(
      el('div', { class: 'dp-head' },
        el('strong', { 'aria-live': 'polite' }, `${cursor.getFullYear()}년 ${cursor.getMonth() + 1}월`),
        navButton('이전 달', '‹', -1), navButton('다음 달', '›', 1)),
      el('div', { class: 'dp-week', 'aria-hidden': 'true' }, ...WEEKDAYS.map((w) => el('span', {}, w))),
      el('div', { class: 'dp-grid' }, ...days.map((d) => dayButton(d, target.value, today))),
      el('div', { class: 'dp-foot' }, el('button', { type: 'button', class: 'dp-today', onclick: () => pick(today) }, '오늘')));
  }

  // 입력칸 아래에 두고, 화면 밖으로 나가면 위로 올린다.
  function place() {
    const box = target.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = panel;
    const below = box.bottom + GAP;
    const top = below + height <= window.innerHeight ? below : Math.max(GAP, box.top - GAP - height);
    panel.style.top = `${top}px`;
    panel.style.left = `${Math.max(GAP, Math.min(box.left, window.innerWidth - width - GAP))}px`;
  }

  const focusCursor = () => panel.querySelector(`[data-key="${C.toKey(cursor)}"]`).focus();

  function onPanelKey(event) {
    const step = KEY_STEPS[event.key];
    if (!step || !event.target.classList.contains('dp-day')) return;
    event.preventDefault();
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + step);
    render();
    focusCursor();
  }

  function open(input) {
    close();
    target = input;
    cursor = C.parseKey(input.value) || new Date();
    panel = el('div', { class: 'datepicker', popover: 'auto', role: 'dialog', 'aria-label': '날짜 고르기', onkeydown: onPanelKey });
    // 모달 대화상자 밖에 붙이면 눌리지 않으므로 입력칸이 속한 대화상자 안에 둔다.
    const dialog = input.closest('dialog');
    (dialog || document.body).append(panel);
    if (dialog) dialog.addEventListener('close', close, { once: true });
    const mine = panel;
    mine.addEventListener('toggle', (e) => { if (e.newState === 'closed' && panel === mine) close(); });
    render();
    mine.showPopover();
    place();
  }

  // 스크롤·창 크기가 바뀌면 입력칸을 따라간다. 입력칸이 사라졌으면 닫는다.
  function follow(event) {
    if (!panel || panel.contains(event.target)) return;
    if (target.isConnected) place();
    else close();
  }
  window.addEventListener('scroll', follow, true);
  window.addEventListener('resize', () => { if (panel) place(); });
  // 키보드로 다른 곳에 가면 닫는다(popover는 포커스 이동만으로는 닫히지 않는다).
  document.addEventListener('focusin', (event) => {
    if (panel && event.target !== target && !panel.contains(event.target)) close();
  });

  document.addEventListener('click', (event) => {
    if (isDateInput(event.target)) open(event.target);
  });
  document.addEventListener('keydown', (event) => {
    if (!isDateInput(event.target)) return;
    if (event.key === 'Enter') close(); // 양식이 제출된다
    const wantsPicker = event.key === ' ' || event.key === 'F4' || (event.altKey && event.key === 'ArrowDown');
    if (!wantsPicker) return;
    event.preventDefault();
    open(event.target);
    focusCursor();
  });
})();

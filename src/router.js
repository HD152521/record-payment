/* 화면 나누기: 주소의 #이름으로 한 화면만 보여 준다. 화면마다 큰 기능 하나(이번 달 합계, 달마다 그래프, 기록 표 …). */
(() => {
  'use strict';

  const PAGES = ['home', 'trends', 'records', 'cloud', 'cards', 'settings', 'help'];
  const TITLES = { home: '홈', trends: '월별 추이', records: '결제 내역', cloud: 'API 사용료', cards: '내 카드', settings: '설정', help: '사용법' };
  // 예전 주소(#subscription 같은 필터)로 들어와도 기록 화면을 보여 준다.
  const LEGACY = { subscription: 'records', one_time: 'records', card_registered: 'records', unknown: 'records', all: 'records' };

  // 주소는 #기록?card=1111&from=2026-11-01 처럼 화면 이름 뒤에 조건을 붙일 수 있다.
  const split = () => {
    const [name, ...rest] = location.hash.slice(1).split('?');
    return { name, query: rest.join('?') };
  };
  const current = () => {
    const { name } = split();
    return PAGES.includes(name) ? name : LEGACY[name] || 'home';
  };
  const query = () => split().query;
  const withQuery = (page, text) => (text ? `${page}?${text}` : page);

  function show() {
    const page = current();
    for (const section of document.querySelectorAll('.page')) section.hidden = section.dataset.page !== page;
    for (const link of document.querySelectorAll('#tabs a, #tool-tabs a')) {
      if (link.dataset.page === page) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    document.title = `${TITLES[page]} · 결제 기록장`;
    document.dispatchEvent(new CustomEvent('page-shown', { detail: { page } }));
  }

  // 좁은 화면에서 지금 탭이 띠 밖에 있으면 띠 안으로 민다(설명 속 링크·주소로 옮겨 와도 선택 표시가 보이게).
  const tabs = document.getElementById('tabs');
  const M = globalThis.PaymentMotion;
  function revealCurrentTab() {
    const link = tabs.querySelector('a[aria-current="page"]');
    if (link) link.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: M.scrollBehavior(M.prefersReducedMotion()) });
  }
  // 띠 오른쪽에 가려진 탭이 남았으면 끝을 흐리게 해 더 있다는 걸 알린다.
  function markMore() {
    if (M.hasMoreAfter(tabs.scrollLeft, tabs.clientWidth, tabs.scrollWidth)) tabs.dataset.more = 'after';
    else delete tabs.dataset.more;
  }
  tabs.addEventListener('scroll', markMore, { passive: true });
  window.addEventListener('resize', markMore);

  // 처음 화면을 보여 줄 때 보내는 page-shown을 듣는 쪽(필터 막대)이 바로 쓸 수 있게 먼저 내보낸다.
  globalThis.PaymentRouter = {
    current,
    query,
    go: (page, text = '') => { location.hash = withQuery(page, text); },
    // 조건만 바뀔 때: 주소는 고치되 화면을 다시 열거나 뒤로 가기 기록을 쌓지 않는다.
    setQuery: (text) => history.replaceState(null, '', `#${withQuery(current(), text)}`),
  };

  window.addEventListener('hashchange', () => {
    window.scrollTo({ top: 0 });
    show();
    revealCurrentTab();
    markMore(); // 바로 옮겼거나 안 움직였으면 scroll 이벤트가 없을 수 있다
  });
  show();
  revealCurrentTab();
  markMore();

  // 좁은 화면에서 탭·알약 띠는 옆으로 넘긴다. Tab으로 가려진 칸에 오면 띠를 밀어 포커스를 보이게 한다(크롬은 저절로 안 밀어 준다).
  document.addEventListener('focusin', (e) => {
    if (e.target.closest && e.target.closest('.tabs, .filters')) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

})();

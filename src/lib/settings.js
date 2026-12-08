/* 사용자 설정: 월 예산과 결제 알림. 저장된 값은 믿지 않고 늘 범위를 다시 확인한다. */
(function (root) {
  'use strict';

  const KEY = 'settings';
  const MAX_BUDGET = 10_000_000_000;
  const MAX_DAYS_BEFORE = 7;
  const WARN_RATIO = 0.8;
  const TREND_VIEWS = Object.freeze(['all', 'card', 'category']);
  const DEFAULT_SETTINGS = Object.freeze({
    budgetKRW: null,
    remind: Object.freeze({ enabled: false, daysBefore: 1 }),
    onboarding: Object.freeze({ started: false, dismissed: false }),
    trendView: 'all',
    visitOffers: true,
    spikeAlerts: true,
  });

  function normalizeSettings(input) {
    const s = input && typeof input === 'object' ? input : {};
    const budget = Math.round(Number(s.budgetKRW));
    const remind = s.remind && typeof s.remind === 'object' ? s.remind : {};
    const days = Number(remind.daysBefore);
    const onboarding = s.onboarding && typeof s.onboarding === 'object' ? s.onboarding : {};
    return {
      budgetKRW: s.budgetKRW != null && s.budgetKRW !== '' && budget > 0 && budget <= MAX_BUDGET ? budget : null,
      remind: {
        enabled: remind.enabled === true,
        daysBefore: Number.isInteger(days) && days >= 0 && days <= MAX_DAYS_BEFORE ? days : DEFAULT_SETTINGS.remind.daysBefore,
      },
      onboarding: { started: onboarding.started === true, dismissed: onboarding.dismissed === true },
      trendView: TREND_VIEWS.includes(s.trendView) ? s.trendView : DEFAULT_SETTINGS.trendView,
      visitOffers: s.visitOffers !== false,
      spikeAlerts: s.spikeAlerts !== false,
    };
  }

  /** 이번 달 쓴 돈과 예산 → { ratio, level: ok|warn|over, left }. 예산이 없으면 null. */
  function budgetState(spentKRW, budgetKRW) {
    if (!budgetKRW) return null;
    const ratio = Math.round((spentKRW / budgetKRW) * 100) / 100;
    const level = ratio > 1 ? 'over' : ratio >= WARN_RATIO ? 'warn' : 'ok';
    return { ratio, level, left: budgetKRW - spentKRW };
  }

  async function loadSettings() {
    const stored = await chrome.storage.local.get(KEY);
    return normalizeSettings(stored[KEY]);
  }

  const saveSettings = (settings) => chrome.storage.local.set({ [KEY]: normalizeSettings(settings) });

  // ── 예산 칸: 보이는 값은 "10,000", 저장 값은 숫자 ─────────
  const MAX_BUDGET_DIGITS = String(MAX_BUDGET).length;

  /** 숫자만 남기고 앞의 0을 떼고 자릿수를 자른다. "0"은 그대로 둔다 */
  function budgetDigits(text) {
    const digits = String(text ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    return digits.slice(0, MAX_BUDGET_DIGITS);
  }

  const formatBudgetInput = (value) => budgetDigits(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  function parseBudgetInput(text) {
    const digits = budgetDigits(text);
    return digits === '' ? null : Number(digits);
  }

  /** 쉼표를 다시 넣은 뒤, 앞에 숫자가 digitCount개 있는 자리를 돌려준다 */
  function budgetCaret(formatted, digitCount) {
    let seen = 0;
    for (let i = 0; i < formatted.length; i += 1) {
      if (seen === digitCount) return i;
      if (/\d/.test(formatted[i])) seen += 1;
    }
    return formatted.length;
  }

  /** 저장 전에 예산 값을 보고 안내 문구를 정한다. ok가 false면 저장하지 않는다(저장하면 조용히 꺼지므로). */
  function budgetSaveMessage(budgetKRW) {
    if (budgetKRW == null) return { ok: true, text: '예산을 껐어요.' };
    if (budgetKRW < 1) return { ok: false, text: '예산은 1원 이상으로 정해 주세요. 끄려면 칸을 비우고 저장하세요.' };
    if (budgetKRW > MAX_BUDGET) return { ok: false, text: '예산은 100억 원까지 정할 수 있어요.' };
    return { ok: true, text: `월 예산을 ${budgetKRW.toLocaleString('ko-KR')}원으로 정했어요.` };
  }

  const api = {
    KEY, DEFAULT_SETTINGS, MAX_DAYS_BEFORE, MAX_BUDGET, TREND_VIEWS, normalizeSettings, budgetState, loadSettings, saveSettings,
    budgetDigits, formatBudgetInput, parseBudgetInput, budgetCaret, budgetSaveMessage,
  };
  root.PaymentSettings = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);

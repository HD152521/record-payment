const { test } = require('node:test');
const assert = require('node:assert/strict');
const V = require('../src/lib/visit-offer.js');

const NOW = new Date(2026, 11, 7, 12).getTime();
const DAY = 24 * 60 * 60 * 1000;
const decide = (over = {}) => V.decideVisit({ url: 'https://www.netflix.com/browse', records: [], state: {}, enabled: true, now: NOW, ...over });
const rec = (site, extra = {}) => ({ id: 'r', site, kind: 'subscription', status: 'active', ...extra });

test('asks on a listed site that has a monthly price and no record yet', () => {
  const d = decide();
  assert.equal(d.show, true);
  assert.equal(d.item.id, 'netflix');
  assert.ok(d.plans.length > 0 && d.plans.every((p) => typeof p.label === 'string' && Number.isInteger(p.index)));
});

test('stays quiet when the setting is off', () => {
  assert.deepEqual(decide({ enabled: false }), { show: false, reason: 'off' });
});

test('ignores unlisted sites, non-web pages and services without a known price', () => {
  assert.equal(decide({ url: 'https://example.com/' }).reason, 'unknown');
  assert.equal(decide({ url: 'chrome://extensions' }).reason, 'unknown');
  assert.equal(decide({ url: 'https://gabia.com/' }).reason, 'unknown');
});

test('leaves server and API services to the usage connection', () => {
  assert.equal(decide({ url: 'https://aws.amazon.com/console' }).reason, 'unknown');
  assert.equal(decide({ url: 'https://github.com/' }).reason, 'unknown');
});

test('does not ask when any record for the service already exists, whatever its state', () => {
  for (const r of [rec('netflix.com'), rec('www.netflix.com', { status: 'canceled' }), rec('netflix.com', { kind: 'card_registered', review: 'pending' })]) {
    assert.equal(decide({ records: [r] }).reason, 'exists');
  }
  assert.equal(decide({ records: [rec('spotify.com')] }).show, true);
});

test('does not ask during checkout, signup or on the account page the reader handles', () => {
  for (const url of ['https://www.netflix.com/signup', 'https://www.netflix.com/account', 'https://claude.ai/settings/billing', 'https://cursor.com/checkout?plan=pro']) {
    assert.equal(decide({ url }).show, false, url);
  }
});

test('never means never; snooze lasts 7 days; a shown prompt rests 24 hours', () => {
  assert.equal(decide({ state: { netflix: { never: true } } }).reason, 'never');
  assert.equal(decide({ state: { netflix: { snoozedAt: NOW - 6 * DAY } } }).reason, 'snoozed');
  assert.equal(decide({ state: { netflix: { snoozedAt: NOW - 8 * DAY } } }).show, true);
  assert.equal(decide({ state: { netflix: { shownAt: NOW - 3_600_000 } } }).reason, 'recent');
  assert.equal(decide({ state: { netflix: { shownAt: NOW - 25 * 3_600_000 } } }).show, true);
});

test('nextState records each action without mutating the old state', () => {
  const old = Object.freeze({});
  assert.deepEqual(V.nextState(old, 'netflix', 'shown', NOW), { netflix: { shownAt: NOW } });
  assert.deepEqual(V.nextState({ netflix: { shownAt: 1 } }, 'netflix', 'snooze', NOW), { netflix: { shownAt: 1, snoozedAt: NOW } });
  assert.deepEqual(V.nextState({}, 'netflix', 'never', NOW), { netflix: { never: true } });
  assert.deepEqual(V.nextState({}, 'netflix', 'bogus', NOW), {});
});

test('buildRecord makes a pending subscription from the chosen plan, keeping only the origin', () => {
  const d = decide();
  const r = V.buildRecord(d.item, 1, NOW, 'https://www.netflix.com/browse?token=secret#x');
  assert.equal(r.site, 'netflix.com');
  assert.equal(r.kind, 'subscription');
  assert.equal(r.review, 'pending');
  assert.equal(r.siteUrl, 'https://www.netflix.com');
  assert.equal(r.amount, d.item.plans[1].amount);
  assert.equal(r.note, d.item.plans[1].name);
  assert.equal(V.buildRecord(d.item, 99, NOW, 'https://www.netflix.com/').amount, d.item.plans[0].amount, 'bad index falls back to the first plan');
});

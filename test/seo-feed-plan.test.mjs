/**
 * lib/seoFeedPlan.js: how often, how deep and how much the rank-check timer may
 * buy, by SEO add-on rung. Pure.
 *
 *  - the keyword and engine counts are the ladder's (lib/seoOnboarding.js
 *    TIER_CONFIG), read from that file, not copied here;
 *  - the cadence is Brandon's (11 Oct 2026): monthly on Starter and
 *    Essentials, weekly on Growth and Authority, NEVER daily, and the weekly
 *    ceiling holds in code whatever a table or a keyword says;
 *  - a run a day after a pull buys nothing; a week (or a month) later it does;
 *  - a keyword with a place gets the local map, inside the rung's engine count.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIER_CONFIG } from '../lib/seoOnboarding.js';
import {
  TIER_FEED, CADENCE_DAYS, WEEKLY_CEILING_DAYS, intervalDaysFor, enginesFor, depthFor, isDue, planChecks, nextPullDay, tierFeed,
} from '../lib/seoFeedPlan.js';

const SE_ID_TO_ENGINE = { 200: 'google_desktop', 1540: 'google_mobile', 415: 'bing_desktop' };
const NOW = Date.parse('2026-10-16T04:13:00Z');
const DAY = 86_400_000;
const kw = (id, over = {}) => ({ seo_keyword_id: id, keyword: `keyword ${id}`, engines: null, place_key: '', location_id: null, cadence: 'tier', ...over });

test('the keyword and engine counts are the ladder\'s, read from lib/seoOnboarding.js TIER_CONFIG', () => {
  assert.deepEqual(Object.keys(TIER_FEED).sort(), Object.keys(TIER_CONFIG).sort());
  for (const [tier, cfg] of Object.entries(TIER_CONFIG)) {
    assert.equal(TIER_FEED[tier].keywords, cfg.keyword_limit, `${tier}: keywords`);
    assert.deepEqual([...TIER_FEED[tier].engines], cfg.engines.map((e) => SE_ID_TO_ENGINE[e.seId]), `${tier}: engines`);
  }
});

test('cadence: monthly on Starter and Essentials, weekly on Growth and Authority, never daily (MUTATION: a rung set to daily -> red)', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(TIER_FEED).map(([t, c]) => [t, c.cadence])), { starter: 'monthly', essentials: 'monthly', growth: 'weekly', authority: 'weekly' });
  assert.deepEqual({ ...CADENCE_DAYS }, { weekly: 7, monthly: 30 });
  assert.equal(WEEKLY_CEILING_DAYS, 7);
  for (const tier of Object.keys(TIER_FEED)) {
    assert.ok(intervalDaysFor(tier) >= 7, `${tier} never more often than weekly`);
    for (const c of ['tier', 'weekly', 'monthly', 'daily', 'hourly', '']) assert.ok(intervalDaysFor(tier, c) >= 7, `${tier}/${c}`);
  }
  assert.equal(intervalDaysFor('starter'), 30);
  assert.equal(intervalDaysFor('growth'), 7);
  assert.equal(intervalDaysFor('growth', 'monthly'), 30, 'a keyword may be slower than its rung');
  assert.equal(intervalDaysFor('starter', 'weekly'), 30, 'never faster than its rung');
});

test('the weekly ceiling holds in code even when a table says daily (MUTATION: remove the ceiling in intervalDaysFor -> red)', () => {
  const dailyTable = { growth: { keywords: 60, engines: ['google_desktop'], cadence: 'daily', depth: 30 } };
  assert.equal(intervalDaysFor('growth', 'tier', { table: dailyTable, cadenceDays: { daily: 1, weekly: 7, monthly: 30 } }), 7);
  assert.equal(intervalDaysFor('growth', 'daily', { table: dailyTable, cadenceDays: { daily: 1, weekly: 1, monthly: 1 } }), 7);
});

test('isDue never answers yes twice inside a week (MUTATION: remove the ceiling in isDue -> red)', () => {
  assert.equal(isDue(null, 7, NOW), true, 'never checked: due');
  assert.equal(isDue(new Date(NOW - 1 * DAY), 1, NOW), false, 'a day later, even if asked for daily');
  assert.equal(isDue(new Date(NOW - 6 * DAY), 0, NOW), false);
  assert.equal(isDue(new Date(NOW - 7 * DAY + 30 * 60_000), 7, NOW), true, 'a week later, give or take the run\'s own minutes');
  assert.equal(isDue(new Date(NOW - 29 * DAY), 30, NOW), false);
  assert.equal(isDue(new Date(NOW - 30 * DAY), 30, NOW), true);
});

test('Growth with 70 keywords: 60 kept, 3 engines each, top 30; a run the next day buys nothing; a week later all again', () => {
  const site = { seo_addon_tier: 'growth' };
  const keywords = Array.from({ length: 70 }, (_, i) => kw(70 - i));
  const first = planChecks(site, keywords, new Map(), NOW);
  assert.equal(first.keywordsKept, 60);
  assert.equal(first.keywordsLeftOut, 10);
  assert.equal(first.checks.length, 180);
  assert.ok(first.checks.every((c) => c.depth === 30));
  assert.ok(first.checks.every((c) => c.keyword.seo_keyword_id <= 60), 'the oldest keywords are kept');
  const posted = new Map(first.checks.map((c) => [`${c.keyword.seo_keyword_id}|${c.engine}`, new Date(NOW)]));
  assert.equal(planChecks(site, keywords, posted, NOW + DAY).checks.length, 0, 'the next day: nothing');
  assert.equal(planChecks(site, keywords, posted, NOW + 6 * DAY).checks.length, 0, 'six days later: nothing');
  assert.equal(planChecks(site, keywords, posted, NOW + 7 * DAY).checks.length, 180, 'a week later: due');
});

test('Starter: 10 keywords on 2 engines, top 10, monthly', () => {
  const site = { seo_addon_tier: 'starter' };
  const plan = planChecks(site, Array.from({ length: 12 }, (_, i) => kw(i + 1)), new Map(), NOW);
  assert.equal(plan.checks.length, 20);
  assert.ok(plan.checks.every((c) => c.depth === 10));
  assert.deepEqual([...new Set(plan.checks.map((c) => c.engine))].sort(), ['bing_desktop', 'google_desktop']);
  const posted = new Map(plan.checks.map((c) => [`${c.keyword.seo_keyword_id}|${c.engine}`, new Date(NOW)]));
  assert.equal(planChecks(site, Array.from({ length: 12 }, (_, i) => kw(i + 1)), posted, NOW + 7 * DAY).checks.length, 0, 'a week later on Starter: nothing');
});

test('a keyword with a place gets the local map first, never past the rung\'s engine count; unknown words and google_local without a place are dropped', () => {
  assert.deepEqual(enginesFor(kw(1, { location_id: 'L1' }), 'growth'), ['google_local', 'google_desktop', 'google_mobile']);
  assert.deepEqual(enginesFor(kw(1, { place_key: 'Ames, Iowa, United States' }), 'starter'), ['google_local', 'google_desktop']);
  assert.deepEqual(enginesFor(kw(1), 'growth'), ['google_desktop', 'google_mobile', 'bing_desktop']);
  assert.deepEqual(enginesFor(kw(1, { engines: 'bing_desktop,yahoo,google_local,google_mobile,google_desktop' }), 'growth'), ['bing_desktop', 'google_mobile', 'google_desktop']);
  assert.deepEqual(enginesFor(kw(1, { engines: 'google_desktop,bing_desktop,google_mobile' }), 'starter'), ['google_desktop', 'bing_desktop']);
  assert.deepEqual(enginesFor(kw(1), 'platinum'), [], 'a rung this code does not know buys nothing');
  assert.equal(planChecks({ seo_addon_tier: 'platinum' }, [kw(1)], new Map(), NOW).checks.length, 0);
  for (const tier of Object.keys(TIER_FEED)) {
    for (const k of [kw(1), kw(2, { location_id: 'L' }), kw(3, { engines: 'google_local,google_desktop,google_mobile,bing_desktop,bing_mobile', place_key: 'X' })]) {
      assert.ok(enginesFor(k, tier).length <= TIER_FEED[tier].engines.length, `${tier}: never past the rung's engine count`);
    }
  }
  assert.equal(depthFor('authority'), 30);
  assert.equal(depthFor('essentials'), 10);
  assert.equal(tierFeed(' Growth ').keywords, 60);
});

test('the next pull day follows the daily 04:37 UTC run', () => {
  assert.equal(nextPullDay('growth', null, Date.parse('2026-10-16T03:00:00Z')), '2026-10-16');
  assert.equal(nextPullDay('growth', null, Date.parse('2026-10-16T05:00:00Z')), '2026-10-17');
  assert.equal(nextPullDay('growth', null, Date.parse('2026-10-16T04:20:00Z')), '2026-10-16', 'the run is at 04:37, after the AI timer at :13');
  assert.equal(nextPullDay('growth', new Date('2026-10-16T04:13:30Z'), Date.parse('2026-10-16T05:00:00Z')), '2026-10-23');
  assert.equal(nextPullDay('starter', new Date('2026-10-16T04:13:30Z'), Date.parse('2026-10-16T05:00:00Z')), '2026-11-15');
});

// test/seo-keyword-data.test.mjs - keyword data (lib/seoKeywordData) against a
// fake database that keeps the cache in memory and a fake data feed answering
// DataForSEO's Google Ads search volume shape. Pinned:
//   - our difficulty: one published formula, null without a competition figure
//   - the cache: a second ask inside 30 days makes NO call; after 30 days it buys again
//   - the switch: nothing bought for a site switched off; without the account no call
//   - the cost row is written before the answer is used (and a failed write stores nothing)
//   - the month's cap; one task for up to 1,000 keywords at $0.06
//   - research: the typed phrase and Bing's related phrases in one lookup, the page's shape
//   - the runner: fills readings from the cache for free; buys only for switched-on sites
//   - the Content Agent's provider reads our keyword data first
//
// MUTATIONS: node scripts/dev/seo-links-keyword-mutation-check.mjs (every line must say RED).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { keywordDifficulty, DIFFICULTY_WORDS, DIFFICULTY_LABEL } from '../lib/seoKeywordData/difficulty.js';
import { parseKeywordRow, buyKeywordData, acceptableKeyword, placeFields, KEYWORD_DATA_ENDPOINT } from '../lib/seoKeywordData/keywordFeed.js';
import { getKeywordData, normKeyword, isFresh, CACHE_DAYS, SWITCH_OFF_MESSAGE, HELD_MESSAGE } from '../lib/seoKeywordData/cache.js';
import { researchFromOurData, groupResearch } from '../lib/seoKeywordData/research.js';
import { runKeywordDataTick, KEYWORD_DATA_FEATURE_KEY, KEYWORD_DATA_NOT_CONFIGURED_MESSAGE } from '../lib/seoKeywordData/runner.js';
import { resolveProvider, research as providerResearch, PROVIDERS, CAPABILITIES, UPSELL_LINE } from '../lib/contentAgent/keywordProviders.js';
import { planSaying, entry } from './helpers/feature-fakes.mjs';
import { fakeDb, fakeFeed, site, FEED_ENV, SITE, TENANT } from './helpers/seo-links-fakes.mjs';

const kwResult = (keyword, volume, cpc, ci, level = 'MEDIUM') => ({
  keyword, location_code: 2840, language_code: 'en', search_partners: false, competition: level, competition_index: ci,
  search_volume: volume, low_top_of_page_bid: 1, high_top_of_page_bid: 5, cpc,
  monthly_searches: [{ year: 2026, month: 9, search_volume: volume }, { year: 2026, month: 8, search_volume: volume - 10 }],
});

/** The feed answers every keyword it is asked with numbers from its length. */
const volumeFeed = (extra = {}) => fakeFeed((path, body) => ({
  result: body[0].keywords.map((k) => kwResult(k, 100 * k.length, 2.5, 40)), ...extra,
}));

// ---- difficulty ----------------------------------------------------------
test('our difficulty: one published formula, labelled ours, null without a competition figure', () => {
  assert.equal(DIFFICULTY_LABEL, 'Difficulty (ours)');
  assert.match(DIFFICULTY_WORDS, /our own figure, 0 to 100/);
  assert.doesNotMatch(DIFFICULTY_WORDS, /DataForSEO|SE Ranking|Google Ads/i);
  assert.equal(keywordDifficulty({ competitionIndex: null, cpc: 50, searchVolume: 100000 }), null);
  assert.equal(keywordDifficulty({ competitionIndex: 0, cpc: 0, searchVolume: 0 }), 0);
  assert.equal(keywordDifficulty({ competitionIndex: 100, cpc: 15, searchVolume: 100000 }), 100);
  // 0.6 x 50 + 0.25 x (100 x 3 / 15 = 20) + 0.15 x (100 x log10(1001)/log10(100001) = 60.0) = 30 + 5 + 9 = 44
  assert.equal(keywordDifficulty({ competitionIndex: 50, cpc: 3, searchVolume: 1000 }), 44);
  assert.equal(keywordDifficulty({ competitionIndex: 100, cpc: 999, searchVolume: 1e9 }), 100, 'never above 100');
});

test('a feed row becomes ours: competition 0-1 from the index, monthly searches oldest first, our difficulty', () => {
  const r = parseKeywordRow(kwResult('Emergency Plumber', 880, 12.345, 70, 'HIGH'));
  assert.equal(r.searchVolume, 880);
  assert.equal(r.cpc, 12.35);
  assert.equal(r.competition, 0.7);
  assert.equal(r.competitionLevel, 'HIGH');
  assert.deepEqual(r.monthly.map((m) => m.ym), ['2026-08', '2026-09']);
  assert.equal(r.difficulty, keywordDifficulty({ competitionIndex: 70, cpc: 12.345, searchVolume: 880 }));
  assert.equal(acceptableKeyword('a '.repeat(11)), false);
  assert.equal(acceptableKeyword('plumber (cheap)'), false);
  assert.deepEqual(placeFields(''), { location_code: 2840 });
  assert.deepEqual(placeFields('Des Moines, Iowa, United States'), { location_name: 'Des Moines,Iowa,United States' });
});

test('one task carries up to 1,000 keywords at $0.06, its cost row written before the answer is used', async () => {
  const order = [];
  const feed = fakeFeed((path, body) => { order.push(`asked:${body[0].keywords.length}`); return { result: [kwResult('roof repair', 500, 4, 60)] }; });
  const r = await buyKeywordData({ keywords: ['roof repair', 'Roof Repair', 'bad (word)'], tenantId: TENANT, siteId: SITE },
    { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async (row) => { order.push(`cost:${row.purpose}:${row.usd}`); return 5; } });
  assert.equal(feed.calls[0].path, KEYWORD_DATA_ENDPOINT);
  assert.deepEqual(feed.calls[0].body[0].keywords, ['roof repair', 'Roof Repair']);
  assert.deepEqual(order, ['asked:2', 'cost:keyword_data:0.06']);
  assert.equal(r.costId, 5);
  const bad = await buyKeywordData({ keywords: ['x'] }, { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => { throw new Error('no db'); } });
  assert.equal(bad.code, 'cost_not_recorded');
});

// ---- the cache -----------------------------------------------------------
test('the cache: a second ask inside 30 days makes no call; after 30 days it buys again', async () => {
  let storedAt = new Date('2026-10-01T00:00:00Z');
  const pool = fakeDb({ sites: [site()], storedAt: () => storedAt });
  const feed = volumeFeed();
  const base = { keywords: ['Emergency  Plumber', 'drain cleaning'], site: site(), mayBuy: true };
  const first = await getKeywordData(pool, { ...base, deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1, now: () => new Date('2026-10-01T01:00:00Z') } });
  assert.equal(feed.calls.length, 1);
  assert.equal(first.bought, 2);
  assert.equal(first.rows.length, 2);
  assert.equal(first.rows.find((r) => r.keyword === 'Emergency  Plumber' || r.keyword === 'Emergency Plumber').source, 'ours');
  const again = await getKeywordData(pool, { ...base, keywords: ['emergency plumber', 'DRAIN CLEANING'], deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1, now: () => new Date('2026-10-30T23:00:00Z') } });
  assert.equal(feed.calls.length, 1, 'answered from the cache: no call');
  assert.equal(again.fromCache, 2);
  storedAt = new Date('2026-11-01T00:00:00Z');
  const later = await getKeywordData(pool, { ...base, deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1, now: () => new Date('2026-11-01T01:00:00Z') } });
  assert.equal(feed.calls.length, 2, '31 days later it is bought again');
  assert.equal(later.bought, 2);
  assert.equal(CACHE_DAYS, 30);
  assert.equal(isFresh(new Date('2026-10-01T00:00:00Z'), new Date('2026-10-30T23:59:00Z')), true);
  assert.equal(isFresh(new Date('2026-10-01T00:00:00Z'), new Date('2026-10-31T00:00:01Z')), false);
  assert.equal(normKeyword('  Emergency   PLUMBER '), 'emergency plumber');
});

test('the cache: a keyword the feed has no data for is cached too, so it is not bought again', async () => {
  const pool = fakeDb({ sites: [site()] });
  const feed = fakeFeed(() => ({ result: [] }));
  const d = { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1 };
  await getKeywordData(pool, { keywords: ['zzqx plumbing'], site: site(), mayBuy: true, deps: d });
  await getKeywordData(pool, { keywords: ['zzqx plumbing'], site: site(), mayBuy: true, deps: d });
  assert.equal(feed.calls.length, 1);
});

test('the switch: nothing is bought for a site switched off; without the account no call; said in words', async () => {
  const feed = volumeFeed();
  const off = await getKeywordData(fakeDb(), { keywords: ['roof repair'], site: site({ seo_feed_on: 0 }), mayBuy: true, deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1 } });
  assert.equal(feed.calls.length, 0);
  assert.deepEqual(off.notBought, { code: 'switch_off', message: SWITCH_OFF_MESSAGE });
  const noAccount = await getKeywordData(fakeDb(), { keywords: ['roof repair'], site: site(), mayBuy: true, deps: { env: {}, fetchImpl: feed.fetchImpl, recordCost: async () => 1 } });
  assert.equal(feed.calls.length, 0);
  assert.equal(noAccount.notBought.code, 'feed_not_configured');
  const readOnly = await getKeywordData(fakeDb(), { keywords: ['roof repair'], site: site(), mayBuy: false, deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1 } });
  assert.equal(feed.calls.length, 0, 'a read that may not buy never calls');
  assert.equal(readOnly.rows.length, 0);
});

test('the cap: a lookup that would pass the month\'s cap is not made', async () => {
  const feed = volumeFeed();
  const r = await getKeywordData(fakeDb({ monthUsd: 0.05 }), { keywords: ['roof repair'], site: site({ seo_feed_month_cap_usd: 0.1 }), mayBuy: true, deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1 } });
  assert.equal(feed.calls.length, 0);
  assert.equal(r.notBought.code, 'cap');
  assert.match(r.notBought.message, /cap of \$0\.10/);
});

test('a failed cost write stores nothing in the cache', async () => {
  const pool = fakeDb();
  const feed = volumeFeed();
  const r = await getKeywordData(pool, { keywords: ['roof repair'], site: site(), mayBuy: true, deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => { throw new Error('db down'); } } });
  assert.equal(r.notBought.code, 'cost_not_recorded');
  assert.equal(pool.db.keywordData.size, 0);
  assert.equal(r.rows.length, 0);
});

test('a lookup that may have been charged (no answer) holds the website for 24 hours: the hourly timer does not buy it again', async () => {
  const pool = fakeDb();
  const down = fakeFeed(() => ({ throw: true }));
  const first = await getKeywordData(pool, { keywords: ['roof repair'], site: site(), mayBuy: true, deps: { env: FEED_ENV, fetchImpl: down.fetchImpl, recordCost: async () => 1 } });
  assert.equal(first.notBought.code, 'feed_unreachable');
  assert.equal(down.calls.length, 1);
  assert.equal(pool.db.holds.length, 1, 'one History line holds the website');
  assert.match(pool.db.holds[0].detail, /^Keyword data:/);
  const feed = volumeFeed();
  const again = await getKeywordData(pool, { keywords: ['roof repair'], site: site(), mayBuy: true, deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1 } });
  assert.equal(feed.calls.length, 0, 'not bought again inside the hold');
  assert.deepEqual(again.notBought, { code: 'held', message: HELD_MESSAGE });
  // A clean refusal is not charged: no hold.
  const p2 = fakeDb();
  await getKeywordData(p2, { keywords: ['roof repair'], site: site(), mayBuy: true, deps: { env: FEED_ENV, fetchImpl: fakeFeed(() => ({ result: [], statusCode: 40501 })).fetchImpl, recordCost: async () => 1 } });
  assert.equal(p2.db.holds.length, 0);
  // Without the History table the hold cannot be kept: nothing is bought.
  const p3 = fakeDb({ installed: { switch: 1, cache: 1, keywords: 1, history: 0 } });
  const r3 = await getKeywordData(p3, { keywords: ['roof repair'], site: site(), mayBuy: true, deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1 } });
  assert.equal(feed.calls.length, 0);
  assert.equal(r3.notBought.code, 'not_installed');
});

test('the cap: the monthly bill is read again before every task (the other runners share the cap)', async () => {
  const pool = fakeDb({ monthUsd: 0 });
  const feed = volumeFeed();
  const many = Array.from({ length: 1001 }, (_, i) => `roof repair ${i}`);
  const r = await getKeywordData(pool, { keywords: many, site: site({ seo_feed_month_cap_usd: 0.5 }), mayBuy: true, deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => { pool.db.monthUsd = 0.99; return 1; } } });
  assert.equal(feed.calls.length, 1, 'the second task would pass the cap once the bill is read again');
  assert.equal(r.notBought.code, 'cap');
});

// ---- research ------------------------------------------------------------
test('research: the phrase and Bing\'s related phrases in ONE lookup, in the shape the page reads, difficulty labelled ours', async () => {
  const feed = volumeFeed();
  const r = await researchFromOurData(fakeDb(), {
    site: site(), phrase: 'water heater repair',
    relatedPhrases: ['water heater repair cost', 'how to fix a water heater', 'tankless water heater', 'water heater repair near me today'],
    deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1 },
  });
  assert.equal(feed.calls.length, 1, 'one task for every phrase');
  assert.equal(feed.calls[0].body[0].keywords.length, 5);
  assert.equal(r.data.seed, 'water heater repair');
  assert.equal(r.data.overview.volume, 1900);
  assert.equal(r.data.dataSource, 'ours');
  assert.equal(r.data.difficultyLabel, 'Difficulty (ours)');
  assert.deepEqual(r.data.suggestions.map((x) => x.keyword).sort(), ['water heater repair cost', 'water heater repair near me today']);
  assert.deepEqual(r.data.questions.map((x) => x.keyword), ['how to fix a water heater']);
  assert.ok(r.data.longtail.every((x) => x.keyword.split(' ').length >= 4));
  const none = await researchFromOurData(fakeDb(), { site: site({ seo_feed_on: 0 }), phrase: 'x y', deps: { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1 } });
  assert.equal(none.data, null, 'nothing of ours: the route answers from the earlier source');
  assert.equal(none.notBought.code, 'switch_off');
  assert.deepEqual(groupResearch('a b', [{ keyword: 'A  B' }]), { suggestions: [], related: [], longtail: [], questions: [] });
});

// ---- the runner ----------------------------------------------------------
const ALLOWED = planSaying({ [KEYWORD_DATA_FEATURE_KEY]: entry(true, { addon: 'seo' }) });

test('runner: without the account it only fills readings from the cache (free) and says why', async () => {
  const pool = fakeDb({ keywords: [{ keyword: 'roof repair', place_key: '' }] });
  const feed = volumeFeed();
  const s = await runKeywordDataTick(pool, { env: {}, fetchImpl: feed.fetchImpl, getEntitlements: ALLOWED, log: () => {} });
  assert.equal(feed.calls.length, 0);
  assert.ok(s.notes.includes(KEYWORD_DATA_NOT_CONFIGURED_MESSAGE));
  assert.ok(pool.db.statements.some((q) => /seoKeywordData:fill_positions/.test(q)), 'the free fill ran');
});

test('runner: a switched-on site\'s tracked keywords are bought once, grouped by place, then answered from the cache', async () => {
  const pool = fakeDb({ keywords: [{ keyword: 'roof repair', place_key: '' }, { keyword: 'roofer', place_key: '' }, { keyword: 'roofer', place_key: 'Ames, Iowa, United States' }] });
  const feed = volumeFeed();
  const d = { env: FEED_ENV, fetchImpl: feed.fetchImpl, getEntitlements: ALLOWED, log: () => {}, recordCost: async () => 1 };
  const s = await runKeywordDataTick(pool, d);
  assert.equal(feed.calls.length, 2, 'one task per place');
  assert.equal(s.keywordsBought, 3);
  assert.deepEqual(feed.calls.map((c) => c.body[0].location_name || c.body[0].location_code).sort(), [2840, 'Ames,Iowa,United States'].sort());
  const s2 = await runKeywordDataTick(pool, d);
  assert.equal(feed.calls.length, 2, 'inside 30 days: no call');
  assert.equal(s2.fromCache, 3);
  const off = await runKeywordDataTick(fakeDb({ sites: [site({ seo_feed_on: 0 })], keywords: [{ keyword: 'roof repair', place_key: '' }] }), { ...d, fetchImpl: volumeFeed().fetchImpl });
  assert.equal(off.sites, 0, 'a site switched off is not read');
});

test('runner: a refused plan buys nothing', async () => {
  const feed = volumeFeed();
  const s = await runKeywordDataTick(fakeDb({ keywords: [{ keyword: 'roof', place_key: '' }] }), { env: FEED_ENV, fetchImpl: feed.fetchImpl, getEntitlements: planSaying({ [KEYWORD_DATA_FEATURE_KEY]: entry(false) }), log: () => {} });
  assert.equal(s.refused, 1);
  assert.equal(feed.calls.length, 0);
});

// ---- the Content Agent ---------------------------------------------------
test('the Content Agent reads our keyword data first when a website\'s checks are on and the account is set up', async () => {
  const pool = fakeDb();
  const orig = pool.request.bind(pool);
  pool.request = () => {
    const r = orig();
    const q = r.query;
    r.query = async (text) => (/seo_feed_on = 1/.test(text) && /sp_executesql/.test(text) ? { recordset: [site({ bing_connected: 0 })] } : q(text));
    return r;
  };
  const was = { ...process.env };
  Object.assign(process.env, FEED_ENV);
  const realFetch = globalThis.fetch;
  const feed = volumeFeed();
  globalThis.fetch = feed.fetchImpl;
  try {
    const p = await resolveProvider(pool, TENANT, { probe: async () => { throw new Error('the earlier tool must not be probed'); } });
    assert.equal(p.provider, PROVIDERS.OURS);
    const out = await providerResearch(pool, TENANT, { seeds: ['water heater repair', 'Ames'], probe: async () => ({ verdict: 'not_configured' }) });
    assert.equal(out.provider, 'ours');
    assert.equal(out.capabilities.label, 'our keyword data');
    assert.ok(out.rows.length >= 1 && out.rows.every((r) => r.source === 'ours' && r.volume != null));
    assert.deepEqual(CAPABILITIES.ours, { volume: true, kd: true, intent: false, label: 'our keyword data' });
    assert.doesNotMatch(UPSELL_LINE, /SE Ranking/);
  } finally {
    globalThis.fetch = realFetch;
    for (const k of Object.keys(FEED_ENV)) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; }
  }
});

test('the Content Agent without the account goes on as before (no keyword data bought)', async () => {
  const pool = fakeDb();
  const p = await resolveProvider(pool, TENANT, { env: {}, probe: async () => ({ verdict: 'not_configured' }) });
  assert.notEqual(p.provider, PROVIDERS.OURS);
});

// ---- Opportunities -------------------------------------------------------
test('Opportunities: each listed search carries our keyword data from the cache only (never bought), a dash otherwise', async () => {
  const { withKeywordData } = await import('../lib/seoOwn/opportunities.js');
  const pool = fakeDb();
  pool.db.keywordData.set('roof repair||en', { keyword_norm: 'roof repair', keyword: 'roof repair', search_volume: 880, cpc: 9, competition: 0.6, difficulty: 52, fetched_at: new Date() });
  const lists = { strikingDistance: [{ query: 'Roof Repair', position: 12 }], nearTop3: [{ query: 'gutter guards', position: 6 }], lowClickRate: [] };
  const out = await withKeywordData(pool, lists);
  assert.deepEqual([out.strikingDistance[0].monthlySearches, out.strikingDistance[0].difficulty], [880, 52]);
  assert.deepEqual([out.nearTop3[0].monthlySearches, out.nearTop3[0].difficulty], [null, null]);
  assert.ok(!pool.db.statements.some((q) => /INSERT INTO arion\.seo_feed_cost|seoKeywordData:store/.test(q)), 'nothing bought');
  const broken = { request() { return { input() { return this; }, async query() { throw new Error('no table'); } }; } };
  const still = await withKeywordData(broken, lists);
  assert.equal(still.strikingDistance[0].query, 'Roof Repair', 'without the cache the lists stand');
  assert.equal(still.strikingDistance[0].monthlySearches, null);
});

test('the Content Agent source words name no vendor and never say tenant (they reach the rationale)', async () => {
  const healthy = await resolveProvider(fakeDb(), TENANT, { env: {}, probe: async () => ({ verdict: 'healthy' }) });
  const none = await resolveProvider(fakeDb(), TENANT, { env: {}, probe: async () => ({ verdict: 'not_configured' }) });
  const pinned = await resolveProvider(fakeDb(), TENANT, { configured: 'rankmath' });
  for (const p of [healthy, none, pinned]) assert.doesNotMatch(p.detail, /SE Ranking|RankMath|tenant/i, p.detail);
  assert.equal(none.provider, PROVIDERS.NONE);
});

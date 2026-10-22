// test/seo-extras.test.mjs - the SEO pages in the new shape (SCOPE_ARION_REDESIGN
// step 3; the replacement read-through's extras), against fake databases, an
// in-memory store and a fake data feed (DataForSEO's Maps and Content Analysis
// shapes, as the sandbox answered on 22 Oct 2026). Pinned:
//   - the Map grid: Growth monthly 5x5, Authority weekly 7x7, never under 7
//     days, nothing for Starter/Essentials; nothing bought without the account,
//     with the switch off, for a refused plan, or past the month's cap (the
//     whole grid's price is checked before it starts); the cost row is written
//     before a task id is kept; a pull that may have been charged keeps its claim
//   - the mention finder: Growth monthly / Authority weekly / gap Authority
//     monthly; no search for a neutral name, without the account, past the cap;
//     the free AI scope still runs; the five lists from one page read
//   - the content gap counts only what the business sells
//   - leads by search share by Search Console clicks; old pages need real loss
//   - Fix it is our own rule's value only; Approve checks lengths; a failed
//     read-back is recorded as failed; Undo puts the old value back
//   - What to do next: our rules choose and rank; model words with a new number
//     are thrown away
//   - Bing crawl issues in plain words; the new /seo paths keep their catalog keys
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';

import { GRID_TIERS, gridIntervalDays, isGridDue, gridPoints, pointUsd, gridUsd, gridKeywordsFor, radiusMilesFor, GRID_FLOOR_DAYS } from '../lib/seoGrid/plan.js';
import { parseGridResult } from '../lib/seoGrid/parse.js';
import { runSeoGridTick } from '../lib/seoGrid/runner.js';
import { businessesOnGrid, withChanges, gridSummary } from '../lib/seoGrid/read.js';
import { intervalDays as mentionDays, webSearchUsd, maxSearchUsd, isDue as mentionDue } from '../lib/seoMentions/plan.js';
import { parseWebSearch } from '../lib/seoMentions/webSearch.js';
import { analyzePage, phonesIn, urlKey } from '../lib/seoMentions/pageRead.js';
import { classifyPage } from '../lib/seoMentions/classify.js';
import { runSeoMentionTick } from '../lib/seoMentions/runner.js';
import { plainAsk } from '../lib/seoMentions/read.js';
import { findGaps, stemsOf, covers, locsOf } from '../lib/seoExtras/contentGap.js';
import { estimateByQuery, pathOf } from '../lib/seoExtras/searchLeads.js';
import { fallenPages, verdict } from '../lib/seoExtras/oldPages.js';
import { trimDescription, dropTitleEnding, validFor, classFor, applyFix, undoFix, previewFix } from '../lib/seoExtras/auditFix.js';
import { candidates, wordsAreSafe, stepsFor, readNextSteps } from '../lib/seoExtras/nextSteps.js';
import { shapeCrawlIssues } from '../lib/seoExtras/bingCrawlIssues.js';
import { seoFeatureFor } from '../middleware/requireSeoAddon.js';
import { FEED_PURPOSES, FEED_PRICES_USD } from '../lib/serpFeed.js';
import { createSeoExtrasRouter, rungAtLeast } from '../routes/arion/seoExtras.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const SITE = '22222222-2222-4222-8222-222222222222';
const ENV_ON = { DATAFORSEO_LOGIN: 'l', DATAFORSEO_PASSWORD: 'p', DATAFORSEO_BASE: 'https://sandbox.dataforseo.com' };
const NOW = new Date('2026-10-22T12:00:00Z');

// ---- the adapter ----------------------------------------------------------
test('adapter: the mention finder has its own purpose and price (and the CHECK in 093 allows it)', () => {
  assert.ok(FEED_PURPOSES.includes('mentions'));
  assert.equal(FEED_PRICES_USD.web_search_request, 0.024);
  const mig = readFileSync(fileURLToPath(new URL('../db/migrations/093_seo_extras.sql', import.meta.url)), 'utf8');
  assert.match(mig, /N'keyword_data', N'mentions'/);
  for (const w of ['rank', 'local_rank', 'ai', 'backlinks', 'keyword_data', 'rank_check', 'ai_check', 'listing_finder', 'audit']) assert.match(mig, new RegExp(`N'${w}'`), `093 keeps ${w}`);
});

// ---- the map grid: plan ---------------------------------------------------
test('grid plan: Growth monthly 5x5 x5 keywords, Authority weekly 7x7 x10, nothing below Growth, never under 7 days', () => {
  assert.equal(gridIntervalDays('growth'), 30);
  assert.equal(gridIntervalDays('authority'), 7);
  assert.equal(gridIntervalDays('starter'), null);
  assert.equal(gridIntervalDays('essentials'), null);
  assert.equal(gridIntervalDays('authority', { authority: { keywords: 10, size: 7, days: 1 } }), GRID_FLOOR_DAYS, 'the floor holds whatever the table says');
  assert.equal(GRID_TIERS.growth.size * GRID_TIERS.growth.size, 25);
  assert.equal(GRID_TIERS.authority.size * GRID_TIERS.authority.size, 49);
  assert.equal(isGridDue('2026-10-20', 7, '2026-10-22'), false);
  assert.equal(isGridDue('2026-10-15', 7, '2026-10-22'), true);
  assert.equal(isGridDue(null, 30, '2026-10-22'), true);
  assert.equal(isGridDue('2026-10-21', 1, '2026-10-22'), false, 'a 1-day interval still waits a week');
  assert.equal(pointUsd(), 0.0006);
  assert.equal(gridUsd('authority'), 0.0294);
  assert.equal(gridUsd('essentials'), 0);
  assert.equal(gridKeywordsFor(Array.from({ length: 12 }, (_, i) => ({ seo_keyword_id: 12 - i, status: 'active' })), 'growth').length, 5);
});

test('grid plan: points are a square centred on the business, north-west first', () => {
  const g = gridPoints({ lat: 41.5868, lng: -93.625 }, 5, 5);
  assert.equal(g.points.length, 25);
  assert.deepEqual([g.points[12].lat, g.points[12].lng], [41.5868, -93.625], 'the middle point is the business');
  assert.ok(g.points[0].lat > g.points[24].lat && g.points[0].lng < g.points[24].lng);
  assert.ok(Math.abs(g.spacingKm - 4.02) < 0.01, '5 miles each way over 4 gaps');
  assert.throws(() => gridPoints({ lat: null, lng: 1 }, 5), /coordinates/);
  assert.throws(() => gridPoints({ lat: 1, lng: 1 }, 6), /odd/);
  assert.equal(radiusMilesFor('{"radius_miles": 100}'), 25);
  assert.equal(radiusMilesFor(null), 5);
});

test('grid parse: our place by place id or website; every listing keeps its rating, reviews, photos and claimed state', () => {
  const result = { items: [
    { type: 'maps_search', rank_group: 1, title: 'Rival Plumbing', domain: 'www.rival.com', place_id: 'R1', rating: { value: 4.8, votes_count: 210 }, total_photos: 40, is_claimed: true, category: 'Plumber' },
    { type: 'maps_search', rank_group: 2, title: 'Us', domain: 'exampleplumbing.com', place_id: 'US', rating: { value: 4.5, votes_count: 30 }, is_claimed: true },
    { type: 'maps_paid_item', rank_group: 1, title: 'An ad' },
  ] };
  const r = parseGridResult(result, { domain: 'exampleplumbing.com', placeId: 'US', competitors: ['rival.com'] });
  assert.equal(r.position, 2);
  assert.equal(r.listings.length, 2);
  assert.deepEqual(r.listings[0], { rank: 1, name: 'Rival Plumbing', domain: 'rival.com', placeId: 'R1', rating: 4.8, reviews: 210, photos: 40, claimed: true, category: 'Plumber', hours: null, isOwn: false, isTracked: true });
  assert.equal(parseGridResult(null, { domain: 'x.com' }).position, null);
});

test('grid read: the businesses on a grid, their pace and what changed since the grid before', () => {
  const now = businessesOnGrid([
    { listings: [{ rank: 1, name: 'Rival', domain: 'rival.com', placeId: 'R1', rating: 4.8, reviews: 230, photos: 60, claimed: true, category: 'Plumber', hours: 'mon 8:00-17:00' }, { rank: 2, name: 'Us', placeId: 'US', isOwn: true, reviews: 30 }] },
    { listings: [{ rank: 3, name: 'Rival', domain: 'rival.com', placeId: 'R1', rating: 4.8, reviews: 230, photos: 60 }] },
  ]);
  assert.equal(now[0].name, 'Rival');
  assert.equal(now[0].pointsTop3, 2);
  assert.equal(now[0].avgRank, 2);
  const before = [{ key: 'p:R1', reviews: 200, photos: 20, claimed: false, category: 'Plumber', hours: 'mon 9:00-17:00', day: '2026-09-22' }];
  const ch = withChanges(now, before, 30).find((b) => b.key === 'p:R1').change;
  assert.equal(ch.reviewsAdded, 30);
  assert.equal(ch.reviewsPer30Days, 30);
  assert.deepEqual(ch.words, ['claimed its listing', 'changed its hours', 'added 40 photos']);
  const s = gridSummary([{ state: 'done', position: 2 }, { state: 'done', position: null }, { state: 'posted', position: null }]);
  assert.deepEqual(s, { points: 3, read: 2, waiting: 1, failed: 0, foundAt: 1, top3At: 1, averagePlace: 11.5 });
});

// ---- the map grid: runner -------------------------------------------------
function gridStore(over = {}) {
  const s = {
    events: [], claims: [], history: [], posted: [], done: [], failed: [], dropped: [],
    inst: { switch: true, grid: true, history: true },
    siteRows: [{ site_id: SITE, tenant_id: TENANT, domain: 'exampleplumbing.com', seo_addon_tier: 'growth', seo_feed_on: 1, seo_feed_month_cap_usd: null, service_area_json: null }],
    ctr: { lat: 41.5868, lng: -93.625, placeId: 'US' },
    kws: [{ seo_keyword_id: 1, keyword: 'plumber', status: 'active', language_code: 'en' }],
    dayMap: new Map(),
    postedList: [],
    ...over,
  };
  let next = 100;
  return Object.assign(s, {
    async installed() { return s.inst; },
    async gridSites() { return s.siteRows; },
    async centerFor() { return s.ctr; },
    async activeKeywords() { return s.kws; },
    async competitorDomains() { return ['rival.com']; },
    async gridDays() { return s.dayMap; },
    async claimPoint(_p, a) { s.events.push(`claim:${a.point.index}`); s.claims.push(a); return next++; },
    async markPosted(_p, id, a) { s.events.push(`posted:${id}`); s.posted.push({ id, ...a }); },
    async dropClaim(_p, id) { s.events.push(`drop:${id}`); s.dropped.push(id); },
    async markFailed(_p, id, m, state = 'failed') { s.events.push(`${state}:${id}`); s.failed.push({ id, m, state }); },
    async markDone(_p, id, r) { s.done.push({ id, ...r }); },
    async postedPoints() { return s.postedList; },
    async writeHistory(_p, _h, h) { s.history.push(h); },
  });
}
function costDb(monthUsd = 0) {
  const pool = { db: { monthUsd }, request() { const q = { input() { return q; }, async query(t) {
    if (/FROM arion\.seo_feed_cost/.test(t)) return { recordset: [{ usd: pool.db.monthUsd }] };
    return { recordset: [] };
  } }; return q; } };
  return pool;
}
function mapsFeed(over = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    if (/task_post/.test(url)) return { ok: true, json: async () => ({ status_code: 20000, tasks: [{ id: `0000000${calls.length}-aaaa-bbbb`, status_code: over.postCode || 20100, cost: 0.0006 }] }) };
    if (/task_get/.test(url)) return { ok: true, json: async () => ({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ items: [{ type: 'maps_search', rank_group: 1, title: 'Rival', domain: 'rival.com', rating: { value: 4.9, votes_count: 99 } }, { type: 'maps_search', rank_group: 4, title: 'Us', domain: 'exampleplumbing.com' }] }] }] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { calls, fetchImpl };
}
const allow = async () => ({ features: { arion_seo_rankings: { allowed: true, addon: 'seo', addon_min_tier: null }, arion_seo_links_mentions: { allowed: true, addon: 'seo', addon_min_tier: 'growth' }, arion_seo_mention_finder: { allowed: true, addon: 'seo', addon_min_tier: 'authority' } } });
const gridDeps = (feed, store, over = {}) => ({ env: ENV_ON, now: () => NOW, fetchImpl: feed.fetchImpl, store, getEntitlements: allow, log: () => {}, recordCost: async () => 7, ...over });

test('grid runner: a switched-on Growth site buys its 25 points, each claimed first, the cost row before the task id is kept', async () => {
  const feed = mapsFeed();
  const store = gridStore();
  const order = [];
  const s = await runSeoGridTick(costDb(), gridDeps(feed, store, { recordCost: async () => { order.push('cost'); return 7; } }));
  assert.equal(s.pointsBought, 25);
  assert.equal(feed.calls.filter((c) => /task_post/.test(c.url)).length, 25);
  assert.equal(order.length, 25);
  assert.equal(store.posted.every((p) => p.costId === 7), true, 'every kept task carries its cost row');
  assert.ok(store.events.indexOf('claim:0') < store.events.indexOf('posted:100'));
  assert.ok(feed.calls[0].body[0].location_coordinate.endsWith(',15z'), 'each pull is bought at the point\'s coordinates');
  assert.equal(s.usd, 0.015);
  assert.match(store.history.at(-1).detail, /^Map grid: 25 map points bought/);
});

test('grid runner: nothing bought without the account, with the switch off, for a refused plan, below Growth, or without coordinates', async () => {
  for (const [name, store, deps] of [
    ['no account', gridStore(), { env: {} }],
    ['switch off', gridStore({ siteRows: [{ site_id: SITE, tenant_id: TENANT, domain: 'x.com', seo_addon_tier: 'growth', seo_feed_on: 0 }] }), {}],
    ['refused', gridStore(), { getEntitlements: async () => ({ features: { arion_seo_rankings: { allowed: false, addon: 'seo' } } }) }],
    ['essentials', gridStore({ siteRows: [{ site_id: SITE, tenant_id: TENANT, domain: 'x.com', seo_addon_tier: 'essentials', seo_feed_on: 1 }] }), {}],
    ['no coordinates', gridStore({ ctr: null }), {}],
  ]) {
    const feed = mapsFeed();
    const s = await runSeoGridTick(costDb(), gridDeps(feed, store, deps));
    assert.equal(feed.calls.length, 0, `${name}: no call`);
    assert.equal(store.claims.length, 0, `${name}: no claim`);
    assert.equal(s.pointsBought, 0);
  }
});

test('grid runner: a grid that could pass the month\'s cap is not started (the whole grid is priced first)', async () => {
  const feed = mapsFeed();
  const store = gridStore({ siteRows: [{ site_id: SITE, tenant_id: TENANT, domain: 'x.com', seo_addon_tier: 'growth', seo_feed_on: 1, seo_feed_month_cap_usd: 0.01 }] });
  const s = await runSeoGridTick(costDb(0), gridDeps(feed, store));
  assert.equal(feed.calls.length, 0);
  assert.equal(store.claims.length, 0);
  assert.equal(s.skippedCap, 1);
  assert.equal(store.history[0].kind, 'skipped_cap');
  assert.equal(store.history[0].oncePerDay, true);
  assert.match(store.history[0].detail, /past the site's cap of \$0\.01/);
});

test('grid runner: the month is read again before every point (another runner spends meanwhile)', async () => {
  const feed = mapsFeed();
  const store = gridStore({ siteRows: [{ site_id: SITE, tenant_id: TENANT, domain: 'x.com', seo_addon_tier: 'growth', seo_feed_on: 1, seo_feed_month_cap_usd: 1 }] });
  const pool = costDb(0);
  let n = 0;
  const s = await runSeoGridTick(pool, gridDeps(feed, store, { recordCost: async () => { n += 1; if (n === 3) pool.db.monthUsd = 0.9996; return 7; } }));
  assert.equal(s.pointsBought, 3, 'the fourth point would pass $1.00');
  assert.equal(s.skippedCap, 1);
});

test('grid runner: a cost row that cannot be written keeps the claim (failed) and the task is not used; a refusal drops the claim', async () => {
  const feed = mapsFeed();
  const store = gridStore();
  const s = await runSeoGridTick(costDb(), gridDeps(feed, store, { recordCost: async () => { throw new Error('db down'); } }));
  assert.equal(store.posted.length, 0, 'no task id kept without its cost row');
  assert.equal(store.failed.length, 1);
  assert.equal(store.dropped.length, 0);
  assert.equal(s.pointsBought, 0);
  const refused = mapsFeed({ postCode: 40501 });
  const st2 = gridStore();
  await runSeoGridTick(costDb(), gridDeps(refused, st2));
  assert.equal(st2.dropped.length, 1, 'a clean refusal removes the claim');
  assert.equal(st2.failed.length, 0);
});

test('grid runner: a grid already bought today is not bought again; a half-bought one is finished', async () => {
  const feed = mapsFeed();
  const store = gridStore({ dayMap: new Map([[1, { lastBefore: '2026-09-30', todayClaims: 25 }]]) });
  await runSeoGridTick(costDb(), gridDeps(feed, store));
  assert.equal(feed.calls.length, 0);
  const half = gridStore({ dayMap: new Map([[1, { lastBefore: null, todayClaims: 10 }]]) });
  const f2 = mapsFeed();
  await runSeoGridTick(costDb(), gridDeps(f2, half));
  assert.equal(f2.calls.length, 25, 'every point is offered; the unique claim keeps the bought ones from being bought twice');
  const notDue = gridStore({ dayMap: new Map([[1, { lastBefore: '2026-10-10', todayClaims: 0 }]]) });
  const f3 = mapsFeed();
  await runSeoGridTick(costDb(), gridDeps(f3, notDue));
  assert.equal(f3.calls.length, 0, 'Growth waits a month');
});

test('grid runner: bought pulls are read back free; one not answered in 72 hours is given up', async () => {
  const feed = mapsFeed();
  const store = gridStore({ siteRows: [], postedList: [
    { grid_point_id: 5, site_id: SITE, tenant_id: TENANT, provider_task_id: '00000001-aaaa-bbbb', posted_at: '2026-10-22T10:00:00Z', domain: 'exampleplumbing.com' },
    { grid_point_id: 6, site_id: SITE, tenant_id: TENANT, provider_task_id: '00000002-aaaa-bbbb', posted_at: '2026-10-18T10:00:00Z', domain: 'exampleplumbing.com' },
  ] });
  const s = await runSeoGridTick(costDb(), gridDeps(feed, store));
  assert.equal(s.collected, 1);
  assert.equal(s.expired, 1);
  assert.equal(store.done[0].position, 4);
  assert.equal(store.done[0].listings[0].reviews, 99);
  assert.equal(feed.calls.filter((c) => /task_post/.test(c.url)).length, 0);
});

// ---- the mention finder ---------------------------------------------------
test('mention plan: Authority only (Brandon, 22 Oct 2026): own and AI weekly, gap monthly, never under 7 days, a search priced with its rows', () => {
  assert.equal(mentionDays('growth', 'own'), null, 'Growth has the Links tab, not the mention finder');
  assert.equal(mentionDays('growth', 'ai'), null);
  assert.equal(mentionDays('authority', 'own'), 7);
  assert.equal(mentionDays('growth', 'gap'), null);
  assert.equal(mentionDays('authority', 'gap'), 30);
  assert.equal(mentionDays('essentials', 'own'), null);
  assert.equal(mentionDays('authority', 'own', { authority: { own: 1 } }), 7);
  assert.equal(webSearchUsd(100), 0.0276);
  assert.equal(webSearchUsd(5000), 0.0276, 'never more rows than the limit');
  assert.equal(maxSearchUsd(), 0.0276);
  assert.equal(mentionDue('2026-10-20', 7, '2026-10-22'), false);
});

test('mention pages: names, links to us (and to an old address), phones and how to reach the owner', () => {
  const html = `<html><head><title>Best plumbers in Ames</title></head><body>
    <p>Example Plumbing LLC fixed our pipes. Call (515) 555-0199.</p>
    <a href="https://www.exampleplumbing.com/drains/">drains</a>
    <a href="http://oldplumbing.net/">old</a>
    <a href="mailto:editor@ameslist.com?subject=x">write</a>
    <a href="/contact-us">Contact</a>
    <p>Also Rival Plumbing and Other Co.</p></body></html>`;
  const a = analyzePage(html, { pageUrl: 'https://ameslist.com/best', brandName: 'Example Plumbing LLC', domain: 'exampleplumbing.com', oldDomains: ['oldplumbing.net'], phone: '5155550100', competitors: [{ domain: 'rival.com', name: 'Rival Plumbing' }, { domain: 'other.com', name: 'Other Co' }] });
  assert.equal(a.namesUs, true);
  assert.equal(a.title, 'Best plumbers in Ames');
  assert.equal(a.links.length, 2);
  assert.equal(a.links[1].oldDomain, true);
  assert.deepEqual(a.competitorsNamed.sort(), ['Other Co', 'Rival Plumbing']);
  assert.equal(a.hasOwnPhone, false);
  assert.deepEqual(a.otherPhones, ['5155550199']);
  assert.equal(a.contactEmail, 'editor@ameslist.com');
  assert.equal(a.contactUrl, 'https://ameslist.com/contact-us');
  assert.deepEqual(phonesIn('Call 515.555.0100 or +1 (515) 555-0100'), ['5155550100']);
  assert.equal(urlKey('https://www.Ames.com/Best/#x'), 'ames.com/best');
});

test('mention lists: one page read lands on the right lists', () => {
  const page = (o) => ({ ok: true, namesUs: true, links: [], competitorsNamed: [], hasOwnPhone: null, otherPhones: [], ...o });
  assert.deepEqual(classifyPage(page({}), { scope: 'own' }).map((r) => r.kind), ['named_not_linked']);
  const t = new Map([['https://x.com/gone', { status: 404 }]]);
  assert.deepEqual(classifyPage(page({ links: [{ href: 'https://x.com/gone' }] }), { scope: 'own', targets: t }).map((r) => r.kind), ['wrong_place']);
  assert.deepEqual(classifyPage(page({ links: [{ href: 'https://old.net/', oldDomain: true }] }), { scope: 'own', targets: new Map() }).map((r) => r.kind), ['wrong_place']);
  const ok = new Map([['https://x.com/', { status: 200 }]]);
  const wd = classifyPage(page({ links: [{ href: 'https://x.com/' }], hasOwnPhone: false, otherPhones: ['5155550199'] }), { scope: 'own', targets: ok, phone: '5155550100' });
  assert.deepEqual(wd.map((r) => r.kind), ['wrong_details']);
  assert.match(wd[0].detail, /\(515\) 555-0199; your number is \(515\) 555-0100/);
  assert.deepEqual(classifyPage(page({ links: [{ href: 'https://x.com/' }], hasOwnPhone: true }), { scope: 'own', targets: ok }), [], 'a good link with our phone is nothing to do');
  assert.deepEqual(classifyPage(page({ namesUs: false, competitorsNamed: ['A', 'B'] }), { scope: 'gap' }).map((r) => r.kind), ['mention_gap']);
  assert.deepEqual(classifyPage(page({ namesUs: false, competitorsNamed: ['A'] }), { scope: 'gap' }), [], 'one competitor is not a list');
  assert.deepEqual(classifyPage(page({ namesUs: false }), { scope: 'ai', aiNote: 'ChatGPT cites this page 3 times' }).map((r) => r.kind), ['ai_source_skip']);
  assert.deepEqual(classifyPage(page({ namesUs: true }), { scope: 'ai' }).map((r) => r.kind), ['named_not_linked'], 'an AI source that names us without a link is still a link to ask for');
});

test('mention search: our own site and social profiles are dropped from the answer', () => {
  const pages = parseWebSearch({ items: [
    { url: 'https://exampleplumbing.com/about', domain: 'exampleplumbing.com' },
    { url: 'https://www.facebook.com/exampleplumbing', domain: 'www.facebook.com' },
    { url: 'https://ameslist.com/best', domain: 'ameslist.com', content_info: { title: 'Best', snippet: 'Example Plumbing...' } },
    { url: 'https://ameslist.com/best', domain: 'ameslist.com' },
  ] }, { domain: 'exampleplumbing.com' });
  assert.deepEqual(pages.map((p) => p.url), ['https://ameslist.com/best']);
  assert.equal(pages[0].title, 'Best');
});

function mentionStore(over = {}) {
  const s = {
    inst: { switch: true, mention: true, history: true },
    siteRows: [{ site_id: SITE, tenant_id: TENANT, domain: 'exampleplumbing.com', seo_addon_tier: 'authority', seo_feed_on: 1, seo_feed_month_cap_usd: null }],
    lastMap: new Map(), claims: [], finished: [], dropped: [], rows: [], history: [], linkedNow: [],
    compRows: [{ domain: 'rival.com', name: 'Rival Plumbing' }, { domain: 'other.com', name: 'Other Co' }],
    cited: [],
    ...over,
  };
  let next = 1;
  return Object.assign(s, {
    async installed() { return s.inst; },
    async mentionSites() { return s.siteRows; },
    async lastDays() { return s.lastMap; },
    async claimCheck(_p, a) { s.claims.push(a); return next++; },
    async dropCheck(_p, id) { s.dropped.push(id); },
    async finishCheck(_p, id, f) { s.finished.push({ id, ...f }); },
    async upsertMention(_p, r) { s.rows.push(r); },
    async markLinkedNow(_p, _s, url) { s.linkedNow.push(url); },
    async competitors() { return s.compRows; },
    async locationPhone() { return '5155550100'; },
    async aiCitedPages() { return s.cited; },
    async writeHistory(_p, _h, h) { s.history.push(h); },
  });
}
function searchFeed() {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    return { ok: true, json: async () => ({ status_code: 20000, tasks: [{ id: `t${calls.length}`, status_code: 20000, cost: 0.0276, result: [{ items_count: 2, items: [
      { url: `https://ameslist.com/p${calls.length}`, domain: 'ameslist.com', content_info: { title: 'List' } },
      { url: 'https://exampleplumbing.com/', domain: 'exampleplumbing.com' },
    ] }] }] }) };
  };
  return { calls, fetchImpl };
}
const mentionDeps = (feed, store, over = {}) => ({
  env: ENV_ON, now: () => NOW, fetchImpl: feed.fetchImpl, store, getEntitlements: allow, log: () => {}, recordCost: async () => 9,
  identity: async () => ({ display_name: 'Example Plumbing', phone: '(515) 555-0100', neutral: false }),
  readPage: async (url) => ({ ok: true, finalUrl: url, title: 'List', namesUs: !/gap/.test(url), links: [], competitorsNamed: ['Rival Plumbing', 'Other Co'], hasOwnPhone: null, otherPhones: [] }),
  checkTarget: async () => ({ status: 200 }),
  ...over,
});

test('mention runner: Authority searches its name and its competitors\' names, reads the pages and files them', async () => {
  const feed = searchFeed();
  const store = mentionStore({ cited: [{ url: 'https://guide.com/top', title: 'Top', times: 3, engines: ['chatgpt'], prompts: ['best plumber ames'] }] });
  const s = await runSeoMentionTick(costDb(), mentionDeps(feed, store, { readPage: async (url) => ({ ok: true, finalUrl: url, namesUs: /p1|guide/.test(url) ? /p1/.test(url) : false, links: [], competitorsNamed: ['Rival Plumbing', 'Other Co'], otherPhones: [] }) }));
  assert.equal(s.searches, 3, 'one for the name, one per named competitor');
  assert.deepEqual(feed.calls.map((c) => c.body[0].keyword), ['Example Plumbing', 'Rival Plumbing', 'Other Co']);
  assert.ok(feed.calls.every((c) => c.body[0].search_mode === 'as_is' && c.body[0].limit === 100));
  assert.deepEqual(store.claims.map((c) => c.scope), ['own', 'gap', 'ai']);
  const kinds = store.rows.map((r) => r.kind).sort();
  assert.deepEqual(kinds, ['ai_source_skip', 'mention_gap', 'mention_gap', 'named_not_linked']);
  assert.match(store.rows.find((r) => r.kind === 'ai_source_skip').detail, /ChatGPT cites this page 3 times for "best plumber ames"/);
  assert.equal(s.usd, 0.0828);
});

test('mention runner: no search without the account, for a neutral name, past the cap, or below the catalog\'s rung; the free AI scope still runs', async () => {
  const cited = [{ url: 'https://guide.com/top', title: 'Top', times: 1, engines: ['gemini'], prompts: ['p'] }];
  const cases = [
    ['no account', mentionStore({ cited }), { env: {} }, 1],
    ['neutral name', mentionStore({ cited, compRows: [] }), { identity: async () => ({ display_name: 'Your Service Provider', neutral: true }) }, 1],
    ['cap', mentionStore({ cited, siteRows: [{ site_id: SITE, tenant_id: TENANT, domain: 'exampleplumbing.com', seo_addon_tier: 'authority', seo_feed_on: 1, seo_feed_month_cap_usd: 0.02 }] }), {}, 1],
    ['rung', mentionStore({ cited, siteRows: [{ site_id: SITE, tenant_id: TENANT, domain: 'exampleplumbing.com', seo_addon_tier: 'growth', seo_feed_on: 1 }] }), { getEntitlements: async () => ({ features: { arion_seo_mention_finder: { allowed: true, addon: 'seo', addon_min_tier: 'authority' } } }) }, 0],
  ];
  for (const [name, store, over, aiRows] of cases) {
    const feed = searchFeed();
    const s = await runSeoMentionTick(costDb(), mentionDeps(feed, store, { ...over, readPage: async (url) => ({ ok: true, finalUrl: url, namesUs: false, links: [], competitorsNamed: [] }) }));
    assert.equal(feed.calls.length, 0, `${name}: no search bought`);
    assert.equal(s.searches, 0);
    assert.equal(store.rows.filter((r) => r.kind === 'ai_source_skip').length, aiRows, `${name}: the AI scope ${aiRows ? 'still runs' : 'does not run below the rung'}`);
    if (name === 'rung') { assert.equal(s.refused, 1, 'rung: below the catalog rung the site is refused, never run'); assert.equal(s.sites, 0); }
    if (name === 'cap') { assert.equal(s.skippedCap >= 1, true); assert.equal(store.history[0].kind, 'skipped_cap'); assert.equal(store.dropped.length >= 1, true, 'the claim is dropped when nothing was bought'); }
  }
});

test('mention runner: a cost row that cannot be written means the answer is not used and the claim stays', async () => {
  const feed = searchFeed();
  const store = mentionStore({ compRows: [] });
  const s = await runSeoMentionTick(costDb(), mentionDeps(feed, store, { recordCost: async () => { throw new Error('db down'); } }));
  assert.equal(store.rows.length, 0, 'nothing read from an unrecorded answer');
  assert.equal(store.finished[0].state, 'failed');
  assert.equal(store.dropped.length, 0);
  assert.equal(s.failed, 1);
});

test('mention runner: a scope not due is not bought again', async () => {
  const feed = searchFeed();
  const store = mentionStore({ lastMap: new Map([['own', '2026-10-20'], ['gap', '2026-10-01'], ['ai', '2026-10-20']]) });
  await runSeoMentionTick(costDb(), mentionDeps(feed, store));
  assert.deepEqual(feed.calls.map((c) => c.body[0].keyword), [], 'own weekly not due; gap monthly not due');
});

test('ask for the link: our own words name the business, the page and what is wrong', () => {
  const a = plainAsk({ kind: 'wrong_details', title: 'Best plumbers' }, { name: 'Example Plumbing', phone: '(515) 555-0100', website: 'https://exampleplumbing.com' });
  assert.match(a.body, /phone number shown is out of date; ours is \(515\) 555-0100/);
  assert.match(a.subject, /Example Plumbing/);
  assert.match(plainAsk({ kind: 'named_not_linked' }, { name: 'X', website: 'https://x.com' }).body, /add a link to our website, https:\/\/x\.com/);
});

// ---- content gap ----------------------------------------------------------
test('content gap: only what the business sells, only when it has no page and a competitor does', () => {
  assert.deepEqual(stemsOf('Gutter Guards Installation'), ['gutter', 'guard', 'installation']);
  assert.equal(covers(new Set(stemsOf('/services/gutter-guard-install/')), stemsOf('gutter guards')), true);
  assert.deepEqual(locsOf('<urlset><url><loc> https://a.com/x </loc></url><url><loc>https://a.com/y&amp;z</loc></url></urlset>'), ['https://a.com/x', 'https://a.com/y&z']);
  const gaps = findGaps(
    ['Gutter guards', 'Roof repair', 'Siding'],
    [{ url: 'https://us.com/roof-repair/', title: 'Roof repair in Ames' }],
    [{ domain: 'a.com', urls: ['https://a.com/gutter-guards/', 'https://a.com/roof-repair', 'https://a.com/solar-panels'] }, { domain: 'b.com', urls: ['https://b.com/services/gutter-guard'] }],
  );
  assert.deepEqual(gaps.map((g) => g.topic), ['Gutter guards'], 'roof repair is covered; siding no competitor has; solar panels the business does not sell');
  assert.deepEqual(gaps[0].competitors.map((c) => c.domain), ['a.com', 'b.com']);
});

// ---- search performance ---------------------------------------------------
test('leads by search: a page\'s leads are shared among its searches by clicks (estimated, labelled)', () => {
  const rows = estimateByQuery(
    [{ path: '/emergency', visits: 10, leads: 4, bookings: 2 }, { path: '/about', visits: 2, leads: 0, bookings: 0 }],
    new Map([['/emergency', [{ query: 'emergency plumber', clicks: 30 }, { query: 'burst pipe', clicks: 10 }]]]),
  );
  assert.deepEqual(rows[0], { query: 'emergency plumber', landingPage: '/emergency', visits: 7.5, leads: 3, bookings: 1.5, searchClicks: 30 });
  assert.equal(rows.find((r) => r.landingPage === '/about').query, null, 'a page with no Search Console pairs says so instead of guessing');
  assert.equal(pathOf('https://x.com/a/b/?q=1'), '/a/b');
});

test('old pages: real loss only (10+ clicks 7-15 months ago, 20% or less now); what to do in plain words', () => {
  const rows = [];
  for (let m = 1; m <= 16; m += 1) {
    const d = new Date(Date.UTC(2026, 9 - m, 1)).toISOString().slice(0, 7);
    rows.push({ page: 'https://x.com/old', month: d, clicks: m <= 3 ? 0 : 40 });
    rows.push({ page: 'https://x.com/steady', month: d, clicks: 40 });
    rows.push({ page: 'https://x.com/tiny', month: d, clicks: m <= 3 ? 0 : 1 });
  }
  const f = fallenPages(rows, '2026-10');
  assert.deepEqual(f.map((p) => p.page), ['https://x.com/old']);
  assert.equal(f[0].clicksLast3Months, 0);
  assert.equal(verdict({ status: 404 }).state, 'gone');
  assert.equal(verdict({ status: 200, toHome: true }).state, 'to_home');
  assert.equal(verdict({ status: 200 }).state, 'live');
  assert.equal(verdict({ status: null }).state, 'unreachable');
});

// ---- audit fixes ----------------------------------------------------------
test('Fix it values: our own rule only, no new words, inside the lengths', () => {
  const long = 'We fix leaking pipes, blocked drains and burst water heaters across Ames and Story County. Same-day visits most weekdays. Call now for a free estimate today please.';
  const t = trimDescription(long);
  assert.ok(t.length <= 160 && t.length >= 70);
  assert.ok(long.startsWith(t.replace(/\.$/, '')), 'only cut, never rewritten');
  assert.equal(trimDescription('short'), null);
  assert.equal(dropTitleEnding('Emergency Plumber in Ames, Iowa - Same Day Service | Example Plumbing LLC'), 'Emergency Plumber in Ames, Iowa - Same Day Service');
  assert.equal(dropTitleEnding('A title that is far too long to fit in a search result and has no ending at all'), null);
  assert.equal(validFor('title', 'x'.repeat(29)), false);
  assert.equal(validFor('description', 'x'.repeat(161)), false);
  assert.deepEqual(classFor('title_missing', { canWrite: true }), { cls: 'B', field: 'title' });
  assert.deepEqual(classFor('description_long', { canWrite: false }), { cls: 'C', field: null }, 'a site we cannot write to gets How to');
  assert.deepEqual(classFor('http4xx', { canWrite: true }), { cls: 'C', field: null });
});

function fixDb() {
  const rows = [];
  const pool = { rows, request() { const inputs = {}; const q = { input(k, _t, v) { inputs[k] = v; return q; }, async query(t) {
    if (/INSERT INTO arion\.seo_fix/.test(t)) { rows.push({ ...inputs, seo_fix_id: rows.length + 1 }); return { recordset: [{ seo_fix_id: rows.length }] }; }
    if (/SELECT seo_fix_id, wp_page_id/.test(t)) { const r = rows.find((x) => x.seo_fix_id === Number(inputs.id)); return { recordset: r ? [{ seo_fix_id: r.seo_fix_id, wp_page_id: r.pageId, field: r.field, value_before: r.before, state: r.state }] : [] }; }
    if (/UPDATE arion\.seo_fix SET state = N'undone'/.test(t)) { rows.find((x) => x.seo_fix_id === Number(inputs.id)).state = 'undone'; return { recordset: [] }; }
    return { recordset: [] };
  } }; return q; } };
  return pool;
}
function wp(desc, { echo = true } = {}) {
  const st = { seo: { title: 'Plumbing', description: desc }, writes: [] };
  return {
    st,
    deps: {
      fetchPages: async () => ({ ok: true, data: { pages: [{ page_id: 7, permalink: 'https://exampleplumbing.com/drains/', title: 'Drains' }] } }),
      fetchPageSeo: async () => ({ ok: true, data: { seo: { ...st.seo } } }),
      writePageSeo: async (_s, id, p) => { st.writes.push({ id, p }); if (echo) Object.assign(st.seo, p); return { ok: true }; },
      pluginPost: async () => ({ ok: true }),
      liveShows: async () => st.live ?? true,
    },
  };
}
const WP_SITE = { site_id: SITE, tenant_id: TENANT, domain: 'exampleplumbing.com', site_token_raw: 't' };
const LONG = 'We fix leaking pipes, blocked drains and burst water heaters across Ames and Story County. Same-day visits most weekdays. Call now for a free estimate today please.';

test('Fix it: applied, read back, recorded with the value before; Undo puts it back', async () => {
  const pool = fixDb();
  const w = wp(LONG);
  const pre = await previewFix(pool, { site: WP_SITE, issueKey: 'description_long', url: 'https://exampleplumbing.com/drains', deps: w.deps });
  assert.equal(pre.cls, 'A');
  assert.equal(pre.before, LONG);
  const r = await applyFix(pool, { site: WP_SITE, issueKey: 'description_long', url: 'https://exampleplumbing.com/drains', field: 'description', value: pre.after, by: 'Owner', deps: w.deps });
  assert.equal(r.ok, true);
  assert.match(r.message, /The live page shows it/);
  assert.equal(pool.rows[0].state, 'applied');
  assert.equal(pool.rows[0].before, LONG);
  assert.equal(w.st.seo.description, pre.after);
  pool.rows[0].pageId = 7; // what the real row carries as wp_page_id
  const u = await undoFix(pool, { site: WP_SITE, fixId: 1, by: 'Owner', deps: w.deps });
  assert.equal(u.ok, true);
  assert.equal(w.st.seo.description, LONG);
  assert.equal(pool.rows[0].state, 'undone');
});

test('Fix it: refuses a value our rule did not make, an invalid length, and records a read-back that did not stick as failed', async () => {
  const pool = fixDb();
  const w = wp(LONG);
  const made = await applyFix(pool, { site: WP_SITE, issueKey: 'description_long', url: 'https://exampleplumbing.com/drains/', field: 'description', value: 'Some other words that are long enough to pass the length rule for a description here.', deps: w.deps });
  assert.equal(made.code, 'changed');
  assert.equal(w.st.writes.length, 0, 'nothing written');
  const short = await applyFix(pool, { site: WP_SITE, issueKey: 'description_missing', url: 'https://exampleplumbing.com/drains/', field: 'description', value: 'too short', deps: w.deps });
  assert.equal(short.code, 'not_valid');
  const stuck = wp(LONG, { echo: false });
  const r = await applyFix(pool, { site: WP_SITE, issueKey: 'description_long', url: 'https://exampleplumbing.com/drains/', field: 'description', value: trimDescription(LONG), deps: stuck.deps });
  assert.equal(r.ok, false);
  assert.equal(pool.rows.at(-1).state, 'failed');
  assert.equal(pool.rows.at(-1).rb, 0);
});

// ---- what to do next ------------------------------------------------------
const FACTS = {
  keywordsTracked: 4, switchedOn: true,
  grid: { keyword: 'plumber', day: '2026-10-20', read: 25, top3At: 3, leader: { name: 'Rival', rating: 4.8, reviews: 210 } },
  reviewPace: { ours: 2, theirs: 6 },
  mentions: { ai_source_skip: 2, named_not_linked: 5, wrong_details: 0, wrong_place: 0, mention_gap: 0 },
  audit: { day: '2026-10-19', topError: { key: 'title_missing', name: 'Title missing', fix: 'Write a title.', pages: 4, fixable: true } },
  striking: { query: 'drain cleaning ames', position: 8.4, impressions: 300 },
  contentGap: { topic: 'Gutter guards', competitors: 2 }, oldPage: null, listingSearch: null,
};

test('what to do next: our rules choose and rank; Starter sees 3, everyone else 5', () => {
  const c = candidates(FACTS);
  assert.deepEqual(c.slice(0, 5).map((x) => x.id), ['map_pack:plumber', 'review_pace', 'ai_sources', 'audit:title_missing', 'striking:drain cleaning ames']);
  assert.match(c[0].why, /top 3 at 3 of 25 points/);
  assert.equal(stepsFor('starter'), 3);
  assert.equal(stepsFor('authority'), 5);
  assert.deepEqual(candidates({ ...FACTS, keywordsTracked: 0, grid: null, reviewPace: null, mentions: {}, audit: null, striking: null, contentGap: null }).map((x) => x.id), ['add_keywords']);
});

test('what to do next: model words with a new number, a lost item or a changed order are thrown away', () => {
  const steps = candidates(FACTS).slice(0, 2);
  const good = steps.map((s) => ({ id: s.id, title: `Simply: ${s.title}`, why: s.why }));
  assert.equal(wordsAreSafe(steps, good), true);
  assert.equal(wordsAreSafe(steps, [{ ...good[0], why: `${good[0].why} You could gain 40 calls.` }, good[1]]), false, 'a number the facts do not have');
  assert.equal(wordsAreSafe(steps, [good[1], good[0]]), false);
  assert.equal(wordsAreSafe(steps, [good[0]]), false);
});

test('what to do next: a refused model leaves our own words; nothing is cached', async () => {
  const pool = { request() { const q = { input() { return q; }, async query() { return { recordset: [] }; } }; return q; } };
  const out = await readNextSteps(pool, { site: { site_id: SITE, tenant_id: TENANT, seo_addon_tier: 'growth' }, deps: {
    gatherFacts: async () => FACTS, identity: async () => ({ display_name: 'X' }), servicesOf: async () => [],
    callImpl: async () => { throw new Error('should not be reached: no credits'); },
  } });
  assert.equal(out.wordedBy, 'rules');
  assert.equal(out.steps.length, 5);
});

// ---- Bing crawl issues, routes and keys -----------------------------------
test('Bing crawl issues: plain words, worst first', () => {
  const rows = shapeCrawlIssues({ d: [
    { Url: 'https://x.com/moved', HttpCode: 301, Issues: 1, InLinks: 3 },
    { Url: 'https://x.com/gone', HttpCode: 404, Issues: 4, InLinks: 12 },
    { Url: 'https://x.com/bad', HttpCode: 200, Issues: 32 },
  ] });
  assert.deepEqual(rows.map((r) => r.url), ['https://x.com/bad', 'https://x.com/gone', 'https://x.com/moved']);
  assert.deepEqual(rows[1].reasons, ['Not found or refused (4xx)']);
  assert.match(rows[1].whatToDo, /redirect/);
});

test('the new /seo paths keep their catalog keys; Search Performance\'s extras need Essentials', () => {
  assert.equal(seoFeatureFor('/grid').key, 'arion_seo_rankings');
  assert.equal(seoFeatureFor('/mentions/4/ask', 'POST').key, 'arion_seo_mention_finder', 'the Mentions tab is its own catalog key (Authority)');
  assert.equal(seoFeatureFor('/mentions').key, 'arion_seo_mention_finder');
  assert.equal(seoFeatureFor('/links-watch').key, 'arion_seo_links_mentions', 'the Links tab is the page key (Growth and up)');
  assert.equal(seoFeatureFor('/market-monitor').key, 'arion_seo_market_monitor', 'competitor moves stay Market Monitor (Authority)');
  assert.equal(seoFeatureFor('/content-gap').key, 'arion_seo_site_audit');
  assert.equal(seoFeatureFor('/audit-fixes/apply', 'POST').key, 'arion_seo_site_audit');
  assert.equal(seoFeatureFor('/next-steps').key, 'arion_seo_overview');
  assert.equal(rungAtLeast({ seo_addon_tier: 'starter' }, 'essentials'), false);
  assert.equal(rungAtLeast({ seo_addon_tier: 'growth' }, 'essentials'), true);
  assert.equal(rungAtLeast({ seo_addon_tier: null }, 'essentials'), false);
});

async function serve(router, seoFeature = null) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; if (seoFeature) req.seoFeature = seoFeature; next(); });
  app.use(router);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

test('routes: 400 without a site, 404 for another business, a locked card below the rung, Essentials for leads by search', async () => {
  const pool = { request() { const q = { input() { return q; }, async query() { return { recordset: [] }; } }; return q; } };
  const site = { site_id: SITE, tenant_id: TENANT, domain: 'x.com', seo_addon_tier: 'starter' };
  const router = createSeoExtrasRouter({ getPool: async () => pool, loadSite: async (_p, t, s) => (t === TENANT && s === SITE ? site : null) });
  const srv = await serve(router, { key: 'arion_seo_links_mentions', met: false, needs: 'the ARION SEO add-on (Authority)' });
  try {
    assert.equal((await fetch(`${srv.base}/seo/mentions`)).status, 400);
    assert.equal((await fetch(`${srv.base}/seo/mentions?siteId=33333333-3333-4333-8333-333333333333`)).status, 404);
    const locked = await (await fetch(`${srv.base}/seo/mentions?siteId=${SITE}`)).json();
    assert.deepEqual(locked, { locked: true, needs: 'the ARION SEO add-on (Authority)' });
    const leads = await (await fetch(`${srv.base}/search/leads?siteId=${SITE}`)).json();
    assert.equal(leads.locked, true);
    const bing = await (await fetch(`${srv.base}/search/bing/crawl-issues?siteId=${SITE}`)).json();
    assert.deepEqual(bing, { connected: false, issues: [] });
    const bad = await fetch(`${srv.base}/seo/mentions/abc/status?siteId=${SITE}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'open' }) });
    assert.equal(bad.status, 400);
  } finally { await srv.close(); }
});

test('Fix it finds the page by its address with its query ("/?page_id=38" is not the home page)', async () => {
  const { pathKey } = await import('../lib/seoExtras/auditFix.js');
  assert.equal(pathKey('https://x.com/?page_id=38'), '/?page_id=38');
  assert.equal(pathKey('https://x.com/'), '/');
  assert.equal(pathKey('https://x.com/Drains/'), '/drains');
});

test('what to do next: one page or website reads in the singular', () => {
  const one = candidates({ ...FACTS, grid: null, reviewPace: null, audit: null, striking: null, contentGap: null, mentions: { ai_source_skip: 1, named_not_linked: 1, wrong_details: 1 } });
  assert.match(one.find((c) => c.id === 'ai_sources').why, /^1 page that .* does not name you/);
  assert.match(one.find((c) => c.id === 'ask_links').why, /^1 website names your business/);
  assert.match(one.find((c) => c.id === 'wrong_details').why, /^1 page that links to you prints another number/);
});

test('what to do next: model words that fail our check are kept as our own words, so the model is not asked again for the same facts', async () => {
  const writes = [];
  const pool = { request() { const inputs = {}; const q = { input(k, _t, v) { inputs[k] = v; return q; }, async query(t) { if (/INSERT INTO arion\.seo_next_step/.test(t)) writes.push({ ...inputs }); return { recordset: [] }; } }; return q; } };
  const { readNextSteps: rns } = await import('../lib/seoExtras/nextSteps.js');
  const out = await rns(pool, { site: { site_id: SITE, tenant_id: TENANT, seo_addon_tier: 'growth' }, deps: {
    gatherFacts: async () => FACTS, identity: async () => ({ display_name: 'X' }), servicesOf: async () => [],
    askForWords: async () => ({ ok: true, text: '{"steps": []}' }),
  } });
  assert.equal(out.wordedBy, 'rules');
  assert.equal(writes.length, 1, 'kept');
  assert.equal(writes[0].by, 'rules');
});

test('Fix it: a value the plugin holds but the live page does not print is said plainly', async () => {
  const pool = fixDb();
  const w = wp(LONG);
  w.st.live = false;
  const r = await applyFix(pool, { site: WP_SITE, issueKey: 'description_long', url: 'https://exampleplumbing.com/drains/', field: 'description', value: trimDescription(LONG), deps: w.deps });
  assert.equal(r.ok, true);
  assert.equal(r.liveShows, false);
  assert.match(r.message, /live page does not show it yet/);
});

test('mention runner: a Growth site runs no mention finder even when its plan answers allowed (Authority only, in code)', async () => {
  const feed = searchFeed();
  const cited = [{ url: 'https://guide.com/top', title: 'Top', times: 1, engines: ['gemini'], prompts: ['p'] }];
  const store = mentionStore({ cited, siteRows: [{ site_id: SITE, tenant_id: TENANT, domain: 'exampleplumbing.com', seo_addon_tier: 'growth', seo_feed_on: 1 }] });
  const s = await runSeoMentionTick(costDb(), mentionDeps(feed, store, { getEntitlements: async () => ({ features: { arion_seo_mention_finder: { allowed: true, addon: 'seo', addon_min_tier: null } } }) }));
  assert.equal(feed.calls.length, 0);
  assert.equal(store.claims.length, 0);
  assert.equal(s.searches, 0);
});

test('the mention finder asks the catalog for its own key, not the page key', async () => {
  const { MENTION_FEATURE_KEY } = await import('../lib/seoMentions/runner.js');
  assert.equal(MENTION_FEATURE_KEY, 'arion_seo_mention_finder');
});

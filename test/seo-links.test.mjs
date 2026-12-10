// test/seo-links.test.mjs - the link checks and our link strength
// (lib/seoLinks, lib/seoFeedLive.js), against a fake database, an in-memory
// store, a fake Bing and a fake data feed (DataForSEO's live backlinks shapes).
// Pinned:
//   - the formula: one place, published words, a lone small site never reads
//     100, referring domains weigh more than links, 0 to 100
//   - the diffs: first check calls nothing new or lost; lost only from a whole list
//   - the cadence: Growth quarterly, Authority monthly, never Starter or
//     Essentials, never sooner than 30 days; Bing weekly
//   - the switch: a site switched off is never bought for
//   - without the account: no network call, said in words; Bing still read
//   - the cost row is written before the answer is used; a failed cost write
//     means the answer is not used and the claim stays (never bought again tomorrow)
//   - the month's cap: nothing bought, one History line
//   - the routes: GET /seo/competitors/links and the internal door
//
// MUTATIONS: node scripts/dev/seo-links-keyword-mutation-check.mjs (every line must say RED).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { linkPoints, strengthFrom, scoreDomains, pickLatestPerDomain, STRENGTH_WORDS, STRENGTH_LABEL, REFERENCE_POINTS } from '../lib/seoLinks/strength.js';
import { diffReferringDomains, bareDomain } from '../lib/seoLinks/diff.js';
import { feedIntervalDays, isLinkCheckDue, nextCheckDay, websiteCheckMaxUsd, backlinkRequestUsd, feedWebsitesFor, BING_LINK_DAYS } from '../lib/seoLinks/plan.js';
import { parseSummary, parseReferringDomains, buyWebsiteLinks } from '../lib/seoLinks/linkFeed.js';
import { readBingOwnLinks } from '../lib/seoLinks/bingLinks.js';
import { buyLive } from '../lib/seoFeedLive.js';
import { runSeoLinkTick, bingFailedLine, LINK_FEATURE_KEY, LINK_NOT_CONFIGURED_MESSAGE } from '../lib/seoLinks/runner.js';
import { createSeoLinksRouter } from '../routes/arion/seoLinks.js';
import { readOwnLinks } from '../lib/seoLinks/read.js';
import { createSeoLinksTickRouter } from '../routes/internal/seoLinksTick.js';
import { planSaying, entry } from './helpers/feature-fakes.mjs';
import { fakeDb, fakeStore, fakeFeed, site, summaryResult, refDomainsResult, FEED_ENV, SITE, TENANT } from './helpers/seo-links-fakes.mjs';

const ALLOWED = planSaying({ [LINK_FEATURE_KEY]: entry(true, { addon: 'seo', addon_min_tier: null }) });
const NOW = () => new Date('2026-10-16T05:00:00Z');
const NO_BING = { getLinkCounts: async () => null, getUrlLinks: async () => null };

// ---- the formula ---------------------------------------------------------
test('link strength: one published formula, labelled ours, 0 to 100', () => {
  assert.equal(STRENGTH_LABEL, 'Link strength (ours)');
  assert.match(STRENGTH_WORDS, /our own figure, 0 to 100/);
  assert.match(STRENGTH_WORDS, /0\.75 x log10\(1 \+ linking websites\) \+ 0\.25 x log10\(1 \+ links\)/);
  assert.doesNotMatch(STRENGTH_WORDS, /DataForSEO|SE Ranking|Domain Trust|Moz|Ahrefs/i);
  assert.equal(Math.round(linkPoints(999, 0) * 1000) / 1000, 2.25);
  assert.equal(strengthFrom(0, 10), 0);
  assert.equal(strengthFrom(99, 1), 100, 'never above 100');
});

test('link strength: a lone small website is not stretched to 100 (the reference floor)', () => {
  const { scored, ceiling } = scoreDomains([{ domain: 'tiny.com', referringDomains: 9, links: 20 }]);
  assert.equal(ceiling, REFERENCE_POINTS);
  assert.ok(scored[0].strength < 40, `a site with 9 linking websites reads ${scored[0].strength}, not 100`);
  assert.equal(strengthFrom(linkPoints(9, 20), linkPoints(9, 20)), scored[0].strength, 'a ceiling below the reference is lifted to it');
});

test('link strength: the strongest website in the field reads 100, and linking websites weigh more than links', () => {
  const { scored } = scoreDomains([
    { domain: 'big.com', referringDomains: 50000, links: 900000 },
    { domain: 'manysites.com', referringDomains: 400, links: 600 },
    { domain: 'manylinks.com', referringDomains: 40, links: 6000 },
    { domain: 'BIG.com', referringDomains: 1, links: 1 },
  ]);
  const by = Object.fromEntries(scored.map((s) => [s.domain, s.strength]));
  assert.equal(scored.length, 3, 'one row per website, case folded');
  assert.equal(by['big.com'], 100);
  assert.ok(by['manysites.com'] > by['manylinks.com'], `${by['manysites.com']} > ${by['manylinks.com']}`);
});

test('link strength reads each website\'s latest check, the data feed before Bing, inside 400 days', () => {
  const got = pickLatestPerDomain([
    { domain: 'a.com', source: 'bing', checked_for: '2026-10-10', referring_domains: 5, links: 9 },
    { domain: 'a.com', source: 'feed', checked_for: '2026-08-01', referring_domains: 50, links: 90 },
    { domain: 'b.com', source: 'feed', checked_for: '2024-01-01', referring_domains: 500, links: 900 },
    { domain: 'c.com', source: 'bing', checked_for: '2026-10-01', referring_domains: null, links: null },
  ], new Date('2026-10-16T00:00:00Z'));
  assert.deepEqual(got.map((x) => [x.domain, x.source, x.referringDomains]), [['a.com', 'feed', 50]]);
});

// ---- diffs ---------------------------------------------------------------
test('diffs: a first check calls nothing new or lost; a whole list counts both; a cut list counts no losses', () => {
  const cur = { domains: [{ domain: 'a.com' }, { domain: 'www.B.com' }], complete: true };
  assert.deepEqual(diffReferringDomains(null, cur), { newDomains: null, lostDomains: null, newCount: null, lostCount: null });
  const prev = { domains: [{ domain: 'a.com' }, { domain: 'c.com', links: 4 }], complete: true, checkedFor: '2026-09-16' };
  const d = diffReferringDomains(prev, cur);
  assert.deepEqual(d.newDomains.map((x) => x.domain), ['b.com']);
  assert.deepEqual(d.lostDomains, [{ domain: 'c.com', links: 4 }]);
  const cut = diffReferringDomains(prev, { ...cur, complete: false });
  assert.equal(cut.lostCount, null, 'a website missing from a cut list is not called lost');
  const prevCut = diffReferringDomains({ ...prev, complete: false }, { domains: [{ domain: 'new.com', firstSeen: '2026-10-01' }, { domain: 'old.com', firstSeen: '2025-01-01' }], complete: true });
  assert.deepEqual(prevCut.newDomains.map((x) => x.domain), ['new.com'], 'after a cut list, new means first seen after the last check');
  assert.equal(bareDomain('https://WWW.Example.com:443/x?y'), 'example.com');
});

// ---- cadence and price ---------------------------------------------------
test('cadence: Authority monthly, Growth quarterly, Starter and Essentials never, never sooner than 30 days; Bing weekly', () => {
  assert.equal(feedIntervalDays('authority'), 30);
  assert.equal(feedIntervalDays('Growth'), 90);
  assert.equal(feedIntervalDays('essentials'), null);
  assert.equal(feedIntervalDays('starter'), null);
  assert.equal(feedIntervalDays('growth', { growth: 1 }), 30, 'the 30-day floor is in code');
  assert.equal(isLinkCheckDue(null, 30, '2026-10-16'), true);
  assert.equal(isLinkCheckDue('2026-09-17', 30, '2026-10-16'), false);
  assert.equal(isLinkCheckDue('2026-09-16', 30, '2026-10-16'), true);
  assert.equal(isLinkCheckDue(null, null, '2026-10-16'), false);
  assert.equal(nextCheckDay('2026-10-01', 90, '2026-10-16'), '2026-12-30');
  assert.equal(BING_LINK_DAYS, 7);
});

test('price: $0.024 a request plus $0.000036 a row; one website at most about $0.084 (scope section 4)', () => {
  assert.equal(backlinkRequestUsd(1), 0.024036);
  assert.equal(backlinkRequestUsd(1000), 0.06);
  assert.equal(websiteCheckMaxUsd(), 0.084036);
});

test('the websites checked: the site first, then active competitors up to the rung\'s count', () => {
  const list = feedWebsitesFor({ domain: 'https://www.mine.com/', seo_addon_tier: 'growth' },
    Array.from({ length: 8 }, (_, i) => ({ seo_competitor_id: i + 1, domain: `rival${i}.com` })).concat([{ domain: 'MINE.com' }]));
  assert.equal(list[0].domain, 'mine.com');
  assert.equal(list[0].isOwn, true);
  assert.equal(list.length, 6, 'Growth watches 5 competitors');
});

// ---- the feed answers ----------------------------------------------------
test('the feed answers are read for counts and linking websites only; the provider\'s own score is never kept', () => {
  assert.deepEqual(parseSummary(summaryResult('x.com', 41, 380)), { referringDomains: 41, links: 380 });
  const p = parseReferringDomains(refDomainsResult('x.com', [{ domain: 'www.a.com', links: 3 }], 1));
  assert.deepEqual(p, { domains: [{ domain: 'a.com', links: 3, firstSeen: '2026-01-01' }], total: 1, complete: true });
  assert.equal(JSON.stringify(p).includes('rank'), false);
  assert.equal(parseReferringDomains(refDomainsResult('x.com', [{ domain: 'a.com' }], 5000)).complete, false);
});

test('without the account: buyLive makes no network call and says so', async () => {
  const feed = fakeFeed(() => ({ result: {} }));
  const r = await buyLive({ endpoint: '/v3/backlinks/summary/live', body: {}, purpose: 'backlinks' }, { env: {}, fetchImpl: feed.fetchImpl, recordCost: async () => 1 });
  assert.equal(r.code, 'feed_not_configured');
  assert.equal(feed.calls.length, 0);
});

test('the cost row is written BEFORE the answer is used; a failed cost write drops the answer', async () => {
  const order = [];
  const feed = fakeFeed(() => { order.push('answered'); return { result: summaryResult('x.com', 3, 4), cost: 0.02 }; });
  const ok = await buyLive({ endpoint: '/v3/backlinks/summary/live', body: { target: 'x.com' }, purpose: 'backlinks', tenantId: TENANT, siteId: SITE, usdFor: () => 0.024036 },
    { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async (row) => { order.push(`cost:${row.usd}:${row.purpose}`); return 77; } });
  assert.deepEqual(order, ['answered', 'cost:0.024036:backlinks'], 'our price (higher than the provider said) is recorded');
  assert.equal(ok.ok, true);
  assert.equal(ok.costId, 77);
  const bad = await buyLive({ endpoint: '/v3/backlinks/summary/live', body: { target: 'x.com' }, purpose: 'backlinks', usdFor: () => 0.01 },
    { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => { throw new Error('db down'); } });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'cost_not_recorded');
  assert.equal(bad.result, undefined, 'nothing bought is handed back');
  const higher = await buyLive({ endpoint: '/v3/backlinks/summary/live', body: {}, purpose: 'backlinks', usdFor: () => 0.01 },
    { env: FEED_ENV, fetchImpl: fakeFeed(() => ({ result: {}, cost: 0.05 })).fetchImpl, recordCost: async () => 1 });
  assert.equal(higher.usd, 0.05, 'never records less than the provider charged');
});

test('one website\'s feed check: two requests, two cost rows, the referring domains\' rows priced', async () => {
  const costs = [];
  const feed = fakeFeed((path) => (path.includes('summary')
    ? { result: summaryResult('rival.com', 2, 12) }
    : { result: refDomainsResult('rival.com', [{ domain: 'a.com', links: 10 }, { domain: 'b.com', links: 2 }]) }));
  const r = await buyWebsiteLinks({ domain: 'https://rival.com', tenantId: TENANT, siteId: SITE }, { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async (row) => { costs.push(row); return costs.length; } });
  assert.equal(r.ok, true);
  assert.deepEqual(feed.calls.map((c) => c.path), ['/v3/backlinks/summary/live', '/v3/backlinks/referring_domains/live']);
  assert.equal(feed.calls[1].body[0].limit, 1000);
  assert.deepEqual(costs.map((c) => [c.purpose, c.usd]), [['backlinks', 0.024036], ['backlinks', 0.024072]]);
  assert.equal(r.referringDomains, 2);
  assert.equal(r.complete, true);
});

// ---- Bing ----------------------------------------------------------------
test('Bing: the site\'s own links summed from GetLinkCounts, linking websites from GetUrlLinks, the site itself left out', async () => {
  const r = await readBingOwnLinks({
    apiKey: 'k', siteUrl: 'https://mine.com', ownDomain: 'mine.com',
    deps: {
      getLinkCounts: async () => ({ links: [{ url: 'https://mine.com/', count: 5 }, { url: 'https://mine.com/a', count: 2 }], totalPages: 1 }),
      getUrlLinks: async (_k, _s, link) => ({ details: link.endsWith('/') ? [{ url: 'https://news.org/x' }, { url: 'https://www.news.org/y' }, { url: 'https://blog.mine.com/z' }] : [{ url: 'http://chamber.org/' }], totalPages: 1 }),
    },
  });
  assert.equal(r.ok, true);
  assert.equal(r.links, 7);
  assert.deepEqual(r.domains, [{ domain: 'news.org', links: 2 }, { domain: 'chamber.org', links: 1 }]);
  assert.equal(r.complete, true);
  const none = await readBingOwnLinks({ apiKey: 'k', siteUrl: 'https://mine.com', deps: NO_BING });
  assert.equal(none.ok, false);
});

// ---- the runner ----------------------------------------------------------
function deps(feed, store, over = {}) {
  return { env: FEED_ENV, fetchImpl: feed.fetchImpl, getEntitlements: ALLOWED, log: () => {}, now: NOW, store, recordCost: async () => 1, bing: NO_BING, ...over };
}
const okFeed = () => fakeFeed((path, body) => (path.includes('summary')
  ? { result: summaryResult(body[0].target, 3, 9) }
  : { result: refDomainsResult(body[0].target, [{ domain: 'a.com' }, { domain: 'b.com' }, { domain: 'c.com' }]) }));

test('runner, without the account: Bing is still read, nothing is bought or claimed for the feed, said in words', async () => {
  const pool = fakeDb({ sites: [site()] });
  const store = fakeStore();
  const feed = okFeed();
  const bing = { getLinkCounts: async () => ({ links: [{ url: 'https://exampleplumbing.com/', count: 4 }], totalPages: 1 }), getUrlLinks: async () => ({ details: [{ url: 'https://news.org/a' }], totalPages: 1 }) };
  const s = await runSeoLinkTick(pool, deps(feed, store, { env: {}, bing }));
  assert.equal(s.configured, false);
  assert.equal(feed.calls.length, 0, 'no network call to the data feed');
  assert.ok(s.notes.includes(LINK_NOT_CONFIGURED_MESSAGE));
  assert.equal(s.bingRead, 1);
  assert.deepEqual(store.rows.map((r) => [r.source, r.domain, r.referringDomains, r.links]), [['bing', 'exampleplumbing.com', 1, 4]]);
  assert.equal(store.strengthRuns, 1, 'link strength scored again after a check');
});

test('runner, Essentials with Bing connected: Bing is its link check; a Bing read that does not come back is logged and put on the History (D-SEO-RII-NO-LINK-CHECK)', async () => {
  const ess = () => site({ seo_addon_tier: 'essentials', bing_api_key: null, bing_site_url: 'https://exampleplumbing.com/' });
  const ok = { getLinkCounts: async () => ({ links: [{ url: 'https://exampleplumbing.com/', count: 2 }], totalPages: 1 }), getUrlLinks: async () => ({ details: [{ url: 'https://news.org/a' }], totalPages: 1 }) };
  const read = fakeStore();
  const s = await runSeoLinkTick(fakeDb({ sites: [ess()] }), deps(okFeed(), read, { env: { BING_WMT_API_KEY: 'master' }, bing: ok }));
  assert.equal(s.bingRead, 1, 'Essentials gets the free Bing link check with the master key');
  assert.deepEqual(read.rows.map((r) => [r.source, r.domain, r.is_own]), [['bing', 'exampleplumbing.com', true]]);
  assert.equal(s.websitesChecked, 0, 'never a paid check on Essentials');

  const logs = [];
  const failed = fakeStore();
  const f = await runSeoLinkTick(fakeDb({ sites: [ess()] }), deps(okFeed(), failed, { env: { BING_WMT_API_KEY: 'master' }, bing: NO_BING, log: (m) => logs.push(m) }));
  assert.equal(f.bingRead, 0);
  assert.equal(f.bingSkipped, 1);
  assert.equal(failed.rows.length, 0, 'nothing claimed for a read that did not come back');
  assert.ok(logs.some((m) => m.includes(SITE) && /Bing links/.test(m)), `logged: ${JSON.stringify(logs)}`);
  assert.equal(failed.history.length, 1, 'one History line');
  const h = failed.history[0];
  assert.equal(h.kind, 'checks_failed');
  assert.equal(h.siteId, SITE);
  assert.equal(h.oncePerDay, true, 'held to one a day');
  assert.match(h.detail, /^Link check/, 'the once-a-day guard matches lines that start "Link check"');
  assert.match(h.detail, /https:\/\/exampleplumbing\.com\//);
  assert.match(h.detail, /added and verified in Bing Webmaster Tools/);
  assert.equal(bingFailedLine('https://x.com/', { ok: false, code: 'other', message: 'Bing said no.' }), 'Link check from Bing did not run: Bing said no. It is tried again tomorrow.');
});

test('runner, Authority switched on: the site and its competitors bought, each claimed first, cost rows before the check is written', async () => {
  const pool = fakeDb({ sites: [site({ bing_connected: 0 })], competitors: [{ seo_competitor_id: 9, domain: 'rival.com' }] });
  const store = fakeStore();
  const feed = okFeed();
  const order = [];
  const s = await runSeoLinkTick(pool, deps(feed, store, { recordCost: async (row) => { order.push(`cost:${row.endpoint}`); store.events.push('cost'); return 1; } }));
  assert.equal(s.websitesChecked, 2);
  assert.equal(feed.calls.length, 4);
  assert.deepEqual(store.events, ['claim:feed:exampleplumbing.com', 'cost', 'cost', 'fill:feed:exampleplumbing.com', 'claim:feed:rival.com', 'cost', 'cost', 'fill:feed:rival.com']);
  assert.deepEqual(store.history.map((h) => [h.kind, h.checks]), [['checks_bought', 2]]);
  assert.match(store.history[0].detail, /^Link check: 2 websites checked/);
  assert.equal(s.usd, 2 * (0.024036 + 0.024108));
});

test('runner cadence: Authority not again inside 30 days; Growth not inside 90; Essentials never', async () => {
  const feed = okFeed();
  const store = fakeStore({ rows: [{ id: 1, site_id: SITE, domain: 'exampleplumbing.com', source: 'feed', checked_for: '2026-09-20', referringDomains: 3 }] });
  const s = await runSeoLinkTick(fakeDb({ sites: [site({ bing_connected: 0 })] }), deps(feed, store));
  assert.equal(feed.calls.length, 0, 'checked 26 days ago: not due');
  assert.equal(s.notDue, 1);
  const g = fakeStore({ rows: [{ id: 1, site_id: SITE, domain: 'exampleplumbing.com', source: 'feed', checked_for: '2026-08-01', referringDomains: 3 }] });
  const sg = await runSeoLinkTick(fakeDb({ sites: [site({ bing_connected: 0, seo_addon_tier: 'growth' })] }), deps(feed, g));
  assert.equal(sg.websitesChecked, 0, 'Growth checked 76 days ago: not due');
  const e = fakeStore();
  await runSeoLinkTick(fakeDb({ sites: [site({ bing_connected: 0, seo_addon_tier: 'essentials' })] }), deps(feed, e));
  assert.equal(feed.calls.length, 0, 'Essentials buys no link checks');
});

test('runner switch: a site whose switch is off is never bought for', async () => {
  const feed = okFeed();
  const store = fakeStore();
  const s = await runSeoLinkTick(fakeDb({ sites: [site({ seo_feed_on: 0, bing_connected: 0 })] }), deps(feed, store));
  assert.equal(feed.calls.length, 0);
  assert.equal(s.switchOff, 1);
  assert.equal(store.rows.length, 0);
});

test('runner plan: a refused plan buys nothing; an undecided plan holds', async () => {
  const feed = okFeed();
  const refused = planSaying({ [LINK_FEATURE_KEY]: entry(false, { addon: 'seo' }) });
  const s = await runSeoLinkTick(fakeDb({ sites: [site({ bing_connected: 0 })] }), deps(feed, fakeStore(), { getEntitlements: refused }));
  assert.equal(s.refused, 1);
  const held = await runSeoLinkTick(fakeDb({ sites: [site({ bing_connected: 0 })] }), deps(feed, fakeStore(), { getEntitlements: async () => null }));
  assert.equal(held.held, 1);
  assert.equal(feed.calls.length, 0);
});

test('runner cap: a check that could pass the month\'s cap is not made; one History line', async () => {
  const feed = okFeed();
  const store = fakeStore();
  const s = await runSeoLinkTick(fakeDb({ sites: [site({ bing_connected: 0, seo_feed_month_cap_usd: 0.05 })], monthUsd: 0 }), deps(feed, store));
  assert.equal(feed.calls.length, 0);
  assert.equal(s.skippedCap, 1);
  assert.deepEqual(store.history.map((h) => [h.kind, h.oncePerDay]), [['skipped_cap', true]]);
  assert.match(store.history[0].detail, /past the site's cap of \$0\.05/);
});

test('runner cap: the monthly bill is read again before every website (the rank and AI runners share the cap)', async () => {
  const feed = okFeed();
  const store = fakeStore();
  const pool = fakeDb({ sites: [site({ bing_connected: 0, seo_feed_month_cap_usd: 1 })], competitors: [{ seo_competitor_id: 9, domain: 'rival.com' }], monthUsd: 0 });
  // Another runner spends while the first website is checked: the bill is now $0.99.
  const s = await runSeoLinkTick(pool, deps(feed, store, { recordCost: async () => { pool.db.monthUsd = 0.99; return 1; } }));
  assert.equal(s.websitesChecked, 1, 'the second website would take the month past $1.00');
  assert.equal(s.skippedCap, 1);
  assert.equal(feed.calls.length, 2);
});

test('own links: new and lost are null (not 0) when there is nothing to compare or the list was cut short', async () => {
  const pool = { request() { const q = { input() { return q; }, async query(t) {
    if (/seoLinks:has083/.test(t)) return { recordset: [{ ok: 1 }] };
    if (/seoLinks:own_latest/.test(t)) return { recordset: [{ tenant_id: TENANT, domain: 'exampleplumbing.com', source: 'bing', checked_for: '2026-10-16', referring_domains: 4, links: 9, new_referring_domains: null, lost_referring_domains: null }] };
    return { recordset: [] };
  } }; return q; } };
  const own = await readOwnLinks(pool, { siteId: SITE });
  assert.equal(own.referringDomains, 4);
  assert.equal(own.newDomains, null, 'a first check prints no "0 new"');
  assert.equal(own.lostDomains, null, 'nothing is called lost when it cannot be known');
  assert.equal(own.diffKnown, false);
});

test('runner: a cost row that cannot be written means the check is not used and its claim stays (not bought again tomorrow)', async () => {
  const feed = okFeed();
  const store = fakeStore();
  const s = await runSeoLinkTick(fakeDb({ sites: [site({ bing_connected: 0 })] }), deps(feed, store, { recordCost: async () => { throw new Error('db down'); } }));
  assert.equal(s.failed, 1);
  assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0].referringDomains, null, 'nothing bought was written');
  assert.ok(!store.events.some((e) => e.startsWith('fill')));
  const refused = fakeFeed(() => ({ result: {}, statusCode: 40501 }));
  const st2 = fakeStore();
  await runSeoLinkTick(fakeDb({ sites: [site({ bing_connected: 0 })] }), deps(refused, st2));
  assert.equal(st2.rows.length, 0, 'a clean refusal removes the claim');
});

test('runner: a second check diffs against the first (new and lost linking websites, ours)', async () => {
  const store = fakeStore({ rows: [{ id: 1, site_id: SITE, domain: 'exampleplumbing.com', source: 'feed', checked_for: '2026-09-10', referringDomains: 2, complete: true, domains: [{ domain: 'a.com' }, { domain: 'gone.com' }] }] });
  await runSeoLinkTick(fakeDb({ sites: [site({ bing_connected: 0 })] }), deps(okFeed(), store));
  const latest = store.rows.find((r) => r.checked_for === '2026-10-16');
  assert.deepEqual(latest.newDomains.map((d) => d.domain), ['b.com', 'c.com']);
  assert.deepEqual(latest.lostDomains.map((d) => d.domain), ['gone.com']);
});

test('runner: a database without 081 and 083 does nothing and says so', async () => {
  const feed = okFeed();
  const s = await runSeoLinkTick(fakeDb(), deps(feed, fakeStore({ installed: { switch: true, snapshot: false, strength: false, history: true } })));
  assert.equal(s.code, 'not_installed');
  assert.equal(feed.calls.length, 0);
});

// ---- routes --------------------------------------------------------------
async function serve(router, tenantId = TENANT) {
  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId }; next(); });
  app.use(router);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

test('GET /seo/competitors/links: 400 without a site, 404 for another business, the links and the formula otherwise', async () => {
  const seen = [];
  const router = createSeoLinksRouter({
    getPool: async () => ({}),
    loadSite: async (_p, tenantId, siteId) => (tenantId === TENANT ? { site_id: siteId, tenant_id: tenantId, domain: 'x.com', seo_addon_tier: 'growth' } : null),
    read: async (_p, { site: s }) => { seen.push(s.site_id); return { websites: [], linkStrengthLabel: STRENGTH_LABEL, linkStrengthFormula: { words: STRENGTH_WORDS } }; },
  });
  const s = await serve(router);
  try {
    assert.equal((await fetch(`${s.base}/seo/competitors/links`)).status, 400);
    const ok = await fetch(`${s.base}/seo/competitors/links?siteId=${SITE}`);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).linkStrengthLabel, 'Link strength (ours)');
    assert.deepEqual(seen, [SITE]);
  } finally { await s.close(); }
  const other = await serve(router, 'CCCCCCCC-1111-2222-3333-444444444444');
  try { assert.equal((await fetch(`${other.base}/seo/competitors/links?siteId=${SITE}`)).status, 404); } finally { await other.close(); }
});

test('POST /internal/seo-links/tick needs the ingest key and fails closed without one', async () => {
  const was = process.env.ARION_INGEST_KEY;
  const s = await serve(createSeoLinksTickRouter({ getPool: async () => ({}), run: async () => ({ ok: true, websitesChecked: 0 }) }));
  try {
    delete process.env.ARION_INGEST_KEY;
    assert.equal((await fetch(`${s.base}/tick`, { method: 'POST' })).status, 503);
    process.env.ARION_INGEST_KEY = 'k1';
    assert.equal((await fetch(`${s.base}/tick`, { method: 'POST', headers: { 'x-arion-ingest-key': 'nope' } })).status, 401);
    const ok = await fetch(`${s.base}/tick`, { method: 'POST', headers: { 'x-arion-ingest-key': 'k1' } });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).summary.websitesChecked, 0);
  } finally {
    if (was === undefined) delete process.env.ARION_INGEST_KEY; else process.env.ARION_INGEST_KEY = was;
    await s.close();
  }
});

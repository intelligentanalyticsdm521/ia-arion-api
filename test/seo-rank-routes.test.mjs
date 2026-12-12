/**
 * The SEO rank routes on OUR tables (routes/arion/seoRank.js +
 * lib/seoOwn/rankRead.js), served for real over HTTP with the database
 * stubbed by a fake pool that answers each statement from in-memory rows:
 *   - with readings in our tables, each route answers from them in the shape
 *     it always answered (the same parser over the same engine-block shape),
 *     marked dataSource 'ours', and never reaches the SE Ranking handler;
 *   - with none, each route passes on to the SE Ranking handler (stubbed here
 *     as routes/arion.js has it further down), so the old answer is served as
 *     before (the side by side month); ?source=se_ranking does the same;
 *   - the moved SE Ranking history and our own checks are ONE series per
 *     keyword and engine; the day both hold a reading keeps the later check;
 *   - competitors read their positions on the site's keywords, share of top
 *     10, moves and the content gap from our readings; link strength is ours
 *     and a dash (null) until the link checks fill it, never a vendor's score;
 *   - routes/arion.js mounts the router after the SEO gate and before the old
 *     handlers, and Market Monitor's moves read our readings first.
 *
 * Mutations: node scripts/dev/seo-rank-mutation-check.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { buildSeoRankRouter } from '../routes/arion/seoRank.js';
import { createRankRowsCache } from '../lib/seoOwn/rankRead.js';
import { positionsToBlocks, analyseCompetitors, readCompetitorMoves, ourEngineMeta } from '../lib/seoOwn/rankRead.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TENANT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SITE = '11111111-2222-4333-8444-555555555555';
const NOW = new Date('2026-10-16T12:00:00Z');
const at = (d, h = 6) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00Z`);

const KW = [
  { seo_keyword_id: '101', keyword: 'emergency plumber' },
  { seo_keyword_id: '102', keyword: 'water heater repair' },
];
const own = (kw, engine, day, position, source, h = 6, extra = {}) => ({
  seo_keyword_id: kw, keyword: KW.find((k) => k.seo_keyword_id === kw).keyword, engine, place_key: '',
  competitor_domain: null, checked_for: new Date(`${day}T00:00:00Z`), checked_at: at(day, h), position, landing_url: null,
  volume: null, cpc: null, competition: null, source, ...extra,
});
const comp = (domain, kw, engine, day, position) => ({ ...own(kw, engine, day, position, 'feed'), competitor_domain: domain });

/** Readings: keyword 101 on Google desktop is moved history then our checks; both hold 10-08. */
function rows() {
  return [
    own('101', 'google_desktop', '2026-09-20', 8, 'se_ranking_history'),
    own('101', 'google_desktop', '2026-10-01', 6, 'se_ranking_history'),
    own('101', 'google_desktop', '2026-10-08', 5, 'se_ranking_history', 0),
    own('101', 'google_desktop', '2026-10-08', 4, 'feed', 9, { landing_url: 'https://site.test/plumbing' }),
    own('101', 'google_desktop', '2026-10-15', 3, 'feed', 6, { landing_url: 'https://site.test/plumbing' }),
    own('102', 'google_desktop', '2026-10-15', null, 'feed'),
    own('102', 'bing_desktop', '2026-10-15', 12, 'feed'),
    // the prior 30 days
    own('101', 'google_desktop', '2026-09-01', 9, 'se_ranking_history'),
    own('102', 'bing_desktop', '2026-09-01', 15, 'se_ranking_history'),
    // competitors
    comp('rival.test', '101', 'google_desktop', '2026-10-01', 2),
    comp('rival.test', '101', 'google_desktop', '2026-10-15', 1),
    comp('rival.test', '102', 'google_desktop', '2026-10-15', 7),
    comp('other.test', '101', 'google_desktop', '2026-10-15', 15),
  ];
}
const COMPETITORS = [
  { seo_competitor_id: '7', domain: 'rival.test', display_name: null, source: 'se_ranking', created_at: at('2026-01-02') },
  { seo_competitor_id: '8', domain: 'other.test', display_name: null, source: 'by_hand', created_at: at('2026-02-03') },
];

/** A pool that answers each statement the readers send from in-memory rows. */
function fakePool({ positions = rows(), keywords = KW, competitors = COMPETITORS } = {}) {
  const calls = [];
  return {
    calls,
    request() {
      const inputs = {};
      const r = {
        input(name, _t, v) { inputs[name] = v; return r; },
        async query(text) {
          const q = String(text);
          calls.push({ q, inputs: { ...inputs } });
          assert.equal(inputs.tenantId, TENANT, 'every read names the business');
          assert.equal(inputs.siteId, SITE, 'every read names the site');
          assert.match(q, /tenant_id = @tenantId/, 'every statement is scoped by the business in SQL');
          const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
          // The "has our checks read it" questions: the SQL names source 'feed' or the fake counts every row.
          const feedOnly = (p) => !/source = N'feed'/.test(q) || p.source === 'feed';
          if (/has_rows FROM arion\.seo_position[\s\S]*competitor_domain IS NULL/.test(q)) return { recordset: positions.some((p) => !p.competitor_domain && feedOnly(p)) ? [{ has_rows: 1 }] : [] };
          if (/has_rows FROM arion\.seo_position[\s\S]*competitor_domain IS NOT NULL/.test(q)) return { recordset: positions.some((p) => p.competitor_domain && feedOnly(p)) ? [{ has_rows: 1 }] : [] };
          if (/has_rows FROM arion\.seo_competitor/.test(q)) {
            const read = !/competitor_domain IS NOT NULL/.test(q) || positions.some((p) => p.competitor_domain && feedOnly(p));
            return { recordset: competitors.length && read ? [{ has_rows: 1 }] : [] };
          }
          if (/SELECT seo_keyword_id, keyword FROM arion\.seo_keyword/.test(q)) return { recordset: keywords };
          if (/FROM arion\.seo_competitor[\s\S]*ORDER BY domain/.test(q)) return { recordset: competitors };
          if (/p\.checked_for <= @end/.test(q)) {
            assert.match(q, /p\.competitor_domain IS NULL/);
            assert.match(q, /k\.status = N'active'/, 'active keywords only');
            return { recordset: positions.filter((p) => !p.competitor_domain && day(p.checked_for) >= day(inputs.start) && day(p.checked_for) <= day(inputs.end)) };
          }
          if (/competitor_domain = LOWER\(p\.competitor_domain\)/.test(q)) assert.match(q, /k\.status = N'active'/, 'active keywords only');
          if (/competitor_domain = LOWER\(p\.competitor_domain\)/.test(q)) return { recordset: positions.filter((p) => day(p.checked_for) >= day(inputs.start)) };
          if (/FROM arion\.seo_audit_run/.test(q)) return { recordset: [{ score: 81, pages_crawled: 38, errors_found: 3, warnings_found: 5, notices_found: 9, finished_at: at('2026-10-14') }] };
          if (/keywords_active =/.test(q)) {
            return { recordsets: [[{ keywords_active: 2, keywords_all: 3, competitors_active: 2 }], [
              { source: 'se_ranking_history', readings: 6, own_readings: 6, first_day: at('2026-09-01'), last_day: at('2026-10-08'), recent: 4 },
              { source: 'feed', readings: 7, own_readings: 4, first_day: at('2026-10-08'), last_day: at('2026-10-15'), recent: 7 },
            ]] };
          }
          throw new Error(`fake pool: no answer for ${q.slice(0, 120)}`);
        },
      };
      return r;
    },
  };
}

const SITE_ROW = { site_id: SITE, tenant_id: TENANT, domain: 'site.test', seo_addon_tier: 'growth', se_ranking_project_id: '555' };

async function serve(pool, { site = SITE_ROW } = {}) {
  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; next(); });
  const seo = express.Router();
  seo.use(buildSeoRankRouter({
    rowsCache: createRankRowsCache({ ttlMs: 0 }),
    getPool: async () => pool,
    loadSite: async (_p, t, s) => (t === TENANT && s === SITE ? site : null),
    readAiCards: async () => [{ engineId: 'google_ai_overview', checked: false, source: 'ours' }],
    readOwnLinks: async () => ({ checkedOn: '2026-10-10', referringDomains: 4, newDomains: 1, lostDomains: 0 }),
    toSiteSummary: (row) => ({ siteId: row.site_id, primaryDomain: row.domain }),
    now: () => NOW,
    env: {},
  }));
  // what routes/arion.js has further down: the SE Ranking reads
  for (const p of ['/seo', '/seo/rankings', '/seo/overview', '/seo/keyword/:keywordId', '/seo/competitors', '/seo/decay', '/seo/diagnostic']) {
    seo.get(p, (req, res) => res.json({ old: true, path: p, source: req.query.source || null }));
  }
  app.use('/arion', seo);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/arion`;
  const get = async (p) => { const r = await fetch(base + p); return { status: r.status, body: await r.json() }; };
  return { get, close: () => new Promise((r) => server.close(r)) };
}

const ROUTES = [
  '/seo?siteId=' + SITE,
  '/seo/rankings?siteId=' + SITE,
  '/seo/overview?siteId=' + SITE,
  '/seo/keyword/101?siteId=' + SITE,
  '/seo/competitors?siteId=' + SITE,
  '/seo/decay?siteId=' + SITE,
  '/seo/diagnostic?siteId=' + SITE,
];

test('a site with no readings in our tables: every route passes on to the SE Ranking reads, unchanged', async () => {
  const srv = await serve(fakePool({ positions: [], competitors: [] }));
  try {
    for (const p of ROUTES) {
      const r = await srv.get(p);
      assert.equal(r.status, 200, p);
      assert.equal(r.body.old, true, `${p} reaches the old handler`);
    }
  } finally { await srv.close(); }
});

test('a site with only the moved history (no check of ours yet): every route passes on to the SE Ranking reads, so the page does not freeze on the day of the copy', async () => {
  const pool = fakePool({ positions: rows().filter((p) => p.source !== 'feed').concat(
    rows().filter((p) => p.competitor_domain).map((p) => ({ ...p, source: 'se_ranking_history' }))) });
  const srv = await serve(pool);
  try {
    for (const p of ROUTES) {
      const r = await srv.get(p);
      assert.equal(r.status, 200, p);
      assert.equal(r.body.old, true, `${p} reaches the old handler`);
    }
  } finally { await srv.close(); }
});

test('?source=se_ranking reaches the SE Ranking reads even for a site with our readings', async () => {
  const pool = fakePool();
  const srv = await serve(pool);
  try {
    for (const p of ROUTES) {
      const r = await srv.get(`${p}&source=se_ranking`);
      assert.equal(r.body.old, true, p);
      assert.equal(r.body.source, 'se_ranking');
    }
    assert.equal(pool.calls.length, 0, 'nothing of ours is read');
  } finally { await srv.close(); }
});

test('a site with our readings: every route answers from them, never from the SE Ranking handler', async () => {
  const srv = await serve(fakePool());
  try {
    for (const p of ROUTES) {
      const r = await srv.get(p);
      assert.equal(r.status, 200, p);
      assert.equal(r.body.old, undefined, `${p} answered by our tables`);
      assert.equal(r.body.dataSource, 'ours', p);
    }
  } finally { await srv.close(); }
});

test('rankings: the same shape, and history plus our checks are one series per keyword and engine', async () => {
  const srv = await serve(fakePool());
  try {
    const { body } = await srv.get(`/seo/rankings?siteId=${SITE}&range=30d`);
    assert.deepEqual(Object.keys(body).sort(), ['connected', 'dataSource', 'distributionSeries', 'engines', 'filters', 'keywords', 'projectId', 'range', 'stats', 'upstreamError'].sort());
    assert.equal(body.connected, true);
    assert.equal(body.upstreamError, null);
    assert.deepEqual(body.engines.availableIds, ['bing_desktop', 'google_desktop']);
    assert.deepEqual(body.engines.metadata.map((m) => m.label).sort(), ['Bing', 'Google Desktop']);
    assert.equal(body.stats.current.totalKeywords, 2);
    const plumber = body.keywords.find((k) => k.keyword === 'emergency plumber');
    assert.deepEqual(Object.keys(plumber).sort(), ['cpc', 'competition', 'currentPosition', 'difficulty', 'engineCount', 'enginesNotRanking', 'keyword', 'keywordId', 'perEngine', 'positionChange', 'previousPosition', 'rankingEngineCount', 'searchVolume', 'url'].sort());
    assert.equal(plumber.keywordId, 101);
    const google = plumber.perEngine.filter((e) => e.engineId === 'google_desktop');
    assert.equal(google.length, 1, 'one series on Google desktop, whatever the source');
    assert.deepEqual(google[0].series.map((s) => [s.date, s.pos]), [['2026-09-20', 8], ['2026-10-01', 6], ['2026-10-08', 4], ['2026-10-15', 3]],
      'the moved history and our checks in one line; the overlap day keeps the later check (4, not 5)');
    assert.equal(google[0].positionChange, 5, 'from 8 at the start of the range to 3 at the end');
    assert.equal(plumber.currentPosition, 5, 'average of 8, 6, 4, 3');
    assert.equal(plumber.url, 'https://site.test/plumbing');
    assert.deepEqual(plumber.enginesNotRanking.map((e) => e.engineId), ['bing_desktop'], 'listed on every engine, as before');
    const heater = body.keywords.find((k) => k.keyword === 'water heater repair');
    assert.equal(heater.currentPosition, 12, 'not found on Google (null) and 12 on Bing');
    assert.ok(body.distributionSeries.some((d) => d.date === '2026-10-15'));
    assert.equal(body.stats.prior.totalKeywords, 2);
  } finally { await srv.close(); }
});

test('rankings: the provider filter reads our engine labels', async () => {
  const srv = await serve(fakePool());
  try {
    const { body } = await srv.get(`/seo/rankings?siteId=${SITE}&provider=bing`);
    assert.deepEqual(body.engines.filteredIds, ['bing_desktop']);
    assert.equal(body.keywords.find((k) => k.keyword === 'emergency plumber').currentPosition, null);
    const mobile = await srv.get(`/seo/rankings?siteId=${SITE}&provider=google&device=desktop`);
    assert.deepEqual(mobile.body.engines.filteredIds, ['google_desktop']);
  } finally { await srv.close(); }
});

test('overview: engine cards from our engines, our AI cards, movers and the distribution', async () => {
  const srv = await serve(fakePool());
  try {
    const { body } = await srv.get(`/seo/overview?siteId=${SITE}`);
    assert.deepEqual(Object.keys(body).sort(), ['connected', 'dataSource', 'distributionSeries', 'engines', 'heroCards', 'movers', 'projectId', 'range', 'stats'].sort());
    assert.deepEqual(body.heroCards.standard.map((c) => c.label).sort(), ['Bing', 'Google Desktop']);
    assert.equal(body.heroCards.ai[0].source, 'ours');
    assert.equal(body.movers.jumped[0].keyword, 'emergency plumber');
    const g = body.heroCards.standard.find((c) => c.engineId === 'google_desktop');
    assert.equal(g.current.top10Count, 1);
  } finally { await srv.close(); }
});

test('keyword detail: one keyword by our id; a keyword not on the site is 404', async () => {
  const srv = await serve(fakePool());
  try {
    const ok = await srv.get(`/seo/keyword/101?siteId=${SITE}`);
    assert.equal(ok.body.keyword.keyword, 'emergency plumber');
    assert.deepEqual(Object.keys(ok.body).sort(), ['connected', 'dataSource', 'keyword', 'projectId', 'range']);
    const missing = await srv.get(`/seo/keyword/999?siteId=${SITE}`);
    assert.equal(missing.status, 404);
  } finally { await srv.close(); }
});

test('landing (GET /seo): our numbers, the audit from our crawl, the upsell left to the old handler without an add-on', async () => {
  const srv = await serve(fakePool());
  try {
    const { body } = await srv.get(`/seo?siteId=${SITE}`);
    assert.equal(body.connected, true);
    assert.equal(body.snapshot.trackedKeywords, 2);
    assert.equal(body.snapshot.trackedCompetitors, 2);
    assert.equal(body.snapshot.auditScore, 81);
    assert.equal(body.snapshot.top10Count, 1);
    assert.deepEqual(body.snapshot.ownLinks, { checkedOn: '2026-10-10', referringDomains: 4, newDomains: 1, lostDomains: 0 });
    assert.deepEqual(body.breakdowns.competitors.map((c) => c.url), ['https://rival.test', 'https://other.test']);
    assert.equal(body.breakdowns.opportunities[0].keyword, 'water heater repair', '12th: one push from page one');
  } finally { await srv.close(); }
  const noAddon = await serve(fakePool(), { site: { ...SITE_ROW, seo_addon_tier: null } });
  try {
    assert.equal((await noAddon.get(`/seo?siteId=${SITE}`)).body.old, true);
  } finally { await noAddon.close(); }
});

test('competitors: their positions on your keywords, share of top 10, moves and the content gap, from our readings', async () => {
  const srv = await serve(fakePool());
  try {
    const { body } = await srv.get(`/seo/competitors?siteId=${SITE}`);
    assert.equal(body.connected, true);
    assert.equal(body.competitorLimit, 5, 'Growth watches five');
    const rival = body.competitors.find((c) => c.domain === 'rival.test');
    assert.equal(rival.keywords, 2);
    assert.equal(rival.top10, 2);
    assert.equal(rival.avgPosition, 4);
    assert.deepEqual(rival.moves, { up: 1, down: 0 });
    assert.equal(rival.domainTrust, null, 'no vendor score');
    assert.equal(rival.url, 'https://rival.test', 'a link that opens the competitor (the page puts it in href)');
    assert.equal(rival.linkStrength, null, 'link strength is ours and a dash until the link checks');
    assert.equal(body.ourLinkStrength, null);
    assert.equal(body.linkStrengthLabel, 'Link strength (ours)');
    // page-one places: the site 1 (101 at 3), rival 2, other 0 -> 3
    assert.equal(body.shareOfTop10.places, 3);
    assert.equal(body.shareOfTop10.you, 33.3);
    assert.equal(rival.shareOfTop10, 66.7);
    assert.equal(body.competitors.find((c) => c.domain === 'other.test').shareOfTop10, 0);
    assert.deepEqual(body.contentGap.map((g) => [g.keyword, g.ourPosition, g.competitorPositions]), [
      ['water heater repair', 12, [{ domain: 'rival.test', position: 7 }]],
    ], 'rival on page one where the site is not (12 on Bing is its best)');
    assert.deepEqual(rival.positions.find((p) => p.keyword === 'emergency plumber'), { keywordId: '101', keyword: 'emergency plumber', position: 1, ourPosition: 3 });
  } finally { await srv.close(); }
});

test('competitors: a site with no competitor in our tables passes on to the SE Ranking read', async () => {
  const srv = await serve(fakePool({ competitors: [] }));
  try {
    assert.equal((await srv.get(`/seo/competitors?siteId=${SITE}`)).body.old, true);
  } finally { await srv.close(); }
});

test('decay: a keyword whose best position worsened by three or more, from our readings', async () => {
  // 102 on Bing: best 15 in the prior 30 days, 20 now -> worse by 5.
  const positions = [...rows(), own('102', 'bing_desktop', '2026-10-15', 20, 'feed', 7)].filter((p) => !(p.seo_keyword_id === '102' && p.engine === 'bing_desktop' && p.position === 12));
  const srv = await serve(fakePool({ positions }));
  try {
    const { body } = await srv.get(`/seo/decay?siteId=${SITE}`);
    assert.deepEqual(body.decaying.map((d) => [d.keyword, d.priorPosition, d.currentPosition, d.change]), [['water heater repair', 15, 20, 5]]);
  } finally { await srv.close(); }
});

test('diagnostic: what our tables hold, in the rows the panel prints; no vendor call', async () => {
  const srv = await serve(fakePool());
  try {
    const { body } = await srv.get(`/seo/diagnostic?siteId=${SITE}`);
    assert.equal(body.env.base, 'our tables');
    assert.equal(body.env.rankChecksConfigured, false);
    assert.equal(body.results.ourKeywords.count, 2);
    assert.equal(body.results.ourChecks.count, 7);
    assert.equal(body.results.movedHistory.sample.lastDay, '2026-10-08');
  } finally { await srv.close(); }
});

test('a site another business owns is 404 and nothing of ours is read', async () => {
  const pool = fakePool();
  const srv = await serve(pool, { site: null });
  try {
    for (const p of ROUTES) assert.equal((await srv.get(p)).status, 404, p);
    assert.equal(pool.calls.length, 0);
  } finally { await srv.close(); }
});

test('positionsToBlocks: one block per engine (and place), keywords on every block, pos 0 for not found', () => {
  const { blocks, engineIds, engineMetaById } = positionsToBlocks([
    own('101', 'google_desktop', '2026-10-01', 4, 'se_ranking_history'),
    own('101', 'google_desktop', '2026-10-08', null, 'feed'),
    { ...own('102', 'google_local', '2026-10-08', 2, 'feed'), place_key: 'Ankeny, IA' },
  ], KW);
  assert.deepEqual(engineIds, ['google_desktop', 'google_local@Ankeny, IA']);
  const g = blocks.find((b) => b.site_engine_id === 'google_desktop');
  assert.deepEqual(g.keywords.map((k) => [k.id, k.positions.map((p) => p.pos)]), [['101', [4, 0]], ['102', []]]);
  assert.equal(engineMetaById['google_local@Ankeny, IA'].region, 'Ankeny, IA');
  assert.equal(ourEngineMeta('google_mobile').device, 'mobile');
  assert.equal(ourEngineMeta('bing_desktop').name, 'Bing');
});

test('analyseCompetitors: a competitor never read is null (not zero) on every figure', () => {
  const a = analyseCompetitors({ rows: [own('101', 'google_desktop', '2026-10-15', 3, 'feed')], competitors: [COMPETITORS[0]], keywords: KW });
  const c = a.competitors[0];
  assert.equal(c.keywords, null);
  assert.equal(c.visibility, null);
  assert.equal(c.shareOfTop10, null);
  assert.equal(a.shareOfTop10.you, 100);
});

test('Market Monitor moves: our readings when our checks have read the competitors, else the old history table', async () => {
  const sent = [];
  const pool = (hasOurs) => ({
    request() {
      const r = { input() { return r; }, async query(q) {
        sent.push(String(q));
        if (/has_rows/.test(q)) {
          assert.match(q, /competitor_domain IS NOT NULL\s+AND source = N'feed'/, 'only our checks move Market Monitor, never the copied history alone');
          return { recordset: hasOurs ? [{ has_rows: 1 }] : [] };
        }
        if (/FROM arion\.seo_position p/.test(q)) {
          assert.match(q, /p\.checked_for >= @start/, 'one plain read of the window, no window functions on the throttled database');
          assert.doesNotMatch(q, /ROW_NUMBER/);
          return { recordset: [comp('rival.test', '101', 'google_desktop', '2026-10-01', 12), comp('rival.test', '101', 'google_desktop', '2026-10-08', 9), comp('rival.test', '101', 'google_desktop', '2026-10-15', 4), comp('other.test', '101', 'google_desktop', '2026-10-01', 5), comp('other.test', '101', 'google_desktop', '2026-10-15', 3), own('101', 'google_desktop', '2026-10-15', 3, 'feed')] };
        }
        return { recordset: [{ keyword_id: '101', keyword: 'emergency plumber', competitor_domain: 'rival.test', site_engine_id: 'google_desktop', first_position: 12, last_position: 4, position_change: 8, first_date: at('2026-10-01'), last_date: at('2026-10-15') }] };
      } };
      return r;
    },
  });
  const ours = await readCompetitorMoves(pool(true), { tenantId: TENANT, siteId: SITE, windowDays: 30, rowsCache: createRankRowsCache({ ttlMs: 0 }), now: () => NOW });
  assert.equal(ours.source, 'ours');
  assert.match(sent[1], /FROM arion\.seo_position p/);
  assert.doesNotMatch(sent[1], /se_ranking_position_history/);
  assert.deepEqual(ours.moves, [{ keywordId: '101', keyword: 'emergency plumber', competitorDomain: 'rival.test', engineId: 'google_desktop', firstPosition: 12, lastPosition: 4, positionChange: 8, direction: 'up', firstDate: new Date('2026-10-01T00:00:00Z'), lastDate: new Date('2026-10-15T00:00:00Z') }], 'rival moved 8 up; other.test moved 2: under five places, not listed');
  sent.length = 0;
  const old = await readCompetitorMoves(pool(false), { tenantId: TENANT, siteId: SITE, windowDays: 30 });
  assert.equal(old.source, 'se_ranking_history');
  assert.match(sent[1], /FROM arion\.se_ranking_position_history/);
});

test('routes/arion.js mounts the rank router after the SEO gate and before the SE Ranking handlers; the moved helpers live in one place', () => {
  const src = fs.readFileSync(path.join(ROOT, 'routes', 'arion.js'), 'utf8');
  const gate = src.indexOf("router.use('/seo', requireSeoAddon());");
  const mount = src.indexOf('router.use(buildSeoRankRouter({ loadSite: getSiteForTenant, toSiteSummary }));');
  const oldRankings = src.indexOf("router.get('/seo/rankings'");
  const oldCompetitors = src.indexOf("router.get('/seo/competitors'");
  assert.ok(gate > 0 && mount > gate, 'after the gate');
  assert.ok(mount < oldRankings && mount < oldCompetitors, 'before the old handlers');
  assert.doesNotMatch(src, /function buildDistributionSeries\(/, 'moved to lib/seoOwn/rankShape.js');
  assert.doesNotMatch(src, /function toMoverRow\(/, 'moved to lib/seoOwn/rankShape.js');
  assert.match(src, /const movesRead = linksOnly \? \{ moves: \[\], source: null \} : await readCompetitorMoves\(pool, \{ tenantId, siteId, windowDays \}\);/);
  const start = src.indexOf("router.get(['/seo/market-monitor', '/seo/links-watch']");
  assert.ok(start > 0, 'one handler answers Market Monitor and the Links tab');
  assert.doesNotMatch(src.slice(start, src.indexOf('// ── 2. Backlinks')), /se_ranking_position_history/, 'the moves SQL moved into the reader');
});

test('the Links tab of Links & Mentions (/seo/links-watch, Growth; Brandon 22 Oct 2026) never carries the Authority half of Market Monitor', () => {
  const src = fs.readFileSync(path.join(ROOT, 'routes', 'arion.js'), 'utf8');
  const start = src.indexOf("router.get(['/seo/market-monitor', '/seo/links-watch']");
  const body = src.slice(start, src.indexOf('// Market Monitor — Watchlist management', start));
  assert.match(body, /const linksOnly = req\.path === '\/seo\/links-watch';/);
  assert.match(body, /const movesRead = linksOnly \? \{ moves: \[\], source: null \} :/, 'no competitor moves on the Links tab');
  assert.match(body, /const pcRes = linksOnly \? \{ recordset: \[\] \} :/, 'no page changes on the Links tab');
});

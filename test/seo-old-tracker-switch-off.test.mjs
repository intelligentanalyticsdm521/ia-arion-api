// The older handlers that ask the old rank tracker, and what they do for a site
// switched off it (lib/seoOwn/switchOff.js isSwitchedOff; arion.site
// .seo_se_ranking_off_at, migration 085), plus Competitors > Add on OUR table
// first (routes/arion/seoCompetitorWrite.js) and the Insights backlinks
// series on our link checks (lib/insightsSnapshot.js aggregateBacklinksMonthly).
//
// Every route runs for real over HTTP (express) with stand-ins for the
// database and for the old tracker. For a switched-off site the old tracker's
// stand-in FAILS THE TEST if it is called, and the old handler mounted after
// ours fails the test if the request reaches it.
//
// MUTATIONS (run by hand 2026-10-16 with a script in the session scratchpad;
// each RED, restored, GREEN): listed in the run's results.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createSeoCompetitorWriteRouter, WORDS, oldTrackerRefusalWords } from '../routes/arion/seoCompetitorWrite.js';
import { cleanCompetitorDomain, sameWebsite, addOurCompetitor } from '../lib/seoOwn/competitorWrite.js';
import { createSeoAiRouter, AI_SETUP_OURS_WORDS } from '../routes/arion/seoAi.js';
import { createSeoAuditRouter } from '../routes/arion/seoAudit.js';
import { createAuditSeoRepo } from '../lib/auditSeoRead.js';
import { competitorPageSuggestions, oldTrackerOn } from '../lib/seoOwn/competitorPageSuggestions.js';
import { keywordDataFor, NO_OWN_DATA_YET_WORDS } from '../lib/seoOwn/keywordResearchData.js';
import { aggregateBacklinksMonthly, ownLinkMonthRows, dropStaleLinkMonthRows } from '../lib/insightsSnapshot.js';
import { competitorLimitFor } from '../lib/seoOwn/limits.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TENANT = 'aaaaaaaa-0000-4000-8000-0000000000c1';
const SITE = 'aaaaaaaa-1111-4111-8111-0000000000c1';
const OFF_AT = new Date('2026-10-10T00:00:00Z');
const VENDOR = /SE ?Ranking|seranking/i;

const site = (extra = {}) => ({ site_id: SITE, tenant_id: TENANT, domain: 'mine.test', seo_addon_tier: 'growth', se_ranking_project_id: '2465230', seo_se_ranking_off_at: null, ...extra });
const offSite = (extra = {}) => site({ seo_se_ranking_off_at: OFF_AT, ...extra });

function quiet() {
  const e = console.error; const w = console.warn;
  console.error = () => {}; console.warn = () => {};
  return () => { console.error = e; console.warn = w; };
}

async function call(app, method, p, body) {
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const restore = quiet();
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/arion${p}`, {
      method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  } finally { restore(); server.close(); }
}

/** The old tracker's stand-in. fail: throws; forbid: fails the test when called. */
function oldTracker({ fail = false, forbid = false, list = [], addStatus = 200 } = {}) {
  const calls = [];
  const raw = async (method, p, body) => {
    calls.push([method, p, body]);
    if (forbid) assert.fail(`the old tracker was called for a switched-off site: ${method} ${p}`);
    if (fail) throw new Error('the old tracker is down');
    if (method === 'GET' && p.startsWith('/competitors/site/')) return { ok: true, data: list };
    if (method === 'GET' && p.endsWith('/positions')) return { ok: true, data: [{ site_engine_id: 77 }] };
    if (method === 'POST') return addStatus === 200 ? { ok: true, status: 200, data: { id: 9001, domain: body.url, visibility: 4.2 } } : { ok: false, status: addStatus, errorText: 'SE Ranking says no: {"error":"bad url"}' };
    return { ok: false, status: 404 };
  };
  raw.calls = calls;
  return raw;
}

/** Our table's stand-in (lib/seoOwn/competitorWrite.js), recorded. */
function ourTable({ outcome = 'added', fail = false } = {}) {
  const calls = [];
  return {
    calls,
    cleanCompetitorDomain,
    addOurCompetitor: async (pool, p) => { calls.push(['add', p.domain, p.cap]); if (fail) throw new Error('db down'); return { outcome, competitorId: outcome === 'full' ? null : '41' }; },
    stampVendorCompetitorId: async (pool, p) => { calls.push(['stamp', p.competitorId, p.vendorId]); return 1; },
  };
}

function competitorApp({ siteRow, cw, oldRaw }) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; req.user = { userId: null }; next(); });
  app.use('/arion', createSeoCompetitorWriteRouter({ getPool: async () => ({}), loadSite: async () => siteRow, cw, oldRaw }));
  return app;
}

// -- (1) Competitors > Add ------------------------------------------------

test('competitor add: ours is written first, even when the old tracker is down, and the answer names no vendor', async () => {
  const cw = ourTable();
  const oldRaw = oldTracker({ fail: true });
  const r = await call(competitorApp({ siteRow: site(), cw, oldRaw }), 'POST', '/seo/competitors/add', { siteId: SITE, domain: 'HTTPS://Rival.Test/about' });
  assert.equal(r.status, 200);
  assert.deepEqual(cw.calls[0], ['add', 'rival.test', competitorLimitFor('growth')], 'ours, cleaned, with the plan limit');
  assert.equal(r.body.ours.ok, true);
  assert.equal(r.body.vendor.ok, false);
  assert.equal(r.body.vendor.message, WORDS.oldUnreachable);
  assert.ok(oldRaw.calls.length > 0, 'the old tracker was asked too');
  assert.equal(r.body.competitor.domain, 'rival.test');
  assert.equal(r.body.competitor.id, 41, 'our id when the old tracker gave none');
  assert.doesNotMatch(JSON.stringify(r.body), VENDOR);
});

test('competitor add: both written, the old id stamped on ours after', async () => {
  const cw = ourTable();
  const r = await call(competitorApp({ siteRow: site(), cw, oldRaw: oldTracker() }), 'POST', '/seo/competitors/add', { siteId: SITE, domain: 'rival.test' });
  assert.equal(r.status, 200);
  assert.equal(r.body.vendor.ok, true);
  assert.deepEqual(cw.calls.map((c) => c[0]), ['add', 'stamp']);
  assert.deepEqual(cw.calls[1], ['stamp', '41', 9001]);
  assert.equal(r.body.competitor.id, 9001);
  assert.equal(r.body.message, WORDS.added('rival.test'));
});

test('competitor add: a switched-off site writes ours and never calls the old tracker', async () => {
  const cw = ourTable();
  const oldRaw = oldTracker({ forbid: true });
  const r = await call(competitorApp({ siteRow: offSite(), cw, oldRaw }), 'POST', '/seo/competitors/add', { siteId: SITE, domain: 'rival.test' });
  assert.equal(r.status, 200);
  assert.equal(oldRaw.calls.length, 0);
  assert.equal(r.body.vendor.skipped, 'switched_off');
  assert.equal(cw.calls[0][0], 'add');
});

test('competitor add: no project there: ours is written and the answer says the old tracker is not set up', async () => {
  const cw = ourTable();
  const oldRaw = oldTracker({ forbid: true });
  const r = await call(competitorApp({ siteRow: site({ se_ranking_project_id: null }), cw, oldRaw }), 'POST', '/seo/competitors/add', { siteId: SITE, domain: 'rival.test' });
  assert.equal(r.status, 200);
  assert.equal(r.body.vendor.message, 'The old rank tracker is not set up for this website, so only our own checks watch this competitor.');
  assert.equal(cw.calls[0][0], 'add');
});

test('competitor add: the old tracker refusing is said in plain words, never its own text; ours stays', async () => {
  const cw = ourTable();
  const r = await call(competitorApp({ siteRow: site(), cw, oldRaw: oldTracker({ addStatus: 400 }) }), 'POST', '/seo/competitors/add', { siteId: SITE, domain: 'rival.test' });
  assert.equal(r.status, 200);
  assert.equal(r.body.vendor.message, 'The old rank tracker refused it: it did not accept that web address.');
  assert.doesNotMatch(JSON.stringify(r.body), VENDOR);
  assert.equal(r.body.ours.ok, true);
});

test('competitor add: the limit, an address already watched, no plan, and both writes failing', async () => {
  const full = await call(competitorApp({ siteRow: site(), cw: ourTable({ outcome: 'full' }), oldRaw: oldTracker({ forbid: true }) }), 'POST', '/seo/competitors/add', { siteId: SITE, domain: 'rival.test' });
  assert.equal(full.status, 400);
  assert.equal(full.body.error.code, 'COMPETITOR_LIMIT_REACHED');
  const dup = await call(competitorApp({ siteRow: site(), cw: ourTable({ outcome: 'exists' }), oldRaw: oldTracker({ list: [{ url: 'https://www.rival.test/' }] }) }), 'POST', '/seo/competitors/add', { siteId: SITE, domain: 'rival.test' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.message, WORDS.already('rival.test'));
  const noPlan = await call(competitorApp({ siteRow: site({ seo_addon_tier: null }), cw: ourTable(), oldRaw: oldTracker({ forbid: true }) }), 'POST', '/seo/competitors/add', { siteId: SITE, domain: 'rival.test' });
  assert.equal(noPlan.status, 403);
  const both = await call(competitorApp({ siteRow: site(), cw: ourTable({ fail: true }), oldRaw: oldTracker({ fail: true }) }), 'POST', '/seo/competitors/add', { siteId: SITE, domain: 'rival.test' });
  assert.equal(both.status, 500);
  assert.equal(both.body.error.message, WORDS.notWritten);
  const bad = await call(competitorApp({ siteRow: site(), cw: ourTable(), oldRaw: oldTracker({ forbid: true }) }), 'POST', '/seo/competitors/add', { siteId: SITE, domain: 'not a site' });
  assert.equal(bad.status, 400);
});

test('our write: one claim per add, by hand, active, scoped by business and site, the plan limit held in the transaction', async () => {
  const seen = [];
  const pool = (outcome) => ({ request() { const inputs = {}; const q = { input(n, _t, v) { inputs[n] = v; return q; }, async query(text) { seen.push({ text, inputs }); return { recordset: outcome ? [{ outcome, seo_competitor_id: 41 }] : [] }; } }; return q; } });
  const r = await addOurCompetitor(pool('added'), { tenantId: TENANT, siteId: SITE, domain: 'https://Rival.test/', cap: 5 });
  assert.deepEqual(r, { outcome: 'added', competitorId: '41' });
  const { text, inputs } = seen[0];
  assert.deepEqual([inputs.tenantId, inputs.siteId, inputs.domain, inputs.cap], [TENANT, SITE, 'rival.test', 5]);
  assert.match(text, /WITH \(UPDLOCK, HOLDLOCK\)/);
  assert.match(text, /VALUES \(@tenantId, @siteId, @domain, N'active', N'by_hand', @userId\)/);
  assert.match(text, /ELSE IF @cap IS NOT NULL AND @active >= @cap/);
  assert.ok(text.indexOf("IF @st = N'active'") < text.indexOf('@active >= @cap'), 'an address already watched is answered before the limit');
  await assert.rejects(addOurCompetitor(pool(null), { tenantId: TENANT, siteId: SITE, domain: 'rival.test', cap: 5 }), /not written/);
  await assert.rejects(addOurCompetitor(pool('added'), { tenantId: TENANT, siteId: SITE, domain: 'nope', cap: 5 }), /unusable/);
});

test('competitor addresses: cleaned to a bare host; the same website with or without www', () => {
  assert.equal(cleanCompetitorDomain(' HTTPS://Rival.Test:443/a?b '), 'rival.test');
  assert.equal(cleanCompetitorDomain('nope'), '');
  assert.equal(cleanCompetitorDomain(''), '');
  assert.ok(sameWebsite('https://www.rival.test/', 'rival.test'));
  assert.ok(!sameWebsite('other.test', 'rival.test'));
});

test('no vendor name in any sentence these routes answer, nor in the code of routes/arion.js and the files this pass wrote', () => {
  const sentences = [
    ...Object.values(WORDS).map((w) => (typeof w === 'function' ? w('rival.test') : w)),
    ...[400, 401, 404, 409, 422, 429, 500, 503, 302].map(oldTrackerRefusalWords),
    AI_SETUP_OURS_WORDS, NO_OWN_DATA_YET_WORDS,
  ];
  for (const s of sentences) assert.doesNotMatch(s, /SE ?Ranking|seranking|tenant/i, s);
  const files = ['routes/arion.js', 'routes/arion/seoCompetitorWrite.js', 'routes/arion/seoAi.js', 'routes/arion/seoAudit.js',
    'lib/seoOwn/competitorWrite.js', 'lib/seoOwn/competitorPageSuggestions.js', 'lib/seoOwn/keywordResearchData.js'];
  for (const f of files) {
    const code = fs.readFileSync(path.join(ROOT, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((l) => !/^\s*\/\//.test(l))
      .map((l) => l.replace(/\s\/\/\s.*$/, ''));
    const hit = code.find((l) => /SE Ranking/.test(l));
    assert.equal(hit, undefined, `${f}: ${hit}`);
  }
});

test('routes/arion.js: the add moved out (replace means delete) and is mounted after the SEO gate', () => {
  const src = fs.readFileSync(path.join(ROOT, 'routes', 'arion.js'), 'utf8');
  assert.equal(src.includes("router.post('/seo/competitors/add'"), false);
  const gate = src.indexOf("router.use('/seo', requireSeoAddon());");
  const mine = src.indexOf('router.use(createSeoCompetitorWriteRouter());');
  assert.ok(gate > 0 && mine > gate);
});

// -- (2) the older handlers, switched off ---------------------------------

/** A pool answering seoAi's statements: the site row, no prompts, no answers. */
function aiPool(siteRow) {
  return {
    request() {
      const q = {
        input() { return q; },
        async query(text) {
          if (/seoAi:site/.test(text)) return { recordset: siteRow ? [siteRow] : [] };
          return { recordset: [] };
        },
      };
      return q;
    },
  };
}

function aiApp(siteRow) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.tenant = { tenantId: TENANT };
    req.seoFeature = { key: req.path.includes('/seo/ai-search') ? 'arion_seo_ai_search' : 'arion_seo_ai_prompts', met: true };
    next();
  });
  const r = express.Router();
  r.use(createSeoAiRouter({ getPool: async () => aiPool(siteRow), env: {}, now: () => new Date('2026-10-16T12:00:00Z') }));
  // what routes/arion.js has further down: the old tracker's handlers
  const oldReached = [];
  for (const [m, p] of [['get', '/seo/ai-search'], ['get', '/seo/ai-prompts'], ['post', '/seo/ai-prompts/setup']]) {
    r[m](p, (req, res) => { oldReached.push(p); res.json({ old: true }); });
  }
  app.use('/arion', r);
  app.oldReached = oldReached;
  return app;
}

test('GET /seo/ai-search, GET /seo/ai-prompts, POST /seo/ai-prompts/setup: a switched-off site is answered from our tables; the old handler is never reached', async () => {
  const app = aiApp(offSite());
  const search = await call(app, 'GET', `/seo/ai-search?siteId=${SITE}&range=30d`);
  assert.equal(search.status, 200);
  assert.equal(search.body.old, undefined);
  assert.equal(search.body.source, 'ours');
  const prompts = await call(app, 'GET', `/seo/ai-prompts?siteId=${SITE}`);
  assert.equal(prompts.status, 200);
  assert.equal(prompts.body.old, undefined);
  assert.equal(prompts.body.hasOldTracker, false);
  const setup = await call(app, 'POST', '/seo/ai-prompts/setup', { siteId: SITE });
  assert.equal(setup.status, 200);
  assert.equal(setup.body.message, AI_SETUP_OURS_WORDS);
  assert.deepEqual(setup.body.enabled, []);
  assert.deepEqual(app.oldReached, []);
});

test('the same three paths: a site not switched off passes on to the old handlers (the side by side month)', async () => {
  const app = aiApp(site());
  assert.equal((await call(app, 'GET', `/seo/ai-search?siteId=${SITE}`)).body.old, true);
  assert.equal((await call(app, 'GET', `/seo/ai-prompts?siteId=${SITE}`)).body.old, true);
  assert.equal((await call(app, 'POST', '/seo/ai-prompts/setup', { siteId: SITE })).body.old, true);
  assert.deepEqual(app.oldReached, ['/seo/ai-search', '/seo/ai-prompts', '/seo/ai-prompts/setup']);
});

function auditApp(siteRow) {
  const calls = [];
  const repo = {
    async site() { calls.push('site'); return siteRow; },
    async runs() { calls.push('runs'); return []; },
    async pages() { calls.push('pages'); return []; },
    async page() { calls.push('page'); return null; },
  };
  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; next(); });
  const r = express.Router();
  r.use('/seo/audit', createSeoAuditRouter({ repo, now: () => new Date('2026-10-16T12:00:00Z'), log: { error: () => {}, warn: () => {} } }));
  const oldReached = [];
  r.get('/seo/audit', (req, res) => { oldReached.push('audit'); res.json({ old: true }); });
  r.get('/seo/audit/page', (req, res) => { oldReached.push('page'); res.json({ old: true }); });
  app.use('/arion', r);
  return { app, calls, oldReached };
}

test('GET /seo/audit and /seo/audit/page ?source=se_ranking: a switched-off site is answered from our audit; the old reads are never reached', async () => {
  const a = auditApp(offSite());
  const audit = await call(a.app, 'GET', `/seo/audit?siteId=${SITE}&source=se_ranking`);
  assert.equal(audit.status, 200);
  assert.equal(audit.body.old, undefined);
  const page = await call(a.app, 'GET', `/seo/audit/page?siteId=${SITE}&pageId=5&source=se_ranking`);
  assert.equal(page.body.old, undefined);
  assert.equal(page.body.status, 'unavailable', 'no page of ours: the honest answer');
  assert.deepEqual(a.oldReached, []);
  assert.ok(a.calls.includes('runs'), 'our audit was read');
  const on = auditApp(site());
  assert.equal((await call(on.app, 'GET', `/seo/audit?siteId=${SITE}&source=se_ranking`)).body.old, true);
  assert.deepEqual(on.calls, ['site'], 'a site not switched off: only the switch is read, then passed on');
});

test('Market Monitor suggestions: a switched-off site never asks the old tracker, for the list or the top pages', async () => {
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(String(url));
    if (/seranking/i.test(String(url))) assert.fail(`the old tracker was called for a switched-off site: ${url}`);
    return { ok: true, text: async () => '<a href="/blog/">Blog</a>', json: async () => ({}) };
  };
  const readOurs = { hasOwnCompetitors: async () => true, readCompetitorList: async () => [{ domain: 'rival.test' }] };
  const env = { SERANKING_DATA_API_KEY: 'k' };
  const off = await competitorPageSuggestions({ pool: {}, site: offSite(), tenantId: TENANT, siteId: SITE, deps: { readOurs, oldRaw: oldTracker({ forbid: true }), fetchImpl, env, log: { warn: () => {} } } });
  assert.deepEqual(off.map((s) => s.pageUrl), ['https://rival.test/', 'https://rival.test/blog/']);
  assert.deepEqual(fetched, ['https://rival.test']);
  const none = await competitorPageSuggestions({ pool: {}, site: offSite(), tenantId: TENANT, siteId: SITE, deps: { readOurs: { hasOwnCompetitors: async () => false }, oldRaw: oldTracker({ forbid: true }), fetchImpl, env, log: { warn: () => {} } } });
  assert.deepEqual(none, [], 'no list of ours and switched off: nothing, and nothing asked');
  assert.equal(oldTrackerOn(offSite()), false);
  assert.equal(oldTrackerOn(site()), true);
});

test('Market Monitor suggestions: a site not switched off still gets the old tracker\'s top pages and list', async () => {
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(String(url));
    if (/domain\/overview/.test(String(url))) return { ok: true, json: async () => ({ top_pages: [{ url: 'https://rival.test/pricing', traffic: 50 }] }) };
    return { ok: false };
  };
  const oldRaw = async (m, p) => (p.endsWith('/positions') ? { ok: true, data: [{ site_engine_id: 3 }] } : { ok: true, data: [{ url: 'rival.test' }] });
  const out = await competitorPageSuggestions({ pool: {}, site: site(), tenantId: TENANT, siteId: SITE, deps: { readOurs: { hasOwnCompetitors: async () => false }, oldRaw, fetchImpl, env: { SERANKING_DATA_API_KEY: 'k', SERANKING_ENABLED: '1' }, log: { warn: () => {} } } });
  assert.deepEqual(out.map((s) => s.pageUrl), ['https://rival.test/', 'https://rival.test/pricing']);
  assert.ok(fetched.some((u) => /domain\/overview/.test(u)));
});

test('keyword research: a switched-off site is never sent to the earlier source; nothing of ours says so plainly', async () => {
  const earlier = async () => assert.fail('the earlier source was asked for a switched-off site');
  const ours = async () => ({ data: null, notBought: null });
  const off = await keywordDataFor({ pool: {}, site: offSite(), phrase: 'drain cleaning', deps: { ours, earlier, log: { warn: () => {} } } });
  assert.deepEqual(off, { data: null, error: null, source: null, note: NO_OWN_DATA_YET_WORDS });
  let asked = 0;
  const on = await keywordDataFor({ pool: {}, site: site(), phrase: 'drain cleaning', deps: { ours, earlier: async () => { asked++; return { overview: {} }; }, log: { warn: () => {} } } });
  assert.equal(on.source, 'earlier');
  assert.equal(asked, 1);
  const mine = await keywordDataFor({ pool: {}, site: offSite(), phrase: 'drain cleaning', deps: { ours: async () => ({ data: { overview: { volume: 10 } } }), earlier, log: { warn: () => {} } } });
  assert.equal(mine.source, 'ours');
});

test('routes/arion.js uses the moved code for the suggestions and the keyword data', () => {
  const src = fs.readFileSync(path.join(ROOT, 'routes', 'arion.js'), 'utf8');
  assert.match(src, /await competitorPageSuggestions\(\{ pool, site, tenantId, siteId \}\)/);
  assert.match(src, /await keywordDataFor\(\{ pool, site, phrase, region, limit,/);
  assert.equal(src.includes('api.seranking.com'), false, 'the top pages address lives in the moved code only');
});

// -- (3) the Insights backlinks series ------------------------------------

function insightsPool({ ownMonths = [], switchedOff = false } = {}) {
  const statements = [];
  return {
    statements,
    request() {
      const q = {
        input() { return q; },
        async query(text) {
          statements.push(text);
          if (/insights:own_link_months/.test(text)) return { recordset: ownMonths, rowsAffected: [ownMonths.length] };
          if (/insights:switched_off/.test(text)) return { recordset: [{ switched_off: switchedOff ? 1 : 0 }], rowsAffected: [1] };
          return { recordset: [], rowsAffected: [3] };
        },
      };
      return q;
    },
  };
}

const ownMonth = (pm, extra = {}) => ({ pm: new Date(`${pm}-01T00:00:00Z`), source: 'feed', checked_for: new Date(`${pm}-20T00:00:00Z`), referring_domains: 12, links: 140, referring_domains_json: JSON.stringify([{ domain: 'a.test', links: 100 }, { domain: 'B.test', links: 40 }, { domain: 'b.test', links: 1 }]), ...extra });

test('Insights backlinks: our link checks first, labelled ours; the old table is not read', async () => {
  const pool = insightsPool({ ownMonths: [ownMonth('2026-09'), ownMonth('2026-10', { source: 'bing', links: null })] });
  const n = await aggregateBacklinksMonthly(pool, site());
  assert.ok(n > 0);
  assert.equal(pool.statements.some((s) => /se_ranking_backlink_snapshot/.test(s)), false, 'the old table is not read');
  const merge = pool.statements.find((s) => /MERGE arion\.metric_monthly/.test(s));
  assert.ok(merge, 'written to the monthly table');
  assert.match(merge, /source = src\.src/, 'a month the old table wrote is relabelled ours');
  const own = pool.statements.find((s) => /insights:own_link_months/.test(s));
  assert.match(own, /ORDER BY CASE WHEN source = N''feed'' THEN 0 ELSE 1 END, checked_for DESC/, 'feed before Bing, the latest of the month');
  assert.match(own, /is_own = 1/);
});

test('Insights backlinks: our monthly rows (links left out when the check gave none, never 0)', () => {
  const rows = ownLinkMonthRows([ownMonth('2026-09'), ownMonth('2026-10', { source: 'bing', links: null, referring_domains_json: null })]);
  assert.deepEqual(rows.filter((r) => r.ym === '2026-09' && !r.dim).map((r) => [r.key, r.value]), [['backlinks', 140], ['referring_domains', 12]]);
  assert.deepEqual(rows.filter((r) => r.ym === '2026-09' && r.dim).map((r) => [r.dimv, r.value]), [['a.test', 100], ['b.test', 40]]);
  assert.deepEqual(rows.filter((r) => r.ym === '2026-10').map((r) => r.key), ['referring_domains']);
  assert.ok(rows.every((r) => r.source === 'ours'));
});

test('Insights backlinks: no check of ours: the old table while not switched off; switched off: neither', async () => {
  const on = insightsPool();
  await aggregateBacklinksMonthly(on, site());
  assert.ok(on.statements.some((s) => /se_ranking_backlink_snapshot/.test(s)), 'the old table while side by side');
  const off = insightsPool({ switchedOff: true });
  assert.equal(await aggregateBacklinksMonthly(off, site()), 0);
  assert.equal(off.statements.some((s) => /se_ranking_backlink_snapshot/.test(s)), false, 'a switched-off site never reads the old table');
  const offRow = insightsPool();
  assert.equal(await aggregateBacklinksMonthly(offRow, offSite()), 0, 'the row\'s own flag is read through isSwitchedOff');
  assert.equal(offRow.statements.some((s) => /se_ranking_backlink_snapshot/.test(s)), false);
});

test('Insights backlinks: a month our check answers keeps only our rows (the old source\'s websites and a website the latest check dropped are removed)', async () => {
  const pool = insightsPool({ ownMonths: [ownMonth('2026-09'), ownMonth('2026-10', { source: 'bing', links: null, referring_domains_json: null })] });
  await aggregateBacklinksMonthly(pool, site());
  const mergeAt = pool.statements.findIndex((s) => /MERGE arion\.metric_monthly/.test(s));
  const stale = pool.statements.filter((s) => /insights:own_link_stale/.test(s));
  assert.equal(stale.length, 2, 'one clean-up per month our check answers');
  assert.ok(pool.statements.findIndex((s) => /insights:own_link_stale/.test(s)) > mergeAt, 'ours is written before anything is dropped');
  for (const s of stale) {
    assert.match(s, /m\.tenant_id = @tid AND m\.site_id = @sid AND m\.period_month = @pm/, 'one business, one site, one month');
    assert.match(s, /metric_key IN \(N'backlinks', N'referring_domains', N'rd_backlinks'\)/, 'only the link metrics');
    assert.match(s, /NOT \(m\.source = N'ours' AND EXISTS/, 'rows this write made, labelled ours, stay');
  }
  assert.equal(pool.statements.some((s) => /se_ranking_backlink_snapshot/.test(s)), false);
});

test('Insights backlinks: the kept list per month is exactly the rows written (a month without a link count keeps no backlinks row)', async () => {
  const inputs = [];
  const pool = { request() { const q = { input(name, _t, v) { inputs.push([name, v]); return q; }, async query() { return { rowsAffected: [2] }; } }; return q; } };
  const rows = ownLinkMonthRows([ownMonth('2026-09'), ownMonth('2026-10', { source: 'bing', links: null, referring_domains_json: null })]);
  const n = await dropStaleLinkMonthRows(pool, site(), rows);
  assert.equal(n, 4);
  const keeps = inputs.filter(([k]) => k === 'keep').map(([, v]) => JSON.parse(v));
  assert.deepEqual(keeps[0], [{ k: 'backlinks', d: null }, { k: 'referring_domains', d: null }, { k: 'rd_backlinks', d: 'a.test' }, { k: 'rd_backlinks', d: 'b.test' }]);
  assert.deepEqual(keeps[1], [{ k: 'referring_domains', d: null }], 'no link count: the backlinks row of that month is dropped, never kept or 0');
  assert.deepEqual(inputs.filter(([k]) => k === 'pm').map(([, v]) => v), ['2026-09-01', '2026-10-01']);
  assert.equal(await dropStaleLinkMonthRows(pool, site(), []), 0, 'no rows of ours: nothing is dropped');
});

test('the older AI paths: a site whose switch-off cannot be read is refused, never passed on to the old handler', async () => {
  const pool = { request() { const q = { input() { return q; }, async query() { throw new Error('db down'); } }; return q; } };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; req.seoFeature = { key: req.path.includes('/seo/ai-search') ? 'arion_seo_ai_search' : 'arion_seo_ai_prompts', met: true }; next(); });
  const r = express.Router();
  r.use(createSeoAiRouter({ getPool: async () => pool, env: {} }));
  const oldReached = [];
  for (const [m, p] of [['get', '/seo/ai-search'], ['get', '/seo/ai-prompts'], ['post', '/seo/ai-prompts/setup']]) {
    r[m](p, (req, res) => { oldReached.push(p); res.json({ old: true }); });
  }
  app.use('/arion', r);
  for (const [m, p, b] of [['GET', `/seo/ai-search?siteId=${SITE}`], ['GET', `/seo/ai-prompts?siteId=${SITE}`], ['POST', '/seo/ai-prompts/setup', { siteId: SITE }]]) {
    const got = await call(app, m, p, b);
    assert.equal(got.status, 500, p);
    assert.doesNotMatch(JSON.stringify(got.body), /db down|SE ?Ranking|tenant/i);
  }
  assert.deepEqual(oldReached, []);
});

test('GET /seo/audit ?source=se_ranking: a site whose switch-off cannot be read is refused, never passed on to the old reads', async () => {
  const repo = { async site() { throw new Error('db down'); }, async runs() { return []; }, async pages() { return []; }, async page() { return null; } };
  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; next(); });
  const r = express.Router();
  r.use('/seo/audit', createSeoAuditRouter({ repo, log: { error: () => {}, warn: () => {} } }));
  const oldReached = [];
  r.get('/seo/audit', (req, res) => { oldReached.push('audit'); res.json({ old: true }); });
  r.get('/seo/audit/page', (req, res) => { oldReached.push('page'); res.json({ old: true }); });
  app.use('/arion', r);
  assert.equal((await call(app, 'GET', `/seo/audit?siteId=${SITE}&source=se_ranking`)).status, 500);
  assert.equal((await call(app, 'GET', `/seo/audit/page?siteId=${SITE}&pageId=5&source=se_ranking`)).status, 500);
  assert.deepEqual(oldReached, []);
});

test('the site audit\'s site row carries the switch-off column (without it every switched-off site would pass on to the old reads)', async () => {
  const seen = [];
  const pool = { request() { const q = { input() { return q; }, async query(text) { seen.push(text); return { recordset: [] }; } }; return q; } };
  await createAuditSeoRepo(async () => pool).site(TENANT, SITE);
  assert.match(seen[0], /\bseo_se_ranking_off_at\b/);
});

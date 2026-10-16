// test/seo-ai-routes.test.mjs — the AI Search Results and AI Prompts pages'
// routes on OUR tables (routes/arion/seoAi.js), the agency's per-client SEO
// data cost (routes/arion/seoDataCost.js) and the runner's internal door
// (routes/internal/seoAiTick.js), run over HTTP. The AI routes sit behind the
// REAL SEO gate (middleware/requireSeoAddon.js); the database is a small fake.
// Pinned:
//   · the keys: /ai-search/ours -> arion_seo_ai_search, /ai-prompts/ours -> arion_seo_ai_prompts
//   · "No check yet" when nothing was checked: no made-up zero
//   · the shape the page reads, with the answer text, the cited pages, the
//     date, the engine breakdown and current vs prior, and our formula's words
//   · the switch and the account said plainly; the weekly words
//   · prompts: five at most, added, removed, copied from the old tracker
//   · the data cost: agencies only, only the businesses they serve
//   · the door: the ingest key, fail closed
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

import { createSeoAiRouter, SEARCH_FEATURE, PROMPTS_FEATURE, SWITCH_OFF_MESSAGE, WEEKLY_WORDS, feedStatus } from '../routes/arion/seoAi.js';
import { createSeoDataCostRouter, groupDataCost, monthWindow, DATA_COST_WORDS } from '../routes/arion/seoDataCost.js';
import { createSeoAiTickRouter } from '../routes/internal/seoAiTick.js';
import { requireSeoAddon, seoFeatureFor } from '../middleware/requireSeoAddon.js';
import { AI_NOT_CONFIGURED_MESSAGE } from '../lib/seoAi/runner.js';
import { VISIBILITY_FORMULA_WORDS } from '../lib/seoAi/visibility.js';
import { aiRange, NO_CHECK_YET } from '../lib/seoAi/read.js';
import { planSaying, entry } from './helpers/feature-fakes.mjs';
import { FEED_ENV, TENANT, SITE } from './helpers/seo-ai-fakes.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = () => new Date('2026-10-16T12:00:00Z');
const PLAN = planSaying({
  [SEARCH_FEATURE]: entry(true, { addon: 'seo', addon_min_tier: 'growth' }),
  [PROMPTS_FEATURE]: entry(true, { addon: 'seo', addon_min_tier: 'growth' }),
});

function routeDb(seed = {}) {
  const db = { site: seed.site, prompts: seed.prompts || [], answers: seed.answers || [], statements: [] };
  let ids = 500;
  return {
    db,
    request() {
      const p = {};
      const req = {
        input(n, _t, v) { p[n] = v; return req; },
        async query(text) {
          db.statements.push(text);
          const tag = /\/\*\s*seoAi:([a-z_]+)\s*\*\//.exec(text)?.[1];
          let rows = [];
          // As SQL would: the business is checked only when the statement names it.
          if (tag === 'site') rows = db.site && p.siteId === db.site.site_id && (!/tenant_id = @tenantId/.test(text) || p.tenantId === db.site.tenant_id) ? [db.site] : [];
          else if (tag === 'active_prompts') rows = db.prompts.filter((x) => x.status === 'active');
          else if (tag === 'answers') rows = db.answers.filter((a) => a.checked_for >= p.ps && a.checked_for <= p.ce).map((a) => ({ ...a, prompt_text: db.prompts.find((x) => x.seo_prompt_id === a.seo_prompt_id)?.prompt_text }));
          else if (tag === 'latest') {
            const by = new Map();
            for (const a of db.answers) {
              const k = `${a.seo_prompt_id}|${a.engine}`;
              if (!by.has(k) || a.checked_for > by.get(k).checked_for) by.set(k, a);
            }
            rows = [...by.values()];
          } else if (tag === 'add_prompt') {
            const ex = db.prompts.find((x) => x.prompt_text === p.text);
            const active = db.prompts.filter((x) => x.status === 'active').length;
            if (ex && ex.status === 'active') rows = [{ outcome: 'exists', seo_prompt_id: ex.seo_prompt_id }];
            else if (active >= p.cap) rows = [{ outcome: 'full', seo_prompt_id: null }];
            else if (ex) { ex.status = 'active'; rows = [{ outcome: 'added', seo_prompt_id: ex.seo_prompt_id }]; }
            else { const id = ++ids; db.prompts.push({ seo_prompt_id: id, prompt_text: p.text, status: 'active', source: 'by_hand', cadence: 'tier', engines: null, created_at: NOW() }); rows = [{ outcome: 'added', seo_prompt_id: id }]; }
          } else if (tag === 'remove_prompt') {
            const x = db.prompts.find((q) => String(q.seo_prompt_id) === String(p.promptId) && p.siteId === SITE && p.tenantId === TENANT);
            if (x) x.status = 'removed';
            return { recordset: [], recordsets: [[], [{ changed: x ? 1 : 0 }]] };
          } else if (tag === 'import_prompt') {
            const active = db.prompts.filter((x) => x.status === 'active').length;
            if (active < p.cap && !db.prompts.some((x) => x.prompt_text === p.text)) { db.prompts.push({ seo_prompt_id: ++ids, prompt_text: p.text, status: 'active', source: 'se_ranking', se_ranking_prompt_id: p.ref, cadence: 'tier', engines: null, created_at: NOW() }); rows = [{ added: 1 }]; }
            else rows = [{ added: 0 }];
          } else throw new Error(`unknown statement ${text.slice(0, 80)}`);
          return { recordset: rows, recordsets: [rows] };
        },
      };
      return req;
    },
  };
}

function siteRow(over = {}) {
  return { site_id: SITE, tenant_id: TENANT, domain: 'exampleplumbing.com', seo_addon_tier: 'growth', seo_feed_on: 1, se_ranking_project_id: null, ...over };
}

async function serve(pool, { env = FEED_ENV, plan = PLAN, oldPrompts } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; next(); });
  app.use('/seo', requireSeoAddon({ loadSite: async () => pool.db.site, getEntitlements: plan }));
  app.use(createSeoAiRouter({ getPool: async () => pool, env, now: NOW, oldPrompts }));
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  return { call, close: () => new Promise((r) => server.close(r)) };
}

const ANSWER = (over = {}) => ({
  answer_id: 1, seo_prompt_id: 1, engine: 'google_ai_overview', checked_for: '2026-10-14',
  answer_text: 'Good choices include Rival Pipes and Example Plumbing Co.', brand_mentioned: 1, brand_position: 2, brand_linked: 1,
  sentiment: 'positive', cited_urls_json: JSON.stringify([{ url: 'https://exampleplumbing.com/services', domain: 'exampleplumbing.com', title: 'Services' }]),
  competitor_mentions_json: JSON.stringify([{ domain: 'rivalpipes.com', name: 'Rival Pipes', mentioned: true, cited: false }]), visibility_score: 90, ...over,
});
const PROMPT = (id, text) => ({ seo_prompt_id: id, prompt_text: text, status: 'active', source: 'by_hand', cadence: 'tier', engines: null, created_at: new Date('2026-10-01T00:00:00Z') });

test('the gate names the keys: /ai-search/ours is AI search, /ai-prompts/ours is AI prompts', () => {
  assert.deepEqual(seoFeatureFor('/ai-search/ours', 'GET'), { key: SEARCH_FEATURE, intent: 'read' });
  assert.deepEqual(seoFeatureFor('/ai-prompts/ours', 'GET'), { key: PROMPTS_FEATURE, intent: 'read' });
  assert.deepEqual(seoFeatureFor('/ai-prompts/ours/12', 'DELETE'), { key: PROMPTS_FEATURE, intent: 'write' });
});

test('AI Search with nothing checked yet says "No check yet": no made-up zero, and why nothing is checked', async () => {
  const pool = routeDb({ site: siteRow({ seo_feed_on: 0 }), prompts: [PROMPT(1, 'best plumber in springfield')] });
  const s = await serve(pool);
  try {
    const r = await s.call('GET', `/seo/ai-search/ours?siteId=${SITE}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.checked, false);
    assert.equal(r.body.noCheckYet, NO_CHECK_YET);
    assert.equal(r.body.aggregate.visibilityScore, null);
    assert.ok(r.body.engines.every((e) => e.checked === false && e.current.visibilityScore === null && e.delta.mentions === null));
    assert.equal(r.body.aggregate.totalPromptsTracked, 1);
    assert.deepEqual(r.body.feed, { configured: true, switchOn: false, message: SWITCH_OFF_MESSAGE });
    assert.deepEqual(r.body.formula.words, [...VISIBILITY_FORMULA_WORDS]);
    assert.equal(r.body.formula.label, 'Our visibility score');
  } finally { await s.close(); }
});

test('AI Search with answers: the page\'s shape, the answer text, cited pages, the date, per engine, current against prior', async () => {
  const pool = routeDb({
    site: siteRow(), prompts: [PROMPT(1, 'best plumber in springfield')],
    answers: [ANSWER(), ANSWER({ answer_id: 2, checked_for: '2026-09-10', brand_position: 3, visibility_score: 80, brand_linked: 1 }),
      ANSWER({ answer_id: 3, engine: 'google_ai_mode', answer_text: null, brand_mentioned: 0, brand_position: null, brand_linked: 0, visibility_score: 0, cited_urls_json: '[]', competitor_mentions_json: '[]' })],
  });
  const s = await serve(pool);
  try {
    const r = await s.call('GET', `/seo/ai-search/ours?siteId=${SITE}&range=30d`);
    assert.equal(r.status, 200);
    assert.equal(r.body.source, 'ours');
    assert.equal(r.body.checked, true);
    assert.deepEqual(r.body.range, aiRange('30d', NOW()));
    const aio = r.body.engines.find((e) => e.engineId === 'google_ai_overview');
    assert.equal(aio.baseName, 'ai_overview', 'the key the page has always read');
    assert.equal(aio.unlocked, true);
    assert.deepEqual([aio.current.mentions, aio.current.visibilityScore, aio.current.avgPosition, aio.current.linkedCount], [1, 90, 2, 1]);
    assert.deepEqual([aio.prior.mentions, aio.prior.visibilityScore], [1, 80]);
    assert.deepEqual(aio.delta, { mentions: 0, visibilityScore: 10, avgPosition: 1 });
    const rp = aio.recentPrompts[0];
    assert.equal(rp.prompt, 'best plumber in springfield');
    assert.equal(rp.date, '2026-10-14');
    assert.match(rp.answerText, /Example Plumbing Co/);
    assert.deepEqual(rp.citationUrls, ['https://exampleplumbing.com/services']);
    assert.deepEqual(rp.competitors, ['Rival Pipes']);
    const mode = r.body.engines.find((e) => e.engineId === 'google_ai_mode');
    assert.equal(mode.recentPrompts[0].shown, false, 'Google showed no answer: said, not hidden');
    const chat = r.body.engines.find((e) => e.engineId === 'chatgpt');
    assert.equal(chat.unlocked, false);
    assert.equal(chat.tierRequired, 'authority');
    assert.equal(chat.checked, false);
    assert.equal(r.body.aggregate.visibilityScore, 45, 'the average of the engines checked (90 and 0)');
    assert.deepEqual(r.body.aggregate.topSourcePages, [{ url: 'https://exampleplumbing.com/services', citationCount: 1, engines: ['Google AI Overviews'] }]);
    assert.deepEqual(r.body.aggregate.competitorMentions.map((c) => [c.competitor, c.count]), [['Rival Pipes', 1]]);
    assert.ok(!r.body.engines.some((e) => /perplexity/i.test(e.engineId + e.label)));
  } finally { await s.close(); }
});

test('without the data feed account the page says so; a rung below the catalog\'s is a locked preview', async () => {
  const pool = routeDb({ site: siteRow(), prompts: [] });
  const s = await serve(pool, { env: {} });
  try {
    const r = await s.call('GET', `/seo/ai-search/ours?siteId=${SITE}`);
    assert.equal(r.body.feed.message, AI_NOT_CONFIGURED_MESSAGE);
  } finally { await s.close(); }
  const s2 = await serve(routeDb({ site: siteRow() }), { plan: planSaying({ [SEARCH_FEATURE]: entry(true, { addon: 'seo', addon_min_tier: 'authority' }) }) });
  try {
    const r = await s2.call('GET', `/seo/ai-search/ours?siteId=${SITE}`);
    assert.equal(r.body.tierGated, true);
    assert.equal(r.body.aggregate, null);
  } finally { await s2.close(); }
});

test('a site with no SEO add-on is refused by the gate; a site of another business is not found', async () => {
  const s = await serve(routeDb({ site: siteRow({ seo_addon_tier: null }) }));
  try {
    assert.equal((await s.call('GET', `/seo/ai-search/ours?siteId=${SITE}`)).status, 403);
  } finally { await s.close(); }
  const s2 = await serve(routeDb({ site: siteRow({ tenant_id: '99999999-bbbb-4ccc-8ddd-eeeeeeeeeeee' }) }));
  try {
    assert.equal((await s2.call('GET', `/seo/ai-search/ours?siteId=${SITE}`)).status, 404);
  } finally { await s2.close(); }
});

test('the route refuses to run without the gate in front of it (fails closed)', async () => {
  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; next(); });
  app.use(createSeoAiRouter({ getPool: async () => routeDb({ site: siteRow() }), env: FEED_ENV, now: NOW }));
  const server = await new Promise((r) => { const sv = app.listen(0, () => r(sv)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/seo/ai-search/ours?siteId=${SITE}`);
    assert.equal(res.status, 503);
  } finally { await new Promise((r) => server.close(r)); }
});

test("the route refuses to answer for another page's key (a gate that named another key)", async () => {
  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; req.seoFeature = { key: 'arion_seo_keywords', met: true }; next(); });
  app.use(createSeoAiRouter({ getPool: async () => routeDb({ site: siteRow() }), env: FEED_ENV, now: NOW }));
  const server = await new Promise((r) => { const sv = app.listen(0, () => r(sv)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/seo/ai-prompts/ours?siteId=${SITE}`);
    assert.equal(res.status, 403);
  } finally { await new Promise((r) => server.close(r)); }
});

test('AI Prompts: each prompt on each engine the add-on includes, its last check or "not checked", the day it is next due, the weekly words', async () => {
  const pool = routeDb({ site: siteRow(), prompts: [PROMPT(1, 'best plumber in springfield'), PROMPT(2, 'emergency plumber near me')], answers: [ANSWER()] });
  const s = await serve(pool);
  try {
    const r = await s.call('GET', `/seo/ai-prompts/ours?siteId=${SITE}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.cap, 5);
    assert.equal(r.body.cadenceDays, 7);
    assert.equal(r.body.cadenceWords, WEEKLY_WORDS);
    assert.deepEqual(r.body.engines.map((e) => e.key), ['google_ai_overview', 'google_ai_mode']);
    const p1 = r.body.prompts.find((p) => p.promptId === '1');
    assert.deepEqual(p1.engines.google_ai_overview, { checked: true, lastCheckedFor: '2026-10-14', nextDue: '2026-10-21', shown: true, mentioned: true, position: 2, linked: true, visibilityScore: 90 });
    assert.equal(p1.engines.google_ai_mode.checked, false);
    assert.equal(p1.engines.google_ai_mode.nextDue, '2026-10-16');
  } finally { await s.close(); }
});

test('AI Prompts: with the data feed account not set up, or the switch off, no day is said to be due', async () => {
  for (const [label, opts, row] of [['not set up', { env: {} }, siteRow()], ['switch off', {}, siteRow({ seo_feed_on: 0 })]]) {
    const s = await serve(routeDb({ site: row, prompts: [PROMPT(1, 'best plumber in springfield')], answers: [ANSWER()] }), opts);
    try {
      const r = await s.call('GET', `/seo/ai-prompts/ours?siteId=${SITE}`);
      assert.equal(r.status, 200, label);
      const p1 = r.body.prompts.find((p) => p.promptId === '1');
      assert.equal(p1.engines.google_ai_overview.lastCheckedFor, '2026-10-14', label);
      assert.equal(p1.engines.google_ai_overview.nextDue, null, label);
      assert.equal(p1.engines.google_ai_mode.nextDue, null, label);
      assert.ok(r.body.feed.message, label);
    } finally { await s.close(); }
  }
});

test('AI Prompts: add (trimmed, five at most, no duplicates), remove, and copy the old tracker\'s prompts', async () => {
  const pool = routeDb({ site: siteRow({ se_ranking_project_id: '123' }), prompts: [PROMPT(1, 'a b c'), PROMPT(2, 'd e f'), PROMPT(3, 'g h i')] });
  const old = async () => [{ engine_base_name: 'google_ai_overview', prompts: [{ k2site_llm_id: 9, keyword: 'who fixes water heaters' }, { k2site_llm_id: 10, keyword: 'a b c' }] },
    { engine_base_name: 'google_ai_mode', prompts: [{ k2site_llm_id: 11, keyword: 'Who fixes water heaters' }, { k2site_llm_id: 12, keyword: 'best drain cleaning' }] }];
  const s = await serve(pool, { oldPrompts: old });
  try {
    assert.equal((await s.call('POST', '/seo/ai-prompts/ours', { siteId: SITE, prompt: 'x' })).status, 400);
    assert.equal((await s.call('POST', '/seo/ai-prompts/ours', { siteId: SITE, prompt: 'z'.repeat(501) })).status, 400);
    assert.equal((await s.call('POST', '/seo/ai-prompts/ours', { siteId: SITE, prompt: '  a   b c ' })).status, 409, 'the same prompt again');
    const imp = await s.call('POST', '/seo/ai-prompts/ours/import', { siteId: SITE });
    assert.equal(imp.status, 200);
    assert.equal(imp.body.found, 3, 'three different prompts, case does not matter');
    assert.equal(imp.body.added, 2, 'up to five; "a b c" was already there');
    const full = await s.call('POST', '/seo/ai-prompts/ours', { siteId: SITE, prompt: 'one more question' });
    assert.equal(full.status, 400);
    assert.equal(full.body.error.code, 'CAP_EXCEEDED');
    const del = await s.call('DELETE', `/seo/ai-prompts/ours/1?siteId=${SITE}`);
    assert.equal(del.status, 200);
    assert.equal(pool.db.prompts.find((p) => p.seo_prompt_id === 1).status, 'removed');
    assert.equal((await s.call('DELETE', `/seo/ai-prompts/ours/999?siteId=${SITE}`)).status, 404);
    const add = await s.call('POST', '/seo/ai-prompts/ours', { siteId: SITE, prompt: 'one more question' });
    assert.equal(add.status, 200);
    assert.equal(pool.db.prompts.filter((p) => p.status === 'active').length, 5);
  } finally { await s.close(); }
});

test('AI Prompts on Starter: no engines, a cap of 0, and adding is refused', async () => {
  const plan = planSaying({ [PROMPTS_FEATURE]: entry(true, { addon: 'seo', addon_min_tier: null }) });
  const pool = routeDb({ site: siteRow({ seo_addon_tier: 'starter' }) });
  const s = await serve(pool, { plan });
  try {
    const r = await s.call('GET', `/seo/ai-prompts/ours?siteId=${SITE}`);
    assert.equal(r.body.cap, 0);
    assert.deepEqual(r.body.engines, []);
    assert.equal(r.body.cadenceDays, null);
    assert.equal((await s.call('POST', '/seo/ai-prompts/ours', { siteId: SITE, prompt: 'best plumber' })).status, 403);
  } finally { await s.close(); }
});

test('feedStatus: account first, then the switch', () => {
  assert.equal(feedStatus({ seo_feed_on: 1 }, {}).message, AI_NOT_CONFIGURED_MESSAGE);
  assert.equal(feedStatus({ seo_feed_on: 0 }, FEED_ENV).message, SWITCH_OFF_MESSAGE);
  assert.deepEqual(feedStatus({ seo_feed_on: true }, FEED_ENV), { configured: true, switchOn: true, message: null });
});

// ── the agency's SEO data cost ─────────────────────────────────────────────

const AGENCY = 'AAAAAAAA-0000-4000-8000-000000000001';
const CLIENT = 'CCCCCCCC-0000-4000-8000-000000000002';
const OTHER = 'DDDDDDDD-0000-4000-8000-000000000003';

function costPool(rows) {
  return { request() { const p = {}; const req = { input(n, _t, v) { p[n] = v; return req; }, async query() { return { recordset: rows.filter((r) => r.at >= p.start && r.at < p.end), recordsets: [] }; } }; return req; } };
}

async function serveCost(caller, rows, { isAgency = true } = {}) {
  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId: caller }; next(); });
  app.use(createSeoDataCostRouter({
    getPool: async () => costPool(rows),
    isAgency: async (t) => isAgency && t === AGENCY,
    agencyOf: async (t) => (t === CLIENT ? AGENCY : t === OTHER ? '99999999-0000-4000-8000-000000000009' : t),
    nameOf: async (t) => (t === CLIENT ? 'Client Plumbing' : t === AGENCY ? 'The Agency' : 'Someone Else'),
    now: NOW,
  }));
  const server = await new Promise((r) => { const sv = app.listen(0, () => r(sv)); });
  const res = await fetch(`http://127.0.0.1:${server.address().port}/agency/seo-data-cost`);
  const body = await res.json();
  await new Promise((r) => server.close(r));
  return { status: res.status, body };
}

test('the data cost: an agency sees each client it serves, this month, by site and by what the checks were for; never another agency\'s client', async () => {
  const at = new Date('2026-10-05T00:00:00Z');
  const rows = [
    { tenant_id: CLIENT, site_id: SITE, domain: 'exampleplumbing.com', purpose: 'ai', checks: 4, usd: 0.0048, at },
    { tenant_id: CLIENT, site_id: SITE, domain: 'exampleplumbing.com', purpose: 'rank', checks: 10, usd: 0.006, at },
    { tenant_id: OTHER, site_id: SITE, domain: 'other.com', purpose: 'ai', checks: 1, usd: 1, at },
    { tenant_id: CLIENT, site_id: SITE, domain: 'exampleplumbing.com', purpose: 'ai', checks: 1, usd: 5, at: new Date('2026-09-30T23:00:00Z') },
  ];
  const r = await serveCost(AGENCY, rows);
  assert.equal(r.body.agency, true);
  assert.equal(r.body.month, '2026-10');
  assert.equal(r.body.totalUsd, 0.0108);
  assert.deepEqual(r.body.clients.map((c) => [c.name, c.usd, c.checks]), [['Client Plumbing', 0.0108, 14]]);
  assert.deepEqual(r.body.clients[0].sites[0].byPurpose.map((b) => b.label).sort(), ['AI answer checks', 'Rank checks']);
  assert.deepEqual(r.body.words, DATA_COST_WORDS);
  assert.match(DATA_COST_WORDS.note, /never charged to the client or taken as credits/);
  const notAgency = await serveCost(CLIENT, rows, { isAgency: false });
  assert.deepEqual(notAgency.body, { agency: false }, 'a client sees nothing');
});

test('the data cost\'s pure parts: a month window and the grouping', () => {
  assert.deepEqual(monthWindow('2026-02', NOW()), { month: '2026-02', start: new Date('2026-02-01T00:00:00Z'), end: new Date('2026-03-01T00:00:00Z') });
  assert.equal(monthWindow('nonsense', NOW()).month, '2026-10');
  assert.equal(monthWindow('2026-13', NOW()).month, '2026-10');
  assert.deepEqual(groupDataCost([]), []);
});

// ── the runner's door ──────────────────────────────────────────────────────

test('the internal door: refused without ARION_INGEST_KEY (fails closed) and with the wrong key; runs with the right one', async () => {
  const saved = process.env.ARION_INGEST_KEY;
  const app = express();
  let ran = 0;
  app.use('/internal/seo-ai', createSeoAiTickRouter({ getPool: async () => ({}), run: async () => { ran += 1; return { bought: 0 }; } }));
  const server = await new Promise((r) => { const sv = app.listen(0, () => r(sv)); });
  const url = `http://127.0.0.1:${server.address().port}/internal/seo-ai/tick`;
  try {
    delete process.env.ARION_INGEST_KEY;
    assert.equal((await fetch(url, { method: 'POST' })).status, 503);
    process.env.ARION_INGEST_KEY = 'k';
    assert.equal((await fetch(url, { method: 'POST', headers: { 'x-arion-ingest-key': 'nope' } })).status, 401);
    const ok = await fetch(url, { method: 'POST', headers: { 'x-arion-ingest-key': 'k' } });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true, summary: { bought: 0 } });
    assert.equal(ran, 1);
  } finally {
    if (saved === undefined) delete process.env.ARION_INGEST_KEY; else process.env.ARION_INGEST_KEY = saved;
    await new Promise((r) => server.close(r));
  }
});

test('mounting: the AI routes after the SEO gate and before the SE Ranking AI routes; the door before /internal', () => {
  const arion = fs.readFileSync(path.join(ROOT, 'routes', 'arion.js'), 'utf8');
  const gate = arion.indexOf("router.use('/seo', requireSeoAddon());");
  const mine = arion.indexOf('router.use(createSeoAiRouter());');
  const old = arion.indexOf("router.get('/seo/ai-prompts'");
  assert.ok(gate > 0 && mine > gate && old > mine, 'gate, then ours, then the old tracker');
  assert.ok(arion.indexOf('router.use(createSeoDataCostRouter());') > 0);
  const index = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');
  assert.ok(index.indexOf("app.use('/internal/seo-ai', createSeoAiTickRouter());") < index.indexOf("app.use('/internal', internalRouter);"));
});

test('the words these routes answer never say tenant, a vendor, "feed spend" or daily checks', () => {
  const texts = [SWITCH_OFF_MESSAGE, WEEKLY_WORDS, AI_NOT_CONFIGURED_MESSAGE, ...Object.values(DATA_COST_WORDS), ...VISIBILITY_FORMULA_WORDS, NO_CHECK_YET];
  for (const t of texts) assert.doesNotMatch(t, /tenant|SE Ranking|DataForSEO|feed spend|directory listing management|daily/i, t);
});

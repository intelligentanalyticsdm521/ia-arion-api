// Phase 1 "free sources" and the section 6 defects of
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md, executed with the database
// and every HTTP call stubbed (no network, no database). The real SQL runs
// against the dev database in test/seo-free-sources-dev-db.test.mjs.
//
// Each guard below has a test that fails when the guard is taken out; the
// mutation script scripts/dev/seo-free-sources-mutation-check.mjs proves it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';

import { getKeywordStats, getRelatedKeywords, getTopQueries, summarizeQueryStats, parseRankAndTraffic, bingDate } from '../lib/bingWebmaster.js';
import { readCoreWebVitals, fieldMetrics, strategyCard, rateValue } from '../lib/seoOwn/coreWebVitals.js';
import { buildAiEngineCards, readAiEngineCards } from '../lib/seoOwn/aiEngineCards.js';
import { aiEnginesForRung, aiEngineGate, AI_ENGINES } from '../lib/seoOwn/engines.js';
import { buildOpportunities, readSearchConsoleOpportunities, moreClicksAt } from '../lib/seoOwn/opportunities.js';
import { syncSiteSearchConsole, runSearchConsoleSync, toGscRows, syncWindow, gscSummarySql, PAGE_ROWS } from '../lib/searchConsoleSync.js';
import { computeRankMetrics } from '../lib/seoOwn/rankMetricsMonthly.js';
import { pluginAuditIssues, readPluginAudit } from '../lib/seoOwn/pluginAudit.js';
import { bingKeywordResearch, freeKeywordResearch, searchConsoleMatches } from '../lib/seoOwn/keywordResearchFree.js';
import { competitorLimitFor, competitorAddDecision } from '../lib/seoOwn/limits.js';
import { readOwnLinkSnapshot } from '../lib/seoOwn/linkSnapshot.js';
import { strikingDistanceReport } from '../lib/seoOwn/strikingDistance.js';
import { pullBingMonthly } from '../lib/insightsSnapshot.js';
import { buildSeoOwnRouter } from '../routes/arion/seoOwn.js';
import { seoFeatureFor } from '../middleware/requireSeoAddon.js';
import { featureForPath } from '../middleware/arionRouteFeatures.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
const SITE = 'AAAAAAAA-1111-2222-3333-444444444444';
const TENANT = 'BBBBBBBB-1111-2222-3333-444444444444';

/** A fake mssql pool: answers each query from the first matching rule; records every call. */
function fakePool(rules = []) {
  const calls = [];
  return {
    calls,
    request() {
      const inputs = {};
      const req = {
        input(name, _t, value) { inputs[name] = arguments.length >= 3 ? value : _t; return req; },
        async query(text) {
          const q = String(text).replace(/\s+/g, ' ').trim();
          calls.push({ sql: q, inputs: { ...inputs } });
          for (const [re, answer] of rules) {
            if (re.test(q)) return typeof answer === 'function' ? answer(q, inputs) : answer;
          }
          return { recordset: [], recordsets: [[]], rowsAffected: [0] };
        },
      };
      return req;
    },
  };
}

function fetchStub(handler) {
  const seen = [];
  const f = async (url, init = {}) => {
    seen.push({ url: String(url), init });
    const { status = 200, body = {} } = (await handler(String(url), init)) || {};
    return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
  };
  f.seen = seen;
  return f;
}

async function withFetch(stub, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = stub;
  try { return await fn(); } finally { globalThis.fetch = real; }
}

// ── Defect 4: Bing keyword research with a real query ─────────────────────
test('Bing keyword research sends the phrase it was asked about (defect 4: the call sent q="")', async () => {
  const stub = fetchStub(() => ({ body: { d: [
    { Query: 'roof repair', Date: '/Date(1759017600000)/', Impressions: 120, BroadImpressions: 300 },
    { Query: 'roof repair', Date: '/Date(1758412800000)/', Impressions: 100, BroadImpressions: 280 },
  ] } }));
  const rows = await withFetch(stub, () => getKeywordStats('KEY', '  roof repair ', { country: 'us', language: 'en-US' }));
  assert.equal(stub.seen.length, 1);
  const u = new URL(stub.seen[0].url);
  assert.match(u.pathname, /\/GetKeywordStats$/);
  assert.equal(u.searchParams.get('q'), 'roof repair');
  assert.equal(u.searchParams.get('country'), 'us');
  assert.equal(u.searchParams.get('language'), 'en-US');
  assert.deepEqual(rows.map((r) => r.impressions), [100, 120], 'oldest week first');
});

test('Bing keyword research refuses an empty phrase without calling Bing', async () => {
  const stub = fetchStub(() => ({ body: { d: [] } }));
  await withFetch(stub, async () => {
    await assert.rejects(() => getKeywordStats('KEY', '   '), /needs a word or phrase/);
    await assert.rejects(() => getRelatedKeywords('KEY', ''), /needs a word or phrase/);
  });
  assert.equal(stub.seen.length, 0);
});

test('related keywords carry the phrase and a dated window', async () => {
  const stub = fetchStub(() => ({ body: { d: [{ Query: 'roof repair cost', Impressions: 40, BroadImpressions: 90 }, { Query: '', Impressions: 1 }] } }));
  const rows = await withFetch(stub, () => getRelatedKeywords('KEY', 'roof repair', { now: new Date('2026-10-16T00:00:00Z'), days: 90 }));
  const u = new URL(stub.seen[0].url);
  assert.equal(u.searchParams.get('q'), 'roof repair');
  assert.equal(u.searchParams.get('endDate'), '2026-10-16');
  assert.equal(u.searchParams.get('startDate'), '2026-07-18');
  assert.deepEqual(rows, [{ query: 'roof repair cost', impressions: 40, broadImpressions: 90 }]);
});

test("the site's own Bing query list sums Bing's weekly rows per query (GetQueryStats)", async () => {
  const stub = fetchStub(() => ({ body: { d: [
    { Query: 'plumber', Clicks: 3, Impressions: 100, AvgImpressionPosition: 4 },
    { Query: 'plumber', Clicks: 1, Impressions: 300, AvgImpressionPosition: 8 },
    { Query: 'drain', Clicks: 0, Impressions: 50, AvgImpressionPosition: 12 },
  ] } }));
  const rows = await withFetch(stub, () => getTopQueries('KEY', 'https://x.test', 10));
  assert.match(new URL(stub.seen[0].url).pathname, /\/GetQueryStats$/);
  assert.deepEqual(rows[0], { query: 'plumber', clicks: 4, impressions: 400, ctr: 1, avgPosition: 7 });
  assert.equal(rows[1].query, 'drain');
  assert.deepEqual(summarizeQueryStats([{ Query: '', Clicks: 1 }]), []);
});

test('Bing dates and daily rows parse', () => {
  assert.equal(bingDate('/Date(1759017600000)/'), '2025-09-28');
  assert.equal(bingDate('/Date(1759017600000-0700)/'), '2025-09-28');
  assert.equal(bingDate('nope'), null);
  const rows = parseRankAndTraffic({ d: [{ Date: '/Date(1759104000000)/', Clicks: 2, Impressions: 50 }, { Date: '/Date(1759017600000)/', Clicks: 1, Impressions: 10, AvgClickPosition: 3 }] });
  assert.deepEqual(rows.map((r) => r.date), ['2025-09-28', '2025-09-29']);
  assert.equal(rows[1].ctr, 4);
});

// ── Phase 1: Bing monthly snapshot (defect 10, bing_clicks / bing_impressions) ──
test('the Bing monthly snapshot writes bing_clicks and bing_impressions per month, only for a verified connection', async () => {
  const thisMonth = new Date();
  const d1 = Date.UTC(thisMonth.getUTCFullYear(), thisMonth.getUTCMonth(), 2);
  const d2 = Date.UTC(thisMonth.getUTCFullYear(), thisMonth.getUTCMonth(), 3);
  const old = Date.UTC(thisMonth.getUTCFullYear() - 1, 0, 3);
  const stub = fetchStub(() => ({ body: { d: [
    { Date: `/Date(${d1})/`, Clicks: 2, Impressions: 40 },
    { Date: `/Date(${d2})/`, Clicks: 3, Impressions: 60 },
    { Date: `/Date(${old})/`, Clicks: 99, Impressions: 999 },
  ] } }));
  const site = { domain: 'x.test', bing_connected: true, bing_api_key: 'K', bing_site_url: 'https://x.test/' };
  const r = await pullBingMonthly(site, { months: 2, fetchImpl: stub, env: {} });
  const ym = new Date(d1).toISOString().slice(0, 7);
  assert.deepEqual(r.rows, [
    { ym, source: 'bing', key: 'bing_clicks', value: 5 },
    { ym, source: 'bing', key: 'bing_impressions', value: 100 },
  ]);
  assert.match(stub.seen[0].url, /GetRankAndTrafficStats\?siteUrl=https%3A%2F%2Fx\.test%2F&apikey=K/);
  const off = await pullBingMonthly({ ...site, bing_connected: false }, { fetchImpl: stub, env: {} });
  assert.deepEqual(off, { rows: [], reason: 'bing not connected' });
  assert.equal(stub.seen.length, 1, 'no call for a site whose Bing connection is not verified');
});

// ── Defect 2: Core Web Vitals from the stored PageSpeed results ───────────
const PSI_ROW = (o = {}) => ({
  run_date: new Date('2026-10-01T00:00:00Z'), strategy: 'mobile', performance_score: 71,
  lcp_ms: 3100, inp_ms: null, cls_score: 0.02, fcp_ms: 1200, tbt_ms: 350,
  crux_url_json: null, crux_origin_json: null, created_at: new Date('2026-10-01T05:00:00Z'), ...o,
});

test('Core Web Vitals read the stored real-visitor numbers for the page first (defect 2: the page printed "--")', async () => {
  const cruxUrl = JSON.stringify({ lcp: { percentile: 2300, category: 'FAST' }, inp: { percentile: 180, category: 'FAST' }, cls: { percentile: 5, category: 'FAST' } });
  const cruxOrigin = JSON.stringify({ lcp: { percentile: 4500, category: 'SLOW' } });
  const pool = fakePool([[/FROM arion\.site_pagespeed_snapshot/, { recordset: [PSI_ROW({ crux_url_json: cruxUrl, crux_origin_json: cruxOrigin }), PSI_ROW({ strategy: 'desktop' })] }]]);
  const out = await readCoreWebVitals(pool, { tenantId: TENANT, siteId: SITE });
  assert.equal(out.status, 'ok');
  assert.equal(out.source, 'field_page');
  assert.deepEqual(out.metrics, { lcp: { p75: 2300, rating: 'good', from: 'field' }, inp: { p75: 180, rating: 'good', from: 'field' }, cls: { p75: 0.05, rating: 'good', from: 'field' } });
  assert.equal(out.passing, true);
  assert.equal(out.strategies.desktop.source, 'lab');
  assert.equal(pool.calls[0].inputs.siteId, SITE);
  assert.equal(pool.calls[0].inputs.tenantId, TENANT);
});

test('PSI reports CLS x 100; it is divided back (a CLS of 12 is 0.12, needs improvement)', () => {
  assert.deepEqual(fieldMetrics({ cls: { percentile: 12, category: 'AVERAGE' } }).cls, { p75: 0.12, rating: 'needs_improvement' });
});

test('Core Web Vitals fall back to the whole site, then to the lab test, labelled as such', () => {
  const site = strategyCard(PSI_ROW({ crux_origin_json: JSON.stringify({ lcp: { percentile: 2600, category: 'AVERAGE' }, inp: { percentile: 150 }, cls: { percentile: 30 } }) }));
  assert.equal(site.source, 'field_site');
  assert.equal(site.metrics.inp.rating, 'good', 'a category missing from Google is rated by the threshold');
  assert.equal(site.metrics.cls.rating, 'poor');
  const lab = strategyCard(PSI_ROW());
  assert.equal(lab.source, 'lab');
  assert.equal(lab.metrics.inp, null, 'a lab test cannot measure INP, so none is shown');
  assert.equal(lab.metrics.lcp.rating, 'needs_improvement');
  assert.equal(lab.passing, null, 'a lab test neither passes nor fails Core Web Vitals');
  assert.equal(rateValue('lcp', 2500), 'good');
  assert.equal(rateValue('lcp', null), null);
});

test('no stored speed test is said in words, with no numbers', async () => {
  const out = await readCoreWebVitals(fakePool(), { tenantId: TENANT, siteId: SITE });
  assert.equal(out.status, 'no_test');
  assert.match(out.message, /No speed test has been run/);
  assert.deepEqual(out.metrics, { lcp: null, inp: null, cls: null });
});

// ── Defect 6: Overview AI cards read our tables ───────────────────────────
test('with no answers in our tables every AI card says checked: false, never a placeholder (defect 6)', async () => {
  const pool = fakePool([[/FROM arion\.seo_ai_answer/, { recordsets: [[], [{ active_prompts: 3 }]] }]]);
  const range = { current: { start: '2026-09-16', end: '2026-10-15' }, prior: { start: '2026-08-17', end: '2026-09-15' } };
  const cards = await readAiEngineCards(pool, { siteId: SITE, rung: 'authority', range });
  assert.deepEqual(cards.map((c) => c.engineId), ['google_ai_overview', 'google_ai_mode', 'chatgpt', 'gemini', 'claude']);
  for (const c of cards) {
    assert.equal(c.checked, false);
    assert.equal(c.current.answers, 0);
    assert.equal(c.current.mentionRate, null);
    assert.equal(c.current.visibility, null);
    assert.equal('placeholder' in c, false);
    assert.equal(c.prompts, 3);
    assert.equal(c.source, 'ours');
  }
  assert.equal(pool.calls[0].inputs.cs, '2026-09-16');
  assert.equal(pool.calls[0].inputs.pe, '2026-09-15');
});

test('AI cards carry the numbers our tables hold', () => {
  const cards = buildAiEngineCards([{
    engine: 'chatgpt', cur_answers: 10, cur_mentions: 4, cur_linked: 1, cur_visibility: 37.25, cur_position: 2.4,
    pri_answers: 8, pri_mentions: 1, pri_linked: 0, pri_visibility: 10, pri_position: 3, last_checked_for: new Date('2026-10-12T00:00:00Z'),
  }], { rung: 'authority', activePrompts: 5 });
  const c = cards.find((x) => x.engineId === 'chatgpt');
  assert.equal(c.checked, true);
  assert.equal(c.lastCheckedFor, '2026-10-12');
  assert.deepEqual(c.current, { answers: 10, mentions: 4, linked: 1, mentionRate: 40, visibility: 37.3, avgPosition: 2.4 });
  assert.equal(c.mentionsDelta, 3);
});

test('the AI engines are ours: Claude on Authority, never Perplexity; Growth has the two Google engines', () => {
  assert.equal(AI_ENGINES.some((e) => /perplexity/i.test(e.key) || /perplexity/i.test(e.label)), false);
  assert.deepEqual(aiEnginesForRung('growth'), ['google_ai_overview', 'google_ai_mode']);
  assert.deepEqual(aiEnginesForRung('authority'), ['google_ai_overview', 'google_ai_mode', 'chatgpt', 'gemini', 'claude']);
  assert.deepEqual(aiEnginesForRung('essentials'), []);
  assert.deepEqual(aiEnginesForRung(null), []);
  assert.equal(aiEngineGate('growth', 'claude'), 'upgrade_authority');
  assert.equal(aiEngineGate('starter', 'google_ai_mode'), 'upgrade_growth');
  assert.equal(aiEngineGate('authority', 'claude'), 'available');
});

// ── Opportunities and striking distance from Search Console positions ─────
test('Opportunities sort Search Console searches into page two, page one below the top three, and low click rate', () => {
  const o = buildOpportunities([
    { query: 'a', clicks: 2, impressions: 400, position: 14.26, page: 'https://x.test/a' },
    { query: 'b', clicks: 30, impressions: 300, position: 6 },
    { query: 'c', clicks: 1, impressions: 500, position: 3 },
    { query: 'd', clicks: 0, impressions: 10, position: 25 },
    { query: 'e', clicks: 0, impressions: 0, position: 12 },
  ], { days: 28 });
  assert.deepEqual(o.strikingDistance.map((x) => x.query), ['a']);
  assert.equal(o.strikingDistance[0].position, 14.3);
  assert.equal(o.strikingDistance[0].page, 'https://x.test/a');
  assert.equal(o.strikingDistance[0].moreClicksAtPosition5, moreClicksAt(5, { impressions: 400, clicks: 2, days: 28 }));
  assert.deepEqual(o.nearTop3.map((x) => x.query), ['b'], 'position 3 is already in the top three');
  assert.deepEqual(o.lowClickRate.map((x) => x.query), ['c'], 'position 3 is usually clicked 11% of the time; 0.2% is under half');
  assert.equal(o.searchesFound, 4, 'a search never shown is not counted');
});

test('Opportunities say "connect Search Console" or "nothing reported yet" in words, and read the real rows when there are some', async () => {
  const noSite = await readSearchConsoleOpportunities(fakePool(), { tenantId: TENANT, siteId: SITE });
  assert.equal(noSite.status, 'not_found');
  const notConnected = await readSearchConsoleOpportunities(fakePool([[/FROM arion\.site /, { recordset: [{ site_id: SITE, domain: 'x.test', gsc_connected: false }] }]]), { tenantId: TENANT, siteId: SITE });
  assert.equal(notConnected.status, 'not_connected');
  assert.match(notConnected.message, /Connect Google Search Console/);
  const pool = fakePool([
    [/FROM arion\.site /, { recordset: [{ site_id: SITE, domain: 'x.test', gsc_connected: true }] }],
    [/FROM arion\.gsc_data/, { recordsets: [[{ query: 'a', clicks: 1, impressions: 200, position: 15, page: null }], [{ last_day: new Date('2026-10-13T00:00:00Z'), fetched_at: new Date('2026-10-15T06:00:00Z') }]] }],
  ]);
  const ok = await readSearchConsoleOpportunities(pool, { tenantId: TENANT, siteId: SITE, days: 90 });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.lastDay, '2026-10-13');
  assert.equal(ok.strikingDistance.length, 1);
  assert.equal(pool.calls[1].inputs.days, 90);
});

test('IA Insights striking distance reads Search Console positions, ranked by times shown', () => {
  const byMetric = new Map([
    ['gsc_query_position', new Map([['near', [18, 15]], ['top', [3, 2]], ['far', [40, 35]], ['two', [12, 19]]])],
    ['kw_position', new Map([['se ranking kw', [14, 13]]])],
  ]);
  const latest = { gsc_query_impressions: { near: 50, two: 300 }, gsc_query_clicks: { near: 1, two: 4 } };
  const r = strikingDistanceReport(byMetric, (m, n) => latest[m]?.[n] ?? null);
  assert.deepEqual(r.items.map((i) => i.name), ['two', 'near']);
  assert.equal(r.source, 'search_console');
  assert.deepEqual(r.items[0].extra, { impressions: 300, clicks: 4 });
  assert.equal(strikingDistanceReport(new Map([['kw_position', new Map([['x', [15]]])]]), () => null), null, 'SE Ranking positions alone make no report');
});

// ── Defect 8: arion.gsc_data written by a real runner for every connected site ──
const tokenDeps = (fetchImpl) => ({
  fetchImpl,
  getAccessTokenImpl: async () => ({ access_token: 'AT' }),
  resolvePropertyImpl: async (_t, domain, preferred) => preferred || `sc-domain:${domain}`,
  now: new Date('2026-10-16T12:00:00Z'),
});

test('one site: the window is replaced (delete, then insert) with daily totals and search-by-page rows', async () => {
  const bodies = [];
  const stub = fetchStub((url, init) => {
    const b = JSON.parse(init.body);
    bodies.push({ url, b });
    if (b.dimensions.length === 1) return { body: { rows: [{ keys: ['2026-10-14'], clicks: 5, impressions: 100, ctr: 0.05, position: 9.5 }] } };
    return { body: { rows: [{ keys: ['2026-10-14', 'roof repair', 'https://x.test/roof'], clicks: 3, impressions: 40, ctr: 0.075, position: 7.25 }] } };
  });
  const pool = fakePool([[/^INSERT INTO arion\.gsc_data/, { rowsAffected: [2] }]]);
  const site = { site_id: SITE, tenant_id: TENANT, domain: 'x.test', gsc_site_url: 'https://x.test/', gsc_oauth_token_ref: 'refresh-token' };
  const r = await syncSiteSearchConsole(pool, site, { days: 30, deps: tokenDeps(stub) });
  assert.equal(r.status, 'ok');
  assert.equal(r.property, 'https://x.test/', 'the stored property is offered first');
  assert.deepEqual(r.window, { start: '2026-09-16', end: '2026-10-15' });
  assert.match(bodies[0].url, /sites\/https%3A%2F%2Fx\.test%2F\/searchAnalytics\/query$/);
  assert.deepEqual(bodies[1].b.dimensions, ['date', 'query', 'page']);
  const del = pool.calls.findIndex((c) => /^DELETE FROM arion\.gsc_data/.test(c.sql));
  const ins = pool.calls.findIndex((c) => /^INSERT INTO arion\.gsc_data/.test(c.sql));
  assert.ok(del >= 0 && ins > del, 'the window is deleted before the rows go in, so a re-run never doubles a number');
  assert.equal(pool.calls[del].inputs.start, '2026-09-16');
  const insert = pool.calls[ins];
  assert.equal(insert.inputs.q0, null, 'the total row has no search');
  assert.equal(insert.inputs.p0, null, 'the total row has no page');
  assert.equal(insert.inputs.q1, 'roof repair');
  assert.equal(insert.inputs.p1, 'https://x.test/roof');
  assert.equal(insert.inputs.c1, 3);
  assert.equal(insert.inputs.tenantId, TENANT);
});

test('Search Console pages through more than one batch of rows', async () => {
  let detailCalls = 0;
  const full = Array.from({ length: PAGE_ROWS }, (_, i) => ({ keys: ['2026-10-14', `q${i}`, 'https://x.test/'], clicks: 0, impressions: 1, ctr: 0, position: 30 }));
  const stub = fetchStub((url, init) => {
    const b = JSON.parse(init.body);
    if (b.dimensions.length === 1) return { body: { rows: [] } };
    detailCalls += 1;
    return { body: { rows: b.startRow === 0 ? full : full.slice(0, 3) } };
  });
  const r = await syncSiteSearchConsole(fakePool(), { site_id: SITE, tenant_id: TENANT, domain: 'x.test', gsc_oauth_token_ref: 't' }, { deps: tokenDeps(stub) });
  assert.equal(detailCalls, 2);
  assert.equal(r.detailRows, PAGE_ROWS + 3);
});

test('a site with no Search Console token is skipped without a call; a refused property writes nothing', async () => {
  const stub = fetchStub(() => ({ status: 403, body: { error: { message: 'User does not have sufficient permission' } } }));
  const pool = fakePool();
  const skipped = await syncSiteSearchConsole(pool, { site_id: SITE, tenant_id: TENANT, domain: 'x.test' }, { deps: tokenDeps(stub) });
  assert.deepEqual(skipped, { status: 'skipped', reason: 'not_connected' });
  assert.equal(stub.seen.length, 0);
  const failed = await syncSiteSearchConsole(pool, { site_id: SITE, tenant_id: TENANT, domain: 'x.test', gbp_oauth_token_ref: 't' }, { deps: tokenDeps(stub) });
  assert.equal(failed.status, 'failed');
  assert.match(failed.reason, /403/);
  assert.equal(pool.calls.length, 0, 'nothing deleted when Google refused');
});

test('the runner syncs every connected site of a business that owns ARION, and only those', async () => {
  const OWNED = 'CCCCCCCC-1111-2222-3333-444444444444';
  const OFF = 'DDDDDDDD-1111-2222-3333-444444444444';
  const pool = fakePool([[/FROM arion\.site WHERE domain IS NOT NULL/, { recordset: [
    { site_id: 'S1', tenant_id: OWNED, domain: 'a.test', gsc_oauth_token_ref: 't' },
    { site_id: 'S2', tenant_id: OFF, domain: 'b.test', gsc_oauth_token_ref: 't' },
    { site_id: 'S3', tenant_id: OWNED, domain: 'c.test' },
  ] }]]);
  const asked = [];
  const stub = fetchStub(() => ({ body: { rows: [] } }));
  const summary = await runSearchConsoleSync(pool, () => {}, {
    ...tokenDeps(stub),
    ownership: async (product, ids) => { asked.push([product, ids]); return { product, owned: [OWNED.toLowerCase()], off: [{ tenantId: OFF, reason: 'ended' }], held: [] }; },
  });
  assert.deepEqual(asked, [['arion', [OWNED, OFF]]], 'only businesses with a connected site are asked about');
  assert.deepEqual(Object.keys(summary.results), ['a.test']);
  assert.equal(summary.sites, 1);
  assert.equal(summary.leftOut, 1);
  assert.equal(summary.notConnected, 1);
  assert.equal(summary.ok, 1);
});

test('the Search Console summary prefers the daily total rows, and falls back to the sum for older rows', () => {
  const q = gscSummarySql(28);
  assert.match(q, /query IS NULL AND page IS NULL/);
  assert.match(q, /NOT EXISTS \(SELECT 1 FROM w t WHERE t\.query IS NULL AND t\.page IS NULL\)/);
  assert.match(q, /DATEADD\(day, -28,/);
  assert.match(gscSummarySql(99999), /DATEADD\(day, -480,/, 'the window is bounded');
  assert.deepEqual(syncWindow(1, new Date('2026-10-16T01:00:00Z')), { start: '2026-10-15', end: '2026-10-15' });
  assert.deepEqual(toGscRows([{ keys: [] }], [{ keys: ['2026-10-01', '', 'p'] }]), [], 'a row with no date or no search is dropped');
});

// ── Defect 10: kw_visibility, comp_share_top10, comp_avg_gap get a writer ──
test('monthly rank numbers: visibility, page-one share against competitors and the position gap', () => {
  const rows = [
    { pm: new Date('2026-09-01T00:00:00Z'), keyword_id: 1, competitor_domain: null, avg_pos: 1 },
    { pm: new Date('2026-09-01T00:00:00Z'), keyword_id: 2, competitor_domain: null, avg_pos: 14.4 },
    { pm: new Date('2026-09-01T00:00:00Z'), keyword_id: 3, competitor_domain: null, avg_pos: null },
    { pm: new Date('2026-09-01T00:00:00Z'), keyword_id: 1, competitor_domain: 'rival.test', avg_pos: 3 },
    { pm: new Date('2026-09-01T00:00:00Z'), keyword_id: 2, competitor_domain: 'rival.test', avg_pos: 4 },
    { pm: new Date('2026-09-01T00:00:00Z'), keyword_id: 2, competitor_domain: 'other.test', avg_pos: 9 },
    { pm: new Date('2026-08-01T00:00:00Z'), keyword_id: 1, competitor_domain: null, avg_pos: 2 },
  ];
  const out = computeRankMetrics(rows);
  const get = (ym, key) => out.find((r) => r.ym === ym && r.key === key)?.value;
  // visibility: (0.27 + ctrWeight(14)=0.016 + not ranking 0) / 3 x 100
  assert.equal(get('2026-09', 'kw_visibility'), 9.5);
  // page one: ours 1 (kw 1), theirs 3 (rival kw1, rival kw2, other kw2) -> 25%
  assert.equal(get('2026-09', 'comp_share_top10'), 25);
  // gap: kw1 1-3 = -2, kw2 14.4-4 = 10.4 -> 4.2
  assert.equal(get('2026-09', 'comp_avg_gap'), 4.2);
  assert.equal(get('2026-08', 'kw_visibility'), 15);
  assert.equal(get('2026-08', 'comp_share_top10'), undefined, 'no competitor read that month: no share row');
  assert.ok(out.every((r) => r.source === 'ours'));
});

test('the monthly SE Ranking aggregation leaves "not in the results" readings out of the average', () => {
  const src = read('lib/insightsSnapshot.js');
  assert.match(src, /AVG\(CASE WHEN position > 0 THEN CAST\(position AS float\) END\) avg_pos/);
  assert.doesNotMatch(src, /AVG\(CAST\(position AS float\)\) avg_pos/);
  const runner = src.slice(src.indexOf('export async function runFullInsightsSnapshot'));
  assert.match(runner, /rankMetrics\(pool, site\)/);
  assert.match(runner, /searchConsoleSync\(pool, site/);
  assert.match(src, /\['bing', pullBingMonthly,/);
});

// ── The plugin's links and media audit, called into the audit ─────────────
test('the plugin link graph and media audit become audit issues', () => {
  const issues = pluginAuditIssues(
    { rows: [
      { post_id: 1, title: 'Services', permalink: 'https://x.test/services/', to_missing: ['/old'], to_unpublished: ['/draft'], is_orphan: false },
      { post_id: 2, title: 'Offer', permalink: 'https://x.test/offer/', to_missing: [], to_unpublished: [], is_orphan: true },
    ] },
    { rows: [
      { attachment_id: 9, title: 'Front', file: '2026/05/front.jpg', is_image: true, has_alt: false, referenced: true, oversized: true, bytes: 2048000, width: 4000 },
      { attachment_id: 10, title: 'Old', file: '2025/01/old.png', is_image: true, has_alt: false, referenced: false, oversized: false },
    ] },
    { siteBase: 'https://x.test' },
  );
  assert.deepEqual(issues.map((i) => [i.severity, i.issue_key]), [
    ['error', 'link_to_missing_page'],
    ['warning', 'image_missing_alt'],
    ['warning', 'link_to_unpublished_page'],
    ['warning', 'orphan_page'],
    ['notice', 'image_oversized'],
    ['notice', 'image_unused'],
  ]);
  const missing = issues[0];
  assert.equal(missing.url, 'https://x.test/services/');
  assert.match(missing.detail_plain, /https:\/\/x\.test\/old, which does not exist/);
  assert.equal(issues.filter((i) => i.issue_key === 'image_missing_alt').length, 1, 'an unused image without alt text is reported as unused, not as missing alt');
  assert.match(issues.find((i) => i.issue_key === 'image_oversized').detail_plain, /2000 KB, 4000px wide/);
});

test('the plugin audit says in words when the plugin is too old or the site cannot be reached', async () => {
  const site = { domain: 'x.test' };
  const out = await readPluginAudit(site, { pluginGet: async (_s, path) => (path === '/content/links' ? { ok: false, status: 404 } : { ok: false, status: 0, pluginStatus: 'unreachable' }) });
  assert.equal(out.status, 'unavailable');
  assert.equal(out.links.status, 'too_old');
  assert.match(out.links.message, /older than the version/);
  assert.equal(out.media.status, 'unreachable');
  assert.deepEqual(out.issues, []);
  const asked = [];
  const ok = await readPluginAudit(site, { pluginGet: async (_s, path) => { asked.push(path); return { ok: true, data: { rows: [], summary: { pages_scanned: 0 } } }; } });
  assert.equal(ok.status, 'ok');
  assert.deepEqual(asked.sort(), ['/content/links', '/media/audit']);
});

// ── Keyword research: the free half ───────────────────────────────────────
test('keyword research asks Bing about the typed phrase and says so when there is no Bing key', async () => {
  const none = await bingKeywordResearch('roof repair', { apiKey: null });
  assert.equal(none.connected, false);
  assert.match(none.message, /Connect Bing Webmaster Tools/);
  const seen = [];
  const r = await bingKeywordResearch('roof repair', { apiKey: 'K', deps: {
    getKeywordStats: async (k, q) => { seen.push(['stats', q]); return [{ date: '2026-10-05', impressions: 90, broadImpressions: 200 }]; },
    getRelatedKeywords: async (k, q) => { seen.push(['related', q]); return [{ query: 'roof repair cost', impressions: 30, broadImpressions: 70 }]; },
  } });
  assert.deepEqual(seen, [['stats', 'roof repair'], ['related', 'roof repair']]);
  assert.deepEqual(r.latestWeek, { date: '2026-10-05', searches: 90, broadSearches: 200 });
  assert.deepEqual(r.related, [{ phrase: 'roof repair cost', searches: 30, broadSearches: 70 }]);
  const down = await bingKeywordResearch('x', { apiKey: 'K', deps: { getKeywordStats: async () => null, getRelatedKeywords: async () => null } });
  assert.equal(down.available, false);
});

test("Search Console matches escape the typed phrase inside LIKE", async () => {
  const pool = fakePool([[/FROM arion\.gsc_data/, { recordset: [{ query: '50% off_roof', clicks: 1, impressions: 9, position: 11.26 }] }]]);
  const rows = await searchConsoleMatches(pool, { siteId: SITE, phrase: '50% off_roof' });
  assert.equal(pool.calls[0].inputs.like, '%50\\% off\\_roof%');
  assert.deepEqual(rows, [{ query: '50% off_roof', clicks: 1, impressions: 9, position: 11.3 }]);
  const free = await freeKeywordResearch(fakePool(), { site: { site_id: SITE }, phrase: 'x', env: {} });
  assert.equal(free.bing.connected, false);
  assert.deepEqual(free.searchConsole, { available: true, matches: [] });
});

// ── Defect 12: competitor limits from one table ───────────────────────────
test('competitor limits come from the onboarding table: Starter 1, Essentials 3, Growth 5, Authority 10 (defect 12)', () => {
  assert.deepEqual(['starter', 'essentials', 'growth', 'authority'].map(competitorLimitFor), [1, 3, 5, 10]);
  assert.equal(competitorLimitFor(null), 0);
  assert.deepEqual(competitorAddDecision({ rung: 'essentials', existing: 2 }), { ok: true, limit: 3 });
  const full = competitorAddDecision({ rung: 'essentials', existing: 3 });
  assert.equal(full.ok, false);
  assert.equal(full.code, 'COMPETITOR_LIMIT_REACHED');
  assert.match(full.message, /up to 3 competitors/);
  assert.equal(competitorAddDecision({ rung: 'starter', existing: 1 }).ok, false);
  assert.equal(competitorAddDecision({ rung: '', existing: 0 }).code, 'NO_COMPETITOR_SLOTS');
});

// ── Defect 1: the "Your Domain Trust" card that was always a dash ─────────
test("the site's own links come from the latest stored link check, or null when there is none (defect 1)", async () => {
  const none = await readOwnLinkSnapshot(fakePool([[/se_ranking_backlink_snapshot/, { recordset: [] }]]), { siteId: SITE });
  assert.equal(none, null);
  const r = await readOwnLinkSnapshot(fakePool([[/se_ranking_backlink_snapshot/, { recordset: [{ checked_on: new Date('2026-10-12T00:00:00Z'), referring_domains: 41, new_domains: 3, lost_domains: 2 }] }]]), { siteId: SITE });
  assert.deepEqual(r, { checkedOn: '2026-10-12', referringDomains: 41, newDomains: 3, lostDomains: 2 });
});

// ── The new routes, over HTTP, gated by their catalog keys ────────────────
async function serve(router, tenantId = TENANT) {
  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId }; next(); });
  app.use(router);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

test('GET /seo/opportunities answers over HTTP: 400 without a site, 404 for another business, 200 with the lists', async () => {
  const pool = fakePool([
    [/FROM arion\.site /, (_q, inputs) => ({ recordset: inputs.tenantId === TENANT ? [{ site_id: SITE, domain: 'x.test', gsc_connected: true }] : [] })],
    [/FROM arion\.gsc_data/, { recordsets: [[{ query: 'roof', clicks: 0, impressions: 120, position: 12 }], [{ last_day: new Date('2026-10-13T00:00:00Z') }]] }],
  ]);
  const s = await serve(buildSeoOwnRouter({ getPool: async () => pool }));
  try {
    assert.equal((await fetch(`${s.base}/seo/opportunities`)).status, 400);
    assert.equal((await fetch(`${s.base}/seo/opportunities?siteId=not-a-guid`)).status, 400);
    const ok = await fetch(`${s.base}/seo/opportunities?siteId=${SITE}&days=90`);
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.days, 90);
    assert.deepEqual(body.strikingDistance.map((x) => x.query), ['roof']);
    const odd = await (await fetch(`${s.base}/seo/opportunities?siteId=${SITE}&days=7`)).json();
    assert.equal(odd.days, 28, 'a window the page does not offer falls back to four weeks');
  } finally { await s.close(); }
  const other = await serve(buildSeoOwnRouter({ getPool: async () => pool }), 'EEEEEEEE-1111-2222-3333-444444444444');
  try {
    assert.equal((await fetch(`${other.base}/seo/opportunities?siteId=${SITE}`)).status, 404);
  } finally { await other.close(); }
});

test('GET /seo/audit/plugin asks the site plugin and answers the issues over HTTP', async () => {
  const s = await serve(buildSeoOwnRouter({
    getPool: async () => fakePool(),
    loadSite: async (_p, tenantId, siteId) => (tenantId === TENANT && siteId === SITE ? { site_id: SITE, domain: 'x.test' } : null),
    pluginGet: async (_site, path) => ({ ok: true, data: path === '/content/links' ? { rows: [{ post_id: 1, title: 'A', permalink: 'https://x.test/a/', to_missing: ['/gone'], to_unpublished: [], is_orphan: false }], summary: {} } : { rows: [], summary: {} } }),
  }));
  try {
    const r = await fetch(`${s.base}/seo/audit/plugin?siteId=${SITE}`);
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.counts.error, 1);
    assert.equal(body.issues[0].issue_key, 'link_to_missing_page');
    assert.equal((await fetch(`${s.base}/seo/audit/plugin?siteId=${TENANT}`)).status, 404);
  } finally { await s.close(); }
});

test('every new SEO route names its catalog key; Core Web Vitals has its row', () => {
  assert.deepEqual(seoFeatureFor('/opportunities', 'GET'), { key: 'arion_seo_opportunities', intent: 'read' });
  assert.deepEqual(seoFeatureFor('/audit/plugin', 'GET'), { key: 'arion_seo_site_audit', intent: 'read' });
  assert.deepEqual(seoFeatureFor('/keywords/research', 'POST'), { key: 'arion_seo_keywords', intent: 'spend' });
  assert.equal(featureForPath('/arion/search/core-web-vitals')?.key, 'arion_search_core_web_vitals');
  assert.equal(featureForPath('/arion/bing/queries')?.key, 'arion_search_bing_copilot');
  const arion = read('routes/arion.js');
  const gate = arion.indexOf("router.use('/seo', requireSeoAddon());");
  const mount = arion.indexOf('router.use(seoOwnRouter);');
  assert.ok(gate > 0 && mount > gate, 'the new SEO routes are mounted behind the SEO add-on gate');
});

// ── Source pins for the edited routes in routes/arion.js ──────────────────
function handler(src, signature) {
  const start = src.indexOf(signature);
  assert.ok(start >= 0, `${signature} is in routes/arion.js`);
  const next = src.indexOf('\nrouter.', start + signature.length);
  return src.slice(start, next < 0 ? undefined : next);
}

test('opening a page never starts a paid audit: the SE Ranking audit read has no start call, and nothing in the routes starts one (defect 11)', () => {
  const src = read('routes/arion.js');
  const get = handler(src, "router.get('/seo/audit', ");
  assert.doesNotMatch(get, /startSiteAudit\(/);
  assert.match(get, /status: 'none'/);
  assert.equal(src.split('startSiteAudit(').length - 1, 0, 'no route starts an SE Ranking audit; SE Ranking keeps its own schedule for the side by side month');
});

test('the Overview AI cards read our tables, with no placeholder and no SE Ranking AI call (defect 6)', () => {
  const ov = handler(read('routes/arion.js'), "router.get('/seo/overview', ");
  assert.match(ov, /readAiEngineCards\(pool, \{ siteId, rung: site\.seo_addon_tier \|\| null, range \}\)/);
  assert.doesNotMatch(ov, /placeholder:\s*true/);
  assert.doesNotMatch(ov, /airt\/llm/);
  assert.match(ov, /aiError: aiCardsError/);
});

test('Search Console routes use the Search Console token and the property it can read (defect 7)', () => {
  const src = read('routes/arion.js');
  const perf = handler(src, "router.get('/search/performance', ");
  assert.match(perf, /siteSearchToken\(site\)/);
  assert.match(perf, /resolveGscProperty\(gscToken\.access_token, site\.domain, site\.gsc_site_url\)/);
  assert.doesNotMatch(perf, /const siteUrl = 'https:\/\/' \+ site\.domain;/);
  for (const sig of ["router.get('/search/url-inspection', ", "router.post('/search/submit-url', ", "router.get('/search/sitemaps', ", "router.post('/search/generate-sitemap', "]) {
    const h = handler(src, sig);
    assert.match(h, /siteSearchToken\(site\)/, sig);
    assert.doesNotMatch(h, /siteRefreshToken\(site\)/, sig);
  }
});

test('the other edited routes call the new code', () => {
  const src = read('routes/arion.js');
  assert.match(handler(src, "router.get('/search/core-web-vitals', "), /readCoreWebVitals\(pool, \{ tenantId, siteId \}\)/);
  assert.doesNotMatch(src, /chromeuxreport/);
  assert.match(handler(src, "router.get('/bing/queries', "), /bingGetTopQueries\(key, bingSiteUrl, 25\)/);
  const research = handler(src, "router.post('/seo/keywords/research', ");
  assert.match(research, /freeKeywordResearch\(pool, \{ site, phrase \}\)/);
  assert.match(research, /dataError: paid\.error/);
  // Competitors > Add moved to routes/arion/seoCompetitorWrite.js (our table first).
  assert.match(read('routes/arion/seoCompetitorWrite.js'), /competitorAddDecision\(\{ rung: site\.seo_addon_tier, existing: limit \}\)/);
  assert.match(handler(src, "router.get('/seo/competitors', "), /competitorLimit: competitorLimitFor\(site\.seo_addon_tier\)/);
  assert.match(handler(src, "router.get('/seo', "), /readOwnLinkSnapshot\(pool, \{ siteId \}\)/);
  assert.match(read('routes/internal.js'), /router\.post\('\/search-console-sync-tick', requireIngestKey,/);
  assert.doesNotMatch(read('scripts/sync-data.js'), /INSERT INTO arion\.gsc_data/, 'the one-business script no longer writes Search Console rows');
});

test('words: no "feed spend" or "directory listing management" in anything this run wrote', () => {
  for (const f of ['lib/seoOwn/engines.js', 'lib/seoOwn/coreWebVitals.js', 'lib/seoOwn/aiEngineCards.js', 'lib/seoOwn/opportunities.js', 'lib/seoOwn/pluginAudit.js', 'lib/seoOwn/keywordResearchFree.js', 'lib/seoOwn/limits.js', 'lib/seoOwn/linkSnapshot.js', 'lib/seoOwn/rankMetricsMonthly.js', 'lib/seoOwn/strikingDistance.js', 'lib/searchConsoleSync.js', 'routes/arion/seoOwn.js']) {
    const t = read(f);
    assert.doesNotMatch(t, /feed spend/i, f);
    assert.doesNotMatch(t, /directory listing management/i, f);
  }
});

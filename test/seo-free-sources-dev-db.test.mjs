// The SQL behind the Phase 1 free sources, run for real against the DEV
// database (the Docker iadm-sqlserver on loopback): the Search Console runner's
// insert and the readers of arion.gsc_data (summary, Opportunities, keyword
// research matches), the AI cards over arion.seo_ai_answer, Core Web Vitals
// over arion.site_pagespeed_snapshot, the own-links card, and the monthly rank
// numbers over arion.se_ranking_position_history. Google is stubbed; nothing
// leaves the machine.
//
// Every seeded row belongs to a random site id that no business has, and is
// deleted at the end. The test runs only when the database is provably
// loopback (a presence check); anywhere else it is skipped and says why.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import { syncSiteSearchConsole, gscSummarySql } from '../lib/searchConsoleSync.js';
import { readSearchConsoleOpportunities } from '../lib/seoOwn/opportunities.js';
import { searchConsoleMatches } from '../lib/seoOwn/keywordResearchFree.js';
import { readAiEngineCards } from '../lib/seoOwn/aiEngineCards.js';
import { readCoreWebVitals } from '../lib/seoOwn/coreWebVitals.js';
import { readOwnLinkSnapshot } from '../lib/seoOwn/linkSnapshot.js';
import { readRankMetricsMonthly } from '../lib/seoOwn/rankMetricsMonthly.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((s) => s.trim());
const LOOPBACK = ['localhost', '127.0.0.1', '::1'].includes((host || '').toLowerCase());
let pool = null;
let skipReason = null;
if (!LOOPBACK) skipReason = `SQL_SERVER "${host || ''}" is not loopback; this test runs on the dev database only`;
else if (!process.env.SQL_USER || !process.env.SQL_PASSWORD) skipReason = 'SQL_USER / SQL_PASSWORD are not set (the dev stack .env)';

const SITE = randomUUID().toUpperCase();
const TENANT = randomUUID().toUpperCase();
const today = new Date();
const dayAgo = (n) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - n)).toISOString().slice(0, 10);

before(async () => {
  if (skipReason) return;
  try {
    pool = await new sql.ConnectionPool({
      server: host, port: Number(port || 1433), database: process.env.SERVICES_SQL_DATABASE || 'iadm_services',
      user: process.env.SQL_USER, password: process.env.SQL_PASSWORD,
      options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 8000, requestTimeout: 60000,
    }).connect();
    const t = await pool.request().query("SELECT OBJECT_ID('arion.seo_ai_answer','U') AS a, OBJECT_ID('arion.gsc_data','U') AS g");
    if (!t.recordset[0].a || !t.recordset[0].g) skipReason = 'migration 079 or the gsc_data table is not on the dev database';
  } catch (e) {
    skipReason = `the dev database did not answer: ${e.message}`;
  }
});

async function cleanup() {
  if (!pool) return;
  const r = () => pool.request().input('sid', sql.UniqueIdentifier, SITE);
  await r().query('DELETE FROM arion.seo_ai_answer WHERE site_id = @sid; DELETE FROM arion.seo_prompt WHERE site_id = @sid;');
  for (const t of ['gsc_data', 'site_pagespeed_snapshot', 'se_ranking_backlink_snapshot', 'se_ranking_position_history']) {
    await r().query(`DELETE FROM arion.${t} WHERE site_id = @sid`);
  }
}

after(async () => {
  if (!pool) return;
  await cleanup();
  const left = await pool.request().input('sid', sql.UniqueIdentifier, SITE).query(`
    SELECT (SELECT COUNT(*) FROM arion.gsc_data WHERE site_id=@sid) + (SELECT COUNT(*) FROM arion.seo_ai_answer WHERE site_id=@sid)
         + (SELECT COUNT(*) FROM arion.site_pagespeed_snapshot WHERE site_id=@sid) + (SELECT COUNT(*) FROM arion.se_ranking_position_history WHERE site_id=@sid) AS n`);
  await pool.close();
  assert.equal(left.recordset[0].n, 0, 'every seeded row is gone');
});

/** The real pool, except that the site lookup answers a site row (no arion.site row is seeded). */
function withSite(siteRow) {
  return {
    request() {
      const real = pool.request();
      const wrapped = {
        input(...a) { real.input(...a); return wrapped; },
        async query(text) {
          if (/FROM arion\.site WHERE tenant_id = @tenantId AND site_id = @siteId/.test(text)) return { recordset: [siteRow], recordsets: [[siteRow]] };
          return real.query(text);
        },
      };
      return wrapped;
    },
  };
}

test('the Search Console runner writes the window for real, and a second run never doubles it', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const d = dayAgo(3);
  const fetchImpl = async (_url, init) => {
    const b = JSON.parse(init.body);
    const rows = b.dimensions.length === 1
      ? [{ keys: [d], clicks: 10, impressions: 500, ctr: 0.02, position: 12.5 }]
      : [
        { keys: [d, 'emergency plumber', 'https://dev.example/plumbing/'], clicks: 2, impressions: 300, ctr: 0.0067, position: 14.2 },
        { keys: [d, 'emergency plumber', 'https://dev.example/'], clicks: 0, impressions: 40, ctr: 0, position: 18 },
        { keys: [d, 'drain cleaning', 'https://dev.example/drains/'], clicks: 6, impressions: 120, ctr: 0.05, position: 5 },
      ];
    return { ok: true, status: 200, json: async () => ({ rows }) };
  };
  const site = { site_id: SITE, tenant_id: TENANT, domain: 'dev.example', gsc_oauth_token_ref: 'dev-refresh-token' };
  const deps = { fetchImpl, getAccessTokenImpl: async () => ({ access_token: 'AT' }), resolvePropertyImpl: async () => 'sc-domain:dev.example' };
  const first = await syncSiteSearchConsole(pool, site, { days: 30, deps });
  assert.equal(first.status, 'ok');
  assert.equal(first.inserted, 4);
  const second = await syncSiteSearchConsole(pool, site, { days: 30, deps });
  assert.equal(second.inserted, 4);
  const n = await pool.request().input('sid', sql.UniqueIdentifier, SITE).query('SELECT COUNT(*) AS n, SUM(clicks) AS c FROM arion.gsc_data WHERE site_id = @sid');
  assert.equal(n.recordset[0].n, 4, 'the second run replaced the window');
  assert.equal(n.recordset[0].c, 18);

  const sum = await pool.request().input('tenantId', sql.UniqueIdentifier, TENANT).input('siteId', sql.UniqueIdentifier, SITE).query(gscSummarySql(28));
  assert.equal(sum.recordset[0].clicks, 10, 'the summary reads the total row, not total + detail');
  assert.equal(sum.recordset[0].impressions, 500);
  assert.equal(Number(sum.recordset[0].avgPosition.toFixed(1)), 12.5);
});

test('Opportunities and keyword research matches read those rows with real SQL', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const out = await readSearchConsoleOpportunities(withSite({ site_id: SITE, domain: 'dev.example', gsc_connected: true }), { tenantId: TENANT, siteId: SITE, days: 28 });
  assert.equal(out.status, 'ok');
  assert.deepEqual(out.strikingDistance.map((r) => r.query), ['emergency plumber']);
  const ep = out.strikingDistance[0];
  assert.equal(ep.impressions, 340);
  assert.equal(ep.position, 14.6, 'impression-weighted across both pages: (14.2 x 300 + 18 x 40) / 340');
  assert.equal(ep.page, 'https://dev.example/plumbing/', 'the page Google showed most');
  assert.deepEqual(out.nearTop3.map((r) => r.query), ['drain cleaning']);
  assert.equal(out.lastDay, dayAgo(3));

  const m = await searchConsoleMatches(pool, { siteId: SITE, phrase: 'plumber' });
  assert.deepEqual(m.map((r) => r.query), ['emergency plumber']);
  const none = await searchConsoleMatches(pool, { siteId: SITE, phrase: '100%' });
  assert.deepEqual(none, [], 'the % in a phrase is matched literally');
});

test('AI cards aggregate our answers per engine with real SQL', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const p = await pool.request().input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE).query(`
    INSERT INTO arion.seo_prompt (tenant_id, site_id, prompt_text, source) OUTPUT INSERTED.seo_prompt_id VALUES (@tid, @sid, N'best plumber near me', N'by_hand');`);
  const pid = p.recordset[0].seo_prompt_id;
  const ins = (engine, day, mentioned, vis) => pool.request()
    .input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE).input('pid', sql.BigInt, pid)
    .input('e', sql.NVarChar(20), engine).input('d', sql.Date, day).input('m', sql.Bit, mentioned).input('v', sql.Decimal(5, 2), vis)
    .query(`INSERT INTO arion.seo_ai_answer (tenant_id, site_id, seo_prompt_id, engine, checked_for, checked_at, brand_mentioned, visibility_score, source)
            VALUES (@tid, @sid, @pid, @e, @d, SYSDATETIMEOFFSET(), @m, @v, N'model_api')`);
  await ins('claude', dayAgo(2), 1, 60);
  await ins('claude', dayAgo(9), 0, 20);
  await ins('claude', dayAgo(40), 1, 50);
  const range = { current: { start: dayAgo(29), end: dayAgo(0) }, prior: { start: dayAgo(59), end: dayAgo(30) } };
  const cards = await readAiEngineCards(pool, { siteId: SITE, rung: 'authority', range });
  const c = cards.find((x) => x.engineId === 'claude');
  assert.equal(c.checked, true);
  assert.deepEqual([c.current.answers, c.current.mentions, c.current.visibility], [2, 1, 40]);
  assert.equal(c.prior.mentions, 1);
  assert.equal(c.prompts, 1);
  assert.equal(cards.find((x) => x.engineId === 'chatgpt').checked, false);
});

test('Core Web Vitals read the stored speed tests with real SQL', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await pool.request().input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE).input('d', sql.Date, dayAgo(1))
    .input('u', sql.NVarChar(sql.MAX), JSON.stringify({ lcp: { percentile: 2200, category: 'FAST' }, inp: { percentile: 250, category: 'AVERAGE' }, cls: { percentile: 3, category: 'FAST' } }))
    .query(`INSERT INTO arion.site_pagespeed_snapshot (tenant_id, site_id, run_date, strategy, performance_score, lcp_ms, cls_score, tbt_ms, crux_url_json, triggered_by)
            VALUES (@tid, @sid, @d, 'mobile', 64, 3900, 0.01, 420, @u, 'manual'),
                   (@tid, @sid, @d, 'desktop', 92, 1200, 0.00, 30, NULL, 'manual')`);
  const out = await readCoreWebVitals(pool, { tenantId: TENANT, siteId: SITE });
  assert.equal(out.status, 'ok');
  assert.equal(out.headlineStrategy, 'mobile');
  assert.equal(out.source, 'field_page');
  assert.deepEqual(out.metrics.inp, { p75: 250, rating: 'needs_improvement', from: 'field' });
  assert.equal(out.passing, false);
  assert.equal(out.strategies.desktop.source, 'lab');
  assert.equal(out.history.length, 2);
  const other = await readCoreWebVitals(pool, { tenantId: randomUUID(), siteId: SITE });
  assert.equal(other.status, 'no_test', "another business never reads this site's rows");
});

test('the own-links card and the monthly rank numbers run on real rows', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const insLink = (dom, status, day) => pool.request().input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE)
    .input('r', sql.NVarChar(300), dom).input('s', sql.NVarChar(20), status).input('d', sql.Date, day)
    .query('INSERT INTO arion.se_ranking_backlink_snapshot (tenant_id, site_id, referring_domain, link_status, snapshot_date) VALUES (@tid, @sid, @r, @s, @d)');
  await insLink('a.example', 'active', dayAgo(10));
  await insLink('a.example', 'active', dayAgo(3));
  await insLink('b.example', 'new', dayAgo(3));
  await insLink('c.example', 'lost', dayAgo(3));
  assert.deepEqual(await readOwnLinkSnapshot(pool, { siteId: SITE }), { checkedOn: dayAgo(3), referringDomains: 2, newDomains: 1, lostDomains: 1 });

  const insPos = (kw, comp, pos, day) => pool.request().input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE)
    .input('k', sql.NVarChar(50), kw).input('c', sql.NVarChar(300), comp).input('p', sql.Int, pos).input('d', sql.Date, day)
    .query(`INSERT INTO arion.se_ranking_position_history (tenant_id, site_id, se_project_id, site_engine_id, keyword_id, keyword, competitor_domain, position, recorded_for)
            VALUES (@tid, @sid, N'dev', N'E1', @k, @k, @c, @p, @d)`);
  const d1 = dayAgo(0).slice(0, 8) + '01';
  const d2 = dayAgo(0).slice(0, 8) + '02';
  await insPos('k1', null, 2, d1);
  await insPos('k1', null, 0, d2); // a "not in the results" day is left out of the average
  await insPos('k2', null, 0, d1);
  await insPos('k1', 'Rival.example', 1, d1);
  const rows = await readRankMetricsMonthly(pool, { site_id: SITE });
  const ym = d1.slice(0, 7);
  const v = (k) => rows.find((r) => r.ym === ym && r.key === k)?.value;
  assert.equal(v('kw_visibility'), 7.5, '(ctrWeight(2)=0.15 + not ranking 0) / 2 x 100');
  assert.equal(v('comp_share_top10'), 50);
  assert.equal(v('comp_avg_gap'), 1);
});

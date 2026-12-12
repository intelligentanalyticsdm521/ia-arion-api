// The SEO rank routes on OUR tables (routes/arion/seoRank.js, lib/seoOwn/
// rankRead.js), with every statement run for real on the DEV database (the
// Docker iadm-sqlserver on loopback): seeded keywords, competitors and
// readings (moved history and our own checks) for a random site id are read
// by the real routes over HTTP, and Market Monitor's moves read our readings.
// The site row itself is handed in (no business owns the random site id).
//
// Seeded rows are deleted at the end (checked). Runs only when the database is
// provably loopback; anywhere else it is skipped and says why.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import express from 'express';
import { buildSeoRankRouter } from '../routes/arion/seoRank.js';
import { createRankRowsCache } from '../lib/seoOwn/rankRead.js';
import { readCompetitorMoves } from '../lib/seoOwn/rankRead.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((s) => s.trim());
const LOOPBACK = ['localhost', '127.0.0.1', '::1'].includes((host || '').toLowerCase());
let pool = null;
let skipReason = null;
if (!LOOPBACK) skipReason = `SQL_SERVER "${host || ''}" is not loopback; this test runs on the dev database only`;
else if (!process.env.SQL_USER || !process.env.SQL_PASSWORD) skipReason = 'SQL_USER / SQL_PASSWORD are not set (the dev stack .env)';

const SITE = randomUUID().toUpperCase();
const TENANT = randomUUID().toUpperCase();
// A second site with only the moved history (no check of ours yet).
const SITE2 = randomUUID().toUpperCase();
const DAY = 86400000;
const ago = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);

before(async () => {
  if (skipReason) return;
  try {
    pool = await new sql.ConnectionPool({
      server: host, port: Number(port || 1433), database: process.env.SERVICES_SQL_DATABASE || 'iadm_services',
      user: process.env.SQL_USER, password: process.env.SQL_PASSWORD,
      options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 8000, requestTimeout: 60000,
    }).connect();
    const have = await pool.request().query("SELECT OBJECT_ID('arion.seo_position','U') AS p, OBJECT_ID('arion.seo_audit_run','U') AS a");
    if (!have.recordset[0].p || !have.recordset[0].a) skipReason = 'migration 079 is not on the dev database';
  } catch (e) {
    skipReason = `the dev database did not answer: ${e.message}`;
  }
});

const r = (site = SITE) => pool.request().input('sid', sql.UniqueIdentifier, site).input('tid', sql.UniqueIdentifier, TENANT);
after(async () => {
  if (!pool) return;
  try {
    for (const site of [SITE, SITE2]) {
      for (const t of ['seo_position', 'seo_keyword', 'seo_competitor', 'seo_audit_run']) await r(site).query(`DELETE FROM arion.${t} WHERE site_id = @sid`);
      const left = await r(site).query(`SELECT (SELECT COUNT(*) FROM arion.seo_position WHERE site_id = @sid) + (SELECT COUNT(*) FROM arion.seo_keyword WHERE site_id = @sid)
        + (SELECT COUNT(*) FROM arion.seo_competitor WHERE site_id = @sid) + (SELECT COUNT(*) FROM arion.seo_audit_run WHERE site_id = @sid) AS n`);
      assert.equal(left.recordset[0].n, 0, 'every seeded row is gone');
    }
  } finally { await pool.close(); }
});

async function keyword(text, { site = SITE, status = 'active' } = {}) {
  return (await r(site).input('kw', sql.NVarChar(400), text).input('st', sql.NVarChar(10), status).query(`
    INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, source, status) OUTPUT inserted.seo_keyword_id VALUES (@tid, @sid, @kw, N'se_ranking', @st)`)).recordset[0].seo_keyword_id;
}
async function reading(kid, engine, d, position, source, { rowId = null, competitor = null, hour = 6, url = null, site = SITE } = {}) {
  await r(site).input('kid', sql.BigInt, kid).input('eng', sql.NVarChar(20), engine).input('d', sql.Date, d)
    .input('at', sql.DateTimeOffset, new Date(`${d}T${String(hour).padStart(2, '0')}:00:00Z`))
    .input('pos', sql.Int, position).input('src', sql.NVarChar(20), source).input('rid', sql.BigInt, rowId)
    .input('cd', sql.NVarChar(300), competitor).input('url', sql.NVarChar(1000), url)
    .query(`INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, competitor_domain, checked_for, checked_at, position, landing_url, depth, source, source_row_id)
            VALUES (@tid, @sid, @kid, @eng, @cd, @d, @at, @pos, @url, 30, @src, @rid)`);
}

test('the rank routes and Market Monitor moves run their SQL on the dev database and answer from our readings', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const a = await keyword('synthetic rank route a');
  const b = await keyword('synthetic rank route b');
  await r().query(`INSERT INTO arion.seo_competitor (tenant_id, site_id, domain, source) VALUES (@tid, @sid, N'rival.test', N'by_hand')`);
  await r().query(`INSERT INTO arion.seo_audit_run (tenant_id, site_id, status, started_by, score, pages_crawled, errors_found, warnings_found, notices_found, finished_at)
                   VALUES (@tid, @sid, N'finished', N'schedule', 77, 10, 2, 3, 4, SYSDATETIMEOFFSET())`);
  const base = Math.floor(Math.random() * 1e9) + 2e9;
  await reading(a, 'google_desktop', ago(20), 9, 'se_ranking_history', { rowId: base + 1 });
  await reading(a, 'google_desktop', ago(9), 6, 'se_ranking_history', { rowId: base + 2, hour: 0 });
  await reading(a, 'google_desktop', ago(9), 5, 'feed', { hour: 9, url: 'https://example.test/a' });
  await reading(a, 'google_desktop', ago(2), 4, 'feed', { url: 'https://example.test/a' });
  await reading(b, 'bing_desktop', ago(2), 14, 'feed');
  await reading(a, 'google_desktop', ago(20), 12, 'feed', { competitor: 'rival.test' });
  await reading(a, 'google_desktop', ago(2), 2, 'feed', { competitor: 'rival.test' });
  await reading(b, 'google_desktop', ago(2), 8, 'feed', { competitor: 'rival.test' });
  // A keyword the site no longer tracks (paused) with a reading: not listed, as SE Ranking did not list it.
  const c = await keyword('synthetic rank route paused', { status: 'paused' });
  await reading(c, 'google_desktop', ago(2), 1, 'feed');
  await reading(c, 'google_desktop', ago(2), 3, 'feed', { competitor: 'rival.test' });

  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; next(); });
  app.use('/arion', buildSeoRankRouter({
    rowsCache: createRankRowsCache({ ttlMs: 0 }),
    getPool: async () => pool,
    loadSite: async (_p, tid, sid) => (tid === TENANT && sid === SITE ? { site_id: SITE, tenant_id: TENANT, domain: 'example.test', seo_addon_tier: 'growth', se_ranking_project_id: null } : null),
    readAiCards: async () => [],
    readOwnLinks: async () => null,
    env: {},
  }));
  app.use('/arion', (req, res) => res.status(418).json({ old: true }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const get = async (p) => { const x = await fetch(`http://127.0.0.1:${server.address().port}/arion${p}${p.includes('?') ? '&' : '?'}siteId=${SITE}`); return { status: x.status, body: await x.json() }; };
  try {
    const rk = await get('/seo/rankings');
    assert.equal(rk.status, 200, JSON.stringify(rk.body).slice(0, 300));
    assert.equal(rk.body.dataSource, 'ours');
    const ka = rk.body.keywords.find((k) => k.keyword === 'synthetic rank route a');
    assert.deepEqual(ka.perEngine.find((e) => e.engineId === 'google_desktop').series.map((s) => s.pos), [9, 5, 4], 'one series; the overlap day keeps the later check');
    assert.equal(ka.url, 'https://example.test/a');
    assert.equal(rk.body.keywords.find((k) => k.keyword === 'synthetic rank route b').currentPosition, 14);
    assert.equal(rk.body.keywords.length, 2, 'the paused keyword is not listed');
    assert.equal(rk.body.stats.current.totalKeywords, 2);

    const ov = await get('/seo/overview');
    assert.equal(ov.status, 200);
    assert.deepEqual(ov.body.heroCards.standard.map((c) => c.engineId).sort(), ['bing_desktop', 'google_desktop']);

    const kd = await get(`/seo/keyword/${a}`);
    assert.equal(kd.status, 200);
    assert.equal(kd.body.keyword.keyword, 'synthetic rank route a');

    const landing = await get('/seo');
    assert.equal(landing.status, 200);
    assert.equal(landing.body.snapshot.auditScore, 77);
    assert.equal(landing.body.snapshot.trackedKeywords, 2);

    const co = await get('/seo/competitors');
    assert.equal(co.status, 200);
    const rival = co.body.competitors[0];
    assert.equal(rival.domain, 'rival.test');
    assert.equal(rival.top10, 2);
    assert.equal(rival.linkStrength, null);
    assert.equal(rival.url, 'https://rival.test', 'a link that opens the competitor, not a Portal page');
    assert.ok(!rival.positions.some((x) => x.keyword === 'synthetic rank route paused'), 'the paused keyword is not compared');
    assert.deepEqual(co.body.contentGap.map((g) => g.keyword), ['synthetic rank route b']);

    const de = await get('/seo/decay');
    assert.equal(de.status, 200);
    assert.ok(Array.isArray(de.body.decaying));

    const dg = await get('/seo/diagnostic');
    assert.equal(dg.status, 200);
    assert.equal(dg.body.results.ourKeywords.count, 2);
    assert.equal(dg.body.results.ourChecks.count, 8, 'every reading of ours, the two on the paused keyword included');
    assert.equal(dg.body.results.movedHistory.count, 2);

    const mv = await readCompetitorMoves(pool, { tenantId: TENANT, siteId: SITE, windowDays: 30 });
    assert.equal(mv.source, 'ours');
    assert.deepEqual(mv.moves.map((m) => [m.competitorDomain, m.firstPosition, m.lastPosition, m.direction]), [['rival.test', 12, 2, 'up']]);
  } finally {
    await new Promise((res) => server.close(res));
  }
});

test('a site with only the moved history (no check of ours yet) stays on the SE Ranking reads on every route, and Market Monitor reads the old table', async (t) => {
  if (skipReason) return t.skip(skipReason);
  // What the one-time history copy writes: keywords, a competitor and readings, all source se_ranking_history.
  const a = await keyword('synthetic history only a', { site: SITE2 });
  await r(SITE2).query(`INSERT INTO arion.seo_competitor (tenant_id, site_id, domain, source) VALUES (@tid, @sid, N'rival.test', N'se_ranking')`);
  const base = Math.floor(Math.random() * 1e9) + 3e9;
  await reading(a, 'google_desktop', ago(20), 9, 'se_ranking_history', { rowId: base + 1, site: SITE2 });
  await reading(a, 'google_desktop', ago(2), 4, 'se_ranking_history', { rowId: base + 2, site: SITE2 });
  await reading(a, 'google_desktop', ago(20), 14, 'se_ranking_history', { rowId: base + 3, site: SITE2, competitor: 'rival.test' });
  await reading(a, 'google_desktop', ago(2), 2, 'se_ranking_history', { rowId: base + 4, site: SITE2, competitor: 'rival.test' });

  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; next(); });
  app.use('/arion', buildSeoRankRouter({
    rowsCache: createRankRowsCache({ ttlMs: 0 }),
    getPool: async () => pool,
    loadSite: async (_p, tid, sid) => (tid === TENANT && sid === SITE2 ? { site_id: SITE2, tenant_id: TENANT, domain: 'example2.test', seo_addon_tier: 'growth', se_ranking_project_id: 99 } : null),
    readAiCards: async () => [],
    readOwnLinks: async () => null,
    env: {},
  }));
  app.use('/arion', (req, res) => res.status(418).json({ old: true }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const get = async (p) => { const x = await fetch(`http://127.0.0.1:${server.address().port}/arion${p}${p.includes('?') ? '&' : '?'}siteId=${SITE2}`); return { status: x.status, body: await x.json() }; };
  try {
    for (const p of ['/seo', '/seo/rankings', '/seo/overview', `/seo/keyword/${a}`, '/seo/competitors', '/seo/decay', '/seo/diagnostic']) {
      const x = await get(p);
      assert.equal(x.status, 418, `${p} passes on to the SE Ranking read (got ${x.status})`);
      assert.equal(x.body.old, true, p);
    }
    const mv = await readCompetitorMoves(pool, { tenantId: TENANT, siteId: SITE2, windowDays: 30 });
    assert.equal(mv.source, 'se_ranking_history', 'the copied history alone does not move Market Monitor');
  } finally {
    await new Promise((res) => server.close(res));
  }
});

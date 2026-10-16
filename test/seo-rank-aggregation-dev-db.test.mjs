// The monthly rank numbers across the switch month, for real on the DEV
// database (the Docker iadm-sqlserver on loopback): a keyword with readings
// moved from SE Ranking (source 'se_ranking_history') and our own checks
// (source 'feed') in the same month is ONE monthly line, through
// lib/insightsSnapshot.js aggregateSeRankingMonthly into arion.metric_monthly,
// and lib/seoOwn/rankMetricsMonthly.js reads the same series.
//
// Seeded rows belong to a random site id that no business has and are deleted
// at the end (checked). Runs only when the database is provably loopback;
// anywhere else it is skipped and says why.
//
// Mutation: node scripts/dev/seo-rank-mutation-check.mjs (grouping the month
// by source as well splits the line and this goes red).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import { aggregateSeRankingMonthly } from '../lib/insightsSnapshot.js';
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
// The month before this one: inside the 13 months the aggregation reads.
const now = new Date();
const M = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const day = (d) => new Date(Date.UTC(M.getUTCFullYear(), M.getUTCMonth(), d)).toISOString().slice(0, 10);
const PM = day(1);

before(async () => {
  if (skipReason) return;
  try {
    pool = await new sql.ConnectionPool({
      server: host, port: Number(port || 1433), database: process.env.SERVICES_SQL_DATABASE || 'iadm_services',
      user: process.env.SQL_USER, password: process.env.SQL_PASSWORD,
      options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 8000, requestTimeout: 60000,
    }).connect();
    const have = await pool.request().query("SELECT OBJECT_ID('arion.seo_position','U') AS p, OBJECT_ID('arion.metric_monthly','U') AS m");
    if (!have.recordset[0].p || !have.recordset[0].m) skipReason = 'migration 079 or 046 is not on the dev database';
  } catch (e) {
    skipReason = `the dev database did not answer: ${e.message}`;
  }
});

const r = () => pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT);
async function cleanup() {
  if (!pool) return;
  await r().query('DELETE FROM arion.seo_position WHERE site_id = @sid');
  await r().query('DELETE FROM arion.seo_keyword WHERE site_id = @sid');
  await r().query('DELETE FROM arion.metric_monthly WHERE site_id = @sid');
}

after(async () => {
  if (!pool) return;
  try {
    await cleanup();
    const left = await r().query(`
      SELECT (SELECT COUNT(*) FROM arion.seo_position WHERE site_id = @sid) + (SELECT COUNT(*) FROM arion.seo_keyword WHERE site_id = @sid)
           + (SELECT COUNT(*) FROM arion.metric_monthly WHERE site_id = @sid) AS n`);
    assert.equal(left.recordset[0].n, 0, 'every seeded row is gone');
  } finally { await pool.close(); }
});

async function keyword(text) {
  const x = await r().input('kw', sql.NVarChar(400), text).query(`
    INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, source) OUTPUT inserted.seo_keyword_id VALUES (@tid, @sid, @kw, N'se_ranking')`);
  return x.recordset[0].seo_keyword_id;
}
async function reading(kid, engine, d, position, source, rowId = null, competitor = null) {
  await r().input('kid', sql.BigInt, kid).input('eng', sql.NVarChar(20), engine).input('d', sql.Date, d)
    .input('pos', sql.Int, position).input('src', sql.NVarChar(20), source).input('rid', sql.BigInt, rowId)
    .input('cd', sql.NVarChar(300), competitor)
    .query(`INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, competitor_domain, checked_for, checked_at, position, depth, source, source_row_id)
            VALUES (@tid, @sid, @kid, @eng, @cd, @d, CAST(@d AS datetimeoffset), @pos, 30, @src, @rid)`);
}

test('the switch month: moved history and our own checks are one monthly line per keyword', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const a = await keyword('synthetic rank aggregation a');
  const b = await keyword('synthetic rank aggregation b');
  const base = Math.floor(Math.random() * 1e9) + 1e9;
  // a: history on days 3 and 10 (5, 7), our check on day 24 (3) -> one line, average 5
  await reading(a, 'google_desktop', day(3), 5, 'se_ranking_history', base + 1);
  await reading(a, 'google_desktop', day(10), 7, 'se_ranking_history', base + 2);
  await reading(a, 'google_desktop', day(24), 3, 'feed');
  // b: history day 5 not found, our check day 24 at 12 -> one line, average 12
  await reading(b, 'google_desktop', day(5), null, 'se_ranking_history', base + 3);
  await reading(b, 'google_desktop', day(24), 12, 'feed');
  // a mobile reading: not the main engine, not counted
  await reading(a, 'google_mobile', day(24), 1, 'feed');
  // a competitor on a: page one
  await reading(a, 'google_desktop', day(24), 2, 'feed', null, 'rival.test');

  const written = await aggregateSeRankingMonthly(pool, { tenant_id: TENANT, site_id: SITE });
  assert.ok(written > 0);
  const rows = (await r().input('pm', sql.Date, PM).query(`
    SELECT metric_key, dimension_value, value, source FROM arion.metric_monthly
     WHERE site_id = @sid AND period_month = @pm ORDER BY metric_key, dimension_value`)).recordset;
  const v = (k) => rows.filter((x) => x.metric_key === k).map((x) => [x.dimension_value, Number(x.value)]);
  assert.deepEqual(v('kw_tracked'), [[null, 2]], 'two keywords, not three or four');
  assert.deepEqual(v('kw_top3'), [[null, 0]]);
  assert.deepEqual(v('kw_top10'), [[null, 1]]);
  assert.deepEqual(v('kw_top30'), [[null, 2]]);
  assert.deepEqual(v('kw_position'), [['synthetic rank aggregation a', 5], ['synthetic rank aggregation b', 12]], 'one position line per keyword');
  assert.ok(rows.every((x) => x.source === 'ours'));

  // A second run leaves the same numbers (MERGE, no duplicates).
  await aggregateSeRankingMonthly(pool, { tenant_id: TENANT, site_id: SITE });
  const again = (await r().input('pm', sql.Date, PM).query('SELECT COUNT(*) n FROM arion.metric_monthly WHERE site_id = @sid AND period_month = @pm')).recordset[0].n;
  assert.equal(again, rows.length);

  // The rank metrics read the same series: share of page one and the gap to the best competitor.
  const rm = await readRankMetricsMonthly(pool, { tenant_id: TENANT, site_id: SITE });
  const month = PM.slice(0, 7);
  const m = Object.fromEntries(rm.filter((x) => x.ym === month).map((x) => [x.key, x.value]));
  assert.equal(m.comp_share_top10, 50, 'the site holds a on page one (5), the rival holds a (2): half');
  assert.equal(m.comp_avg_gap, 3, '5 against the rival 2');
  assert.ok(m.kw_visibility > 0);
});

test('a site with only the moved history (no check of ours yet) is not counted from our table', async (t) => {
  if (skipReason) return t.skip(skipReason);
  // A second random site: what the one-time history copy writes, and nothing from our checks.
  const site2 = randomUUID().toUpperCase();
  const r2 = () => pool.request().input('sid', sql.UniqueIdentifier, site2).input('tid', sql.UniqueIdentifier, TENANT);
  try {
    const kid = (await r2().query(`INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, source) OUTPUT inserted.seo_keyword_id
                                   VALUES (@tid, @sid, N'synthetic history only', N'se_ranking')`)).recordset[0].seo_keyword_id;
    const base = Math.floor(Math.random() * 1e9) + 4e9;
    await r2().input('kid', sql.BigInt, kid).input('d', sql.Date, day(3)).input('rid', sql.BigInt, base)
      .query(`INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, checked_for, checked_at, position, depth, source, source_row_id)
              VALUES (@tid, @sid, @kid, N'google_desktop', @d, CAST(@d AS datetimeoffset), 4, 30, N'se_ranking_history', @rid)`);
    const written = await aggregateSeRankingMonthly(pool, { tenant_id: TENANT, site_id: site2 });
    assert.equal(written, 0, 'nothing written from the copied history; the old table (empty for this site) is read');
    const ours = (await r2().query(`SELECT COUNT(*) n FROM arion.metric_monthly WHERE site_id = @sid AND source = 'ours'`)).recordset[0].n;
    assert.equal(ours, 0);
    const rm = await readRankMetricsMonthly(pool, { tenant_id: TENANT, site_id: site2 });
    assert.equal(rm.length, 0, 'the rank metrics read the old table too');
  } finally {
    await r2().query('DELETE FROM arion.seo_position WHERE site_id = @sid');
    await r2().query('DELETE FROM arion.seo_keyword WHERE site_id = @sid');
    await r2().query('DELETE FROM arion.metric_monthly WHERE site_id = @sid');
    const left = (await r2().query(`SELECT (SELECT COUNT(*) FROM arion.seo_position WHERE site_id = @sid) + (SELECT COUNT(*) FROM arion.seo_keyword WHERE site_id = @sid)
      + (SELECT COUNT(*) FROM arion.metric_monthly WHERE site_id = @sid) AS n`)).recordset[0].n;
    assert.equal(left, 0, 'every seeded row is gone');
  }
});

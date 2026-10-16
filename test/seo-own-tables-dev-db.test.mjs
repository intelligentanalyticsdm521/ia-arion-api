// Migration 079 (our own SEO tables) and the history mapping script, run for
// real against the DEV database (the Docker iadm-sqlserver on loopback).
//
//  - the migration applies twice in a row without an error;
//  - the CHECKs and unique indexes refuse what they are there to refuse;
//  - the mapping script's SQL moves seeded history onto mapped keyword and
//    engine ids, a second apply inserts nothing, and a month holding history
//    rows (two SE Ranking ids for one keyword) and a feed row aggregates to one
//    line per keyword.
//
// Seeded rows belong to a random site id that no business has, and are
// deleted at the end. The test runs only when the database is provably
// loopback (a presence check, never "not production"); anywhere else it is
// skipped and says why.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import { runMapping, readSnapshot, buildPlan, applyPlan } from '../scripts/_map_seranking_history.mjs';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const MIGRATION = readFileSync(fileURLToPath(new URL('../db/migrations/079_seo_own_tables.sql', import.meta.url)), 'utf8');
const batches = MIGRATION.split(/^\s*GO\s*$/gim).map((b) => b.trim()).filter(Boolean);

const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((s) => s.trim());
const LOOPBACK = ['localhost', '127.0.0.1', '::1'].includes((host || '').toLowerCase());
let pool = null;
let skipReason = null;
if (!LOOPBACK) skipReason = `SQL_SERVER "${host || ''}" is not loopback; this test runs on the dev database only`;
else if (!process.env.SQL_USER || !process.env.SQL_PASSWORD) skipReason = 'SQL_USER / SQL_PASSWORD are not set (the dev stack .env)';

const SITE = randomUUID().toUpperCase();
const TENANT = randomUUID().toUpperCase();
const ALL_SEO_TABLES = ['seo_keyword', 'seo_competitor', 'seo_prompt', 'seo_position', 'seo_ai_answer', 'seo_audit_run', 'seo_audit_issue', 'seo_feed_cost', 'seo_se_ranking_engine', 'seo_se_ranking_keyword'];

before(async () => {
  if (skipReason) return;
  try {
    pool = await new sql.ConnectionPool({
      server: host, port: Number(port || 1433), database: process.env.SERVICES_SQL_DATABASE || 'iadm_services',
      user: process.env.SQL_USER, password: process.env.SQL_PASSWORD,
      options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 8000, requestTimeout: 60000,
    }).connect();
  } catch (e) {
    skipReason = `the dev database did not answer: ${e.message}`;
  }
});

async function cleanup() {
  if (!pool) return;
  const r = () => pool.request().input('sid', sql.UniqueIdentifier, SITE);
  for (const t of ['seo_position', 'seo_se_ranking_keyword', 'seo_se_ranking_engine', 'seo_ai_answer', 'seo_prompt', 'seo_keyword', 'seo_competitor', 'seo_audit_issue', 'seo_audit_run', 'seo_feed_cost']) {
    await r().query(`IF OBJECT_ID('arion.${t}','U') IS NOT NULL DELETE FROM arion.${t} WHERE site_id = @sid`);
  }
  await r().query('DELETE FROM arion.se_ranking_position_history WHERE site_id = @sid');
}

after(async () => {
  if (!pool) return;
  try { await cleanup(); } finally { await pool.close(); }
});

const refuses = async (text, inputs, pattern) => {
  const req = pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT);
  for (const [k, v] of Object.entries(inputs || {})) req.input(k, v);
  await assert.rejects(req.query(text), pattern);
};

test('migration 079 applies on the dev database twice in a row', async (t) => {
  if (skipReason) return t.skip(skipReason);
  for (let pass = 1; pass <= 2; pass++) {
    for (const b of batches) await pool.request().batch(b);
  }
  const have = (await pool.request().query(`
    SELECT name FROM sys.tables WHERE schema_id = SCHEMA_ID('arion') AND name LIKE 'seo[_]%'`)).recordset.map((r) => r.name);
  for (const name of ALL_SEO_TABLES) assert.ok(have.includes(name), `arion.${name} exists`);
  const idx = (await pool.request().query(`
    SELECT name FROM sys.indexes WHERE name IN ('UX_seo_position_history_row','UX_seo_keyword_site_place_text','UX_seo_keyword_se_ranking_id','UX_seo_competitor_site_domain','UX_seo_prompt_site_text')`)).recordset;
  assert.equal(idx.length, 5, 'the unique indexes the mapping relies on are there');
});

test('the CHECKs refuse a daily cadence, Perplexity, and a history row with no history id; the history id is unique', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await cleanup();
  await refuses(`INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, cadence, source) VALUES (@tid, @sid, N'k', N'daily', N'by_hand')`, {}, /CK_seo_keyword_cadence/);
  await refuses(`INSERT INTO arion.seo_prompt (tenant_id, site_id, prompt_text, cadence, source) VALUES (@tid, @sid, N'p', N'daily', N'by_hand')`, {}, /CK_seo_prompt_cadence/);
  const prompt = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT).query(`
    INSERT INTO arion.seo_prompt (tenant_id, site_id, prompt_text, source) OUTPUT inserted.seo_prompt_id
    VALUES (@tid, @sid, N'best plumber in des moines', N'by_hand')`)).recordset[0].seo_prompt_id;
  await refuses(`INSERT INTO arion.seo_ai_answer (tenant_id, site_id, seo_prompt_id, engine, checked_for, checked_at, source)
                 VALUES (@tid, @sid, @pid, N'perplexity', '2026-10-01', SYSDATETIMEOFFSET(), N'feed')`, { pid: prompt }, /CK_seo_ai_answer_engine/);
  // Claude is an engine (Authority).
  await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT).input('pid', prompt).query(`
    INSERT INTO arion.seo_ai_answer (tenant_id, site_id, seo_prompt_id, engine, checked_for, checked_at, source)
    VALUES (@tid, @sid, @pid, N'claude', '2026-10-01', SYSDATETIMEOFFSET(), N'model_api')`);
  const kw = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT).query(`
    INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, source) OUTPUT inserted.seo_keyword_id
    VALUES (@tid, @sid, N'constraint probe', N'by_hand')`)).recordset[0].seo_keyword_id;
  const pos = (src, rowId) => `INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, checked_for, checked_at, source, source_row_id)
    VALUES (@tid, @sid, @kid, N'google_desktop', '2026-10-01', SYSDATETIMEOFFSET(), N'${src}', ${rowId})`;
  await refuses(pos('se_ranking_history', 'NULL'), { kid: kw }, /CK_seo_position_source_row/);
  await refuses(pos('feed', '5'), { kid: kw }, /CK_seo_position_source_row/);
  await refuses(`INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, checked_for, checked_at, source)
                 VALUES (@tid, @sid, @kid, N'perplexity', '2026-10-01', SYSDATETIMEOFFSET(), N'feed')`, { kid: kw }, /CK_seo_position_engine/);
  const big = -Math.floor(Math.random() * 1e12) - 1; // a history id no real row has
  await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT).input('kid', kw).query(pos('se_ranking_history', big));
  await refuses(pos('se_ranking_history', big), { kid: kw }, /UX_seo_position_history_row/);
  await refuses(`INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, source) VALUES (@tid, @sid, N'CONSTRAINT PROBE', N'by_hand')`, {}, /UX_seo_keyword_site_place_text/);
  await cleanup();
});

async function seedHistory() {
  const rows = [
    ['11', '901', 'plumber des moines', null, 5, '2026-09-28'],
    ['11', '901', 'plumber des moines', null, 0, '2026-09-29'],
    ['11', '901', 'plumber des moines', null, 4, '2026-09-30'],
    ['11', '901', 'plumber des moines', ' Rival.com ', 2, '2026-09-29'],
    ['11', '901', 'plumber des moines', ' Rival.com ', 3, '2026-09-30'],
    ['12', '901', 'plumber des moines', null, 7, '2026-09-29'],
    ['12', '901', 'plumber des moines', null, 6, '2026-09-30'],
    ['13', '901', 'plumber des moines', null, 9, '2026-09-30'],
    ['11', '902', null, null, 12, '2026-09-29'],
    ['11', '902', '   ', null, 11, '2026-09-30'],
    ['11', '903', 'water heater repair', null, 15, '2026-07-31'],
    ['11', '904', 'Plumber Des Moines', null, 8, '2026-09-30'],
  ];
  for (const [seid, kid, kw, comp, pos, d] of rows) {
    await pool.request()
      .input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE)
      .input('seid', sql.NVarChar(50), seid).input('kid', sql.NVarChar(50), kid)
      .input('kw', sql.NVarChar(500), kw).input('comp', sql.NVarChar(300), comp)
      .input('pos', sql.Int, pos).input('d', sql.Date, d)
      .query(`INSERT INTO arion.se_ranking_position_history
                (tenant_id, site_id, se_project_id, site_engine_id, keyword_id, keyword, competitor_domain, position, recorded_for)
              VALUES (@tid, @sid, N'test-project', @seid, @kid, @kw, @comp, @pos, @d)`);
  }
}

test('the mapping script on the dev database: dry run counts, apply, a second apply inserts nothing, one line through the switch month', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await cleanup();
  await seedHistory();
  const q = async (text) => (await pool.request().input('sid', sql.UniqueIdentifier, SITE).query(text)).recordset;

  const dry = await runMapping(pool, { siteId: SITE });
  assert.equal(dry.written, null);
  assert.deepEqual(
    [dry.counts.historyRows, dry.counts.toMove, dry.counts.held.engine_not_mapped, dry.counts.held.no_keyword_text, dry.counts.enginesToMap, dry.counts.keywordsToCreate, dry.counts.keywordsToMatch, dry.counts.competitorsToCreate],
    [12, 7, 3, 2, 1, 2, 1, 1]);
  assert.equal((await q('SELECT COUNT(*) n FROM arion.seo_position WHERE site_id = @sid'))[0].n, 0, 'the dry run wrote nothing');
  assert.equal((await q('SELECT COUNT(*) n FROM arion.seo_keyword WHERE site_id = @sid'))[0].n, 0);
  const snapBefore = await readSnapshot(pool, { siteId: SITE });

  const first = await runMapping(pool, { siteId: SITE, apply: true, batch: 3 });
  assert.deepEqual(first.written, { engineMaps: 1, competitors: 1, keywords: 2, keywordMaps: 3, keywordsStamped: 0, positions: 7 });

  const kws = await q(`SELECT seo_keyword_id, keyword, status, source, cadence, se_ranking_keyword_id FROM arion.seo_keyword WHERE site_id = @sid ORDER BY keyword`);
  assert.deepEqual(kws.map((k) => [k.keyword, k.status, k.source, k.cadence, k.se_ranking_keyword_id]), [
    ['plumber des moines', 'active', 'se_ranking', 'tier', '901'],
    ['water heater repair', 'removed', 'se_ranking', 'tier', '903'],
  ]);
  const maps = await q(`SELECT se_keyword_id, seo_keyword_id, mapped_by FROM arion.seo_se_ranking_keyword WHERE site_id = @sid ORDER BY se_keyword_id`);
  assert.equal(maps.find((m) => m.se_keyword_id === '904').seo_keyword_id, maps.find((m) => m.se_keyword_id === '901').seo_keyword_id, 'two SE Ranking ids, one keyword');
  const eng = await q(`SELECT site_engine_id, engine, mapped_by FROM arion.seo_se_ranking_engine WHERE site_id = @sid`);
  assert.deepEqual(eng.map((e) => [e.site_engine_id, e.engine, e.mapped_by]), [['11', 'google_desktop', 'most_rows_rule']]);

  const pos = await q(`
    SELECT p.position, p.engine, p.competitor_domain, p.seo_competitor_id, p.checked_for, p.checked_at, p.source, p.source_row_id,
           p.landing_url, p.volume, p.depth, h.recorded_for, h.position AS old_position
      FROM arion.seo_position p
      JOIN arion.se_ranking_position_history h ON h.history_id = p.source_row_id
     WHERE p.site_id = @sid`);
  assert.equal(pos.length, 7);
  for (const p of pos) {
    assert.equal(p.source, 'se_ranking_history');
    assert.equal(p.engine, 'google_desktop');
    assert.equal(p.checked_for.getTime(), p.recorded_for.getTime());
    assert.equal(p.checked_at.toISOString(), p.recorded_for.toISOString(), 'checked_at is the reading day at 00:00 UTC');
    assert.equal(p.position, p.old_position > 0 ? p.old_position : null);
    assert.equal(p.landing_url, null); assert.equal(p.volume, null); assert.equal(p.depth, null);
  }
  const rival = pos.filter((p) => p.competitor_domain === 'rival.com');
  assert.equal(rival.length, 2);
  assert.ok(rival.every((p) => p.seo_competitor_id !== null));

  const second = await runMapping(pool, { siteId: SITE, apply: true });
  assert.equal(second.counts.toMove, 0);
  assert.equal(second.counts.alreadyMoved, 7);
  assert.deepEqual(second.written, { engineMaps: 0, competitors: 0, keywords: 0, keywordMaps: 0, keywordsStamped: 0, positions: 0 });
  // Two runs racing: the first run's plan, sent again in full after it landed, writes nothing (every statement is guarded).
  const replay = await applyPlan(pool, buildPlan(snapBefore));
  assert.deepEqual(replay, { engineMaps: 0, competitors: 0, keywords: 0, keywordMaps: 0, keywordsStamped: 0, positions: 0 });
  assert.equal((await q('SELECT COUNT(*) n FROM arion.seo_position WHERE site_id = @sid'))[0].n, 7);
  assert.equal((await q('SELECT COUNT(*) n FROM arion.seo_keyword WHERE site_id = @sid'))[0].n, 2);
  assert.equal((await q('SELECT COUNT(*) n FROM arion.se_ranking_position_history WHERE site_id = @sid'))[0].n, 12, 'the history table is untouched');

  // The switch month: our own check lands in September beside the history.
  const plumber = kws.find((k) => k.keyword === 'plumber des moines').seo_keyword_id;
  await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT).input('kid', sql.BigInt, plumber).query(`
    INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, checked_for, checked_at, position, landing_url, depth, source)
    VALUES (@tid, @sid, @kid, N'google_desktop', '2026-09-30', '2026-09-30T06:00:00+00:00', 3, N'https://example.test/plumbing', 30, N'feed')`);
  // Today's aggregation shape (lib/insightsSnapshot.js aggregateSeRankingMonthly), over our table.
  const monthly = await q(`
    SELECT DATEFROMPARTS(YEAR(checked_for), MONTH(checked_for), 1) pm, seo_keyword_id, COUNT(*) readings, AVG(CAST(position AS float)) avg_pos
      FROM arion.seo_position
     WHERE site_id = @sid AND engine = N'google_desktop' AND competitor_domain IS NULL
       AND checked_for >= '2026-09-01' AND checked_for < '2026-10-01'
     GROUP BY DATEFROMPARTS(YEAR(checked_for), MONTH(checked_for), 1), seo_keyword_id`);
  assert.equal(monthly.length, 1, 'one line for the keyword in the switch month');
  assert.equal(monthly[0].seo_keyword_id, plumber);
  assert.equal(monthly[0].readings, 5, '901 three days, 904 one day, the feed one day');
  // The old table splits the same month into two keyword ids.
  const old = await q(`
    SELECT keyword_id FROM arion.se_ranking_position_history
     WHERE site_id = @sid AND site_engine_id = N'11' AND competitor_domain IS NULL AND recorded_for >= '2026-09-01' AND keyword_id IN (N'901', N'904')
     GROUP BY keyword_id`);
  assert.equal(old.length, 2);
});

// The nightly copy (lib/seoHistorySync.js) and migration 084, run for real
// against the DEV database (the Docker iadm-sqlserver on loopback).
//
//  - 084 applies twice in a row; the History's kind CHECK allows
//    'history_synced' and still allows every word it allowed before;
//  - a site the hand run already moved gets the readings SE Ranking took
//    since (and a keyword added there since), with one History row per run;
//  - a second run the same night copies nothing (idempotent);
//  - a site that was never moved is never touched: no engine map, no keyword,
//    no reading, no History row (never a first mapping);
//  - an engine the hand run did not map stays unmapped (never an engine map).
//
// Seeded rows belong to random site ids no business has, and are deleted at
// the end (checked). The test runs only when the database is provably
// loopback; anywhere else it is skipped and says why.
//
// MUTATIONS (run by hand 2026-10-16, each RED then restored GREEN):
//   - nightlyPlan keeps plan.engineMaps                 -> "never an engine map" RED
//   - readMovedSites reads every site with SE Ranking history (a first
//     mapping for a site never moved)                  -> "never touched" RED
//   - move_positions without its NOT EXISTS guard       -> "a second run copies nothing" RED
//   - the History row not written                       -> "one History row per run" RED
// Skeptic pass 2026-10-16:
//   - buildPlan's mapEngines option ignored (the main-engine rule plans a map
//     the night then drops, but its keywords are still created)
//                                                       -> "no keyword from an unmapped engine" RED
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import { runMapping } from '../lib/seoHistoryMap.js';
import { runNightlyHistorySync, HISTORY_KIND } from '../lib/seoHistorySync.js';
import { seRankingSwitchedOff } from '../lib/insightsSnapshot.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const MIGRATION = readFileSync(fileURLToPath(new URL('../db/migrations/084_seo_history_sync_kind.sql', import.meta.url)), 'utf8');
const batches = MIGRATION.split(/^\s*GO\s*$/gim).map((b) => b.trim()).filter(Boolean);

const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((s) => s.trim());
const LOOPBACK = ['localhost', '127.0.0.1', '::1'].includes((host || '').toLowerCase());
let pool = null;
let skipReason = null;
if (!LOOPBACK) skipReason = `SQL_SERVER "${host || ''}" is not loopback; this test runs on the dev database only`;
else if (!process.env.SQL_USER || !process.env.SQL_PASSWORD) skipReason = 'SQL_USER / SQL_PASSWORD are not set (the dev stack .env)';

const MOVED = randomUUID().toUpperCase();
const NEVER = randomUUID().toUpperCase();
const BYHAND = randomUUID().toUpperCase();
const TENANT = randomUUID().toUpperCase();
// The night these October readings are copied on: the nightly copy reads only
// its window (NIGHTLY_WINDOW_DAYS before the run), D-SEO-DAILY-RANK-READINGS-STOPPED.
const NIGHT = new Date('2026-10-05T03:40:00Z');

before(async () => {
  if (skipReason) return;
  try {
    pool = await new sql.ConnectionPool({
      server: host, port: Number(port || 1433), database: process.env.SERVICES_SQL_DATABASE || 'iadm_services',
      user: process.env.SQL_USER, password: process.env.SQL_PASSWORD,
      options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 8000, requestTimeout: 60000,
    }).connect();
    const have = (await pool.request().query(`SELECT OBJECT_ID('arion.seo_feed_history','U') AS h, OBJECT_ID('arion.seo_position','U') AS p`)).recordset[0];
    if (!have.h || !have.p) skipReason = 'migrations 079 and 081 are not on the dev database';
  } catch (e) {
    skipReason = `the dev database did not answer: ${e.message}`;
  }
});

async function cleanup() {
  if (!pool) return;
  for (const sid of [MOVED, NEVER, BYHAND]) {
    const r = () => pool.request().input('sid', sql.UniqueIdentifier, sid);
    for (const t of ['seo_position', 'seo_se_ranking_keyword', 'seo_se_ranking_engine', 'seo_keyword', 'seo_competitor', 'seo_feed_history']) {
      await r().query(`IF OBJECT_ID('arion.${t}','U') IS NOT NULL DELETE FROM arion.${t} WHERE site_id = @sid`);
    }
    await r().query('DELETE FROM arion.se_ranking_position_history WHERE site_id = @sid');
  }
}

after(async () => {
  if (!pool) return;
  try {
    await cleanup();
    const left = (await pool.request().input('a', sql.UniqueIdentifier, MOVED).input('b', sql.UniqueIdentifier, NEVER).input('c', sql.UniqueIdentifier, BYHAND).query(`
      SELECT (SELECT COUNT(*) FROM arion.seo_position WHERE site_id IN (@a, @b, @c))
           + (SELECT COUNT(*) FROM arion.seo_keyword WHERE site_id IN (@a, @b, @c))
           + (SELECT COUNT(*) FROM arion.seo_feed_history WHERE site_id IN (@a, @b, @c))
           + (SELECT COUNT(*) FROM arion.se_ranking_position_history WHERE site_id IN (@a, @b, @c)) AS n`)).recordset[0].n;
    assert.equal(left, 0, 'every synthetic row is deleted');
  } finally { await pool.close(); }
});

async function seed(siteId, rows) {
  for (const [seid, kid, kw, comp, pos, d] of rows) {
    await pool.request()
      .input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, siteId)
      .input('seid', sql.NVarChar(50), seid).input('kid', sql.NVarChar(50), kid).input('kw', sql.NVarChar(400), kw)
      .input('comp', sql.NVarChar(300), comp).input('pos', sql.Int, pos).input('d', sql.Date, d)
      .query(`INSERT INTO arion.se_ranking_position_history
                (tenant_id, site_id, se_project_id, site_engine_id, keyword_id, keyword, competitor_domain, position, recorded_for)
              VALUES (@tid, @sid, N'test-project', @seid, @kid, @kw, @comp, @pos, @d)`);
  }
}

const count = async (siteId, text) => (await pool.request().input('sid', sql.UniqueIdentifier, siteId).query(text)).recordset[0].n;

test('migration 084 applies twice and widens the History kinds without taking any away', async (t) => {
  if (skipReason) return t.skip(skipReason);
  for (let pass = 1; pass <= 2; pass++) for (const b of batches) await pool.request().batch(b);
  const def = (await pool.request().query(`SELECT definition FROM sys.check_constraints WHERE name = 'CK_seo_feed_history_kind'`)).recordset[0].definition;
  for (const k of ['switched_on', 'switched_off', 'checks_bought', 'skipped_cap', 'checks_read', 'checks_failed', 'history_synced']) {
    assert.match(def, new RegExp(`N'${k}'`), `${k} is allowed`);
  }
  assert.equal((def.match(/history_synced/g) || []).length, 1, 'the word is added once, not once per run');
});

test('the nightly copy: moved sites only, never a first mapping or an engine map, idempotent, a History row per run', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await cleanup();
  // The moved site: engine 11 is its main engine (mapped by the hand run);
  // engine 12 the hand run left unmapped.
  await seed(MOVED, [
    ['11', '901', 'drain cleaning', null, 4, '2026-10-01'],
    ['11', '901', 'drain cleaning', 'rival.test', 2, '2026-10-01'],
    ['11', '902', 'water heater repair', null, 9, '2026-10-01'],
    ['12', '901', 'drain cleaning', null, 6, '2026-10-01'],
  ]);
  await seed(NEVER, [['21', '777', 'roof repair', null, 3, '2026-10-01']]);
  const hand = await runMapping(pool, { apply: true, siteId: MOVED });
  assert.equal(hand.written.engineMaps, 1, 'the hand run maps the main engine');
  assert.equal(hand.written.positions, 3);

  // SE Ranking reads the sites again the next day (Market Monitor's capture),
  // and the moved site added a keyword there.
  await seed(MOVED, [
    ['11', '901', 'drain cleaning', null, 3, '2026-10-02'],
    ['11', '902', 'water heater repair', null, 8, '2026-10-02'],
    ['11', '903', 'sewer line repair', null, 15, '2026-10-02'],
    ['11', '903', 'sewer line repair', 'rival.test', 5, '2026-10-02'],
    ['12', '901', 'drain cleaning', null, 5, '2026-10-02'],
  ]);
  await seed(NEVER, [['21', '777', 'roof repair', null, 2, '2026-10-02']]);

  const first = await runNightlyHistorySync(pool, { siteIds: [MOVED, NEVER], now: NIGHT });
  assert.equal(first.sites, 1, 'only the moved site is copied for');
  assert.equal(first.failed, 0);
  assert.equal(first.copied, 4, 'the next day\'s readings on the mapped engine: 2 old keywords + the new keyword and its competitor');
  assert.equal(first.keywordsAdded, 1);
  assert.equal(await count(MOVED, `SELECT COUNT(*) n FROM arion.seo_position WHERE site_id = @sid AND source = N'se_ranking_history'`), 7);
  assert.equal(await count(MOVED, `SELECT COUNT(*) n FROM arion.seo_keyword WHERE site_id = @sid AND keyword = N'sewer line repair' AND status = N'active'`), 1);

  // never an engine map: engine 12 is still unmapped and its readings held
  assert.equal(await count(MOVED, `SELECT COUNT(*) n FROM arion.seo_se_ranking_engine WHERE site_id = @sid`), 1, 'never an engine map');
  assert.equal(await count(MOVED, `SELECT COUNT(*) n FROM arion.seo_position p JOIN arion.se_ranking_position_history h ON h.history_id = p.source_row_id WHERE p.site_id = @sid AND h.site_engine_id = N'12'`), 0);

  // never a first mapping: the site that was never moved is untouched
  for (const tbl of ['seo_se_ranking_engine', 'seo_se_ranking_keyword', 'seo_keyword', 'seo_position', 'seo_feed_history']) {
    assert.equal(await count(NEVER, `SELECT COUNT(*) n FROM arion.${tbl} WHERE site_id = @sid`), 0, `never touched: ${tbl}`);
  }

  // one History row per run, in plain words
  const hist = (await pool.request().input('sid', sql.UniqueIdentifier, MOVED).query(`
    SELECT kind, detail_plain, checks FROM arion.seo_feed_history WHERE site_id = @sid ORDER BY history_id`)).recordset;
  assert.equal(hist.length, 1);
  assert.equal(hist[0].kind, HISTORY_KIND);
  assert.equal(hist[0].checks, 4);
  assert.doesNotMatch(hist[0].detail_plain, /SE Ranking|seranking|tenant/i);

  // idempotent: a second run the same night copies nothing, and says so
  const second = await runNightlyHistorySync(pool, { siteIds: [MOVED, NEVER], now: NIGHT });
  assert.equal(second.failed, 0);
  assert.equal(second.copied, 0, 'a second run copies nothing');
  assert.equal(second.keywordsAdded, 0);
  assert.equal(await count(MOVED, `SELECT COUNT(*) n FROM arion.seo_position WHERE site_id = @sid`), 7);
  assert.equal(await count(MOVED, `SELECT COUNT(*) n FROM arion.seo_feed_history WHERE site_id = @sid AND kind = N'history_synced'`), 2, 'one History row per run');
  assert.equal(await count(MOVED, `SELECT COUNT(*) n FROM arion.se_ranking_position_history WHERE site_id = @sid`), 9, 'the history table is only read');
});

test('never an engine map, even when the main-engine rule would make one: a site the hand run mapped by hand', async (t) => {
  if (skipReason) return t.skip(skipReason);
  // The lead mapped engine 12 by hand (Google mobile) and moved the site; at
  // that time engine 12 had the most rows, so the main-engine rule made nothing.
  await pool.request().input('sid', sql.UniqueIdentifier, BYHAND).input('tid', sql.UniqueIdentifier, TENANT).query(`
    INSERT INTO arion.seo_se_ranking_engine (site_id, site_engine_id, tenant_id, se_project_id, engine, place_key, mapped_by)
    VALUES (@sid, N'12', @tid, N'test-project', N'google_mobile', N'', N'by_hand')`);
  await seed(BYHAND, [
    ['12', '501', 'gutter cleaning', null, 7, '2026-10-01'],
    ['12', '502', 'gutter guards', null, 12, '2026-10-01'],
    ['11', '501', 'gutter cleaning', null, 5, '2026-10-01'],
  ]);
  const hand = await runMapping(pool, { apply: true, siteId: BYHAND });
  assert.equal(hand.written.engineMaps, 0);
  assert.equal(hand.written.positions, 2);
  // Engine 11 now has the most rows: the main-engine rule WOULD map it as
  // Google desktop. The nightly copy must not.
  await seed(BYHAND, [
    ['11', '501', 'gutter cleaning', null, 4, '2026-10-02'],
    ['11', '502', 'gutter guards', null, 9, '2026-10-02'],
    ['11', '501', 'gutter cleaning', null, 4, '2026-10-03'],
    ['12', '501', 'gutter cleaning', null, 6, '2026-10-02'],
    // a keyword read only on the engine the hand run left unmapped
    ['11', '503', 'gutter repair', null, 20, '2026-10-02'],
  ]);
  const night = await runNightlyHistorySync(pool, { siteIds: [BYHAND], now: NIGHT });
  assert.equal(night.failed, 0);
  assert.equal(night.copied, 1, 'only the new reading on the hand-mapped engine');
  assert.equal(await count(BYHAND, `SELECT COUNT(*) n FROM arion.seo_se_ranking_engine WHERE site_id = @sid`), 1, 'never an engine map');
  assert.equal(await count(BYHAND, `SELECT COUNT(*) n FROM arion.seo_position WHERE site_id = @sid AND engine = N'google_desktop'`), 0);
  // no keyword is created for a keyword read only on an unmapped engine (it
  // would be an active keyword nobody chose, and the rank timers would check it)
  assert.equal(night.keywordsAdded, 0, 'no keyword from an unmapped engine');
  assert.equal(await count(BYHAND, `SELECT COUNT(*) n FROM arion.seo_keyword WHERE site_id = @sid AND keyword = N'gutter repair'`), 0);
  assert.equal(await count(BYHAND, `SELECT COUNT(*) n FROM arion.seo_se_ranking_keyword WHERE site_id = @sid AND se_keyword_id = N'503'`), 0);
});

test('the Insights switch-off read runs on this database, with or without migration 085', async (t) => {
  if (skipReason) return t.skip(skipReason);
  assert.equal(await seRankingSwitchedOff(pool, { site_id: randomUUID() }), false, 'a site with no row is not switched off');
});

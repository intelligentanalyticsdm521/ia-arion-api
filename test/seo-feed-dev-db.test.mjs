// Migration 081 (the rank check switch, the monthly cap, the checks in the data
// feed's queue, the History) run for real against the DEV database (the Docker
// iadm-sqlserver on loopback):
//
//  - it applies twice in a row without an error;
//  - arion.site.seo_feed_on is NOT NULL and every site reads 0 unless switched;
//  - the widened CHECKs take google_local and the purposes 'rank' and 'ai', and
//    still refuse what they refused;
//  - lib/seoFeedCost.js writes a real cost row and sums the month;
//  - the switch route's repo flips a site and writes the History row in one
//    transaction, and does nothing when the switch is already where asked.
//
// Seeded rows belong to random ids no business has, and are deleted at the end
// (the seeded arion.site row too). The test runs only when the database is
// provably loopback; anywhere else it is skipped and says why.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import { recordFeedCost, monthCostUsd } from '../lib/seoFeedCost.js';
import { createSeoFeedRepo } from '../routes/arion/seoFeed.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const MIGRATION = readFileSync(fileURLToPath(new URL('../db/migrations/081_seo_feed_switch.sql', import.meta.url)), 'utf8');
const batches = MIGRATION.split(/^\s*GO\s*$/gim).map((b) => b.trim()).filter(Boolean);

const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((s) => s.trim());
const LOOPBACK = ['localhost', '127.0.0.1', '::1'].includes((host || '').toLowerCase());
let pool = null;
let skipReason = null;
if (!LOOPBACK) skipReason = `SQL_SERVER "${host || ''}" is not loopback; this test runs on the dev database only`;
else if (!process.env.SQL_USER || !process.env.SQL_PASSWORD) skipReason = 'SQL_USER / SQL_PASSWORD are not set (the dev stack .env)';

const SITE = randomUUID().toUpperCase();
const TENANT = randomUUID().toUpperCase();
let siteSeeded = false;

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
  for (const t of ['seo_position', 'seo_feed_task', 'seo_feed_history', 'seo_feed_cost', 'seo_keyword']) {
    await r().query(`IF OBJECT_ID('arion.${t}','U') IS NOT NULL DELETE FROM arion.${t} WHERE site_id = @sid`);
  }
  if (siteSeeded) await r().query('DELETE FROM arion.site WHERE site_id = @sid');
}

after(async () => {
  if (!pool) return;
  try { await cleanup(); } finally { await pool.close(); }
});

const refuses = async (text, pattern) => {
  await assert.rejects(pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT).query(text), pattern);
};

test('migration 081 applies on the dev database twice in a row, and every column and table is there', async (t) => {
  if (skipReason) return t.skip(skipReason);
  for (let pass = 1; pass <= 2; pass++) {
    for (const b of batches) await pool.request().batch(b);
  }
  const cols = (await pool.request().query(`
    SELECT c.name, c.is_nullable, dc.definition AS dflt
      FROM sys.columns c LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
     WHERE c.object_id = OBJECT_ID('arion.site') AND c.name LIKE 'seo[_]feed[_]%'`)).recordset;
  const by = Object.fromEntries(cols.map((c) => [c.name, c]));
  for (const name of ['seo_feed_on', 'seo_feed_month_cap_usd', 'seo_feed_switched_at', 'seo_feed_switched_by', 'seo_feed_switched_by_user_id']) assert.ok(by[name], `arion.site.${name}`);
  assert.equal(by.seo_feed_on.is_nullable, false);
  // 081 added DEFAULT 0; migration 097 (on with the plan, 23 Oct 2026) moves it
  // to 1 and a re-run of 081 leaves whichever is there.
  assert.ok(['((0))', '((1))'].includes(by.seo_feed_on.dflt), `seo_feed_on default ${by.seo_feed_on.dflt}`);
  const tables = (await pool.request().query(`SELECT name FROM sys.tables WHERE schema_id = SCHEMA_ID('arion') AND name IN ('seo_feed_task','seo_feed_history')`)).recordset.map((r) => r.name).sort();
  assert.deepEqual(tables, ['seo_feed_history', 'seo_feed_task']);
  const on = (await pool.request().query('SELECT COUNT(*) AS n FROM arion.site WHERE seo_feed_on = 1')).recordset[0].n;
  t.diagnostic(`sites switched on in the dev database: ${on}`);
});

test('a new site takes the switch default; the widened CHECKs take google_local, rank and ai and still refuse the rest', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT).query(`
    INSERT INTO arion.site (site_id, tenant_id, domain, seo_addon_tier) VALUES (@sid, @tid, N'feed-dev-test.invalid', N'growth')`);
  siteSeeded = true;
  const s = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).query('SELECT seo_feed_on, seo_feed_month_cap_usd FROM arion.site WHERE site_id = @sid')).recordset[0];
  const dflt = (await pool.request().query(`SELECT definition FROM sys.default_constraints WHERE name = 'DF_site_seo_feed_on' AND parent_object_id = OBJECT_ID('arion.site')`)).recordset[0]?.definition;
  assert.equal(s.seo_feed_on, dflt === '((1))', 'a new site takes the column default (0 before migration 097, 1 after)');
  if (s.seo_feed_on) await pool.request().input('sid', sql.UniqueIdentifier, SITE).query('UPDATE arion.site SET seo_feed_on = 0 WHERE site_id = @sid');
  assert.equal(s.seo_feed_month_cap_usd, null);
  await refuses('UPDATE arion.site SET seo_feed_month_cap_usd = -1 WHERE site_id = @sid', /CK_site_seo_feed_month_cap/);

  const kw = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT).query(`
    INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, place_key, source) OUTPUT INSERTED.seo_keyword_id
    VALUES (@tid, @sid, N'mobile detailing', N'Des Moines, Iowa, United States', N'by_hand')`)).recordset[0].seo_keyword_id;
  await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT).input('kw', sql.BigInt, kw).query(`
    INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, place_key, checked_for, checked_at, position, depth, source)
    VALUES (@tid, @sid, @kw, N'google_local', N'Des Moines, Iowa, United States', '2026-10-16', SYSDATETIMEOFFSET(), 2, 20, N'feed')`);
  await refuses(`INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, checked_for, checked_at, source)
    VALUES (@tid, @sid, ${kw}, N'yahoo_desktop', '2026-10-16', SYSDATETIMEOFFSET(), N'feed')`, /CK_seo_position_engine/);

  const costId = await recordFeedCost(pool, { tenantId: TENANT, siteId: SITE, provider: 'dataforseo', endpoint: '/v3/serp/google/organic/task_post', purpose: 'rank', units: 3, usd: 0.0018, requestRef: 'dev-test-task-1' });
  await recordFeedCost(pool, { tenantId: TENANT, siteId: SITE, provider: 'dataforseo', endpoint: '/v3/serp/google/organic/task_post', purpose: 'ai', units: 1, usd: 0.0012, requestRef: 'dev-test-task-2' });
  await refuses(`INSERT INTO arion.seo_feed_cost (tenant_id, site_id, provider, endpoint, purpose, units, usd) VALUES (@tid, @sid, N'x', N'y', N'shopping', 1, 0)`, /CK_seo_feed_cost_purpose/);
  assert.equal(await monthCostUsd(pool, SITE, new Date()), 0.003);

  await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT).input('kw', sql.BigInt, kw).input('cost', sql.BigInt, costId).query(`
    INSERT INTO arion.seo_feed_task (tenant_id, site_id, seo_keyword_id, engine, place_key, depth, provider, provider_task_id, cost_id, checked_for)
    VALUES (@tid, @sid, @kw, N'google_desktop', N'', 30, N'dataforseo', N'dev-test-task-1', @cost, '2026-10-16')`);
  await refuses(`INSERT INTO arion.seo_feed_task (tenant_id, site_id, seo_keyword_id, engine, depth, provider, provider_task_id, checked_for)
    VALUES (@tid, @sid, ${kw}, N'google_desktop', 30, N'dataforseo', N'dev-test-task-1', '2026-10-16')`, /UX_seo_feed_task_provider_task/);
  await refuses(`INSERT INTO arion.seo_feed_history (tenant_id, site_id, kind, detail_plain) VALUES (@tid, @sid, N'checked_daily', N'x')`, /CK_seo_feed_history_kind/);
});

test('the switch route\'s repo flips the site and writes the History row in one transaction, and does nothing when already there', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const repo = createSeoFeedRepo({ getPool: async () => pool });
  const first = await repo.setSwitch(TENANT, SITE, true, { byUserId: null, byLabel: 'Bright Agency — Pat Person', detail: 'Rank checks switched on for feed-dev-test.invalid by Bright Agency — Pat Person.' });
  assert.equal(first.changed, true);
  const again = await repo.setSwitch(TENANT, SITE, true, { byUserId: null, byLabel: 'x', detail: 'x' });
  assert.equal(again.changed, false);
  const site = await repo.site(TENANT, SITE);
  assert.equal(site.seo_feed_on, true);
  assert.equal(site.seo_feed_switched_by, 'Bright Agency — Pat Person');
  const hist = await repo.history(TENANT, SITE, 10);
  assert.equal(hist.length, 1);
  assert.equal(hist[0].kind, 'switched_on');
  assert.equal(await repo.monthCost(SITE, new Date()), 0.003);
  assert.ok(await repo.lastPostedAt(TENANT, SITE));
  assert.equal(await repo.site(randomUUID(), SITE), null, 'another business never reads this site');
});

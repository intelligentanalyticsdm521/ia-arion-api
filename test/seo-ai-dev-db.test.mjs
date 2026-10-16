// test/seo-ai-dev-db.test.mjs — migration 082 and the AI answer runner's
// SQL, run for real against the DEV database (the Docker iadm-sqlserver on
// loopback), with the data feed faked (test/helpers/seo-ai-fakes.mjs).
//
//  - 082 applies twice in a row without an error; its CHECKs refuse
//    Perplexity and an unknown state; one prompt, engine and day is one row;
//  - the runner's real statements: only the switched-on Growth site is
//    bought for (the switched-off one and the Starter one are not), the cost
//    rows land with purpose 'ai' (081's widened CHECK), the History says
//    what was bought, the next run reads the checks back into
//    arion.seo_ai_answer, a third run the same day buys nothing, and a cap
//    of $0 stops the site with one History row however many runs.
//
// Seeded rows belong to random site and business ids that no business has,
// and are deleted at the end. The test runs only when the database is
// provably loopback (a presence check, never "not production"); anywhere
// else it is skipped and says why.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';

import { runSeoAiTick, AI_FEATURE_KEY } from '../lib/seoAi/runner.js';
import { fakeFeed, FEED_ENV } from './helpers/seo-ai-fakes.mjs';
import { planSaying, entry } from './helpers/feature-fakes.mjs';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const MIGRATION = readFileSync(fileURLToPath(new URL('../db/migrations/082_seo_ai_tasks.sql', import.meta.url)), 'utf8');
const batches = MIGRATION.split(/^\s*GO\s*$/gim).map((b) => b.trim()).filter(Boolean);

const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((s) => s.trim());
const LOOPBACK = ['localhost', '127.0.0.1', '::1'].includes((host || '').toLowerCase());
let pool = null;
let skipReason = null;
if (!LOOPBACK) skipReason = `SQL_SERVER "${host || ''}" is not loopback; this test runs on the dev database only`;
else if (!process.env.SQL_USER || !process.env.SQL_PASSWORD) skipReason = 'SQL_USER / SQL_PASSWORD are not set (the dev stack .env)';

const TENANT = randomUUID().toUpperCase();
const ON = randomUUID().toUpperCase();
const OFF = randomUUID().toUpperCase();
const STARTER = randomUUID().toUpperCase();
const SITES = [ON, OFF, STARTER];
const ONLY = new Set(SITES);
const ALLOWED = planSaying({ [AI_FEATURE_KEY]: entry(true, { addon: 'seo', addon_min_tier: 'growth' }) });

before(async () => {
  if (skipReason) return;
  try {
    pool = await new sql.ConnectionPool({
      server: host, port: Number(port || 1433), database: process.env.SERVICES_SQL_DATABASE || 'iadm_services',
      user: process.env.SQL_USER, password: process.env.SQL_PASSWORD,
      options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 8000, requestTimeout: 60000,
    }).connect();
    const has = await pool.request().query("SELECT has081 = CASE WHEN COL_LENGTH('arion.site','seo_feed_on') IS NULL THEN 0 ELSE 1 END");
    if (!has.recordset[0].has081) skipReason = 'migration 081 is not on the dev database yet';
  } catch (e) {
    skipReason = `the dev database did not answer: ${e.message}`;
  }
});

async function cleanup() {
  if (!pool) return;
  for (const s of SITES) {
    const r = () => pool.request().input('sid', sql.UniqueIdentifier, s);
    await r().query("IF OBJECT_ID('arion.seo_ai_task','U') IS NOT NULL DELETE FROM arion.seo_ai_task WHERE site_id = @sid");
    for (const t of ['seo_ai_answer', 'seo_feed_cost', 'seo_feed_history', 'seo_prompt', 'seo_competitor', 'site']) {
      await r().query(`IF OBJECT_ID('arion.${t}','U') IS NOT NULL DELETE FROM arion.${t} WHERE site_id = @sid`);
    }
  }
}

after(async () => {
  if (!pool) return;
  await cleanup();
  const left = await pool.request().input('t', sql.UniqueIdentifier, TENANT).query(`
    SELECT n = (SELECT COUNT(*) FROM arion.site WHERE tenant_id = @t) + (SELECT COUNT(*) FROM arion.seo_prompt WHERE tenant_id = @t)
             + (SELECT COUNT(*) FROM arion.seo_feed_cost WHERE tenant_id = @t) + (SELECT COUNT(*) FROM arion.seo_ai_task WHERE tenant_id = @t)
             + (SELECT COUNT(*) FROM arion.seo_ai_answer WHERE tenant_id = @t) + (SELECT COUNT(*) FROM arion.seo_feed_history WHERE tenant_id = @t)`);
  assert.equal(left.recordset[0].n, 0, 'every seeded row is gone');
  await pool.close();
});

test('082 applies twice in a row; its CHECKs and its one-row-a-day index hold', async (t) => {
  if (skipReason) return t.skip(skipReason);
  for (let i = 0; i < 2; i++) for (const b of batches) await pool.request().batch(b);
  const idx = await pool.request().query("SELECT name FROM sys.indexes WHERE object_id = OBJECT_ID('arion.seo_ai_task') AND name LIKE 'UX[_]%'");
  assert.deepEqual(idx.recordset.map((r) => r.name), ['UX_seo_ai_task_prompt_engine_day']);
  await pool.request().input('sid', sql.UniqueIdentifier, ON).input('t', sql.UniqueIdentifier, TENANT).query(`
    INSERT INTO arion.site (site_id, tenant_id, domain, seo_addon_tier, seo_feed_on) VALUES (@sid, @t, N'exampleplumbing.test', N'growth', 1);
    INSERT INTO arion.seo_prompt (tenant_id, site_id, prompt_text, source) VALUES (@t, @sid, N'check prompt', N'by_hand');`);
  const pid = (await pool.request().input('sid', sql.UniqueIdentifier, ON).query("SELECT seo_prompt_id FROM arion.seo_prompt WHERE site_id = @sid")).recordset[0].seo_prompt_id;
  const ins = (engine, state, day = '2026-10-16') => pool.request().input('t', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, ON).input('p', sql.BigInt, pid)
    .query(`INSERT INTO arion.seo_ai_task (tenant_id, site_id, seo_prompt_id, engine, checked_for, state) VALUES (@t, @sid, @p, N'${engine}', '${day}', N'${state}')`);
  await assert.rejects(ins('perplexity', 'claimed'), /CK_seo_ai_task_engine/);
  await assert.rejects(ins('chatgpt', 'bogus'), /CK_seo_ai_task_state/);
  await ins('claude', 'claimed');
  await assert.rejects(ins('claude', 'claimed'), /UX_seo_ai_task_prompt_engine_day|duplicate/i);
  await cleanup();
});

test('the runner\'s real SQL: only the switched-on Growth site is bought for; read back next run; nothing twice; the cap stops it with one History row', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const seed = pool.request().input('t', sql.UniqueIdentifier, TENANT).input('on', sql.UniqueIdentifier, ON).input('off', sql.UniqueIdentifier, OFF).input('st', sql.UniqueIdentifier, STARTER);
  await seed.query(`
    INSERT INTO arion.site (site_id, tenant_id, domain, seo_addon_tier, seo_feed_on) VALUES
      (@on, @t, N'exampleplumbing.com', N'growth', 1), (@off, @t, N'offplumbing.test', N'growth', 0), (@st, @t, N'starterplumbing.test', N'starter', 1);
    INSERT INTO arion.seo_prompt (tenant_id, site_id, prompt_text, source) VALUES
      (@t, @on, N'best plumber in springfield', N'by_hand'), (@t, @off, N'best plumber in springfield', N'by_hand'), (@t, @st, N'best plumber in springfield', N'by_hand');
    INSERT INTO arion.seo_competitor (tenant_id, site_id, domain, display_name, source) VALUES (@t, @on, N'rivalpipes.com', N'Rival Pipes', N'by_hand');`);
  const feed = fakeFeed();
  const run = () => runSeoAiTick(pool, { env: FEED_ENV, fetchImpl: feed.fetchImpl, getEntitlements: ALLOWED, resolveBrandName: async () => ({ name: 'Example Plumbing Co', status: 'set' }), log: () => {}, onlySites: ONLY });

  const first = await run();
  assert.equal(first.switchOff, 0, 'the SQL itself leaves the switched-off site out');
  assert.equal(first.bought, 2);
  const q = (text) => pool.request().input('on', sql.UniqueIdentifier, ON).input('off', sql.UniqueIdentifier, OFF).input('st', sql.UniqueIdentifier, STARTER).query(text);
  const tasks = (await q('SELECT site_id, engine, state, cost_id FROM arion.seo_ai_task WHERE site_id IN (@on, @off, @st)')).recordset;
  assert.deepEqual(tasks.map((x) => [String(x.site_id).toUpperCase(), x.state, x.cost_id != null]).sort(), [[ON, 'posted', true], [ON, 'posted', true]]);
  const costs = (await q('SELECT purpose, provider, usd FROM arion.seo_feed_cost WHERE site_id IN (@on, @off, @st)')).recordset;
  // AI Mode $0.0012; the AI Overview check $0.0006 + the $0.002 load_async_ai_overview fee.
  assert.deepEqual(costs.map((c) => [c.purpose, c.provider, Number(c.usd)]).sort(), [['ai', 'dataforseo', 0.0012], ['ai', 'dataforseo', 0.0026]]);
  assert.deepEqual((await q('SELECT kind, checks FROM arion.seo_feed_history WHERE site_id = @on')).recordset.map((h) => [h.kind, h.checks]), [['checks_bought', 2]]);

  const second = await run();
  assert.equal(second.bought, 0);
  assert.equal(second.answersStored, 2);
  const answers = (await q('SELECT engine, brand_mentioned, brand_position, brand_linked, visibility_score, source FROM arion.seo_ai_answer WHERE site_id = @on ORDER BY engine')).recordset;
  assert.deepEqual(answers.map((a) => [a.engine, a.brand_mentioned, a.source]), [['google_ai_mode', false, 'feed'], ['google_ai_overview', true, 'feed']]);
  assert.equal(Number(answers[1].visibility_score), 90);

  const third = await run();
  assert.equal(third.bought, 0);
  assert.equal(third.notDue, 2);

  // A check that may have been bought with no cost row ('expired') still
  // counts as the week's check in the real SQL: nothing is bought again.
  await q("UPDATE arion.seo_ai_task SET state = N'expired', cost_id = NULL WHERE site_id = @on AND engine = N'google_ai_mode'");
  const maybe = await run();
  assert.equal(maybe.bought, 0);
  assert.equal(maybe.notDue, 2);

  // The cap: next week's check would pass $0, so it is not made; one History row however many runs.
  await q("UPDATE arion.site SET seo_feed_month_cap_usd = 0 WHERE site_id = @on; UPDATE arion.seo_ai_task SET checked_for = DATEADD(day, -7, checked_for) WHERE site_id = @on");
  const capped = await run();
  assert.equal(capped.skippedCap, 1);
  assert.equal(capped.bought, 0);
  await run();
  const skips = (await q("SELECT kind, detail_plain FROM arion.seo_feed_history WHERE site_id = @on AND kind = N'skipped_cap'")).recordset;
  assert.equal(skips.length, 1);
  assert.match(skips[0].detail_plain, /^AI answer checks skipped: /);
  assert.ok(!feed.calls.some((c) => /offplumbing|starterplumbing/.test(JSON.stringify(c.body))));
});

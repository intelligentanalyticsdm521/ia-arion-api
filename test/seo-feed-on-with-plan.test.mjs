// Our own SEO checks come ON with the plan (Brandon, 23 Oct 2026: "should just
// be turned on automatically for whatever plan they are on"). lib/seoFeedAuto.js
// holds the rules; lib/purchaseTierSync.js and migration 097 carry them in SQL.
//
//   - auto-on by tier: a new SEO purchase or an SEO upgrade sets seo_feed_on = 1
//     in the same write that raises seo_addon_tier; migration 097 turns on every
//     existing site with a tier;
//   - a hand-made off (the agency paused it: seo_feed_on 0, seo_feed_switched_at
//     set) survives the tier sync and the migration;
//   - losing the SEO tier turns the checks off (dropSiteSeoTier), and that
//     system-made off is not read as a hand-made one;
//   - the plan's monthly cap still stops a pull for a site that is on by plan.
//
// The SQL runs for real on the DEV database (loopback only) against a #site
// temp table with arion.site's switch columns, inside one transaction that is
// rolled back: no dev row is read or written, and migration 097 is NOT applied
// to the dev database here (rehearsal runs belong to the lead session). Each
// SQL guard is also mutated in the test itself to prove the test goes red.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import { isHandMadeOff, checksOn, hasSeoTier, notHandMadeOffSql } from '../lib/seoFeedAuto.js';
import {
  SITE_TIER_SYNC_SQL, SITE_SEO_TIER_LOSS_SQL, SITE_SEO_TIER_SET_SQL, buildSiteTierSync, applySiteTierSync, dropSiteSeoTier,
  seoFollowFromSubscription, followSeoTierFromSubscription,
} from '../lib/purchaseTierSync.js';
import { fallbackRead } from '../lib/seoPageFallback.js';
import { TIER_MONTH_CAP_USD } from '../lib/seoFeedCost.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const MIGRATION = readFileSync(fileURLToPath(new URL('../db/migrations/097_seo_feed_on_with_plan.sql', import.meta.url)), 'utf8');
const BATCHES = MIGRATION.split(/^\s*GO\s*$/gim).map((b) => b.trim()).filter(Boolean);
const BACKFILL = BATCHES.find((b) => /^\s*UPDATE arion\.site/m.test(b));

const TENANT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const T = new Date('2026-10-20T15:00:00Z');

// ── The rules, in JS ─────────────────────────────────────────────────────────

test('isHandMadeOff / checksOn: off with a switch time is a hand-made pause; on needs a tier', () => {
  assert.equal(isHandMadeOff({ seo_feed_on: 0, seo_feed_switched_at: T }), true);
  assert.equal(isHandMadeOff({ seo_feed_on: false, seo_feed_switched_at: T }), true);
  assert.equal(isHandMadeOff({ seo_feed_on: 0, seo_feed_switched_at: null }), false, 'never switched: not a hand-made off');
  assert.equal(isHandMadeOff({ seo_feed_on: 1, seo_feed_switched_at: T }), false, 'turned back on by hand: the pause is over');
  assert.equal(isHandMadeOff(null), false);
  assert.equal(checksOn({ seo_feed_on: 1, seo_addon_tier: 'growth' }), true);
  assert.equal(checksOn({ seo_feed_on: 1, seo_addon_tier: null }), false, 'no tier, no checks');
  assert.equal(checksOn({ seo_feed_on: 1, seo_addon_tier: '  ' }), false);
  assert.equal(checksOn({ seo_feed_on: 0, seo_addon_tier: 'growth' }), false);
  assert.equal(hasSeoTier({ seo_addon_tier: 'starter' }), true);
});

test('the tier sync carries the hand-made-off guard in the same UPDATE that raises seo_addon_tier', () => {
  assert.match(SITE_TIER_SYNC_SQL, /seo_feed_on\s+= CASE WHEN @seoRank\s+> r\.seo_rank AND \(s\.seo_feed_on = 1 OR s\.seo_feed_switched_at IS NULL\) THEN 1 ELSE s\.seo_feed_on END/);
  assert.ok(SITE_TIER_SYNC_SQL.includes(notHandMadeOffSql('s')));
  assert.match(SITE_SEO_TIER_LOSS_SQL, /seo_addon_tier\s+= NULL/);
  assert.match(SITE_SEO_TIER_LOSS_SQL, /seo_feed_on\s+= 0/);
});

test('migration 097: the header style, the default goes to 1 only while it is 0, the backfill skips a hand-made off', () => {
  assert.match(MIGRATION, /^-- 097_seo_feed_on_with_plan\.sql\r?\n-- TARGET DB: iadm_services\./);
  assert.match(MIGRATION, /PRINT '\[097\] /);
  assert.match(MIGRATION, /REPLACE\(REPLACE\(definition, '\(', ''\), '\)', ''\) = '0'\)\s+ALTER TABLE arion\.site DROP CONSTRAINT DF_site_seo_feed_on;/);
  assert.match(MIGRATION, /NOT EXISTS \(SELECT 1 FROM sys\.default_constraints WHERE name = 'DF_site_seo_feed_on'[^)]*\)\)\s+ALTER TABLE arion\.site ADD CONSTRAINT DF_site_seo_feed_on DEFAULT \(1\) FOR seo_feed_on;/);
  assert.ok(BACKFILL, 'the backfill batch is there');
  assert.match(BACKFILL, /AND seo_feed_switched_at IS NULL/);
  assert.doesNotMatch(MIGRATION, /\bDROP\s+(TABLE|COLUMN)\b|\bDELETE\b/i);
});

// ── The rules, in real SQL (dev database, #site, rolled back) ────────────────

const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((s) => s.trim());
const LOOPBACK = ['localhost', '127.0.0.1', '::1'].includes((host || '').toLowerCase());
let pool = null;
let skipReason = null;
if (!LOOPBACK) skipReason = `SQL_SERVER "${host || ''}" is not loopback; this test runs on the dev database only`;
else if (!process.env.SQL_USER || !process.env.SQL_PASSWORD) skipReason = 'SQL_USER / SQL_PASSWORD are not set (the dev stack .env)';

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
after(async () => { if (pool) await pool.close(); });

const ID = {
  newBuyer:   '00000000-0000-4000-8000-000000000001',
  pausedUp:   '00000000-0000-4000-8000-000000000002',
  onLoses:    '00000000-0000-4000-8000-000000000003',
  pausedLose: '00000000-0000-4000-8000-000000000004',
  untouched:  '00000000-0000-4000-8000-000000000005',
  otherBiz:   '00000000-0000-4000-8000-000000000006',
};
const OTHER_TENANT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

/**
 * One transaction (one connection, so #site is visible to every statement),
 * always rolled back. `run(text, params)` swaps arion.site for #site.
 */
async function withSiteTable(fn) {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  const req = () => new sql.Request(tx);
  const run = (text, params = {}) => {
    const r = req();
    for (const [k, [type, v]] of Object.entries(params)) r.input(k, type, v);
    return r.query(text.replace(/arion\.site\b/g, '#site'));
  };
  try {
    await req().batch(`
      CREATE TABLE #site (
        site_id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY, tenant_id UNIQUEIDENTIFIER NOT NULL,
        seo_addon_tier NVARCHAR(20) NULL, tier NVARCHAR(20) NULL, arion_tier NVARCHAR(20) NULL,
        seo_feed_on BIT NOT NULL DEFAULT (1), seo_feed_switched_at DATETIMEOFFSET NULL,
        seo_feed_switched_by NVARCHAR(400) NULL, seo_feed_switched_by_user_id UNIQUEIDENTIFIER NULL,
        updated_at DATETIMEOFFSET NULL)`);
    const add = (id, tenant, tier, on, switchedAt, by = null) => run(
      `INSERT INTO arion.site (site_id, tenant_id, seo_addon_tier, tier, seo_feed_on, seo_feed_switched_at, seo_feed_switched_by)
       VALUES (@id, @t, @tier, @tier, @on, @at, @by)`,
      { id: [sql.UniqueIdentifier, id], t: [sql.UniqueIdentifier, tenant], tier: [sql.NVarChar(20), tier], on: [sql.Bit, on], at: [sql.DateTimeOffset, switchedAt], by: [sql.NVarChar(400), by] });
    await add(ID.newBuyer, TENANT, null, 0, null);                       // never had SEO
    await add(ID.pausedUp, TENANT, 'starter', 0, T, 'Bright Agency — Pat');  // paused by hand
    await add(ID.onLoses, TENANT, 'growth', 1, T, 'Pat');                // on (turned on by hand once)
    await add(ID.pausedLose, TENANT, 'growth', 0, T, 'Pat');             // paused by hand
    await add(ID.untouched, TENANT, 'essentials', 0, null);              // a tier, off, never switched (before 097)
    await add(ID.otherBiz, OTHER_TENANT, 'growth', 0, null);
    const rows = async () => Object.fromEntries((await run('SELECT * FROM arion.site')).recordset.map((r) => [r.site_id.toLowerCase(), r]));
    return await fn({ run, rows });
  } finally {
    await tx.rollback();
  }
}

/** applySiteTierSync's statement and parameters, run against #site. */
const syncSql = (run, args, text = SITE_TIER_SYNC_SQL) => {
  const b = buildSiteTierSync({ tenantId: TENANT, ...args });
  return run(text, {
    tenantId: [sql.UniqueIdentifier, b.params.tenantId], siteId: [sql.UniqueIdentifier, b.params.siteId],
    seoTier: [sql.NVarChar(20), b.params.seoTier], seoRank: [sql.Int, b.params.seoRank],
    baseTier: [sql.NVarChar(20), b.params.baseTier], baseRank: [sql.Int, b.params.baseRank],
  });
};
const lossSql = (run, siteId, text = SITE_SEO_TIER_LOSS_SQL) => run(text, { tenantId: [sql.UniqueIdentifier, TENANT], siteId: [sql.UniqueIdentifier, siteId] });

test('auto-on by tier: a new SEO purchase turns the checks on in the same write; a hand-made off survives an upgrade', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await withSiteTable(async ({ run, rows }) => {
    await syncSql(run, { siteId: ID.newBuyer, seoAddonTier: 'growth' });
    await syncSql(run, { siteId: ID.pausedUp, seoAddonTier: 'authority' });
    const r = await rows();
    assert.equal(r[ID.newBuyer].seo_addon_tier, 'growth');
    assert.equal(r[ID.newBuyer].seo_feed_on, true, 'bought SEO: checks on');
    assert.equal(r[ID.pausedUp].seo_addon_tier, 'authority', 'the upgrade is written');
    assert.equal(r[ID.pausedUp].seo_feed_on, false, 'the agency\'s pause stands');
    assert.equal(r[ID.pausedUp].seo_feed_switched_by, 'Bright Agency — Pat');
    // A base-plan-only purchase does not touch the switch.
    await syncSql(run, { siteId: ID.untouched, arionTier: 'pro' });
    assert.equal((await rows())[ID.untouched].seo_feed_on, false);
  });
});

test('MUTATION: without the hand-made-off guard the upgrade WOULD turn a paused site on (the test above would go red)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const guard = notHandMadeOffSql('s');
  assert.ok(SITE_TIER_SYNC_SQL.includes(guard));
  await withSiteTable(async ({ run, rows }) => {
    await syncSql(run, { siteId: ID.pausedUp, seoAddonTier: 'authority' }, SITE_TIER_SYNC_SQL.replace(guard, '(1 = 1)'));
    assert.equal((await rows())[ID.pausedUp].seo_feed_on, true, 'the mutant overrides the pause, so the guard is what holds it');
  });
});

test('a lost tier turns checks off; that off is not a hand-made one, so a later purchase turns them back on; a hand pause stays through loss and purchase', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await withSiteTable(async ({ run, rows }) => {
    await lossSql(run, ID.onLoses);
    await lossSql(run, ID.pausedLose);
    let r = await rows();
    assert.equal(r[ID.onLoses].seo_addon_tier, null);
    assert.equal(r[ID.onLoses].seo_feed_on, false, 'lost the tier: checks off');
    assert.equal(r[ID.onLoses].seo_feed_switched_at, null, 'a system-made off, not a hand-made one');
    assert.equal(r[ID.pausedLose].seo_feed_on, false);
    assert.ok(r[ID.pausedLose].seo_feed_switched_at, 'the hand-made pause is kept');
    assert.equal(r[ID.otherBiz].seo_addon_tier, 'growth', 'another business is never touched');
    await syncSql(run, { siteId: ID.onLoses, seoAddonTier: 'starter' });
    await syncSql(run, { siteId: ID.pausedLose, seoAddonTier: 'starter' });
    r = await rows();
    assert.equal(r[ID.onLoses].seo_feed_on, true, 'bought again: on with the plan');
    assert.equal(r[ID.pausedLose].seo_feed_on, false, 'still paused by hand');
  });
});

test('MUTATION: a loss write that keeps seo_feed_switched_at on a site that was on would read as a hand-made pause', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const mutant = SITE_SEO_TIER_LOSS_SQL.replace(/seo_feed_switched_at\s+= CASE WHEN s\.seo_feed_on = 1 THEN NULL ELSE s\.seo_feed_switched_at END,/, 'seo_feed_switched_at = s.seo_feed_switched_at,');
  assert.notEqual(mutant, SITE_SEO_TIER_LOSS_SQL);
  await withSiteTable(async ({ run, rows }) => {
    await lossSql(run, ID.onLoses, mutant);
    await syncSql(run, { siteId: ID.onLoses, seoAddonTier: 'starter' });
    assert.equal((await rows())[ID.onLoses].seo_feed_on, false, 'the mutant leaves the re-buyer off, so the CASE is what lets it back on');
  });
});

test('migration 097 backfill: sites with a tier come on, a hand-made off and a site without a tier stay off; twice in a row', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await withSiteTable(async ({ run, rows }) => {
    for (let pass = 1; pass <= 2; pass++) await run(BACKFILL);
    const r = await rows();
    assert.equal(r[ID.untouched].seo_feed_on, true, 'a tier and never switched: on');
    assert.equal(r[ID.otherBiz].seo_feed_on, true);
    assert.equal(r[ID.pausedUp].seo_feed_on, false, 'paused by hand: stays off');
    assert.equal(r[ID.pausedLose].seo_feed_on, false);
    assert.equal(r[ID.newBuyer].seo_feed_on, false, 'no tier: stays off');
    assert.equal(r[ID.onLoses].seo_feed_on, true);
    // MUTATION: the backfill without its hand-made-off clause would turn the paused sites on.
    const mutant = BACKFILL.replace(/\s+AND seo_feed_switched_at IS NULL/, '');
    assert.notEqual(mutant, BACKFILL);
    await run(mutant);
    assert.equal((await rows())[ID.pausedUp].seo_feed_on, true, 'the mutant overrides the pause, so the clause is what holds it');
  });
});

// ── The entry points never throw; the cap still stops a pull ─────────────────

test('dropSiteSeoTier: one statement for the business (or one site); never throws', async () => {
  const calls = [];
  const pool2 = { request() { const inputs = {}; const r = { input(n, _t, v) { inputs[n] = v; return r; }, async query(q) { calls.push({ q, inputs }); return { rowsAffected: [2] }; } }; return r; } };
  const log = console.log; console.log = () => {};
  try {
    assert.deepEqual(await dropSiteSeoTier(pool2, { tenantId: TENANT }), { ok: true, updated: 2 });
    assert.equal(calls[0].q, SITE_SEO_TIER_LOSS_SQL);
    assert.equal(calls[0].inputs.siteId, null);
    assert.deepEqual(await dropSiteSeoTier(pool2, {}), { ok: false, error: 'tenantId required', updated: 0 });
    const e = console.error; console.error = () => {};
    try {
      const bad = { request() { return { input() { return this; }, async query() { throw new Error('boom'); } }; } };
      assert.equal((await dropSiteSeoTier(bad, { tenantId: TENANT })).ok, false);
    } finally { console.error = e; }
  } finally { console.log = log; }
  // applySiteTierSync still sends the one statement.
  const p3 = { request() { const r = { input() { return r; }, async query(q) { calls.push({ q }); return { rowsAffected: [1] }; } }; return r; } };
  await applySiteTierSync(p3, { tenantId: TENANT, seoAddonTier: 'growth' });
  assert.equal(calls.at(-1).q, SITE_TIER_SYNC_SQL);
});

test('the cap still stops a pull for a site that is on by plan (never switched by hand)', async () => {
  const site = { site_id: ID.untouched, tenant_id: TENANT, domain: 'exampleplumbing.com', seo_addon_tier: 'starter', seo_feed_on: 1, seo_feed_month_cap_usd: null, seo_feed_switched_at: null };
  assert.equal(checksOn(site), true);
  const urls = Array.from({ length: 10 }, (_, i) => `https://other-${i}.example/page`);
  const fetched = [];
  const fetchImpl = async (...a) => { fetched.push(a); throw new Error('must not be called'); };
  const atCap = TIER_MONTH_CAP_USD.starter - 0.005; // 10 pages = $0.01 would pass Starter's cap
  const r = await fallbackRead({}, site, urls, { env: { YOU_CONTENTS_API_KEY: 'test-key' }, now: () => T, fetchImpl, recordCost: async () => { throw new Error('nothing bought'); }, monthCostUsd: async () => atCap });
  assert.equal(fetched.length, 0, 'nothing bought past the plan\'s cap');
  assert.equal(r.counts.skippedCap, 10);
  assert.match(r.notes[0], /past the site's cap of \$0\.25/);
});

// ── The SEO tier follows the subscription: cancel, downgrade, re-purchase ───
// (coordinator, 23 Oct 2026). This is arion-api's own webhook door; the live
// door is oliver-api's (lib/arionSeoTierFollow.js runs the same two statements).

const setSql = (run, siteId, tier, text = SITE_SEO_TIER_SET_SQL) => run(text, {
  tenantId: [sql.UniqueIdentifier, TENANT], siteId: [sql.UniqueIdentifier, siteId],
  seoTier: [sql.NVarChar(20), tier], seoRank: [sql.Int, ['starter', 'essentials', 'growth', 'authority'].indexOf(tier) + 1],
});

test('downgrade, cancel, re-purchase: the tier follows; checks on stay on at the lower tier; the hand pause survives all three', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await withSiteTable(async ({ run, rows }) => {
    // onLoses: growth, on. pausedLose: growth, paused by hand. untouched: essentials, off, never switched.
    for (const id of [ID.onLoses, ID.pausedLose, ID.untouched]) await setSql(run, id, 'starter');
    let r = await rows();
    assert.equal(r[ID.onLoses].seo_addon_tier, 'starter');
    assert.equal(r[ID.onLoses].tier, 'starter');
    assert.equal(r[ID.onLoses].seo_feed_on, true, 'downgrade: checks stay on');
    assert.equal(r[ID.pausedLose].seo_feed_on, false, 'downgrade: the pause stays');
    assert.equal(r[ID.untouched].seo_feed_on, false, 'downgrade: never turns checks on');
    for (const id of [ID.onLoses, ID.pausedLose]) await lossSql(run, id);
    r = await rows();
    assert.equal(r[ID.onLoses].seo_addon_tier, null);
    assert.equal(r[ID.onLoses].seo_feed_on, false, 'cancel: checks off');
    assert.ok(r[ID.pausedLose].seo_feed_switched_at, 'cancel: the pause is kept');
    for (const id of [ID.onLoses, ID.pausedLose]) await setSql(run, id, 'growth');
    r = await rows();
    assert.equal(r[ID.onLoses].seo_feed_on, true, 're-purchase: checks on');
    assert.equal(r[ID.pausedLose].seo_feed_on, false, 're-purchase: the pause still stands');
    const again = await setSql(run, ID.onLoses, 'growth');
    assert.equal(again.rowsAffected[0], 0, 'already at the tier: not written');
  });
});

test('MUTATION (the downgrade guard): if any tier change could turn checks on, a downgrade would switch on a site it must leave as it is', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const guard = '@seoRank > r.seo_rank AND';
  assert.ok(SITE_SEO_TIER_SET_SQL.includes(guard));
  await withSiteTable(async ({ run, rows }) => {
    await setSql(run, ID.untouched, 'starter', SITE_SEO_TIER_SET_SQL.replace(guard, '@seoRank <> r.seo_rank AND'));
    assert.equal((await rows())[ID.untouched].seo_feed_on, true, 'the mutant turns checks on in a downgrade');
  });
});

test("seoFollowFromSubscription: the ARION subscription's SEO line decides set / drop / none (pure)", () => {
  const s = (status, ...names) => ({ id: 'sub_1', status, items: { data: names.map((n) => ({ price: { product: { name: n } } })) } });
  assert.deepEqual(seoFollowFromSubscription(s('active', 'ARION - Pro', 'ARION SEO - Starter')), { action: 'set', seoAddonTier: 'starter' });
  assert.deepEqual(seoFollowFromSubscription(s('active', 'ARION - Pro')), { action: 'drop' }, 'the SEO line was removed');
  assert.deepEqual(seoFollowFromSubscription(s('active', 'ARION - Pro', 'ARION SEO - Growth'), { ended: true }), { action: 'drop' }, 'deleted');
  assert.deepEqual(seoFollowFromSubscription(s('canceled', 'ARION SEO - Growth')), { action: 'drop' });
  assert.equal(seoFollowFromSubscription(s('canceled', 'ARION - Pro')).action, 'none', 'an ended subscription without SEO changes nothing');
  assert.equal(seoFollowFromSubscription(s('past_due', 'ARION SEO - Growth')).action, 'set', 'past_due is the retry window');
  assert.equal(seoFollowFromSubscription({ id: 'x', status: 'active', items: { data: [{ price: { product: 'prod_1' } }] } }).action, 'none', 'names not read: nothing changes');
  assert.equal(seoFollowFromSubscription(s('active', 'ARION SEO - Platinum')).action, 'none');
});

test('followSeoTierFromSubscription: cancel drops, downgrade sets, no arion.tenant or no Stripe read changes nothing; never throws', async () => {
  const calls = [];
  const pool2 = (tenant = TENANT) => ({ request() { const inputs = {}; const r = { input(n, _t, v) { inputs[n] = v; return r; }, async query(q) { calls.push({ q, inputs }); if (/FROM arion\.tenant/.test(q)) return { recordset: tenant ? [{ tenant_id: tenant }] : [] }; return { rowsAffected: [1] }; } }; return r; } });
  const sub = (status, ...names) => async () => ({ id: 'sub_1', status, items: { data: names.map((n) => ({ price: { product: { name: n } } })) } });
  const quiet = console.log; console.log = () => {};
  try {
    let r = await followSeoTierFromSubscription(pool2(), { subscriptionId: 'sub_1', ended: true, fetchSubscription: sub('canceled', 'ARION - Pro', 'ARION SEO - Growth') });
    assert.equal(r.action, 'drop');
    assert.equal(calls.at(-1).q, SITE_SEO_TIER_LOSS_SQL);
    r = await followSeoTierFromSubscription(pool2(), { subscriptionId: 'sub_1', fetchSubscription: sub('active', 'ARION - Pro', 'ARION SEO - Essentials') });
    assert.equal(r.action, 'set');
    assert.equal(calls.at(-1).q, SITE_SEO_TIER_SET_SQL);
    assert.equal(calls.at(-1).inputs.seoTier, 'essentials');
    assert.equal(calls.at(-1).inputs.seoRank, 2);
    const n = calls.length;
    r = await followSeoTierFromSubscription(pool2(null), { subscriptionId: 'sub_9', fetchSubscription: async () => { throw new Error('must not be called'); } });
    assert.equal(r.action, 'none');
    assert.equal(calls.length, n + 1, 'one lookup, no write');
    const e = console.error; console.error = () => {};
    try {
      r = await followSeoTierFromSubscription(pool2(), { subscriptionId: 'sub_1', fetchSubscription: async () => { throw new Error('stripe down'); } });
      assert.equal(r.action, 'none');
      assert.ok(!calls.slice(n + 1).some((c) => /UPDATE/.test(c.q)), 'Stripe unread: nothing written');
    } finally { console.error = e; }
  } finally { console.log = quiet; }
});

test('the webhook door calls the follow on deleted, on updated, and on an ended status', () => {
  const src = readFileSync(fileURLToPath(new URL('../routes/onboarding/webhook.js', import.meta.url)), 'utf8');
  assert.match(src, /followSeoTierFromSubscription\(pool, \{ subscriptionId: sub\.id, ended: true, source: 'subscription\.deleted' \}\)/);
  assert.match(src, /followSeoTierFromSubscription\(pool, \{ subscriptionId: sub\.id, source: 'subscription\.updated' \}\)/);
  assert.match(src, /\['canceled', 'unpaid', 'incomplete_expired'\]\.includes\(sub\.status\)\) \{\s+await followSeoTierFromSubscription\(pool, \{ subscriptionId: sub\.id, ended: true/);
});

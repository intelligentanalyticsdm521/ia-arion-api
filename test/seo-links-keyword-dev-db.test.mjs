// Migration 083 (link checks, our link strength, the keyword data cache) run
// for real against the DEV database (the Docker iadm-sqlserver on loopback):
//
//  - it applies twice in a row without an error, and the tables, the unique
//    indexes and the widened Content Agent CHECK are there;
//  - lib/seoLinks/store.js claims, refuses a second claim the same day, fills,
//    reads the previous check, and scores link strength on SQL Server;
//  - lib/seoLinks/read.js reads the site's own check, our link strength on a
//    competitor list, and Market Monitor's Backlink Watch;
//  - lib/seoKeywordData/cache.js stores and reads the cache (a second ask
//    inside 30 days makes no call), fills our own readings' volume, CPC and
//    competition, and gives the Insights keyword rows.
//
// Seeded rows belong to random ids and domains no business has, and are
// deleted at the end. Runs only when the database is provably loopback.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import * as store from '../lib/seoLinks/store.js';
import { readOwnLinks, withLinkStrength, readBacklinkWatch, readSiteLinks, readAuditDomain } from '../lib/seoLinks/read.js';
import { readOwnLinkSnapshot } from '../lib/seoOwn/linkSnapshot.js';
import { getKeywordData, fillPositionsFromCache, keywordMetaRows, readCache, maybeBoughtHold } from '../lib/seoKeywordData/cache.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const MIGRATION = readFileSync(fileURLToPath(new URL('../db/migrations/083_seo_links_and_keyword_data.sql', import.meta.url)), 'utf8');
const batches = MIGRATION.split(/^\s*GO\s*$/gim).map((b) => b.trim()).filter(Boolean);

const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((s) => s.trim());
const LOOPBACK = ['localhost', '127.0.0.1', '::1'].includes((host || '').toLowerCase());
let pool = null;
let skipReason = null;
if (!LOOPBACK) skipReason = `SQL_SERVER "${host || ''}" is not loopback; this test runs on the dev database only`;
else if (!process.env.SQL_USER || !process.env.SQL_PASSWORD) skipReason = 'SQL_USER / SQL_PASSWORD are not set (the dev stack .env)';

const SITE = randomUUID().toUpperCase();
const TENANT = randomUUID().toUpperCase();
const TAG = randomUUID().slice(0, 8);
const OWN = `own-${TAG}.test`;
const RIVAL = `rival-${TAG}.test`;
const KW = `zz-test-${TAG} plumber`;
const FEED_ENV = { DATAFORSEO_LOGIN: 'l', DATAFORSEO_PASSWORD: 'p', DATAFORSEO_BASE: 'https://sandbox.dataforseo.com' };
const TODAY = new Date().toISOString().slice(0, 10);
const dayAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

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
  const r = () => pool.request().input('sid', sql.UniqueIdentifier, SITE).input('own', sql.NVarChar(253), OWN).input('rival', sql.NVarChar(253), RIVAL).input('kw', sql.NVarChar(400), KW);
  await r().query(`IF OBJECT_ID('arion.seo_link_snapshot','U') IS NOT NULL DELETE FROM arion.seo_link_snapshot WHERE site_id = @sid`);
  await r().query(`IF OBJECT_ID('arion.seo_link_strength','U') IS NOT NULL DELETE FROM arion.seo_link_strength WHERE domain IN (@own, @rival, N'big-${TAG}.test')`);
  await r().query(`IF OBJECT_ID('arion.seo_keyword_data','U') IS NOT NULL DELETE FROM arion.seo_keyword_data WHERE keyword_norm = @kw OR fetched_for_site_id = @sid`);
  await r().query('DELETE FROM arion.seo_position WHERE site_id = @sid');
  await r().query('DELETE FROM arion.seo_keyword WHERE site_id = @sid');
  await r().query('DELETE FROM arion.seo_feed_cost WHERE site_id = @sid');
  await r().query(`IF OBJECT_ID('arion.seo_feed_history','U') IS NOT NULL DELETE FROM arion.seo_feed_history WHERE site_id = @sid`);
}

after(async () => {
  if (!pool) return;
  try {
    await cleanup();
    const left = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('kw', sql.NVarChar(400), KW).query(`
      SELECT (SELECT COUNT(*) FROM arion.seo_link_snapshot WHERE site_id = @sid)
           + (SELECT COUNT(*) FROM arion.seo_keyword_data WHERE keyword_norm = @kw)
           + (SELECT COUNT(*) FROM arion.seo_keyword WHERE site_id = @sid) AS n`)).recordset[0].n;
    assert.equal(left, 0, 'every synthetic row is deleted');
  } finally { await pool.close(); }
});

test('migration 083 applies on the dev database twice in a row; tables, unique indexes and the widened CHECK are there', async (t) => {
  if (skipReason) return t.skip(skipReason);
  for (let pass = 1; pass <= 2; pass++) for (const b of batches) await pool.request().batch(b);
  const tables = (await pool.request().query(`SELECT name FROM sys.tables WHERE schema_id = SCHEMA_ID('arion') AND name IN ('seo_link_snapshot','seo_link_strength','seo_keyword_data')`)).recordset.map((r) => r.name).sort();
  assert.deepEqual(tables, ['seo_keyword_data', 'seo_link_snapshot', 'seo_link_strength']);
  const ux = (await pool.request().query(`SELECT name FROM sys.indexes WHERE name IN ('UX_seo_link_snapshot_site_domain_day','UX_seo_keyword_data_keyword_place_lang') AND is_unique = 1`)).recordset.length;
  assert.equal(ux, 2);
  const ck = (await pool.request().query(`SELECT definition FROM sys.check_constraints WHERE name = 'CK_ca_tenant_config_provider'`)).recordset[0]?.definition || '';
  assert.match(ck, /'ours'/);
  assert.match(ck, /'se_ranking'/, 'nothing it allowed is taken away');
  await assert.rejects(pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT)
    .query(`INSERT INTO arion.seo_link_snapshot (tenant_id, site_id, domain, is_own, source, checked_for) VALUES (@tid, @sid, N'x.test', 1, N'moz', '2026-10-01')`), /CK_seo_link_snapshot_source/);
  await assert.rejects(pool.request().query(`INSERT INTO arion.seo_link_strength (domain, checked_for, strength, referring_domains, links, source, formula, domains_compared) VALUES (N'x-${TAG}.test', '2026-10-01', 101, 1, 1, N'feed', N'ls-1', 1)`), /CK_seo_link_strength_range|arithmetic overflow|CHECK/i);
});

test('the link store on SQL Server: claim once a day, fill, the previous check, our link strength', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const a = await store.claimCheck(pool, { tenantId: TENANT, siteId: SITE, domain: OWN, isOwn: true, source: 'feed', checkedFor: dayAgo(40) });
  assert.ok(a);
  assert.equal(await store.claimCheck(pool, { tenantId: TENANT, siteId: SITE, domain: OWN, isOwn: true, source: 'feed', checkedFor: dayAgo(40) }), false, 'a second claim the same day is refused');
  await store.fillCheck(pool, a, { referringDomains: 2, links: 9, complete: true, domains: [{ domain: 'a.test', links: 5 }, { domain: 'gone.test', links: 4 }], newCount: null, lostCount: null });
  const b = await store.claimCheck(pool, { tenantId: TENANT, siteId: SITE, domain: OWN, isOwn: true, source: 'feed', checkedFor: TODAY });
  const prev = await store.previousCheck(pool, { siteId: SITE, domain: OWN, source: 'feed', before: TODAY });
  assert.equal(prev.checkedFor, dayAgo(40));
  assert.equal(prev.complete, true);
  assert.deepEqual(prev.domains.map((d) => d.domain), ['a.test', 'gone.test']);
  await store.fillCheck(pool, b, { referringDomains: 3, links: 12, complete: true, domains: [{ domain: 'a.test' }, { domain: 'b.test' }, { domain: 'c.test' }], newCount: 2, lostCount: 1, newDomains: [{ domain: 'b.test' }, { domain: 'c.test' }], lostDomains: [{ domain: 'gone.test', links: 4 }] });
  const r = await store.claimCheck(pool, { tenantId: TENANT, siteId: SITE, domain: RIVAL, isOwn: false, source: 'feed', checkedFor: TODAY });
  await store.fillCheck(pool, r, { referringDomains: 300, links: 4000, complete: false, domains: null });
  const days = await store.lastCheckDays(pool, SITE, 'feed');
  assert.equal(days.get(OWN), TODAY);
  const c = await store.claimCheck(pool, { tenantId: TENANT, siteId: SITE, domain: `drop-${TAG}.test`, isOwn: false, source: 'feed', checkedFor: TODAY });
  await store.dropClaim(pool, c);
  assert.equal((await store.lastCheckDays(pool, SITE, 'feed')).has(`drop-${TAG}.test`), false, 'a dropped claim is gone');

  const n = await store.recomputeStrengths(pool, new Date());
  assert.ok(n >= 2);
  const s = (await pool.request().input('own', sql.NVarChar(253), OWN).input('rival', sql.NVarChar(253), RIVAL)
    .query(`SELECT domain, strength, formula FROM arion.seo_link_strength WHERE domain IN (@own, @rival) AND checked_for = CAST(SYSUTCDATETIME() AS date)`)).recordset;
  const by = Object.fromEntries(s.map((x) => [x.domain, x.strength]));
  assert.ok(by[RIVAL] > by[OWN], `${RIVAL} ${by[RIVAL]} > ${OWN} ${by[OWN]}`);
  assert.ok(s.every((x) => x.formula === 'ls-1'));
  t.diagnostic(`link strength: ${OWN} ${by[OWN]}, ${RIVAL} ${by[RIVAL]}`);
});

test('the readers on SQL Server: own links, link strength on a list, Backlink Watch, the links panel, the audit card', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const site = { site_id: SITE, tenant_id: TENANT, domain: `https://www.${OWN}/`, seo_addon_tier: 'authority' };
  const own = await readOwnLinks(pool, { siteId: SITE });
  assert.equal(own.referringDomains, 3);
  assert.equal(own.newDomains, 2);
  assert.equal(own.lostDomains, 1);
  assert.equal(typeof own.linkStrength, 'number');
  assert.deepEqual(await readOwnLinkSnapshot(pool, { siteId: SITE }), own, 'the Competitors card reads ours first');
  const list = await withLinkStrength(pool, site, [{ domain: RIVAL, domainTrust: 77 }, { url: `https://nobody-${TAG}.test` }]);
  assert.equal(typeof list.competitors[0].linkStrength, 'number');
  assert.equal(list.competitors[1].linkStrength, null, 'a dash until a check reads it');
  assert.equal(list.ourLinkStrength, own.linkStrength);
  assert.equal(list.linkStrengthLabel, 'Link strength (ours)');
  const watch = await readBacklinkWatch(pool, { site, windowDays: 30 });
  assert.deepEqual(watch.new.map((x) => x.referringDomain).sort(), ['b.test', 'c.test']);
  assert.deepEqual(watch.lost.map((x) => x.referringDomain), ['gone.test']);
  assert.equal(watch.totals.active, 3);
  assert.ok(watch.new.every((x) => x.domainAuthority === null), 'no vendor score');
  const panel = await readSiteLinks(pool, { site });
  assert.deepEqual(panel.websites.map((w) => [w.domain, w.isOwn]), [[OWN, true], [RIVAL, false]]);
  assert.equal(panel.feedCadenceDays, 30);
  const card = await readAuditDomain(pool, { site });
  assert.equal(card.referringDomains, 3);
  assert.equal(card.backlinks, 12);
  assert.equal(card.domainTrust, null);
});

test('the keyword data cache on SQL Server: stored, read, a second ask makes no call, readings filled, Insights rows', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const site = { site_id: SITE, tenant_id: TENANT, domain: OWN, seo_addon_tier: 'growth', seo_feed_on: 1, seo_feed_month_cap_usd: null };
  let calls = 0;
  const fetchImpl = async (_url, init) => {
    calls += 1;
    const kws = JSON.parse(init.body)[0].keywords;
    return { ok: true, status: 200, json: async () => ({ status_code: 20000, tasks: [{ id: 't1', status_code: 20000, cost: 0.06, result: kws.map((k) => ({ keyword: k, search_volume: 720, cpc: 6.5, competition: 'HIGH', competition_index: 80, monthly_searches: [{ year: 2026, month: 9, search_volume: 700 }] })) }] }) };
  };
  const deps = { env: FEED_ENV, fetchImpl };
  const first = await getKeywordData(pool, { keywords: [KW], site, mayBuy: true, deps });
  assert.equal(calls, 1);
  assert.equal(first.bought, 1);
  assert.equal(first.rows[0].volume, 720);
  assert.equal(first.rows[0].competition, 0.8);
  const cost = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).query(`SELECT purpose, usd FROM arion.seo_feed_cost WHERE site_id = @sid`)).recordset;
  assert.deepEqual(cost.map((c) => [c.purpose, Number(c.usd)]), [['keyword_data', 0.06]], 'the cost row is on file');
  const second = await getKeywordData(pool, { keywords: [KW.toUpperCase()], site, mayBuy: true, deps });
  assert.equal(calls, 1, 'a second ask inside 30 days makes no call');
  assert.equal(second.fromCache, 1);
  const cached = await readCache(pool, [KW]);
  assert.ok(cached.get(KW).cost_id, 'the cache row names its cost row');

  const kwId = (await pool.request().input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE).input('kw', sql.NVarChar(400), KW)
    .query(`INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, source, status) OUTPUT inserted.seo_keyword_id VALUES (@tid, @sid, @kw, N'by_hand', N'active')`)).recordset[0].seo_keyword_id;
  await pool.request().input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE).input('kid', sql.BigInt, kwId).input('d', sql.Date, TODAY)
    .query(`INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, checked_for, checked_at, position, depth, source) VALUES (@tid, @sid, @kid, N'google_desktop', @d, SYSDATETIMEOFFSET(), 7, 30, N'feed')`);
  assert.equal(await fillPositionsFromCache(pool, { siteId: SITE }), 1);
  const p = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).query('SELECT volume, cpc, competition FROM arion.seo_position WHERE site_id = @sid')).recordset[0];
  assert.deepEqual([p.volume, Number(p.cpc), Number(p.competition)], [720, 6.5, 0.8]);
  assert.equal(await fillPositionsFromCache(pool, { siteId: SITE }), 0, 'filled once');
  const meta = await keywordMetaRows(pool, site);
  assert.deepEqual(meta.map((m) => [m.key, m.value, m.source]).sort(), [['kw_cpc', 6.5, 'ours'], ['kw_volume', 720, 'ours']]);
});

test('the hold on SQL Server: a keyword lookup that may have been charged writes one History line and the next ask inside 24 hours makes no call', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const site = { site_id: SITE, tenant_id: TENANT, domain: OWN, seo_addon_tier: 'growth', seo_feed_on: 1, seo_feed_month_cap_usd: null };
  const kw = `zz-hold-${TAG} drain`;
  let calls = 0;
  const down = async () => { calls += 1; throw new Error('socket hang up'); };
  const first = await getKeywordData(pool, { keywords: [kw], site, mayBuy: true, deps: { env: FEED_ENV, fetchImpl: down } });
  assert.equal(first.notBought.code, 'feed_unreachable');
  const lines = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).query(`SELECT kind, detail_plain FROM arion.seo_feed_history WHERE site_id = @sid`)).recordset;
  assert.deepEqual(lines.map((l) => l.kind), ['checks_failed']);
  assert.match(lines[0].detail_plain, /^Keyword data:/);
  assert.deepEqual(await maybeBoughtHold(pool, SITE), { installed: true, held: true });
  const again = await getKeywordData(pool, { keywords: [kw], site, mayBuy: true, deps: { env: FEED_ENV, fetchImpl: down } });
  assert.equal(calls, 1, 'not called again inside the hold');
  assert.equal(again.notBought.code, 'held');
  assert.deepEqual(await maybeBoughtHold(pool, randomUUID()), { installed: true, held: false }, 'another website is not held');
});

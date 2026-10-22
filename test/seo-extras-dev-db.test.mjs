// Migration 093 (the map grid, the mention finder, the content gap, the audit
// fixes, What to do next) run for real against the DEV database (the Docker
// iadm-sqlserver on loopback):
//
//  - it applies twice in a row without an error; the tables, the unique claim
//    indexes, the widened cost purpose CHECK and the three priced actions are there;
//  - lib/seoGrid/store.js claims a point once a day, posts it with its cost row,
//    writes what the pull found, and lib/seoGrid/read.js reads the grid back;
//  - lib/seoMentions/store.js claims a scope once a day, files a page, keeps a
//    dismissed row dismissed, marks a page fixed when it links, and
//    lib/seoMentions/read.js reads the five lists;
//  - lib/seoExtras/contentGap.js runs once a week at most and stores only gaps
//    the business sells; lib/seoExtras/auditFix.js records the value before;
//  - What to do next reads its facts from these tables without an error.
//
// Seeded rows belong to random ids no business has and are deleted at the end.
// Runs only when the database is provably loopback.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import * as gridStore from '../lib/seoGrid/store.js';
import { readSiteGrid } from '../lib/seoGrid/read.js';
import * as mStore from '../lib/seoMentions/store.js';
import { readSiteMentions, setMentionStatus } from '../lib/seoMentions/read.js';
import { runContentGap, readContentGap } from '../lib/seoExtras/contentGap.js';
import { applyFix, listFixes } from '../lib/seoExtras/auditFix.js';
import { gatherFacts, candidates } from '../lib/seoExtras/nextSteps.js';
import { recordFeedCost } from '../lib/seoFeedCost.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const MIGRATION = readFileSync(fileURLToPath(new URL('../db/migrations/093_seo_extras.sql', import.meta.url)), 'utf8');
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
const DOMAIN = `own-${TAG}.test`;
const TODAY = new Date().toISOString().slice(0, 10);
const site = { site_id: SITE, tenant_id: TENANT, domain: DOMAIN, seo_addon_tier: 'authority', seo_feed_on: 1, site_token_raw: 't' };
let keywordId = null;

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
  for (const t of ['seo_grid_point', 'seo_mention', 'seo_mention_check', 'seo_content_gap', 'seo_content_gap_run', 'seo_fix', 'seo_next_step']) {
    await r().query(`IF OBJECT_ID('arion.${t}','U') IS NOT NULL DELETE FROM arion.${t} WHERE site_id = @sid`);
  }
  await r().query('DELETE FROM arion.seo_feed_cost WHERE site_id = @sid');
  await r().query('DELETE FROM arion.seo_keyword WHERE site_id = @sid');
  await r().query('DELETE FROM arion.seo_competitor WHERE site_id = @sid');
  await r().query(`IF OBJECT_ID('arion.seo_feed_history','U') IS NOT NULL DELETE FROM arion.seo_feed_history WHERE site_id = @sid`);
}

after(async () => {
  if (!pool) return;
  try {
    await cleanup();
    const left = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).query(`
      SELECT (SELECT COUNT(*) FROM arion.seo_grid_point WHERE site_id = @sid) + (SELECT COUNT(*) FROM arion.seo_mention WHERE site_id = @sid)
           + (SELECT COUNT(*) FROM arion.seo_fix WHERE site_id = @sid) + (SELECT COUNT(*) FROM arion.seo_keyword WHERE site_id = @sid) AS n`)).recordset[0].n;
    assert.equal(left, 0, 'every synthetic row is deleted');
  } finally { await pool.close(); }
});

test('migration 093 applies on the dev database twice in a row; tables, claims, the widened CHECK and the priced actions are there', async (t) => {
  if (skipReason) return t.skip(skipReason);
  for (let pass = 1; pass <= 2; pass++) for (const b of batches) await pool.request().batch(b);
  const tables = (await pool.request().query(`SELECT name FROM sys.tables WHERE schema_id = SCHEMA_ID('arion') AND name IN ('seo_grid_point','seo_mention','seo_mention_check','seo_content_gap','seo_content_gap_run','seo_fix','seo_next_step')`)).recordset.map((r) => r.name).sort();
  assert.deepEqual(tables, ['seo_content_gap', 'seo_content_gap_run', 'seo_fix', 'seo_grid_point', 'seo_mention', 'seo_mention_check', 'seo_next_step']);
  const ux = (await pool.request().query(`SELECT name FROM sys.indexes WHERE name IN ('UX_seo_grid_point_claim','UX_seo_mention_site_kind_url','UX_seo_mention_check_claim','UX_seo_content_gap_site_topic','UX_seo_content_gap_run_claim') AND is_unique = 1`)).recordset.length;
  assert.equal(ux, 5);
  const ck = (await pool.request().query(`SELECT definition FROM sys.check_constraints WHERE name = 'CK_seo_feed_cost_purpose'`)).recordset[0]?.definition || '';
  assert.match(ck, /'mentions'/);
  for (const w of ['rank', 'local_rank', 'ai', 'backlinks', 'keyword_data', 'listing_finder']) assert.match(ck, new RegExp(`'${w}'`), `nothing it allowed is taken away (${w})`);
  const priced = (await pool.request().query(`SELECT action_type FROM argus.action_pricing WHERE action_type IN (N'arion.seo_wording', N'arion.seo_link_ask', N'arion.seo_fix_draft') AND is_active = 1`)).recordset.length;
  assert.equal(priced, 3);
  await assert.rejects(pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT)
    .query(`INSERT INTO arion.seo_mention (tenant_id, site_id, kind, url, url_key, domain, detail_plain, found_via) VALUES (@tid, @sid, N'spam', N'https://x', N'x', N'x', N'd', N'web_search')`), /CK_seo_mention_kind/);
});

test('the map grid on SQL Server: one claim a day per point, the cost row on the point, read back as a grid', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const k = await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT)
    .query(`INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, source) OUTPUT INSERTED.seo_keyword_id VALUES (@tid, @sid, N'zz plumber ${TAG}', N'by_hand')`);
  keywordId = Number(k.recordset[0].seo_keyword_id);
  const point = { index: 0, lat: 41.6, lng: -93.7 };
  const a = await gridStore.claimPoint(pool, { tenantId: TENANT, siteId: SITE, keywordId, checkedFor: TODAY, size: 5, point, spacingKm: 4.02 });
  assert.ok(a);
  assert.equal(await gridStore.claimPoint(pool, { tenantId: TENANT, siteId: SITE, keywordId, checkedFor: TODAY, size: 5, point, spacingKm: 4.02 }), null, 'a second claim the same day is refused');
  const costId = await recordFeedCost(pool, { tenantId: TENANT, siteId: SITE, provider: 'dataforseo', endpoint: '/v3/serp/google/maps/task_post', purpose: 'local_rank', units: 1, usd: 0.0006, requestRef: `t-${TAG}` });
  await gridStore.markPosted(pool, a, { provider: 'dataforseo', taskId: `t-${TAG}`, costId });
  const posted = await gridStore.postedPoints(pool, 500);
  assert.ok(posted.some((p) => Number(p.grid_point_id) === Number(a)));
  await gridStore.markDone(pool, a, { position: 2, listings: [{ rank: 1, name: 'Rival', domain: 'rival.test', rating: 4.9, reviews: 80, isOwn: false }, { rank: 2, name: 'Us', domain: DOMAIN, isOwn: true }] });
  const days = await gridStore.gridDays(pool, SITE, TODAY);
  assert.equal(days.get(keywordId).todayClaims, 1);
  const g = await readSiteGrid(pool, { site, keywordId, env: {} });
  assert.equal(g.plan.points, 49);
  assert.equal(g.feedReady, false);
  assert.equal(g.grid.points[0].position, 2);
  assert.equal(g.businesses[0].name, 'Rival');
  assert.equal(g.businesses[0].reviews, 80);
});

test('the mention finder on SQL Server: a claim a day, a page filed once per list, a dismissal sticks, a link found marks it fixed', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const c = await mStore.claimCheck(pool, { tenantId: TENANT, siteId: SITE, scope: 'own', checkedFor: TODAY });
  assert.ok(c);
  assert.equal(await mStore.claimCheck(pool, { tenantId: TENANT, siteId: SITE, scope: 'own', checkedFor: TODAY }), null);
  const row = { tenantId: TENANT, siteId: SITE, kind: 'named_not_linked', url: 'https://www.list.test/best/', domain: 'list.test', title: 'Best', snippet: 's', detail: 'Names your business but does not link to your website.', foundVia: 'web_search' };
  await mStore.upsertMention(pool, row);
  await mStore.upsertMention(pool, { ...row, url: 'https://list.test/best' });
  await mStore.upsertMention(pool, { ...row, kind: 'mention_gap', url: 'https://gap.test/x', domain: 'gap.test', detail: 'Names A and B, but not you.' });
  let m = await readSiteMentions(pool, { site, env: {} });
  const nnl = m.lists.find((l) => l.kind === 'named_not_linked');
  assert.equal(nnl.items.length, 1, 'the same page is one row');
  const gapId = m.lists.find((l) => l.kind === 'mention_gap').items[0].id;
  assert.equal(await setMentionStatus(pool, { site, mentionId: gapId, status: 'dismissed', by: 'Owner' }), true);
  await mStore.upsertMention(pool, { ...row, kind: 'mention_gap', url: 'https://gap.test/x', domain: 'gap.test', detail: 'Names A and B, but not you.' });
  await mStore.markLinkedNow(pool, SITE, 'https://list.test/best/');
  await mStore.finishCheck(pool, c, { usd: 0.0276, pagesRead: 2, found: 2 });
  m = await readSiteMentions(pool, { site, env: {} });
  assert.equal(m.lists.find((l) => l.kind === 'mention_gap').items[0].status, 'dismissed', 'a dismissed row stays dismissed');
  assert.equal(m.lists.find((l) => l.kind === 'named_not_linked').items[0].status, 'fixed');
  assert.equal(m.runs.own.lastRun, TODAY);
  assert.equal(m.runs.own.cadence, 'weekly');
});

test('the content gap on SQL Server: what the business sells only, once a week at most; a fix keeps the value before', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT)
    .query(`INSERT INTO arion.seo_competitor (tenant_id, site_id, domain, display_name, source) VALUES (@tid, @sid, N'rival-${TAG}.test', N'Rival', N'by_hand')`);
  const r = await runContentGap(pool, { site, deps: {
    servicesOf: async () => ['Gutter guards', 'Roof repair'],
    ownPages: async () => [{ url: `https://${DOMAIN}/roof-repair/`, title: 'Roof repair' }],
    competitorUrls: async (d) => [`https://${d}/gutter-guards/`, `https://${d}/solar`],
  } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.gaps.map((g) => g.topic), ['Gutter guards']);
  const again = await runContentGap(pool, { site, deps: {} });
  assert.equal(again.code, 'not_due');
  const read = await readContentGap(pool, { site });
  assert.equal(read.gaps.length, 1);
  assert.equal(read.lastRun.gapsFound, 1);

  const seo = { seo: { description: 'x'.repeat(10) } };
  const fx = await applyFix(pool, { site, issueKey: 'description_missing', url: `https://${DOMAIN}/drains/`, field: 'description', value: 'Drain cleaning in Ames by licensed plumbers, same day most weekdays, with upfront prices.', by: 'Owner', deps: {
    fetchPages: async () => ({ ok: true, data: { pages: [{ page_id: 7, permalink: `https://${DOMAIN}/drains/` }] } }),
    fetchPageSeo: async () => ({ ok: true, data: JSON.parse(JSON.stringify(seo)) }),
    writePageSeo: async (_s, _id, p) => { Object.assign(seo.seo, p); return { ok: true }; },
    pluginPost: async () => ({ ok: true }),
    liveShows: async () => null,
  } });
  assert.equal(fx.ok, true);
  const list = await listFixes(pool, { site });
  assert.equal(list[0].before, 'x'.repeat(10));
  assert.equal(list[0].state, 'applied');
  assert.equal(list[0].cls, 'B');
});

test('What to do next reads its facts from these tables', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const f = await gatherFacts(pool, site);
  assert.equal(f.keywordsTracked, 1);
  assert.equal(f.grid.keyword, `zz plumber ${TAG}`);
  assert.equal(f.contentGap.topic, 'Gutter guards');
  const ids = candidates(f).map((c) => c.id);
  assert.ok(ids.includes(`gap:Gutter guards`));
});

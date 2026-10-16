// The writes to our keyword and prompt tables, the "is tracking set up" read
// and the Intelligence reads of our tables, run for real against the DEV
// database (the Docker iadm-sqlserver on loopback): lib/seoOwn/keywordWrite.js,
// lib/seoOnboarding.js writeOnboardingKeywords, lib/seoOwn/tracking.js and
// lib/intelligence/ownSeo.js, then the four calculators on what they read.
//
// Seeded rows belong to random business and site ids, and are deleted at the
// end (checked). Runs only when the database is provably loopback.
//
// MUTATIONS (run by hand 2026-10-16, each RED then restored GREEN):
//   - kw:add without the cap check                      -> "the rung's keyword count" RED
//   - onboarding reactivates a removed keyword           -> "a keyword the person removed stays removed" RED
//   - tracking state counts a removed keyword as active  -> "tracking: removed keywords do not count" RED
//   - ownSeo rank read without the feed-reading rule     -> "the moved history alone does not move the reports" RED
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import {
  addOurKeywords, countActiveKeywords, stampVendorKeywordIds, readKeywordIdSpace, planRemoval,
  markKeywordsRemoved, readTrackedKeywordList, addOurPrompt, removeOurPromptByVendorRef,
} from '../lib/seoOwn/keywordWrite.js';
import { writeOnboardingKeywords } from '../lib/seoOnboarding.js';
import { readSeoTrackingState, seoTrackingFor } from '../lib/seoOwn/tracking.js';
import { readOwnSeoForIntel } from '../lib/intelligence/ownSeo.js';
import { calculateCompetitivePresence } from '../lib/intelligence/competitivePresence.js';
import { calculateSeoAuthority } from '../lib/intelligence/seoAuthority.js';
import { calculateCrawlDepth } from '../lib/intelligence/crawlDepth.js';
import { calculateSchemaCoverage } from '../lib/intelligence/schemaCoverage.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((s) => s.trim());
const LOOPBACK = ['localhost', '127.0.0.1', '::1'].includes((host || '').toLowerCase());
let pool = null;
let skipReason = null;
if (!LOOPBACK) skipReason = `SQL_SERVER "${host || ''}" is not loopback; this test runs on the dev database only`;
else if (!process.env.SQL_USER || !process.env.SQL_PASSWORD) skipReason = 'SQL_USER / SQL_PASSWORD are not set (the dev stack .env)';

const TENANT = randomUUID().toUpperCase();
const SITE = randomUUID().toUpperCase();
const SITE2 = randomUUID().toUpperCase();

before(async () => {
  if (skipReason) return;
  try {
    pool = await new sql.ConnectionPool({
      server: host, port: Number(port || 1433), database: process.env.SERVICES_SQL_DATABASE || 'iadm_services',
      user: process.env.SQL_USER, password: process.env.SQL_PASSWORD,
      options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 8000, requestTimeout: 60000,
    }).connect();
    const have = (await pool.request().query(`SELECT OBJECT_ID('arion.seo_keyword','U') k, OBJECT_ID('arion.seo_audit_page','U') p`)).recordset[0];
    if (!have.k || !have.p) skipReason = 'migrations 079 and 080 are not on the dev database';
  } catch (e) {
    skipReason = `the dev database did not answer: ${e.message}`;
  }
});

async function cleanup() {
  if (!pool) return;
  for (const sid of [SITE, SITE2]) {
    const r = () => pool.request().input('sid', sql.UniqueIdentifier, sid);
    for (const t of ['seo_position', 'seo_se_ranking_keyword', 'seo_audit_issue', 'seo_audit_page', 'seo_audit_run', 'seo_prompt', 'seo_keyword', 'seo_competitor']) {
      await r().query(`IF OBJECT_ID('arion.${t}','U') IS NOT NULL DELETE FROM arion.${t} WHERE site_id = @sid`);
    }
  }
  await pool.request().input('tid', sql.UniqueIdentifier, TENANT).query('DELETE FROM arion.signup_session WHERE tenant_id = @tid');
}

after(async () => {
  if (!pool) return;
  try {
    await cleanup();
    const left = (await pool.request().input('tid', sql.UniqueIdentifier, TENANT).query(`
      SELECT (SELECT COUNT(*) FROM arion.seo_keyword WHERE tenant_id = @tid) + (SELECT COUNT(*) FROM arion.seo_prompt WHERE tenant_id = @tid)
           + (SELECT COUNT(*) FROM arion.seo_position WHERE tenant_id = @tid) + (SELECT COUNT(*) FROM arion.seo_audit_run WHERE tenant_id = @tid)
           + (SELECT COUNT(*) FROM arion.signup_session WHERE tenant_id = @tid) AS n`)).recordset[0].n;
    assert.equal(left, 0, 'every synthetic row is deleted');
  } finally { await pool.close(); }
});

const ids = { tenantId: TENANT, siteId: SITE };

test('keywords: added within the rung\'s keyword count, cleaned, a removed one comes back by hand only', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await cleanup();
  const a = await addOurKeywords(pool, { ...ids, keywords: ['drain cleaning', ' Drain  cleaning ', 'water heater repair'], cap: 3 });
  assert.deepEqual(a.added, ['drain cleaning', 'water heater repair'], 'cleaned and deduplicated');
  const b = await addOurKeywords(pool, { ...ids, keywords: ['drain cleaning', 'sewer line', 'gas leak'], cap: 3 });
  assert.deepEqual(b.exists, ['drain cleaning']);
  assert.deepEqual(b.added, ['sewer line']);
  assert.deepEqual(b.full, ['gas leak'], 'the rung\'s keyword count');
  assert.equal(await countActiveKeywords(pool, ids), 3);

  // stamp SE Ranking's ids by text, never an id another keyword carries
  assert.equal(await stampVendorKeywordIds(pool, { ...ids, vendorKeywords: [{ id: '501', name: 'Drain Cleaning' }, { id: '502', name: 'not ours' }] }), 1);
  assert.equal(await stampVendorKeywordIds(pool, { ...ids, vendorKeywords: [{ id: '501', name: 'sewer line' }] }), 0);

  // remove by the ids the list gives (SE Ranking's where there is one)
  const list = await readTrackedKeywordList(pool, ids);
  assert.equal(list.length, 3);
  const drain = list.find((k) => k.name === 'drain cleaning');
  assert.equal(drain.id, '501');
  const sewer = list.find((k) => k.name === 'sewer line');
  assert.equal(sewer.id, sewer.keywordId, 'our own id where SE Ranking has none');
  const plan = planRemoval([drain.id, sewer.id], await readKeywordIdSpace(pool, ids));
  assert.deepEqual(plan.vendorIds, ['501']);
  assert.deepEqual(plan.textsToMatch, ['sewer line']);
  assert.equal(await markKeywordsRemoved(pool, { ...ids, ourIds: plan.ourIds }), 2);
  assert.equal(await countActiveKeywords(pool, ids), 1);
  assert.equal((await readTrackedKeywordList(pool, ids)).length, 1);

  // onboarding never brings back a keyword the person removed; by hand does
  const onb = await addOurKeywords(pool, { ...ids, keywords: ['drain cleaning'], source: 'onboarding', cap: 25, reactivate: false });
  assert.deepEqual(onb.keptRemoved, ['drain cleaning'], 'a keyword the person removed stays removed');
  const byHand = await addOurKeywords(pool, { ...ids, keywords: ['drain cleaning'], cap: 25 });
  assert.deepEqual(byHand.reactivated, ['drain cleaning']);
  const row = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).query(`SELECT COUNT(*) n FROM arion.seo_keyword WHERE site_id = @sid AND keyword = N'drain cleaning'`)).recordset[0];
  assert.equal(row.n, 1, 'one row, never a second');
});

test('onboarding writes the tier\'s starter keywords from the signup questionnaire, on its own', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await pool.request().input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE2)
    .input('q', sql.NVarChar(sql.MAX), JSON.stringify({ businessName: 'Example Plumbing', industry: 'Plumbing', services: ['Drain cleaning', 'Water heaters'], location: 'Fargo, ND' }))
    .query(`INSERT INTO arion.signup_session (stripe_session_id, tenant_id, site_id, email, questionnaire_json)
            VALUES (N'test-session-' + CAST(NEWID() AS NVARCHAR(36)), @tid, @sid, N'owner@example.test', @q)`);
  const r = await writeOnboardingKeywords(pool, { tenantId: TENANT, siteId: SITE2, site: { site_id: SITE2, domain: 'example.test' }, tier: 'starter' });
  assert.equal(r.ok, true);
  assert.equal(r.added.length, 5, 'Starter\'s five starter keywords');
  assert.ok(r.added.includes('drain cleaning fargo'));
  const src = (await pool.request().input('sid', sql.UniqueIdentifier, SITE2).query(`SELECT DISTINCT source, status FROM arion.seo_keyword WHERE site_id = @sid`)).recordset;
  assert.deepEqual(src, [{ source: 'onboarding', status: 'active' }]);
  const again = await writeOnboardingKeywords(pool, { tenantId: TENANT, siteId: SITE2, site: { site_id: SITE2 }, tier: 'starter' });
  assert.equal(again.added.length, 0, 'a re-run adds nothing twice');
  // the person removes one; onboarding run again keeps it removed
  await pool.request().input('sid', sql.UniqueIdentifier, SITE2).query(`UPDATE arion.seo_keyword SET status = N'removed' WHERE site_id = @sid AND keyword = N'drain cleaning fargo'`);
  const rerun = await writeOnboardingKeywords(pool, { tenantId: TENANT, siteId: SITE2, site: { site_id: SITE2 }, tier: 'starter' });
  assert.deepEqual(rerun.keptRemoved, ['drain cleaning fargo'], 'onboarding keeps a removed keyword removed');
  assert.equal(await countActiveKeywords(pool, { tenantId: TENANT, siteId: SITE2 }), 4);
  const none = await writeOnboardingKeywords(pool, { tenantId: TENANT, siteId: SITE2, site: {}, tier: 'pro' });
  assert.equal(none.skipped, 'no_seo_tier');
});

test('prompts: within the plan\'s count; the SE Ranking id stamped; removed by it', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const a = await addOurPrompt(pool, { ...ids, text: 'best plumber near me', cap: 2, seRankingPromptId: null });
  assert.equal(a.outcome, 'added');
  const b = await addOurPrompt(pool, { ...ids, text: 'best plumber near me', cap: 2, seRankingPromptId: '9001' });
  assert.equal(b.outcome, 'exists');
  assert.equal(b.promptId, a.promptId);
  await addOurPrompt(pool, { ...ids, text: 'emergency plumber', cap: 2 });
  assert.equal((await addOurPrompt(pool, { ...ids, text: 'third one', cap: 2 })).outcome, 'full');
  assert.equal(await removeOurPromptByVendorRef(pool, { ...ids, ref: '9001' }), 1);
  assert.equal((await addOurPrompt(pool, { ...ids, text: 'third one', cap: 2 })).outcome, 'added');
});

test('tracking: our tables first (keywords AND readings), the SE Ranking id the fallback; removed keywords do not count', async (t) => {
  if (skipReason) return t.skip(skipReason);
  let s = await readSeoTrackingState(pool, ids);
  assert.equal(s.readings, false);
  assert.equal(s.onOurTables, false, 'keywords alone are not readings');
  assert.deepEqual((await seoTrackingFor(pool, { site_id: SITE, tenant_id: TENANT, se_ranking_project_id: '2465230' })).source, 'se_ranking');
  assert.equal((await seoTrackingFor(pool, { site_id: SITE, tenant_id: TENANT, se_ranking_project_id: null })).tracking, false);
  const kid = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).query(`SELECT TOP 1 seo_keyword_id FROM arion.seo_keyword WHERE site_id = @sid AND status = N'active'`)).recordset[0].seo_keyword_id;
  await pool.request().input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE).input('kid', sql.BigInt, kid).query(`
    INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, checked_for, checked_at, position, source, source_row_id)
    VALUES (@tid, @sid, @kid, N'google_desktop', '2026-10-01', '2026-10-01T00:00:00+00:00', 6, N'se_ranking_history', -ABS(CHECKSUM(NEWID())))`);
  s = await readSeoTrackingState(pool, ids);
  assert.equal(s.onOurTables, true);
  assert.equal((await seoTrackingFor(pool, { site_id: SITE, tenant_id: TENANT, se_ranking_project_id: null })).source, 'ours');
  await pool.request().input('sid', sql.UniqueIdentifier, SITE).query(`UPDATE arion.seo_keyword SET status = N'removed' WHERE site_id = @sid`);
  s = await readSeoTrackingState(pool, ids);
  assert.equal(s.keywords, 0, 'tracking: removed keywords do not count');
  assert.equal(s.onOurTables, false);
  await pool.request().input('sid', sql.UniqueIdentifier, SITE).query(`UPDATE arion.seo_keyword SET status = N'active' WHERE site_id = @sid`);
});

test('Intelligence: the moved history alone does not move the reports; our checks and our crawl do', async (t) => {
  if (skipReason) return t.skip(skipReason);
  let own = await readOwnSeoForIntel(pool, ids);
  assert.equal(own.rank, null, 'the moved history alone does not move the reports');
  assert.equal(own.audit, null);
  const ctxOf = (o) => ({ tenantId: TENANT, seRankingProjectId: null, seRankingAuditId: null, ownSeo: { ...o, links: { referringDomains: 12 } }, siteAgeMultiplier: 1 });
  // without ours, no project: the fallback's own words
  assert.equal((await calculateCompetitivePresence(ctxOf(own))).narrative, 'Rank tracking not set up');

  // our own checks: the site and one competitor on today's readings
  const kws = (await pool.request().input('sid', sql.UniqueIdentifier, SITE).query(`SELECT seo_keyword_id, keyword FROM arion.seo_keyword WHERE site_id = @sid AND status = N'active' ORDER BY seo_keyword_id`)).recordset;
  await pool.request().input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE).query(`
    INSERT INTO arion.seo_competitor (tenant_id, site_id, domain, status, source) VALUES (@tid, @sid, N'rival.test', N'active', N'by_hand')`);
  const today = new Date().toISOString().slice(0, 10);
  for (const [i, k] of kws.entries()) {
    for (const [comp, pos] of [[null, i === 0 ? 3 : null], ['rival.test', 2]]) {
      await pool.request().input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE).input('kid', sql.BigInt, k.seo_keyword_id)
        .input('comp', sql.NVarChar(300), comp).input('pos', sql.Int, pos).input('d', sql.Date, today).query(`
        INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, competitor_domain, checked_for, checked_at, position, depth, source)
        VALUES (@tid, @sid, @kid, N'google_desktop', @comp, @d, SYSDATETIMEOFFSET(), @pos, 30, N'feed')`);
    }
  }
  // our crawl: four pages, one unreachable by links, one 404, structured data on two
  const run = (await pool.request().input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE).query(`
    INSERT INTO arion.seo_audit_run (tenant_id, site_id, status, started_by, finished_at, score)
    OUTPUT inserted.audit_run_id VALUES (@tid, @sid, N'finished', N'schedule', SYSDATETIMEOFFSET(), 80)`)).recordset[0].audit_run_id;
  const pages = [
    ['https://example.test/', 0, 200, 1, 3, 'LocalBusiness, WebSite'],
    ['https://example.test/services', 1, 200, 1, 2, 'BreadcrumbList'],
    ['https://example.test/old', null, 200, 1, 0, null],
    ['https://example.test/missing', 1, 404, 0, 1, null],
  ];
  for (const [url, depth, status, indexable, inlinks, schema] of pages) {
    await pool.request().input('run', sql.BigInt, run).input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE)
      .input('url', sql.NVarChar(2000), url).input('depth', sql.SmallInt, depth).input('st', sql.SmallInt, status)
      .input('ix', sql.Bit, indexable).input('inl', sql.Int, inlinks).input('sch', sql.NVarChar(1000), schema).query(`
      INSERT INTO arion.seo_audit_page (audit_run_id, tenant_id, site_id, kind, url, url_key, fetch_state, depth, http_status, indexable, inlinks, schema_types)
      VALUES (@run, @tid, @sid, N'page', @url, @url, N'fetched', @depth, @st, @ix, @inl, @sch)`);
  }
  await pool.request().input('run', sql.BigInt, run).input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE).query(`
    INSERT INTO arion.seo_audit_issue (audit_run_id, tenant_id, site_id, url, issue_key, category, severity)
    VALUES (@run, @tid, @sid, N'https://example.test/services', N'business_schema_missing', N'Content', N'notice')`);

  own = await readOwnSeoForIntel(pool, ids);
  assert.ok(own.rank, 'our own checks move the rank reports');
  assert.equal(own.rank.keywords.length, kws.length);
  assert.ok(own.audit, 'our crawl moves the audit reports');
  assert.equal(own.audit.pagesCrawled, 4);
  assert.equal(own.audit.pagesIndexable, 3);
  assert.equal(own.audit.indexableReached, 2);
  assert.equal(own.audit.errors4xx, 1);
  assert.equal(own.audit.orphans, 1);
  assert.equal(own.audit.withSchema, 2);
  assert.deepEqual(own.audit.schemaTypes.map((x) => x.type), ['BreadcrumbList', 'LocalBusiness', 'WebSite']);
  assert.equal(own.audit.schemaIssues[0].code, 'business_schema_missing');

  const ctx = ctxOf(own);
  const gap = await calculateCompetitivePresence(ctx);
  assert.equal(gap.state, 'ok');
  assert.equal(gap.components[0].value, kws.length);
  assert.equal(gap.components[1].value, kws.length - 1, 'every keyword but the first: the rival on page one, the site nowhere');
  const auth = await calculateSeoAuthority(ctx);
  assert.equal(auth.state, 'ok');
  assert.equal(auth.components[2].value, 12, 'referring domains from the latest link check');
  const crawl = await calculateCrawlDepth(ctx);
  assert.equal(crawl.components[0].value, 67, '2 of 3 indexable pages reached by links');
  const schema = await calculateSchemaCoverage(ctx);
  assert.equal(schema.components[0].value, 67);
  assert.equal(schema.components[2].value, 1);
  for (const r of [gap, auth, crawl, schema]) {
    for (const words of [r.narrative, ...(r.observations || []), ...(r.actions || []), ...(r.components || []).map((c) => c.note)]) {
      assert.doesNotMatch(String(words || ''), /SE Ranking|seranking|tenant/i, words);
    }
  }
});

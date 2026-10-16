// lib/auditSeoRead.js's SQL run for real against the DEV database (the Docker
// iadm-sqlserver on loopback; migrations 079 and 080 applied): the Site Audit
// reads (runs, pages, one page with its issues, one run) over seeded rows, the
// recheck queue (queued, then "already running", then "too soon" within the
// hour), and the page's answer shaped from those real rows.
//
// Seeded rows belong to a random site id no business has and are deleted at
// the end. Runs only when the database is provably loopback (a presence
// check, never "not production"); anywhere else it is skipped and says why.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import { createAuditSeoRepo, shapeAudit, shapePage } from '../lib/auditSeoRead.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((s) => s.trim());
const LOOPBACK = ['localhost', '127.0.0.1', '::1'].includes((host || '').toLowerCase());
let pool = null;
let skipReason = null;
if (!LOOPBACK) skipReason = `SQL_SERVER "${host || ''}" is not loopback; this test runs on the dev database only`;
else if (!process.env.SQL_USER || !process.env.SQL_PASSWORD) skipReason = 'SQL_USER / SQL_PASSWORD are not set (the dev stack .env)';

const SITE = randomUUID().toUpperCase();
const TENANT = randomUUID().toUpperCase();

before(async () => {
  if (skipReason) return;
  try {
    pool = await new sql.ConnectionPool({
      server: host, port: Number(port || 1433), database: process.env.SERVICES_SQL_DATABASE || 'iadm_services',
      user: process.env.SQL_USER, password: process.env.SQL_PASSWORD,
      options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 8000, requestTimeout: 60000,
    }).connect();
    const have = await pool.request().query("SELECT OBJECT_ID('arion.seo_audit_page','U') AS p, COL_LENGTH('arion.seo_audit_run','phase') AS ph");
    if (!have.recordset[0].p || !have.recordset[0].ph) skipReason = 'migration 080 is not applied on the dev database';
  } catch (e) {
    skipReason = `the dev database did not answer: ${e.message}`;
  }
});

async function cleanup() {
  if (!pool) return;
  for (const t of ['seo_audit_issue', 'seo_audit_page', 'seo_audit_run']) {
    await pool.request().input('sid', sql.UniqueIdentifier, SITE).query(`DELETE FROM arion.${t} WHERE site_id = @sid`);
  }
}
after(async () => { if (!pool) return; try { await cleanup(); } finally { await pool.close(); } });

const SUMMARY = JSON.stringify({
  formula: 'ours-v1', scoreLabel: 'Our score', score: 77, pagesFound: 2, pagesCrawled: 2, pagesWithIssues: 1, pagesHealthy: 1,
  issues: { errors: 1, warnings: 0, notices: 0, passed: 84, total: 1 },
  issueTypes: [{ key: 'http4xx', name: 'Page not found or refused (4xx)', fix: 'Bring it back.', severity: 'error', scope: 'page', categoryUid: 'crawling', categoryName: 'Crawling & Indexing', count: 1, pages: 1 }],
  categories: [{ uid: 'crawling', name: 'Crawling & Indexing', errorsCount: 1, warningsCount: 0, noticesCount: 0 }],
});

test('the Site Audit reads and the recheck queue, for real on the dev database', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const ins = await pool.request()
    .input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE).input('summary', sql.NVarChar(sql.MAX), SUMMARY)
    .query(`INSERT INTO arion.seo_audit_run (tenant_id, site_id, status, started_by, phase, score, score_formula, pages_found, pages_crawled, errors_found, warnings_found, notices_found, summary_json, queued_at, started_at, finished_at)
            OUTPUT INSERTED.audit_run_id
            VALUES (@tid, @sid, N'finished', N'schedule', N'finish', 77, N'ours-v1', 2, 2, 1, 0, 0, @summary, DATEADD(day, -2, SYSDATETIMEOFFSET()), DATEADD(day, -2, SYSDATETIMEOFFSET()), DATEADD(day, -2, SYSDATETIMEOFFSET()))`);
  const runId = ins.recordset[0].audit_run_id;
  const pg = await pool.request()
    .input('rid', sql.BigInt, runId).input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE)
    .query(`INSERT INTO arion.seo_audit_page (audit_run_id, tenant_id, site_id, kind, url, url_key, fetch_state, found_via, depth, http_status, title, headings_json, errors_found, warnings_found, notices_found, outlinks_json)
            OUTPUT INSERTED.audit_page_id
            VALUES (@rid, @tid, @sid, N'page', N'https://dev.test/', N'https://dev.test/', N'fetched', N'start', 0, 200, N'Home', N'{"h1":["Welcome"]}', 0, 0, 0, N'[{"u":"https://dev.test/gone/","t":"Gone","nf":0,"ext":0}]'),
                   (@rid, @tid, @sid, N'page', N'https://dev.test/gone/', N'https://dev.test/gone/', N'fetched', N'link', 1, 404, NULL, NULL, 1, 0, 0, NULL),
                   (@rid, @tid, @sid, N'external', N'https://other.test/', N'https://other.test/', N'fetched', N'link', NULL, 200, NULL, NULL, NULL, NULL, NULL, NULL)`);
  assert.equal(pg.recordset.length, 3);
  const goneId = (await pool.request().input('rid', sql.BigInt, runId)
    .query(`SELECT audit_page_id FROM arion.seo_audit_page WHERE audit_run_id = @rid AND url_key = N'https://dev.test/gone/'`)).recordset[0].audit_page_id;
  await pool.request()
    .input('rid', sql.BigInt, runId).input('tid', sql.UniqueIdentifier, TENANT).input('sid', sql.UniqueIdentifier, SITE)
    .query(`INSERT INTO arion.seo_audit_issue (audit_run_id, tenant_id, site_id, url, issue_key, category, severity, http_status, detail_plain, first_seen_run_id)
            VALUES (@rid, @tid, @sid, N'https://dev.test/gone/', N'http4xx', N'crawling', N'error', 404, N'The page answered 404.', @rid)`);

  const repo = createAuditSeoRepo(async () => pool);
  const runs = await repo.runs(TENANT, SITE);
  assert.equal(runs.length, 1);
  assert.equal(String(runs[0].audit_run_id), String(runId));
  const pages = await repo.pages(TENANT, SITE, runId);
  assert.deepEqual(pages.map((p) => p.url), ['https://dev.test/gone/', 'https://dev.test/'], 'pages only (not links out), heaviest first');
  assert.equal(await repo.pages(randomUUID(), SITE, runId).then((r) => r.length), 0, 'another business sees nothing');

  const shaped = shapeAudit({ runs, pages, site: { seo_addon_tier: 'authority' } });
  assert.equal(shaped.status, 'complete');
  assert.equal(shaped.healthScore, 77);
  assert.equal(shaped.healthScoreSource, 'ours');
  assert.equal(shaped.pages[1].h1, 'Welcome');
  assert.equal(shaped.topIssues[0].categoryName, 'Crawling & Indexing');

  const one = await repo.page(TENANT, SITE, String(goneId));
  assert.equal(one.issues.length, 1);
  const drawer = shapePage(one);
  assert.equal(drawer.page.status, 404);
  assert.equal(drawer.issues[0].name, 'Page not found or refused (4xx)');
  assert.equal(drawer.issues[0].isNew, true);
  assert.equal(await repo.page(randomUUID(), SITE, String(goneId)), null, 'a page id alone opens nothing');

  const full = await repo.run(TENANT, SITE, String(runId));
  assert.equal(full.issues[0].issue_key, 'http4xx');

  const first = await repo.queueRecheck(TENANT, SITE, null);
  assert.equal(first.outcome, 'queued');
  const again = await repo.queueRecheck(TENANT, SITE, null);
  assert.deepEqual([again.outcome, again.auditRunId], ['running', first.auditRunId]);
  await pool.request().input('id', sql.BigInt, first.auditRunId).query(`UPDATE arion.seo_audit_run SET status = N'finished', finished_at = SYSDATETIMEOFFSET() WHERE audit_run_id = @id`);
  const soon = await repo.queueRecheck(TENANT, SITE, null);
  assert.equal(soon.outcome, 'too_soon');
  assert.ok(new Date(soon.retryAt) > new Date(), 'the time it can be asked again');
});

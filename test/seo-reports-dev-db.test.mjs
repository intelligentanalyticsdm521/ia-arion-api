// SEO reports and the switch-off (migration 085) with every statement run for
// real on the DEV database (the Docker iadm-sqlserver on loopback): a random
// site's synthetic keywords, readings of ours, a finished crawl and AI answers
// are read into a report by the real readers; the report store claims a
// scheduled report once per period, keeps the model and the email's answer
// and moves the schedule on; the switch-off dry run writes nothing, --record
// keeps a dry-run row, a refused --apply records the refusal without flagging
// the site, and an --apply whose checks passed flags the site in the same
// transaction as its record.
//
// MUTATION (skeptic, 2026-10-16): lib/seoReport/store.js claim's failed-row
// UPDATE skipped -> "a failed report is claimed again" RED, restored, GREEN.
//
// Every seeded row is deleted at the end (checked). Runs only when the
// database is provably loopback; anywhere else it is skipped and says why.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';

import { readReportInputs } from '../lib/seoReport/read.js';
import { buildSeoReport, periodFor } from '../lib/seoReport/build.js';
import { createReportStore, dueSchedules, scheduleShape } from '../lib/seoReport/store.js';
import { switchOffSite, recordSwitchOff, readSite } from '../lib/seoOwn/switchOff.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((s) => s.trim());
const LOOPBACK = ['localhost', '127.0.0.1', '::1'].includes((host || '').toLowerCase());
let pool = null;
let skipReason = null;
if (!LOOPBACK) skipReason = `SQL_SERVER "${host || ''}" is not loopback; this test runs on the dev database only`;
else if (!process.env.SQL_USER || !process.env.SQL_PASSWORD) skipReason = 'SQL_USER / SQL_PASSWORD are not set (the dev stack .env)';

const SITE = randomUUID().toUpperCase();
const TENANT = randomUUID().toUpperCase();
const NOW = new Date();
const DAY = 86400000;
const ymd = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => ymd(new Date(NOW.getTime() - n * DAY));

before(async () => {
  if (skipReason) return;
  try {
    pool = await new sql.ConnectionPool({
      server: host, port: Number(port || 1433), database: process.env.SERVICES_SQL_DATABASE || 'iadm_services',
      user: process.env.SQL_USER, password: process.env.SQL_PASSWORD,
      options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 8000, requestTimeout: 60000,
    }).connect();
    const have = await pool.request().query("SELECT OBJECT_ID('arion.seo_report','U') AS r, OBJECT_ID('arion.seo_switch_off','U') AS s, COL_LENGTH('arion.site','seo_se_ranking_off_at') AS c");
    if (!have.recordset[0].r || !have.recordset[0].s || !have.recordset[0].c) skipReason = 'migration 085 is not on the dev database';
  } catch (e) {
    skipReason = `the dev database did not answer: ${e.message}`;
  }
});

const r = () => pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT);
after(async () => {
  if (!pool) return;
  try {
    const tables = ['seo_report', 'seo_report_schedule', 'seo_switch_off', 'seo_ai_answer', 'seo_prompt', 'seo_position', 'seo_keyword', 'seo_audit_run', 'site'];
    for (const t of tables) await r().query(`DELETE FROM arion.${t} WHERE site_id = @sid`);
    const left = await r().query(`SELECT ${tables.map((t) => `(SELECT COUNT(*) FROM arion.${t} WHERE site_id = @sid)`).join(' + ')} AS n`);
    assert.equal(left.recordset[0].n, 0, 'every seeded row is gone');
  } finally { await pool.close(); }
});

async function seed() {
  await r().query(`INSERT INTO arion.site (site_id, tenant_id, domain, seo_addon_tier, se_ranking_project_id) VALUES (@sid, @tid, N'report-dev-test.invalid', N'growth', N'424242')`);
  const kid = async (text) => (await r().input('kw', sql.NVarChar(400), text).query(`
    INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, source, created_at) OUTPUT inserted.seo_keyword_id
    VALUES (@tid, @sid, @kw, N'by_hand', DATEADD(day, -10, SYSDATETIMEOFFSET()))`)).recordset[0].seo_keyword_id;
  const a = await kid('synthetic report keyword a');
  const b = await kid('synthetic report keyword b');
  const reading = (k, d, pos) => r().input('k', sql.BigInt, k).input('d', sql.Date, d).input('at', sql.DateTimeOffset, new Date(`${d}T06:00:00Z`)).input('p', sql.Int, pos)
    .query(`INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, checked_for, checked_at, position, depth, source)
            VALUES (@tid, @sid, @k, N'google_desktop', @d, @at, @p, 30, N'feed')`);
  // The period (the 30 days to yesterday) and the one before it; our first check 40 days ago.
  await reading(a, daysAgo(40), 14);
  await reading(b, daysAgo(40), 20);
  await reading(a, daysAgo(20), 9);
  await reading(a, daysAgo(2), 4);
  await reading(b, daysAgo(2), 25);
  await r().input('f', sql.DateTimeOffset, new Date(NOW.getTime() - 3 * DAY)).input('s', sql.NVarChar(sql.MAX), JSON.stringify({ issueTypes: [{ key: 'title_missing', name: 'Pages with no title', severity: 'error', pages: 2 }] }))
    .query(`INSERT INTO arion.seo_audit_run (tenant_id, site_id, status, started_by, pages_crawled, errors_found, warnings_found, notices_found, score, summary_json, finished_at)
            VALUES (@tid, @sid, N'finished', N'schedule', 12, 2, 1, 0, 77, @s, @f)`);
  const pid = (await r().query(`INSERT INTO arion.seo_prompt (tenant_id, site_id, prompt_text, source) OUTPUT inserted.seo_prompt_id VALUES (@tid, @sid, N'synthetic best plumber prompt', N'by_hand')`)).recordset[0].seo_prompt_id;
  await r().input('p', sql.BigInt, pid).input('d', sql.Date, daysAgo(4)).input('at', sql.DateTimeOffset, new Date(NOW.getTime() - 4 * DAY))
    .query(`INSERT INTO arion.seo_ai_answer (tenant_id, site_id, seo_prompt_id, engine, checked_for, checked_at, brand_mentioned, brand_linked, visibility_score, source)
            VALUES (@tid, @sid, @p, N'google_ai_overview', @d, @at, 1, 0, 60.00, N'feed')`);
}

test('a report is made from our rows on the dev database; the store claims a scheduled report once per period and moves the schedule on', async (t) => {
  if (skipReason) return t.skip(skipReason);
  await seed();
  const site = { site_id: SITE, tenant_id: TENANT, domain: 'report-dev-test.invalid', seo_addon_tier: 'growth' };
  const period = periodFor('last30', NOW);
  const inputs = await readReportInputs(pool, { site, period, deps: { log: { warn() {} } } });
  const m = buildSeoReport({ site, businessName: 'Synthetic Client', agency: { name: 'Synthetic Agency' }, period, ...inputs, now: NOW });
  assert.equal(m.rankings.available, true);
  assert.equal(m.rankings.tracked, 2);
  assert.equal(m.audit.score, 77);
  assert.equal(m.audit.topIssues[0].name, 'Pages with no title');
  assert.equal(m.ai.available, true);
  assert.equal(m.ai.engines[0].label, 'Google AI Overviews');
  assert.equal(m.ai.engines[0].visibility, 60);
  assert.equal(inputs.keywordsAdded, 2, 'two keywords added by hand ten days ago, inside the period');

  const store = createReportStore(pool);
  const saved = scheduleShape(await store.saveSchedule(TENANT, SITE, { cadence: 'monthly', enabled: true, recipients: ['owner@report-dev-test.invalid'], nextDueOn: daysAgo(1), byLabel: 'Synthetic Person' }));
  assert.equal(saved.cadence, 'monthly');
  assert.deepEqual(saved.recipients, ['owner@report-dev-test.invalid']);
  // Saving the same cadence again keeps the due day; switching cadence resets it.
  const again = scheduleShape(await store.saveSchedule(TENANT, SITE, { cadence: 'monthly', enabled: true, recipients: [], nextDueOn: daysAgo(-30), byLabel: 'Synthetic Person' }));
  assert.equal(again.nextDueOn, daysAgo(1));
  const due = (await dueSchedules(pool, ymd(NOW))).filter((x) => String(x.site_id).toUpperCase() === SITE);
  assert.equal(due.length, 1, 'the schedule is due today');

  const scheduleId = due[0].schedule_id;
  const monthly = periodFor('monthly', NOW);
  const first = await store.claim(TENANT, SITE, { scheduleId, kind: 'scheduled', period: monthly, byLabel: 'Scheduled' });
  assert.ok(first);
  assert.equal(await store.claim(TENANT, SITE, { scheduleId, kind: 'scheduled', period: monthly, byLabel: 'Scheduled' }), null, 'claimed once per schedule and period');
  // Skeptic (2026-10-16): a report whose making failed is claimed again by the
  // next run (the same history row), and by one run only; a built one never.
  await store.failed(TENANT, SITE, first, 'The report could not be made this time.');
  assert.equal(await store.claim(TENANT, SITE, { scheduleId, kind: 'scheduled', period: monthly, byLabel: 'Scheduled' }), first, 'a failed report is claimed again');
  assert.equal(await store.claim(TENANT, SITE, { scheduleId, kind: 'scheduled', period: monthly, byLabel: 'Scheduled' }), null, 'and by one run only');
  await store.built(TENANT, SITE, first, m);
  await store.emailed(TENANT, SITE, first, { status: 'sent', to: ['owner@report-dev-test.invalid'] });
  await store.advance(TENANT, SITE, scheduleId, { nextDueOn: daysAgo(-20), reportId: first });
  const kept = await store.get(TENANT, SITE, first);
  assert.equal(kept.state, 'built');
  assert.equal(JSON.parse(kept.model_json).title, 'SEO report for Synthetic Client');
  const list = await store.list(TENANT, SITE);
  assert.equal(list[0].email_status, 'sent');
  assert.ok(list[0].email_sent_at);
  assert.equal((await dueSchedules(pool, ymd(NOW))).filter((x) => String(x.site_id).toUpperCase() === SITE).length, 0, 'moved on, not due any more');
  assert.equal(await store.get(randomUUID(), SITE, first), null, "another business can't read it");
});

test('the switch-off: a dry run writes nothing, --record keeps a dry-run row, a refused --apply never flags the site, a passed --apply flags it with its record', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const count = async () => (await r().query('SELECT n = COUNT(*) FROM arion.seo_switch_off WHERE site_id = @sid')).recordset[0].n;
  const flag = async () => (await r().query('SELECT seo_se_ranking_off_at FROM arion.site WHERE site_id = @sid')).recordset[0].seo_se_ranking_off_at;

  const dry = await switchOffSite(pool, { siteId: SITE, requestedBy: 'dry run', now: NOW });
  assert.equal(dry.written, false);
  assert.equal(await count(), 0, 'a dry run writes nothing');
  assert.equal(await flag(), null);
  assert.equal(dry.checks.find((c) => c.key === 'keywords').passed, true);
  assert.equal(dry.checks.find((c) => c.key === 'readings').passed, true, 'our first check was 40 days ago');
  assert.equal(dry.checks.find((c) => c.key === 'audit').passed, true);
  assert.equal(dry.checks.find((c) => c.key === 'ai').passed, true);

  const kept = await switchOffSite(pool, { siteId: SITE, requestedBy: 'dry run kept', record: true, now: NOW });
  assert.equal(kept.written, true);
  const row = (await r().query('SELECT dry_run, switched_at, se_ranking_project_id FROM arion.seo_switch_off WHERE site_id = @sid')).recordset[0];
  assert.equal(row.dry_run, true);
  assert.equal(row.switched_at, null);
  assert.equal(row.se_ranking_project_id, '424242');

  // Without a link check of ours (migration 083 not here, or no check yet), --apply is refused and recorded.
  const linksHere = (await pool.request().query("SELECT OBJECT_ID('arion.seo_link_snapshot','U') AS o")).recordset[0].o;
  if (!linksHere) {
    const refused = await switchOffSite(pool, { siteId: SITE, requestedBy: 'Synthetic Lead', apply: true, now: NOW });
    assert.equal(refused.allPassed, false);
    assert.equal(refused.switched, false);
    assert.equal(await flag(), null, 'a refused --apply never flags the site');
    assert.equal(await count(), 2);
  }

  // Every check passed: the record and the flag in one transaction.
  const site = await readSite(pool, SITE);
  const passed = await recordSwitchOff(pool, { site, requestedBy: 'Synthetic Lead', apply: true, checks: [{ key: 'all', passed: true }] });
  assert.equal(passed.switched, true);
  assert.ok(await flag(), '--apply flags the site');
  const last = (await r().query('SELECT TOP 1 dry_run, all_passed, switched_at FROM arion.seo_switch_off WHERE site_id = @sid ORDER BY switch_off_id DESC')).recordset[0];
  assert.equal(last.dry_run, false);
  assert.equal(last.all_passed, true);
  assert.ok(last.switched_at);
  assert.equal((await readSite(pool, SITE)).seo_se_ranking_off_by, 'Synthetic Lead');
  const after = await switchOffSite(pool, { siteId: SITE, requestedBy: 'again', apply: true, now: NOW });
  assert.equal(after.alreadySwitched, true, 'a switched site is left alone');
  assert.equal(after.projectId, '424242');
  // The CHECK keeps a dry run from ever carrying switched_at.
  await assert.rejects(r().query(`INSERT INTO arion.seo_switch_off (tenant_id, site_id, requested_by, dry_run, all_passed, checks_json, switched_at)
                                  VALUES (@tid, @sid, N'x', 1, 1, N'[]', SYSDATETIMEOFFSET())`), /CK_seo_switch_off_switched/);
});

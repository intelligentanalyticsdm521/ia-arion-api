// D-SEO-GROWTH-NO-REPORT-DELIVERED (10 Dec 2026). A business paying for the
// SEO add-on (Midwest Ag Services, SEO Growth) never had an SEO report made or
// scheduled: a schedule existed only when someone set one on the Reports page,
// and production had 0 schedules and 0 reports for all 4 active SEO sites.
//
// Pinned here:
//   1. every report tick first makes the default monthly schedule for SEO
//      sites that have none, first due on the 1st of next month, and a failure
//      there does not stop the due schedules;
//   2. on the DEV database (inside a transaction, rolled back): an active SEO
//      site gets one monthly schedule to the business's own email; a schedule
//      someone turned off, a site without the add-on and a site not active are
//      left alone; a second run makes nothing.
//
// RED on origin/main 8aaf89d (ensureDefaultSchedules does not exist; the tick
// makes no schedule), GREEN with the fix.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import sql from 'mssql';
import { runSeoReportTick } from '../lib/seoReport/runner.js';
import * as store from '../lib/seoReport/store.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

// D-SEO-REPORT-CADENCE-NOT-BY-TIER (10 Dec 2026): the first due day is now one
// per cadence (each a Monday, never before 21 Dec 2026) and the cadence
// follows the rung; seo-report-cadence-by-tier.test.mjs pins those.
test('the report tick makes the default schedules first, each cadence due on its first Monday', async () => {
  const calls = [];
  const s = await runSeoReportTick({}, {
    now: () => new Date('2026-12-21T13:27:00Z'),
    featureDecision: async () => ({ action: 'run' }),
    ensureDefaultSchedules: async (_pool, firstDue) => { calls.push(['defaults', firstDue]); return 4; },
    alignDefaultSchedules: async () => 0,
    dueSchedules: async () => { calls.push(['due']); return []; },
    log: () => {},
  });
  assert.deepEqual(calls, [['defaults', { weekly: '2026-12-28', biweekly: '2026-12-28', monthly: '2027-01-04' }], ['due']], 'defaults are made before the due list is read');
  assert.equal(s.defaultsCreated, 4);
});

test('a failure making the defaults is noted and the due schedules still run', async () => {
  let dueRead = false;
  const s = await runSeoReportTick({}, {
    now: () => new Date('2026-12-21T13:27:00Z'),
    featureDecision: async () => ({ action: 'run' }),
    ensureDefaultSchedules: async () => { throw new Error('boom'); },
    alignDefaultSchedules: async () => 0,
    dueSchedules: async () => { dueRead = true; return []; },
    log: () => {},
  });
  assert.equal(dueRead, true);
  assert.equal(s.defaultsCreated, 0);
  assert.ok(s.notes.some((n) => /default report schedules could not be made/.test(n)));
});

// ── the SQL, for real, on the dev database ──
const [host, port] = String(process.env.SQL_SERVER || '').split(',').map((x) => x.trim());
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
    const who = (await pool.request().query("SELECT OBJECT_ID('arion.seo_report_schedule','U') AS t")).recordset[0];
    if (!who.t) skipReason = 'migration 085 is not on the dev database';
  } catch (e) { skipReason = `the dev database did not answer: ${e.message}`; }
});
after(async () => { if (pool) await pool.close(); });

test('dev database: one default monthly schedule per active SEO site without one; nothing else touched; re-run safe', async (t) => {
  if (skipReason) return t.skip(skipReason);
  assert.equal(typeof store.ensureDefaultSchedules, 'function', 'store.ensureDefaultSchedules exists');
  const tenant = randomUUID().toUpperCase();
  const ids = { seo: randomUUID().toUpperCase(), off: randomUUID().toUpperCase(), noAddon: randomUUID().toUpperCase(), notActive: randomUUID().toUpperCase() };
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    // Migration 190's CHECK (biweekly) inside the transaction: the dev database's
    // own SEO sites at Growth get a biweekly default in the same INSERT.
    const m189 = readFileSync(fileURLToPath(new URL('../db/migrations/190_seo_report_cadence_by_tier.sql', import.meta.url)), 'utf8');
    for (const b of m189.split(/^\s*GO\s*$/m).filter((x) => /CK_seo_report_schedule_cadence/.test(x))) await tx.request().batch(b);
    const site = (id, tier, status) => tx.request().input('sid', sql.UniqueIdentifier, id).input('tid', sql.UniqueIdentifier, tenant)
      .input('tier', sql.NVarChar(20), tier).input('st', sql.NVarChar(30), status)
      .query(`INSERT INTO arion.site (site_id, tenant_id, domain, seo_addon_tier, status) VALUES (@sid, @tid, CONCAT(LOWER(CONVERT(varchar(36), @sid)), N'.invalid'), @tier, @st)`);
    await site(ids.seo, 'essentials', 'active'); // Essentials: monthly (Growth is every 2 weeks since migration 190)
    await site(ids.off, 'growth', 'active');
    await site(ids.noAddon, null, 'active');
    await site(ids.notActive, 'essentials', 'provisioning');
    await tx.request().input('sid', sql.UniqueIdentifier, ids.off).input('tid', sql.UniqueIdentifier, tenant)
      .query(`INSERT INTO arion.seo_report_schedule (tenant_id, site_id, cadence, enabled, next_due_on, set_by_label) VALUES (@tid, @sid, N'weekly', 0, '2026-12-14', N'Owner turned it off')`);

    const made = await store.ensureDefaultSchedules(tx, '2027-01-01');
    assert.ok(made >= 1, 'at least our SEO site got one');
    const mine = (await tx.request().input('tid', sql.UniqueIdentifier, tenant).query(`
      SELECT UPPER(CONVERT(varchar(36), site_id)) AS site_id, cadence, enabled, recipients_json, CONVERT(char(10), next_due_on, 120) AS due, set_by_label
        FROM arion.seo_report_schedule WHERE tenant_id = @tid`)).recordset;
    const by = Object.fromEntries(mine.map((r) => [r.site_id, r]));
    assert.equal(mine.length, 2, 'only the SEO site without a schedule got one (plus the one that was there)');
    assert.equal(by[ids.seo].cadence, 'monthly');
    assert.equal(by[ids.seo].enabled, true);
    assert.equal(by[ids.seo].recipients_json, null, "to the business's own email");
    assert.equal(by[ids.seo].due, '2027-01-01');
    assert.equal(by[ids.seo].set_by_label, store.DEFAULT_SCHEDULE_LABEL);
    assert.equal(by[ids.off].enabled, false, 'a schedule someone turned off stays off');
    assert.equal(by[ids.off].cadence, 'weekly');
    assert.equal(by[ids.noAddon], undefined, 'no add-on, no schedule');
    assert.equal(by[ids.notActive], undefined, 'a site not active gets none');

    assert.equal(await store.ensureDefaultSchedules(tx, '2027-01-01'), 0, 'a second run makes nothing');
  } finally {
    await tx.rollback();
  }
  const left = (await pool.request().input('tid', sql.UniqueIdentifier, tenant).query(`
    SELECT (SELECT COUNT(*) FROM arion.site WHERE tenant_id = @tid) + (SELECT COUNT(*) FROM arion.seo_report_schedule WHERE tenant_id = @tid) AS n`)).recordset[0].n;
  assert.equal(left, 0, 'everything was rolled back');
});

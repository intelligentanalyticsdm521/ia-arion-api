// D-SEO-REPORT-CADENCE-NOT-BY-TIER (10 Dec 2026). Brandon: "for the SEO I need
// you to actually check the report time-frames. They aren't always monthly."
// What is sold (getida.ai/pricing): Essentials "Site audit every 30 days",
// Growth "every 14 days", Authority "every 7 days"; lib/seoOnboarding.js
// TIER_CONFIG audit_cadence_days says the same (30/30/14/7). A report
// summarises each audit cycle, so the DEFAULT schedule follows the rung:
// Essentials monthly, Growth every 2 weeks, Authority weekly.
// Brandon, same day: reports go out on MONDAYS, and nothing goes out before
// the 15 Dec 2026 launch (first send Monday 21 Dec 2026 or later).
//
// Pinned here:
//   C1 the rung -> cadence table; an unknown rung is monthly
//   C2 'biweekly': the last two full weeks, Monday to Sunday
//   C3 THE MONDAY RULE: every due day the code makes, for every cadence, over
//      a whole year of days, is a Monday; monthly is the first Monday of the
//      month; nothing is first due before 21 Dec 2026
//   C4 the report tick: defaults made and aligned with the first Monday per
//      cadence; before 21 Dec nothing due is read, made or sent
//   C5 the Reports page route takes 'biweekly' and says so in words
//   C6 the dev database (in a transaction, rolled back): migration 189's CHECK
//      takes 'biweekly'; a new default follows the rung; a rung change moves a
//      DEFAULT schedule and never one a person set; migration 189's move
//
// RED on origin/main b9ae290 (no biweekly, no tier table, monthly on the 1st
// whatever the weekday, no first send day), GREEN with the fix.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import dotenv from 'dotenv';
import sql from 'mssql';
import * as build from '../lib/seoReport/build.js';
import * as store from '../lib/seoReport/store.js';
import { runSeoReportTick } from '../lib/seoReport/runner.js';
import { createSeoReportsRouter, SCHEDULE_WORDS } from '../routes/arion/seoReports.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const { periodFor, nextDueAfter, firstDueOn } = build;
const DAY = 86400000;
const weekday = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const MONDAY = 1;

test('C1 the default cadence follows the SEO rung; an unknown rung is monthly', () => {
  assert.equal(typeof build.cadenceForTier, 'function', 'build.cadenceForTier exists');
  assert.equal(build.cadenceForTier('essentials'), 'monthly');
  assert.equal(build.cadenceForTier('starter'), 'monthly');
  assert.equal(build.cadenceForTier('growth'), 'biweekly');
  assert.equal(build.cadenceForTier(' Authority '), 'weekly');
  assert.equal(build.cadenceForTier('platinum'), 'monthly');
  assert.equal(build.cadenceForTier(null), 'monthly');
  assert.deepEqual([...build.REPORT_CADENCES].sort(), ['biweekly', 'monthly', 'weekly']);
  assert.ok(build.REPORT_CADENCES.every((c) => c.length <= 10), 'fits NVARCHAR(10)');
});

test('C2 a biweekly report covers the last two full weeks, Monday to Sunday', () => {
  const p = periodFor('biweekly', new Date('2026-12-21T13:27:00Z')); // a Monday
  assert.equal(p.start, '2026-12-07');
  assert.equal(p.end, '2026-12-20');
  assert.equal(p.priorStart, '2026-11-23');
  assert.equal(p.priorEnd, '2026-12-06');
  assert.equal(p.label, '7 to 20 December 2026');
  const late = periodFor('biweekly', new Date('2026-12-23T13:27:00Z')); // two days late: the same two weeks
  assert.equal(late.start, '2026-12-07');
  assert.equal(late.end, '2026-12-20');
  assert.equal(periodFor('weekly', new Date('2026-12-21T13:27:00Z')).start, '2026-12-14', 'weekly unchanged');
});

test('C3 THE MONDAY RULE: every due day is a Monday; monthly is the first Monday of the month; nothing first due before 21 Dec 2026', () => {
  // the next due day after a report, for every period end a schedule makes
  assert.equal(nextDueAfter('weekly', '2026-12-20'), '2026-12-28', 'weekly: every Monday');
  assert.equal(nextDueAfter('biweekly', '2026-12-20'), '2027-01-04', 'biweekly: every other Monday');
  assert.equal(nextDueAfter('monthly', '2026-11-30'), '2027-01-04', 'monthly: the first Monday of January 2027 (1 Jan is a Friday)');
  assert.equal(nextDueAfter('monthly', '2026-09-30'), '2026-11-02', '1 Nov 2026 is a Sunday: the Monday after');
  assert.equal(nextDueAfter('monthly', '2027-01-31'), '2027-03-01', '1 Mar 2027 is a Monday: that day');

  // the first due day of a new schedule
  assert.equal(firstDueOn('weekly', new Date('2026-10-16T00:00:00Z')), '2026-10-19');
  assert.equal(firstDueOn('biweekly', new Date('2026-10-16T00:00:00Z')), '2026-10-19');
  assert.equal(firstDueOn('monthly', new Date('2026-10-16T00:00:00Z')), '2026-11-02');

  // the first send day: nothing before Monday 21 Dec 2026
  assert.equal(build.REPORTS_START_ON, '2026-12-21');
  assert.equal(weekday(build.REPORTS_START_ON), MONDAY);
  const today = new Date('2026-12-10T13:27:00Z');
  assert.equal(firstDueOn('weekly', today, build.REPORTS_START_ON), '2026-12-21');
  assert.equal(firstDueOn('biweekly', today, build.REPORTS_START_ON), '2026-12-21');
  assert.equal(firstDueOn('monthly', today, build.REPORTS_START_ON), '2027-01-04', 'the first Monday of a month on or after 21 Dec');
  assert.equal(firstDueOn('weekly', new Date('2027-02-03T00:00:00Z'), build.REPORTS_START_ON), '2027-02-08', 'after the start day the floor changes nothing');

  // a whole year of days, every cadence: Mondays only, and the right gap
  for (let t = Date.parse('2026-12-01T00:00:00Z'); t < Date.parse('2027-12-31T00:00:00Z'); t += DAY) {
    const now = new Date(t);
    for (const c of build.REPORT_CADENCES) {
      const first = firstDueOn(c, now, build.REPORTS_START_ON);
      assert.equal(weekday(first), MONDAY, `${c} first due ${first} from ${now.toISOString().slice(0, 10)}`);
      assert.ok(first >= build.REPORTS_START_ON, `${c} first due ${first} is not before the start day`);
      const p = periodFor(c, now);
      const next = nextDueAfter(c, p.end);
      assert.equal(weekday(next), MONDAY, `${c} next due ${next} after ${p.end}`);
      if (c === 'monthly') assert.ok(Number(next.slice(8)) <= 7, `${next} is the first Monday of its month`);
      if (c === 'weekly') assert.equal((Date.parse(next) - Date.parse(p.end)) / DAY, 8);
      if (c === 'biweekly') assert.equal((Date.parse(next) - Date.parse(p.end)) / DAY, 15);
    }
  }
  // run on its due Monday, a biweekly schedule's next report is due two weeks later
  assert.equal(nextDueAfter('biweekly', periodFor('biweekly', new Date('2026-12-21T13:27:00Z')).end), '2027-01-04');
  assert.equal(nextDueAfter('weekly', periodFor('weekly', new Date('2026-12-21T13:27:00Z')).end), '2026-12-28');
  assert.equal(nextDueAfter('monthly', periodFor('monthly', new Date('2027-01-04T13:27:00Z')).end), '2027-02-01');
});

test('C4 the report tick: defaults made and aligned with each cadence\'s first Monday; before 21 Dec nothing due is read', async () => {
  const calls = [];
  const deps = (now) => ({
    now: () => new Date(now),
    featureDecision: async () => ({ action: 'run' }),
    ensureDefaultSchedules: async (_p, due) => { calls.push(['defaults', due]); return 1; },
    alignDefaultSchedules: async (_p, due) => { calls.push(['align', due]); return 2; },
    dueSchedules: async () => { calls.push(['due']); return []; },
    log: () => {},
  });
  const early = await runSeoReportTick({}, deps('2026-12-10T13:27:00Z'));
  const want = { weekly: '2026-12-21', biweekly: '2026-12-21', monthly: '2027-01-04' };
  assert.deepEqual(calls, [['defaults', want], ['align', want]], 'before the start day: defaults made and aligned, the due list not read');
  assert.equal(early.defaultsCreated, 1);
  assert.equal(early.defaultsAligned, 2);
  assert.equal(early.made, 0);
  assert.ok(early.notes.some((n) => /before 2026-12-21/.test(n)));

  calls.length = 0;
  await runSeoReportTick({}, deps('2026-12-21T13:27:00Z'));
  assert.deepEqual(calls, [
    ['defaults', { weekly: '2026-12-28', biweekly: '2026-12-28', monthly: '2027-01-04' }],
    ['align', { weekly: '2026-12-28', biweekly: '2026-12-28', monthly: '2027-01-04' }],
    ['due'],
  ], 'on the start day the due schedules run');

  calls.length = 0;
  const failed = await runSeoReportTick({}, { ...deps('2026-12-21T13:27:00Z'), alignDefaultSchedules: async () => { throw new Error('boom'); } });
  assert.deepEqual(calls.map((c) => c[0]), ['defaults', 'due'], 'an align failure does not stop the due schedules');
  assert.ok(failed.notes.some((n) => /could not follow their SEO rung/.test(n)));
});

// ── the Reports page route ──
const SITE_ID = '5a7e0000-0000-4000-8000-0000000000c2';
const TENANT = '7e000000-0000-4000-8000-0000000000c2';
async function server() {
  const st = { schedule: null };
  const fake = {
    async schedule() { return st.schedule; },
    async saveSchedule(_t, _s, a) { st.schedule = { schedule_id: 1, cadence: a.cadence, enabled: a.enabled, recipients_json: null, next_due_on: a.nextDueOn, set_by_label: a.byLabel, updated_at: new Date() }; return st.schedule; },
    async list() { return []; },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; req.platformUser = { displayName: 'Pat Doe', userId: '0b000000-0000-4000-8000-000000000002' }; next(); });
  app.use('/seo/reports', createSeoReportsRouter({
    getPool: async () => ({}), store: () => fake,
    loadSite: async () => ({ site_id: SITE_ID, tenant_id: TENANT, domain: 'client.example', seo_addon_tier: 'growth' }),
    agencyContext: (req, res, next) => next(), now: () => new Date('2026-12-10T12:00:00Z'), log: { error() {} },
  }));
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  return { call, close: () => new Promise((r) => srv.close(r)) };
}

test('C5 the Reports page takes "every 2 weeks", first due on a Monday not before 21 Dec, and says so', async () => {
  const s = await server();
  try {
    const bi = await s.call('PUT', '/seo/reports/schedule', { siteId: SITE_ID, cadence: 'biweekly' });
    assert.equal(bi.status, 200, JSON.stringify(bi.json));
    assert.equal(bi.json.schedule.cadence, 'biweekly');
    assert.equal(bi.json.schedule.nextDueOn, '2026-12-21');
    assert.equal(bi.json.scheduleWords, SCHEDULE_WORDS.biweekly);
    assert.match(SCHEDULE_WORDS.biweekly, /every other Monday/);
    assert.match(SCHEDULE_WORDS.monthly, /first Monday/);
    const mo = await s.call('PUT', '/seo/reports/schedule', { siteId: SITE_ID, cadence: 'monthly' });
    assert.equal(mo.json.schedule.nextDueOn, '2027-01-04');
    assert.equal((await s.call('PUT', '/seo/reports/schedule', { siteId: SITE_ID, cadence: 'fortnightly' })).status, 400);
  } finally { await s.close(); }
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

const MIGRATION = readFileSync(fileURLToPath(new URL('../db/migrations/190_seo_report_cadence_by_tier.sql', import.meta.url)), 'utf8');
const batches = MIGRATION.split(/^\s*GO\s*$/m).map((b) => b.trim()).filter(Boolean);

test('C6 dev database: 190 lets biweekly in; defaults follow the rung, a rung change moves a default only, and 190 moves the untouched defaults', async (t) => {
  if (skipReason) return t.skip(skipReason);
  assert.equal(typeof store.alignDefaultSchedules, 'function', 'store.alignDefaultSchedules exists');
  const tenant = randomUUID().toUpperCase();
  const id = () => randomUUID().toUpperCase();
  const ids = { ess: id(), gro: id(), auth: id(), odd: id(), hand: id(), moved: id(), old: id() };
  const ckDef = async (q) => (await q.request().query(`SELECT definition FROM sys.check_constraints WHERE name = N'CK_seo_report_schedule_cadence'`)).recordset[0]?.definition || null;
  const ckBefore = await ckDef(pool);
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    // 189's CHECK batch, inside the transaction
    for (const b of batches.filter((x) => /CK_seo_report_schedule_cadence/.test(x))) await tx.request().batch(b);
    assert.match(await ckDef(tx), /biweekly/, "189's CHECK takes biweekly");
    const site = (sid, tier) => tx.request().input('sid', sql.UniqueIdentifier, sid).input('tid', sql.UniqueIdentifier, tenant).input('tier', sql.NVarChar(20), tier)
      .query(`INSERT INTO arion.site (site_id, tenant_id, domain, seo_addon_tier, status) VALUES (@sid, @tid, CONCAT(LOWER(CONVERT(varchar(36), @sid)), N'.invalid'), @tier, N'active')`);
    for (const [k, tier] of [['ess', 'essentials'], ['gro', 'growth'], ['auth', 'authority'], ['odd', 'platinum'], ['hand', 'authority'], ['moved', 'essentials'], ['old', 'growth']]) await site(ids[k], tier);
    const sched = (sid, cadence, due, label, userId = null) => tx.request().input('sid', sql.UniqueIdentifier, sid).input('tid', sql.UniqueIdentifier, tenant)
      .input('c', sql.NVarChar(10), cadence).input('due', sql.Date, due).input('label', sql.NVarChar(400), label).input('uid', sql.UniqueIdentifier, userId)
      .query(`INSERT INTO arion.seo_report_schedule (tenant_id, site_id, cadence, enabled, next_due_on, set_by_label, set_by_user_id) VALUES (@tid, @sid, @c, 1, @due, @label, @uid)`);
    await sched(ids.hand, 'monthly', '2027-01-04', 'Pat Doe', '0B000000-0000-4000-8000-000000000003'); // a person chose monthly
    await sched(ids.moved, 'weekly', '2026-12-21', store.DEFAULT_SCHEDULE_LABEL); // a default made at authority; the site went down to essentials
    await sched(ids.old, 'monthly', '2026-12-10', store.DEFAULT_SCHEDULE_LABEL); // a default as 188 left it on production

    const due = { weekly: '2026-12-21', biweekly: '2026-12-21', monthly: '2027-01-04' };
    assert.ok(await store.ensureDefaultSchedules(tx, due) >= 4, 'our four sites without a schedule got one');
    const read = async () => Object.fromEntries((await tx.request().input('tid', sql.UniqueIdentifier, tenant).query(`
      SELECT UPPER(CONVERT(varchar(36), site_id)) AS site_id, cadence, CONVERT(char(10), next_due_on, 120) AS due, set_by_label
        FROM arion.seo_report_schedule WHERE tenant_id = @tid`)).recordset.map((r) => [r.site_id, r]));
    let by = await read();
    assert.deepEqual([by[ids.ess].cadence, by[ids.ess].due], ['monthly', '2027-01-04'], 'Essentials: monthly, the first Monday of January');
    assert.deepEqual([by[ids.gro].cadence, by[ids.gro].due], ['biweekly', '2026-12-21'], 'Growth: every 2 weeks, from 21 Dec');
    assert.deepEqual([by[ids.auth].cadence, by[ids.auth].due], ['weekly', '2026-12-21'], 'Authority: weekly, from 21 Dec');
    assert.equal(by[ids.odd].cadence, 'monthly', 'an unknown rung is monthly');

    // the rung changes: the default follows, the hand-set one never does
    await tx.request().input('sid', sql.UniqueIdentifier, ids.gro).query(`UPDATE arion.site SET seo_addon_tier = N'authority' WHERE site_id = @sid`);
    const moved = await store.alignDefaultSchedules(tx, due);
    assert.ok(moved >= 3, `growth->authority, the authority default now essentials, the 188 default (moved ${moved})`);
    by = await read();
    assert.equal(by[ids.gro].cadence, 'weekly', 'Growth -> Authority: the default goes weekly');
    assert.deepEqual([by[ids.moved].cadence, by[ids.moved].due], ['monthly', '2027-01-04'], 'Authority -> Essentials: monthly, first Monday');
    assert.deepEqual([by[ids.old].cadence, by[ids.old].due], ['biweekly', '2026-12-21']);
    assert.deepEqual([by[ids.hand].cadence, by[ids.hand].due, by[ids.hand].set_by_label], ['monthly', '2027-01-04', 'Pat Doe'], 'a schedule a person set is never changed');
    assert.equal(await store.alignDefaultSchedules(tx, due), 0, 'a second run moves nothing');

    // migration 189's move, on a 188-shaped row
    await tx.request().input('sid', sql.UniqueIdentifier, ids.old).query(`UPDATE arion.seo_report_schedule SET cadence = N'monthly', next_due_on = '2026-12-10' WHERE site_id = @sid`);
    for (const b of batches.filter((x) => /UPDATE s/.test(x))) await tx.request().batch(b);
    by = await read();
    assert.deepEqual([by[ids.old].cadence, by[ids.old].due], ['biweekly', '2026-12-21'], '190 moves a default 188 left at monthly/today');
    assert.deepEqual([by[ids.hand].cadence, by[ids.hand].due], ['monthly', '2027-01-04'], '190 leaves a hand-set schedule');
  } finally {
    await tx.rollback();
  }
  const left = (await pool.request().input('tid', sql.UniqueIdentifier, tenant).query(`
    SELECT (SELECT COUNT(*) FROM arion.site WHERE tenant_id = @tid) + (SELECT COUNT(*) FROM arion.seo_report_schedule WHERE tenant_id = @tid) AS n`)).recordset[0].n;
  assert.equal(left, 0, 'everything was rolled back');
  assert.equal(await ckDef(pool), ckBefore, 'the dev CHECK is back as it was (rolled back)');
});

// test/gsc-daily-sync-1214.test.mjs
//
// D-PROD-1120-INSIGHTS-SYNC-MONTHLY-ONLY (14 Dec 2026). Production (read only,
// 15:17Z): arion.gsc_data newest report_date 2026-11-29, newest fetched_at
// 2026-12-01 05:34Z. lib/searchConsoleSync.js ran only from the monthly IA
// Insights tick (the 1st) and a hand-rung internal door; its header called a
// daily bell "the intended schedule", never built. So Search Performance,
// Opportunities and the SEO reports read Search Console data up to a month old.
// Fix: startSearchConsoleDailySync (index.js) checks every hour and runs the
// whole sync once a day after 06:00 UTC when nothing was fetched since; a
// failed run tries again after 3 hours; one site is never replaced by two runs
// at once.
//
// Mutation checks (run by hand 14 Dec): the index.js start line removed -> G3
// RED; isSearchConsoleSyncDue always false -> G1/G2 RED; siteSingleFlight
// bypassed -> G4 RED.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sql from 'mssql';
import {
  isSearchConsoleSyncDue, lastDailyMark, startSearchConsoleDailySync, syncSiteSearchConsole, lastSearchConsoleFetch, DAILY_RETRY_MS,
} from '../lib/searchConsoleSync.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
const SITE = 'AAAAAAAA-1111-2222-3333-444444444444';
const TENANT = 'BBBBBBBB-1111-2222-3333-444444444444';

test('G1 due once a day after 06:00 UTC: production on 14 Dec (last fetch 1 Dec) is due; a fetch since the mark is not', () => {
  const now = new Date('2026-12-14T15:17:00Z');
  assert.equal(lastDailyMark(now).toISOString(), '2026-12-14T06:00:00.000Z');
  assert.equal(isSearchConsoleSyncDue(new Date('2026-12-01T05:34:36Z'), now), true, 'production today: due');
  assert.equal(isSearchConsoleSyncDue(new Date('2026-12-14T06:10:00Z'), now), false, 'fetched after today\'s 06:00: not due');
  assert.equal(isSearchConsoleSyncDue(null, now), true, 'never fetched: due');
  const early = new Date('2026-12-14T05:00:00Z');
  assert.equal(lastDailyMark(early).toISOString(), '2026-12-13T06:00:00.000Z', 'before 06:00 the mark is yesterday\'s');
  assert.equal(isSearchConsoleSyncDue(new Date('2026-12-13T07:00:00Z'), early), false);
  assert.equal(isSearchConsoleSyncDue(new Date('2026-12-13T05:59:00Z'), early), true);
});

test('G2 the hourly tick runs the sync once when due, not again while fresh or just tried, and is off with the switch', async () => {
  let now = new Date('2026-12-15T09:00:00Z');
  let last = new Date('2026-12-01T05:34:36Z');
  const runs = [];
  const t = startSearchConsoleDailySync({
    env: {}, everyMs: 1e9, firstMs: 1e9, log: { log() {}, warn() {}, error() {} },
    deps: { now: () => now, getPool: async () => ({}), lastFetch: async () => last, run: async () => { runs.push(now.toISOString()); return { sites: 3, ok: 3, inserted: 10 }; } },
  });
  try {
    const a = await t.tick();
    assert.equal(a.ran, true, 'stale since 1 Dec: runs');
    assert.equal(runs.length, 1);
    last = now; // the run wrote rows
    now = new Date(now.getTime() + 60 * 60 * 1000);
    assert.equal((await t.tick()).ran, false, 'an hour later: not again');
    // a failed day: nothing was written, so it is still stale; it tries again after 3 hours, not every hour
    last = new Date('2026-12-01T05:34:36Z');
    now = new Date(Date.parse('2026-12-15T09:00:00Z') + 60 * 60 * 1000);
    assert.deepEqual(await t.tick(), { ran: false, why: 'tried_recently' });
    now = new Date(Date.parse('2026-12-15T09:00:00Z') + DAILY_RETRY_MS + 1000);
    assert.equal((await t.tick()).ran, true, 'tried again after 3 hours');
    assert.equal(runs.length, 2);
  } finally { t.stop(); }
  assert.equal(startSearchConsoleDailySync({ env: { SEARCH_CONSOLE_DAILY_SYNC_DISABLED: 'true' }, log: { warn() {} } }), null);
});

test('G3 the app starts the daily run (index.js)', () => {
  const idx = read('index.js');
  assert.match(idx, /import \{ startSearchConsoleDailySync \} from '\.\/lib\/searchConsoleSync\.js';/);
  assert.match(idx, /^\s*startSearchConsoleDailySync\(\);/m);
  assert.doesNotMatch(read('lib/searchConsoleSync.js'), /a daily bell in arion-func \(like subscriptionConfigSync\.js\) is the intended/);
});

test('G4 two runs for one site at once never interleave: the second deletes only after the first has written', async () => {
  const order = [];
  const slowPool = () => ({
    request() {
      const req = {
        input() { return req; },
        async query(text) {
          const q = String(text).replace(/\s+/g, ' ').trim();
          if (/^DELETE FROM arion\.gsc_data/.test(q)) { order.push('delete'); await new Promise((r) => setTimeout(r, 20)); }
          if (/^INSERT INTO arion\.gsc_data/.test(q)) { order.push('insert'); await new Promise((r) => setTimeout(r, 20)); }
          return { recordset: [], rowsAffected: [1] };
        },
      };
      return req;
    },
  });
  const fetchImpl = async (_url, init) => {
    const b = JSON.parse(init.body);
    const rows = b.dimensions.length === 1
      ? [{ keys: ['2026-12-13'], clicks: 1, impressions: 10, ctr: 0.1, position: 5 }]
      : [{ keys: ['2026-12-13', 'q', 'https://x.test/'], clicks: 1, impressions: 10, ctr: 0.1, position: 5 }];
    return { ok: true, status: 200, json: async () => ({ rows }), text: async () => '' };
  };
  const deps = { fetchImpl, getAccessTokenImpl: async () => ({ access_token: 'AT' }), resolvePropertyImpl: async () => 'sc-domain:x.test', now: new Date('2026-12-14T12:00:00Z') };
  const site = { site_id: SITE, tenant_id: TENANT, domain: 'x.test', gsc_oauth_token_ref: 't' };
  const pool = slowPool();
  const [a, b] = await Promise.all([syncSiteSearchConsole(pool, site, { deps }), syncSiteSearchConsole(pool, site, { deps })]);
  assert.equal(a.status, 'ok');
  assert.equal(b.status, 'ok');
  assert.deepEqual(order, ['delete', 'insert', 'delete', 'insert']);
});

test('G6 review 14 Dec: a run that never answers frees the timer after its deadline; each Google call carries a timeout', async () => {
  const now = new Date('2026-12-15T09:00:00Z');
  const errors = [];
  const t = startSearchConsoleDailySync({
    env: {}, everyMs: 1e9, firstMs: 1e9, log: { log() {}, warn() {}, error: (m) => errors.push(m) },
    deps: { now: () => now, getPool: async () => ({}), lastFetch: async () => null, run: () => new Promise(() => {}), deadlineMs: 30 },
  });
  try {
    const r = await t.tick();
    assert.equal(r.why, 'error');
    assert.match(errors.join(' '), /no answer after/);
    assert.notEqual((await t.tick()).why, 'running', 'the timer is free again');
  } finally { t.stop(); }
  assert.match(read('lib/searchConsoleSync.js'), /signal: AbortSignal\.timeout\(GSC_CALL_TIMEOUT_MS\)/);
});

// ── the changed SQL, for real, on the dev database (never production) ──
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
      options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 8000, requestTimeout: 30000,
    }).connect();
  } catch (e) { skipReason = `the dev database did not answer: ${e.message}`; }
});
after(async () => { if (pool) await pool.close(); });

test('G5 dev database: the last-fetch read runs and answers a date or null', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const last = await lastSearchConsoleFetch(pool);
  assert.ok(last === null || last instanceof Date, `got ${last}`);
});

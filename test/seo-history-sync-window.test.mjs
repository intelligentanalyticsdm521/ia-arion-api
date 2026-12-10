// D-SEO-DAILY-RANK-READINGS-STOPPED (10 Dec 2026). The nightly copy of the
// earlier tracker's daily readings (lib/seoHistorySync.js, rung 03:40 UTC by
// arion-func) copied nothing after 7 Dec on production: its two history reads
// covered each site's WHOLE history, and from 8 Dec the competitor read ran
// past production's 30 s request timeout for every site (Query Store: query
// 54110 'Aborted' at 30 s on 8, 9 and 10 Dec; about 1 s before). Each site's
// failure was caught and the door still answered 200 ok, so nothing noticed.
//
// Pinned here:
//   1. the nightly reads and the move see only the last NIGHTLY_WINDOW_DAYS
//      (recorded_for >= @since, @since = today - 14 days);
//   2. the hand run (no since) still reads the whole history;
//   3. a run where a site failed answers 500 ok:false, never 200 ok;
//   4. (in 1) a fresh plan per site, "already moved" from the filtered index
//      UX_seo_position_history_row alone, and moves in batches of 2,000.
//      Timed read-only on production 10 Dec: groups 0.9-8.1 s, competitors
//      0.1-1.5 s, the move's select 0.1-3.2 s per site (was 30 s+ aborted).
//
// RED on origin/main 8aaf89d (tests 1 and 3), GREEN with the fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createSeoHistorySyncRouter } from '../routes/internal/seoHistorySync.js';
import { runNightlyHistorySync } from '../lib/seoHistorySync.js';
import { readSnapshot } from '../lib/seoHistoryMap.js';

const NOW = new Date('2026-12-10T03:40:00Z');
const SINCE = '2026-11-26';

/** A stand-in pool that answers by the query's tag and keeps every text and input. */
function fakePool() {
  const asked = [];
  return {
    asked,
    request() {
      const inputs = {};
      const r = {
        input(name, _type, value) { inputs[name] = value; return r; },
        async query(text) {
          const tag = (/\/\* (\w+:\w+) \*\//.exec(text) || [])[1] || '';
          asked.push({ tag, text, inputs: { ...inputs } });
          switch (tag) {
            case 'historySync:moved_sites': return { recordset: [{ site_id: 'S1', tenant_id: 'T1' }] };
            case 'historySync:site': return { recordset: [{ site_id: 'S1', seo_se_ranking_off_at: null }] };
            case 'map:history_groups': return { recordset: [{ tenant_id: 'T1', site_id: 'S1', se_project_id: 'P', site_engine_id: '11', keyword_id: '501', rows_total: 2, own_rows: 2, rows_moved: 1, last_for: '2026-12-09', keyword: 'farm land for sale' }] };
            case 'map:engine_map': return { recordset: [{ site_id: 'S1', site_engine_id: '11', engine: 'google_desktop', place_key: '', mapped_by: 'most_rows_rule' }] };
            case 'map:keyword_map': return { recordset: [{ site_id: 'S1', se_keyword_id: '501', seo_keyword_id: 7 }] };
            case 'map:move_positions': return { recordset: [], rowsAffected: [1] };
            case 'historySync:history': return { recordset: [], rowsAffected: [1] };
            default: return { recordset: [], rowsAffected: [0] };
          }
        },
      };
      return r;
    },
  };
}

const ymd = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v));

test('the nightly copy reads and moves only the last 14 days of readings', async () => {
  const pool = fakePool();
  const s = await runNightlyHistorySync(pool, { now: NOW });
  assert.equal(s.failed, 0);
  assert.equal(s.copied, 1, 'the one new reading is copied');
  for (const tag of ['map:history_groups', 'map:history_competitors', 'map:move_positions']) {
    const q = pool.asked.find((a) => a.tag === tag);
    assert.ok(q, `${tag} ran`);
    assert.match(q.text, /h\.recorded_for >= @since/, `${tag} is limited to the nightly window`);
    assert.equal(ymd(q.inputs.since), SINCE, `${tag} window starts 14 days back`);
    assert.match(q.text, /OPTION \(RECOMPILE\)/, `${tag} gets a plan for this site, not one sniffed on another`);
    assert.doesNotMatch(q.text.replace(/--.*$/gm, ''), /p\.source = N'se_ranking_history'/, `${tag} answers "already moved" from the filtered index alone`);
  }
  const move = pool.asked.find((a) => a.tag === 'map:move_positions');
  assert.equal(move.inputs.n, 2000, 'readings move in batches of 2,000 at night');
});

test('the hand run (no since) still reads the whole history', async () => {
  const pool = fakePool();
  await readSnapshot(pool, { siteId: 'S1' });
  for (const tag of ['map:history_groups', 'map:history_competitors']) {
    const q = pool.asked.find((a) => a.tag === tag);
    assert.doesNotMatch(q.text, /@since/, `${tag} has no window for the hand run`);
    assert.equal(q.inputs.since, undefined);
  }
});

async function call(app) {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/internal/seo-history-sync/tick`, { method: 'POST', headers: { 'x-arion-ingest-key': 'k-for-test' } });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}

test('a night where a site failed answers 500 ok:false, never a quiet 200', async () => {
  const before = process.env.ARION_INGEST_KEY;
  process.env.ARION_INGEST_KEY = 'k-for-test';
  try {
    const failed = { sites: 3, copied: 0, keywordsAdded: 0, failed: 3, perSite: [{ siteId: 'S1', error: 'Timeout: Request failed to complete in 30000ms' }] };
    const bad = express();
    bad.use('/internal/seo-history-sync', createSeoHistorySyncRouter({ getPool: async () => ({}), run: async () => failed }));
    const r1 = await call(bad);
    assert.equal(r1.status, 500, 'a failed site is an error');
    assert.equal(r1.body.ok, false);
    assert.equal(r1.body.summary.failed, 3);
    assert.match(r1.body.error.message, /3 of 3 site copies failed: Timeout/);

    const good = express();
    good.use('/internal/seo-history-sync', createSeoHistorySyncRouter({ getPool: async () => ({}), run: async () => ({ sites: 3, copied: 340, keywordsAdded: 0, failed: 0, perSite: [] }) }));
    const r2 = await call(good);
    assert.equal(r2.status, 200);
    assert.equal(r2.body.ok, true);
  } finally {
    if (before === undefined) delete process.env.ARION_INGEST_KEY; else process.env.ARION_INGEST_KEY = before;
  }
});

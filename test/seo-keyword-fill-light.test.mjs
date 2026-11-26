// test/seo-keyword-fill-light.test.mjs - D-DAILY-20261125-1: POST
// /internal/seo-keyword-data/tick answered 500 "Timeout: Request failed to complete
// in 30000ms" (25 Nov 05:47Z). The statement that timed out was fill_positions,
// which scanned all of arion.seo_position (615k rows, 130-140k page reads) every hour on
// the S0 database. Pinned here, against a stub pool (no database):
//   - the hourly fill looks only at the last FILL_RECENT_DAYS days and goes one
//     site at a time, so the statement seeks IX_seo_position_site_day
//   - a fill for one site after a purchase keeps the 35-day window
//   - a fill that fails does not stop the tick buying; it is reported (ok false, fillFailed)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillPositionsFromCache, FILL_RECENT_DAYS, FILL_BACKFILL_DAYS } from '../lib/seoKeywordData/cache.js';
import { runKeywordDataTick } from '../lib/seoKeywordData/runner.js';

function stubPool({ siteIds = ['S1', 'S2'], failFill = false } = {}) {
  const fills = [];
  return {
    fills,
    request() {
      const inputs = {};
      const req = {
        input(name, _t, value) { inputs[name] = arguments.length >= 3 ? value : _t; return req; },
        async query(text) {
          const q = String(text);
          if (/seoKeywordData:has\b/.test(q)) return { recordset: [{ ok: 1 }] };
          if (/seoKeywordData:installed/.test(q)) return { recordset: [{ has_switch: 1, has_cache: 1, has_keywords: 1 }] };
          if (/seoKeywordData:fill_sites/.test(q)) return { recordset: siteIds.map((site_id) => ({ site_id })) };
          if (/seoKeywordData:fill_positions/.test(q)) {
            fills.push({ q, siteId: inputs.siteId, days: inputs.days });
            if (failFill) throw new Error('Timeout: Request failed to complete in 30000ms');
            return { rowsAffected: [2] };
          }
          if (/seoKeywordData:sites/.test(q)) return { recordset: [] };
          return { recordset: [] };
        },
      };
      return req;
    },
  };
}

test('the hourly fill goes one site at a time over the recent days only', async () => {
  const pool = stubPool();
  const n = await fillPositionsFromCache(pool);
  assert.equal(n, 4);
  assert.deepEqual(pool.fills.map((f) => f.siteId), ['S1', 'S2']);
  assert.ok(pool.fills.every((f) => f.days === FILL_RECENT_DAYS && FILL_RECENT_DAYS <= 3));
  for (const f of pool.fills) assert.doesNotMatch(f.q, /@siteId IS NULL/, 'a site-less predicate makes the plan scan the whole table');
  assert.match(pool.fills[0].q, /p\.site_id = @siteId/);
});

test('a fill for one site after a purchase keeps the 35-day window', async () => {
  const pool = stubPool();
  await fillPositionsFromCache(pool, { siteId: 'S1' });
  assert.equal(pool.fills.length, 1);
  assert.equal(pool.fills[0].siteId, 'S1');
  assert.equal(pool.fills[0].days, FILL_BACKFILL_DAYS);
  assert.equal(FILL_BACKFILL_DAYS, 35);
});

test('a fill that times out is reported, not thrown, and the tick goes on', async () => {
  const pool = stubPool({ failFill: true });
  const s = await runKeywordDataTick(pool, { env: {}, log: () => {} });
  assert.equal(s.ok, false);
  assert.match(s.fillFailed, /Timeout/);
  assert.ok(s.notes.some((m) => /Timeout/.test(m)));
  assert.equal(s.configured, false, 'it still got as far as the feed check');
});

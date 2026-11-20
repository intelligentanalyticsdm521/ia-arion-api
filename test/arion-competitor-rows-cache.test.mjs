// D-DB-LOAD-1120: the SE Ranking competitor query (a whole-table scan, 28-30 s when the S0 database was at 100%
// DTU on 20 Nov 2026) runs once per site per 6 hours, whatever the Insights window, and never on every build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { competitorRowsCache, COMPETITOR_ROWS_TTL_MS } from '../lib/insightsMetricsCache.js';

test('competitor rows are kept for 6 hours and shared', async () => {
  assert.equal(COMPETITOR_ROWS_TTL_MS, 6 * 60 * 60 * 1000);
  competitorRowsCache.clear();
  let n = 0;
  const a = await competitorRowsCache.get('site-1', async () => { n++; return [{ competitor_domain: 'x.com' }]; });
  const b = await competitorRowsCache.get('site-1', async () => { n++; return []; });
  assert.equal(n, 1);
  assert.strictEqual(a, b);
  competitorRowsCache.clear();
});

test('the competitor query in arionMetrics goes through the cache, once per site', () => {
  const src = readFileSync(new URL('../lib/arionMetrics.js', import.meta.url), 'utf8');
  assert.match(src, /competitorRowsCache\.get\(String\(site\.site_id\)\.toLowerCase\(\)/);
  assert.equal((src.match(/competitor_domain <> ''/g) || []).length, 1);
  assert.doesNotMatch(src, /comp\.recordset/);
});

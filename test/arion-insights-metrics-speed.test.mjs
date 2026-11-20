// D-ARION-INSIGHTS-TIMEOUT (20 Nov 2026): ARION > Insights > Overview for
// Intelligent Analytics showed "No trend data for this site yet" because
// GET /arion/insights/metrics took 17-20 s on production and the Portal stops
// waiting at 20 s. The answer is kept per business/site/window for a few
// minutes, concurrent asks share one build, failures are not kept, and the
// month labels are made with CONVERT (FORMAT is 40-50% slower on SQL Server).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createInsightsMetricsCache, insightsMetricsKey } from '../lib/insightsMetricsCache.js';

test('one build per key inside the window; rebuilt after it', async () => {
  let t = 0; let builds = 0;
  const c = createInsightsMetricsCache({ ttlMs: 1000, now: () => t });
  const build = async () => { builds++; return { source: 'prod', metrics: { a: [builds] } }; };
  const a = await c.get('k', build);
  const b = await c.get('k', build);
  assert.equal(builds, 1);
  assert.strictEqual(a, b);
  t = 1500;
  await c.get('k', build);
  assert.equal(builds, 2);
});

test('two visits at the same moment share one build', async () => {
  let builds = 0; let release;
  const gate = new Promise((r) => { release = r; });
  const c = createInsightsMetricsCache();
  const build = async () => { builds++; await gate; return { metrics: {} }; };
  const p1 = c.get('k', build); const p2 = c.get('k', build);
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(builds, 1);
  assert.strictEqual(r1, r2);
});

test('a failed build is never kept, and a thrown one is not either', async () => {
  let builds = 0;
  const c = createInsightsMetricsCache();
  await c.get('k', async () => { builds++; return { metrics: {}, error: 'Timeout' }; });
  await c.get('k', async () => { builds++; return { metrics: {}, error: 'Timeout' }; });
  assert.equal(builds, 2);
  await assert.rejects(c.get('x', async () => { throw new Error('boom'); }));
  const ok = await c.get('x', async () => ({ metrics: { a: [1] } }));
  assert.deepEqual(ok.metrics, { a: [1] });
  assert.equal(c.size(), 1);
});

test('the key is per business, site and window, case-blind', () => {
  assert.equal(insightsMetricsKey('8C95', '64C4', 24), insightsMetricsKey('8c95', '64c4', 24));
  assert.notEqual(insightsMetricsKey('8C95', '64C4', 24), insightsMetricsKey('8C95', '64C4', 13));
  assert.notEqual(insightsMetricsKey('8C95', '64C4', 24), insightsMetricsKey('4715', '64C4', 24));
});

test('GET /insights/metrics goes through the cache', () => {
  const src = readFileSync(new URL('../routes/arion.js', import.meta.url), 'utf8');
  const route = src.slice(src.indexOf("router.get('/insights/metrics'"), src.indexOf("router.get('/insights/metrics'") + 1200);
  assert.match(route, /insightsMetricsCache\.get\(insightsMetricsKey\(tenantId, site\.site_id, months\), \(\) => getArionMetrics\(pool, site, months\)\)/);
});

test('month labels are made without FORMAT()', () => {
  const src = readFileSync(new URL('../lib/arionMetrics.js', import.meta.url), 'utf8');
  assert.equal((src.match(/FORMAT\(/g) || []).length, 0);
  assert.ok((src.match(/CONVERT\(char\(7\), [A-Za-z_.]+, 120\)/g) || []).length >= 20);
});

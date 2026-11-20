// Insights metrics cache (D-ARION-INSIGHTS-TIMEOUT, 20 Nov 2026).
//
// GET /arion/insights/metrics builds every ARION report for a site in one
// answer (about 40 queries, 1 MB for 24 months). On production it took 17 to
// 20 seconds for Intelligent Analytics' site, and the Portal gives up at 20
// seconds, so ARION > Insights > Overview fell back to "No trend data for this
// site yet" for a site with 18,000 stored rows. The rows behind it change once
// a day at most (the monthly snapshot on the 1st, daily content snapshots), so
// one answer per business, site and window is kept for a few minutes, and two
// visits that ask at the same time share one build (the Command Center's
// Business Pulse and the Insights page both ask on the way in).
//
// A failed build (getArionMetrics answers { error }) is never kept.

export const INSIGHTS_METRICS_TTL_MS = 10 * 60 * 1000;

export function createInsightsMetricsCache({ ttlMs = INSIGHTS_METRICS_TTL_MS, now = () => Date.now(), max = 200 } = {}) {
  const done = new Map(); // key -> { at, value }
  const running = new Map(); // key -> Promise

  async function get(key, build) {
    const hit = done.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    if (hit) done.delete(key);
    if (running.has(key)) return running.get(key);
    const p = (async () => {
      try {
        const value = await build();
        if (value && !value.error) {
          if (done.size >= max) done.delete(done.keys().next().value);
          done.set(key, { at: now(), value });
        }
        return value;
      } finally {
        running.delete(key);
      }
    })();
    running.set(key, p);
    return p;
  }

  return { get, clear: () => { done.clear(); running.clear(); }, size: () => done.size };
}

export const insightsMetricsCache = createInsightsMetricsCache();

export const insightsMetricsKey = (tenantId, siteId, months) =>
  `${String(tenantId).toLowerCase()}|${String(siteId).toLowerCase()}|${months}`;

// Competitor position rows for one site (D-DB-LOAD-1120): independent of the window, daily data, 6 hours.
export const COMPETITOR_ROWS_TTL_MS = 6 * 60 * 60 * 1000;
export const competitorRowsCache = createInsightsMetricsCache({ ttlMs: COMPETITOR_ROWS_TTL_MS, max: 50 });

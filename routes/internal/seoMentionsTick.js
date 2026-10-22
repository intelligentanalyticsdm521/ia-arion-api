// routes/internal/seoMentionsTick.js - POST /internal/seo-mentions/tick: one
// run of the mention finder (lib/seoMentions/runner.js; web searches bought
// only for sites switched on, inside the month's cap) and of the competitor
// content gap (lib/seoExtras/contentGap.js; free, weekly at most, Growth and
// Authority). Rung daily by arion-func's timer (src/functions/seoMentions.js).
// Same key as every other /internal door (x-arion-ingest-key; fails closed).

import { Router } from 'express';
import { requireIngestKey } from './seoAiTick.js';

let running = false;
const GAP_BUDGET_MS = 60_000;

/** The content gap for every Growth and Authority site that is due (free). */
export async function runContentGapTick(pool, { runGap, log = () => {}, budgetMs = GAP_BUDGET_MS } = {}) {
  const started = Date.now();
  const r = await pool.request().query(`/* contentGap:sites */
    SELECT site_id, tenant_id, domain, seo_addon_tier, seo_feed_on, seo_feed_month_cap_usd FROM arion.site
     WHERE domain IS NOT NULL AND LEN(domain) > 0 AND LOWER(LTRIM(RTRIM(seo_addon_tier))) IN (N'growth', N'authority')`);
  const out = { checked: 0, notDue: 0, failed: 0, more: false };
  for (const site of r.recordset || []) {
    if (Date.now() - started > budgetMs) { out.more = true; break; }
    try {
      const got = await runGap(pool, { site, startedBy: 'schedule' });
      if (got.ok) out.checked += 1; else out.notDue += 1;
    } catch (err) {
      out.failed += 1;
      log(`content gap for ${site.site_id}: ${err.message}`);
    }
  }
  return out;
}

/** @param {object} [deps] test seam: { getPool, run(pool, opts), runGap } */
export function createSeoMentionsTickRouter(deps = {}) {
  const router = Router();
  router.post('/tick', requireIngestKey, async (req, res) => {
    if (running) return res.json({ ok: true, summary: { busy: true, more: true, notes: ['A run is already going.'] } });
    running = true;
    try {
      const pool = deps.getPool ? await deps.getPool() : await (await import('../../db/servicesPool.js')).getServicesPool();
      const run = deps.run || (await import('../../lib/seoMentions/runner.js')).runSeoMentionTick;
      const log = (m) => console.log(`[seo-mentions] ${m}`);
      const summary = await run(pool, { log });
      if (process.env.SEO_CONTENT_GAP_DISABLED !== 'true') {
        const runGap = deps.runGap || (await import('../../lib/seoExtras/contentGap.js')).runContentGap;
        summary.contentGap = await runContentGapTick(pool, { runGap, log });
        summary.more = !!(summary.more || summary.contentGap.more);
      }
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:seo-mentions/tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      running = false;
    }
  });
  return router;
}

export default createSeoMentionsTickRouter;

// routes/internal/seoHistorySync.js — POST /internal/seo-history-sync/tick:
// one nightly copy of the earlier tracker's daily readings into our own table
// for the sites already moved (lib/seoHistorySync.js), rung by arion-func's
// timer (src/functions/seoHistorySync.js, 03:40 UTC). Mounted in index.js
// before /internal.
//
// Same key as every other /internal door (requireIngestKey: x-arion-ingest-key
// must equal ARION_INGEST_KEY; with the key unset every call is refused).

import { Router } from 'express';
import { requireIngestKey } from './seoAiTick.js';

/** One run at a time in this process; the timer is a singleton too. */
let running = false;

/**
 * @param {object} [deps] test seam: { getPool, run(pool, opts) }
 */
export function createSeoHistorySyncRouter(deps = {}) {
  const router = Router();
  router.post('/tick', requireIngestKey, async (req, res) => {
    if (running) return res.json({ ok: true, summary: { busy: true, notes: ['A copy is already running.'] } });
    running = true;
    try {
      const pool = deps.getPool ? await deps.getPool() : await (await import('../../db/servicesPool.js')).getServicesPool();
      const run = deps.run || (await import('../../lib/seoHistorySync.js')).runNightlyHistorySync;
      const summary = await run(pool, { log: (m) => console.log(`[seo-history-sync] ${m}`) });
      // A site whose copy failed is never a quiet success: the run answers 500
      // (core.error_log keeps it, and arion-func fails the timer run), with the
      // summary saying which sites failed and why. Before 10 Dec 2026 every
      // site could fail and the door still said ok (D-SEO-DAILY-RANK-READINGS-STOPPED).
      if (Number(summary?.failed || 0) > 0) {
        const first = (summary.perSite || []).find((p) => p.error);
        return res.status(500).json({
          ok: false,
          summary,
          error: { code: 'HISTORY_SYNC_SITE_FAILED', message: `${summary.failed} of ${summary.sites} site copies failed${first ? `: ${first.error}` : ''}`.slice(0, 400), status: 500 },
        });
      }
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:seo-history-sync/tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      running = false;
    }
  });
  return router;
}

export default createSeoHistorySyncRouter;

// routes/internal/seoReportTick.js — POST /internal/seo-reports/tick: one run
// of the scheduled SEO reports (lib/seoReport/runner.js runSeoReportTick),
// rung daily by arion-func's timer (src/functions/seoReports.js). Mounted in
// index.js before /internal.
//
// Same key as every other /internal door (x-arion-ingest-key must equal
// ARION_INGEST_KEY; with the key unset every call is refused).

import { Router } from 'express';
import { requireIngestKey } from './seoAiTick.js';

let running = false;

/**
 * @param {object} [deps] test seam: { getPool, run(pool, opts) }
 */
export function createSeoReportTickRouter(deps = {}) {
  const router = Router();
  router.post('/tick', requireIngestKey, async (req, res) => {
    if (running) return res.json({ ok: true, summary: { busy: true, more: true, notes: ['A run is already going.'] } });
    running = true;
    try {
      const pool = deps.getPool ? await deps.getPool() : await (await import('../../db/servicesPool.js')).getServicesPool();
      const run = deps.run || (await import('../../lib/seoReport/runner.js')).runSeoReportTick;
      const summary = await run(pool, { log: (m) => console.log(`[seo-report] ${m}`) });
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:seo-reports/tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      running = false;
    }
  });
  return router;
}

export default createSeoReportTickRouter;

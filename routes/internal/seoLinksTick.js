// routes/internal/seoLinksTick.js - POST /internal/seo-links/tick: one run of
// the link checks (lib/seoLinks/runner.js), rung daily by arion-func's timer
// (src/functions/seoLinkChecks.js). Mounted in index.js before /internal.
// Same key as every other /internal door (x-arion-ingest-key; fails closed).

import { Router } from 'express';
import { requireIngestKey } from './seoAiTick.js';

let running = false;

/** @param {object} [deps] test seam: { getPool, run(pool, opts) } */
export function createSeoLinksTickRouter(deps = {}) {
  const router = Router();
  router.post('/tick', requireIngestKey, async (req, res) => {
    if (running) return res.json({ ok: true, summary: { busy: true, more: true, notes: ['A run is already going.'] } });
    running = true;
    try {
      const pool = deps.getPool ? await deps.getPool() : await (await import('../../db/servicesPool.js')).getServicesPool();
      const run = deps.run || (await import('../../lib/seoLinks/runner.js')).runSeoLinkTick;
      const summary = await run(pool, { log: (m) => console.log(`[seo-links] ${m}`) });
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:seo-links/tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      running = false;
    }
  });
  return router;
}

export default createSeoLinksTickRouter;

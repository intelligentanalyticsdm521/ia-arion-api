// routes/internal/seoKeywordDataTick.js - POST /internal/seo-keyword-data/tick:
// one run of the keyword data runner (lib/seoKeywordData/runner.js), rung by
// arion-func's timer (src/functions/seoKeywordData.js). Mounted in index.js
// before /internal. Same key as every other /internal door.

import { Router } from 'express';
import { requireIngestKey } from './seoAiTick.js';

let running = false;

/** @param {object} [deps] test seam: { getPool, run(pool, opts) } */
export function createSeoKeywordDataTickRouter(deps = {}) {
  const router = Router();
  router.post('/tick', requireIngestKey, async (req, res) => {
    if (running) return res.json({ ok: true, summary: { busy: true, more: true, notes: ['A run is already going.'] } });
    running = true;
    try {
      const pool = deps.getPool ? await deps.getPool() : await (await import('../../db/servicesPool.js')).getServicesPool();
      const run = deps.run || (await import('../../lib/seoKeywordData/runner.js')).runKeywordDataTick;
      const summary = await run(pool, { log: (m) => console.log(`[seo-keyword-data] ${m}`) });
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:seo-keyword-data/tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      running = false;
    }
  });
  return router;
}

export default createSeoKeywordDataTickRouter;

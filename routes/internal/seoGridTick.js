// routes/internal/seoGridTick.js - POST /internal/seo-grid/tick: one run of the
// Map grid (lib/seoGrid/runner.js): read back the bought map pulls, then buy
// the due grids for sites switched on, inside the month's cap. Rung by
// arion-func's timer (src/functions/seoMapGrid.js). Same key as every other
// /internal door (x-arion-ingest-key; fails closed).

import { Router } from 'express';
import { requireIngestKey } from './seoAiTick.js';

let running = false;

/** @param {object} [deps] test seam: { getPool, run(pool, opts) } */
export function createSeoGridTickRouter(deps = {}) {
  const router = Router();
  router.post('/tick', requireIngestKey, async (req, res) => {
    if (running) return res.json({ ok: true, summary: { busy: true, more: true, notes: ['A run is already going.'] } });
    running = true;
    try {
      const pool = deps.getPool ? await deps.getPool() : await (await import('../../db/servicesPool.js')).getServicesPool();
      const run = deps.run || (await import('../../lib/seoGrid/runner.js')).runSeoGridTick;
      const summary = await run(pool, { log: (m) => console.log(`[seo-grid] ${m}`) });
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:seo-grid/tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      running = false;
    }
  });
  return router;
}

export default createSeoGridTickRouter;

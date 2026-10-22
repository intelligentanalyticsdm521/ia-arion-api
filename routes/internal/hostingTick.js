// routes/internal/hostingTick.js - POST /internal/hosting/tick: one run of the
// hosting checks (lib/hosting/runner.js), rung every five minutes by
// arion-func's hostingChecks timer. Mounted in index.js before /internal.
// Same key as every other /internal door (x-arion-ingest-key; fails closed).

import { Router } from 'express';
import { requireIngestKey } from './seoAiTick.js';

let running = false;

/** @param {object} [deps] test seam: { getPool, getPlatformPool, run(pool, opts) } */
export function createHostingTickRouter(deps = {}) {
  const router = Router();
  router.post('/tick', requireIngestKey, async (req, res) => {
    if (running) return res.json({ ok: true, summary: { busy: true, more: false, notes: ['A run is already going.'] } });
    running = true;
    try {
      const pool = deps.getPool ? await deps.getPool() : await (await import('../../db/servicesPool.js')).getServicesPool();
      let platformPool = null;
      try {
        platformPool = deps.getPlatformPool ? await deps.getPlatformPool() : await (await import('../../db/platformPool.js')).getPlatformPool();
      } catch (e) {
        console.warn('[hosting] platform pool unavailable; alerts go to IA only this run:', e.message);
      }
      const run = deps.run || (await import('../../lib/hosting/runner.js')).runHostingTick;
      const summary = await run(pool, { platformPool, log: (m) => console.log(`[hosting] ${m}`) });
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:hosting/tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      running = false;
    }
  });
  return router;
}

export default createHostingTickRouter;

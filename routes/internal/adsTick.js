// routes/internal/adsTick.js - POST /internal/ads/tick: the nightly Google Ads
// results copy (lib/ads/adsSync.js), rung by arion-func's adsNightlySync timer.
// Same key as every other /internal door (requireIngestKey). With no Google Ads
// config the answer is { connected: false } and nothing is called (HH2).

import { Router } from 'express';
import { requireIngestKey } from './seoAiTick.js';

let running = false;

/** @param {object} [deps] test seam: { getPool, run(pool, opts), runMeta(pool, opts) } */
export function createAdsTickRouter(deps = {}) {
  const router = Router();
  router.post('/tick', requireIngestKey, async (req, res) => {
    if (running) return res.json({ ok: true, summary: { busy: true, notes: ['A copy is already running.'] } });
    running = true;
    try {
      const pool = deps.getPool ? await deps.getPool() : await (await import('../../db/servicesPool.js')).getServicesPool();
      const mod = (deps.run && deps.runMeta) ? null : await import('../../lib/ads/adsSync.js');
      const run = deps.run || mod.runNightlyAdsSync;
      const runMeta = deps.runMeta || mod.runNightlyMetaSync;
      const summary = await run(pool, { log: (m) => console.log(`[ads-sync] ${m}`) });
      // Meta (phase 2) after Google; its failure is its own and never hides Google's summary.
      try { summary.meta = await runMeta(pool, {}); } catch (err) { summary.meta = { error: err.message }; }
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:ads/tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      running = false;
    }
  });
  return router;
}

export default createAdsTickRouter;

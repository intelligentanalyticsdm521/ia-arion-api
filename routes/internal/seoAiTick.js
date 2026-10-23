// routes/internal/seoAiTick.js — POST /internal/seo-ai/tick: one run of the
// AI answer runner (lib/seoAi/runner.js), rung by arion-func's timer
// (src/functions/seoAiAnswers.js). Mounted in index.js before /internal.
//
// Same key as every other /internal door: x-arion-ingest-key must equal
// ARION_INGEST_KEY, and with the key unset every call is refused (fails
// closed, as routes/internal.js since D-49).

import { Router } from 'express';
import { reportSkip, usableValue } from '../../lib/configHealth.js';

export function requireIngestKey(req, res, next) {
  // usableValue: an unresolved Key Vault reference is not the key (configHealth.js).
  const key = usableValue(process.env.ARION_INGEST_KEY);
  if (!key) {
    reportSkip('ARION_INGEST_KEY', `an /internal call was refused (${req.method} ${req.originalUrl || req.url})`);
    return res.status(503).json({ error: { code: 'internal_key_not_configured', message: 'ARION_INGEST_KEY is not set on this service; every /internal route is refused until it is.', status: 503 } });
  }
  if (req.headers['x-arion-ingest-key'] !== key) {
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid ingest key', status: 401 } });
  }
  next();
}

/** One run at a time in this process; the timer is a singleton too. */
let running = false;

/**
 * @param {object} [deps] test seam: { getPool, run(pool, opts) }
 */
export function createSeoAiTickRouter(deps = {}) {
  const router = Router();
  router.post('/tick', requireIngestKey, async (req, res) => {
    if (running) return res.json({ ok: true, summary: { busy: true, more: true, notes: ['A run is already going.'] } });
    running = true;
    try {
      const pool = deps.getPool ? await deps.getPool() : await (await import('../../db/servicesPool.js')).getServicesPool();
      const run = deps.run || (await import('../../lib/seoAi/runner.js')).runSeoAiTick;
      const summary = await run(pool, { log: (m) => console.log(`[seo-ai] ${m}`) });
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:seo-ai/tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      running = false;
    }
  });
  return router;
}

export default createSeoAiTickRouter;

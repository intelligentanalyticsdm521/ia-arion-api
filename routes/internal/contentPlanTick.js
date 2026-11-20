// routes/internal/contentPlanTick.js - the month plan's two internal doors,
// rung by arion-func (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING 3.2):
//
//   POST /internal/content-plan/tick           every 15 minutes (contentPlanPublisher):
//        planned blog posts whose moment has come go on the website; plan rows a
//        restart left behind are written (lib/contentPlan/scheduledPublisher.js)
//   POST /internal/content-plan/site-publish-tick  the scheduled posts' pass (lib/sitePublish/scheduledPosts.js),
//        which also runs every minute inside arion-api: a Website Studio site with Scheduled posts on publishes
//        itself when a post's date comes
//   POST /internal/content-plan/learning-tick  weekly (contentLearningReview):
//        each role's results reviewed; a clear finding becomes a learnings
//        proposal (lib/contentPlan/learningReview.js)
//
// Same key as every other /internal door (x-arion-ingest-key; fails closed).
// Mounted in index.js before /internal.

import { Router } from 'express';
import { requireIngestKey } from './seoAiTick.js';

/** @param {object} [deps] test seam: { getPool, runPlanTick(pool, opts), runLearningReview(pool, opts) } */
export function createContentPlanTickRouter(deps = {}) {
  const router = Router();
  const busy = { tick: false, learning: false, site: false };
  const pool = async () => (deps.getPool ? deps.getPool() : (await import('../../db/servicesPool.js')).getServicesPool());

  router.post('/tick', requireIngestKey, async (req, res) => {
    if (busy.tick) return res.json({ ok: true, summary: { busy: true, more: false, notes: ['A run is already going.'] } });
    busy.tick = true;
    try {
      const run = deps.runPlanTick || (await import('../../lib/contentPlan/scheduledPublisher.js')).runPlanTick;
      const summary = await run(await pool(), { log: (m) => console.log(`[content-plan] ${m}`) });
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:content-plan/tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      busy.tick = false;
    }
  });

  router.post('/site-publish-tick', requireIngestKey, async (req, res) => {
    if (busy.site) return res.json({ ok: true, summary: { busy: true, notes: ['A run is already going.'] } });
    busy.site = true;
    try {
      const run = deps.runScheduledPosts || (await import('../../lib/sitePublish/scheduledPosts.js')).runScheduledPosts;
      const summary = await run(await pool(), { log: (m) => console.log(`[scheduled-posts] ${m}`) });
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:content-plan/site-publish-tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      busy.site = false;
    }
  });

  router.post('/learning-tick', requireIngestKey, async (req, res) => {
    if (busy.learning) return res.json({ ok: true, summary: { busy: true, more: false, notes: ['A review is already going.'] } });
    busy.learning = true;
    try {
      const run = deps.runLearningReview || (await import('../../lib/contentPlan/learningReview.js')).runLearningReview;
      const summary = await run(await pool(), { log: (m) => console.log(`[learning-review] ${m}`) });
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('[internal:content-plan/learning-tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    } finally {
      busy.learning = false;
    }
  });
  return router;
}

export default createContentPlanTickRouter;

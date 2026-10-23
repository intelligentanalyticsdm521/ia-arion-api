// routes/internal/configWatchTick.js - the config watch (lib/configWatch.js).
//
//   POST /internal/config-watch/tick  one run: read every app's /health config
//                                     block, update arion.config_watch_problem,
//                                     email Brandon once per new problem and once
//                                     when resolved. Rung hourly by arion-func's
//                                     configWatch timer.
//   GET  /internal/config-watch       the open problems (names and states only).
//
// Same key as every other /internal door (x-arion-ingest-key; fails closed). A
// run that cannot read its state or queue its email answers 500 after a
// [config-health] line, so the timer's run fails rather than reading as fine.
// Kill switch CONFIG_WATCH_DISABLED=true (the timer reads it too).

import { Router } from 'express';
import { requireIngestKey } from './seoAiTick.js';
import { runConfigWatch, createStore } from '../../lib/configWatch.js';
import { APP } from '../../lib/configHealth.js';

let running = false;

export function createConfigWatchRouter(deps = {}) {
  const router = Router();
  const getPool = deps.getPool || (async () => (await import('../../db/servicesPool.js')).getServicesPool());

  router.post('/tick', requireIngestKey, async (req, res) => {
    if (process.env.CONFIG_WATCH_DISABLED === 'true') return res.json({ ok: true, summary: { disabled: true, more: false } });
    if (running) return res.json({ ok: true, summary: { busy: true, more: false } });
    running = true;
    try {
      const pool = await getPool();
      const summary = await (deps.run || runConfigWatch)({ pool });
      res.json({ ok: true, summary });
    } catch (err) {
      console.error(`[config-health] ${APP}: the config watch run failed: ${err?.message || err}`);
      res.status(500).json({ error: { code: 'CONFIG_WATCH_FAILED', message: String(err?.message || err), status: 500 } });
    } finally {
      running = false;
    }
  });

  router.get('/', requireIngestKey, async (req, res) => {
    try {
      const rows = await createStore(await getPool()).openRows();
      res.json({ ok: true, open: rows.map((r) => ({ app: r.app, setting: r.setting_name, state: r.state, firstSeenAt: r.first_seen_at, alerted: Boolean(r.alerted_at) })) });
    } catch (err) {
      console.error(`[config-health] ${APP}: the config watch state could not be read: ${err?.message || err}`);
      res.status(500).json({ error: { code: 'CONFIG_WATCH_FAILED', message: String(err?.message || err), status: 500 } });
    }
  });

  return router;
}

export default createConfigWatchRouter;

// routes/internal/spamMonitorTick.js - POST /internal/spam-monitor/tick: the
// weekly spam summary to IA (lib/spamMonitor.js renderWeekly), rung on Monday
// mornings by arion-func's spamMonitorWeekly timer. Through the platform
// outbox (category owner_alerts; the drain asks the preference gate), once per
// week (a permanent once: key), to SPAM_MONITOR_IA_EMAIL, else
// SITE_REQUEST_NOTIFY_EMAIL. ON by default, for IA only (no business is
// mailed); kill switch SPAM_MONITOR_WEEKLY_DISABLED=true.
// Same key as every other /internal door (x-arion-ingest-key; fails closed).

import { Router } from 'express';
import { requireIngestKey } from './seoAiTick.js';
import { allSites, renderWeekly } from '../../lib/spamMonitor.js';
import { labels } from '../admin/spamMonitor.js';
import { queueNotification } from '../../lib/notifyQueue.js';
import { houseAgencyTenantId } from '../../lib/agency.js';

export function isoWeek(nowMs) {
  const d = new Date(nowMs);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-W${String(Math.ceil(((t - y) / 86400000 + 1) / 7)).padStart(2, '0')}`;
}

/** One run. Exported for the test. */
export async function runSpamWeekly(pool, { env = process.env, nowMs = Date.now(), platformPool = null, deps = {} } = {}) {
  if (env.SPAM_MONITOR_WEEKLY_DISABLED === 'true') return { sent: false, notes: ['The weekly spam summary is switched off.'] };
  const to = String(env.SPAM_MONITOR_IA_EMAIL || env.SITE_REQUEST_NOTIFY_EMAIL || '').trim();
  if (!to) return { sent: false, notes: ['No address for the weekly spam summary.'] };
  const report = await (deps.allSites || allSites)(pool, { nowMs, env });
  const { domains, names } = await (deps.labels || labels)(pool, platformPool, report.sites);
  const label = new Map(report.sites.map((s) => [String(s.siteId).toLowerCase(), [names.get(String(s.tenantId).toLowerCase()), domains.get(String(s.siteId).toLowerCase())].filter(Boolean).join(', ')]));
  const { subject, html, text } = renderWeekly(report, label);
  const week = isoWeek(nowMs);
  const r = await (deps.queue || queueNotification)({
    pool, tenantId: houseAgencyTenantId(env), to, categoryKey: 'owner_alerts', ruleKey: 'arion_spam_weekly',
    subject, bodyHtml: html, bodyText: text, sourceProduct: 'arion', dedupeKey: `once:spam-weekly:${week}`,
  });
  return { sent: r.status === 'queued', status: r.status, week, flagged: report.sites.filter((s) => s.flagged).length };
}

export function createSpamMonitorTickRouter(deps = {}) {
  const router = Router();
  router.post('/tick', requireIngestKey, async (req, res) => {
    try {
      const pool = deps.getPool ? await deps.getPool() : await (await import('../../db/servicesPool.js')).getServicesPool();
      let platformPool = null;
      try { platformPool = deps.getPlatformPool ? await deps.getPlatformPool() : await (await import('../../db/platformPool.js')).getPlatformPool(); } catch { platformPool = null; }
      const summary = await (deps.run || runSpamWeekly)(pool, { platformPool });
      res.json({ ok: true, summary: { ...summary, more: false } });
    } catch (err) {
      console.error('[internal:spam-monitor/tick]', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
    }
  });
  return router;
}

export default createSpamMonitorTickRouter;

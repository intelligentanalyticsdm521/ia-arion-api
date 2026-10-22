// routes/arion/spamSummary.js — Website > Overview's inquiries card line:
// "This month: 42 received · 31 spam stopped · 1 got through" (lib/spamMonitor.js).
//
//   GET /arion/sites/:siteId/spam-summary   { week, month, flagged, thresholds }
//
// Mounted in routes/arion.js under /sites/:siteId/spam-summary.

import { Router } from 'express';
import { siteSummary } from '../../lib/spamMonitor.js';

export const spamSummaryDeps = {
  getPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  loadSite: async (pool, tenantId, siteId) => (await import('../../lib/hosting/store.js')).loadSite(pool, tenantId, siteId),
  siteSummary,
};

const router = Router({ mergeParams: true });

router.get('/', async (req, res) => {
  try {
    const pool = await spamSummaryDeps.getPool();
    const site = await spamSummaryDeps.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    res.json({ data: await spamSummaryDeps.siteSummary(pool, site.site_id) });
  } catch (e) {
    console.error('[arion/spam-summary]', e);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: e.message, status: 500 } });
  }
});

export default router;

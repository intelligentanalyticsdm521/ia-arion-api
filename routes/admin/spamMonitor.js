// routes/admin/spamMonitor.js — IA's spam monitor (Brandon, 22 Oct 2026):
// every website's received / stopped (by reason) / passed / got through and
// leak rate, this week and this month, flagged when more than the setting got
// through in a month or the leak rate is over the setting ("Consider adding
// the extra robot check for this site"). lib/spamMonitor.js counts.
//
//   GET /admin/spam-monitor
//
// AUTH: middleware/requireFounder.js (the founder role or the founder token),
// like the site-requests queue beside it. Mounted at /admin in index.js.

import { Router } from 'express';
import sql from 'mssql';
import { requireFounder } from '../../middleware/requireFounder.js';
import { allSites, FLAG_WORDS } from '../../lib/spamMonitor.js';

export const spamMonitorDeps = {
  getPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  getPlatformPool: async () => (await import('../../db/platformPool.js')).getPlatformPool(),
  allSites,
};

/** Each site's address and its business's name (one IN query each). */
export async function labels(pool, platformPool, sites) {
  const domains = new Map();
  const names = new Map();
  const siteIds = [...new Set(sites.map((s) => String(s.siteId).toLowerCase()))];
  const tenantIds = [...new Set(sites.map((s) => String(s.tenantId).toLowerCase()))];
  if (siteIds.length) {
    const r = await pool.request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(siteIds))
      .query('SELECT site_id, domain FROM arion.site WHERE LOWER(CAST(site_id AS NVARCHAR(36))) IN (SELECT value FROM OPENJSON(@ids))');
    for (const row of r.recordset || []) domains.set(String(row.site_id).toLowerCase(), row.domain || null);
  }
  if (tenantIds.length && platformPool) {
    try {
      const r = await platformPool.request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(tenantIds))
        .query('SELECT tenant_id, name FROM core.tenants WHERE LOWER(CAST(tenant_id AS NVARCHAR(36))) IN (SELECT value FROM OPENJSON(@ids))');
      for (const row of r.recordset || []) names.set(String(row.tenant_id).toLowerCase(), row.name || null);
    } catch { /* names are a label; the numbers stand without them */ }
  }
  return { domains, names };
}

const router = Router();

router.get('/spam-monitor', requireFounder, async (req, res) => {
  try {
    const pool = await spamMonitorDeps.getPool();
    const report = await spamMonitorDeps.allSites(pool);
    let platformPool = null;
    try { platformPool = await spamMonitorDeps.getPlatformPool(); } catch { platformPool = null; }
    const { domains, names } = await labels(pool, platformPool, report.sites);
    res.json({
      data: {
        ...report,
        flagWords: FLAG_WORDS,
        sites: report.sites.map((s) => ({
          ...s,
          domain: domains.get(String(s.siteId).toLowerCase()) || null,
          businessName: names.get(String(s.tenantId).toLowerCase()) || null,
        })),
      },
    });
  } catch (e) {
    console.error('[admin/spam-monitor]', e);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: e.message, status: 500 } });
  }
});

export default router;

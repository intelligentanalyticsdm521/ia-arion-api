// routes/arion/seoDataCost.js — the agency's per-client "SEO data cost this
// month" (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md section 3,
// "Metering and tiers": "a per-client cost line on the agency's usage page").
//
//   GET /arion/agency/seo-data-cost?month=YYYY-MM
//
// What the data provider charged us for each client's SEO checks in the
// month (UTC), from arion.seo_feed_cost, by client and by site, split by what
// the checks were for. Brandon, 10 and 11 Oct 2026: this is our cost of
// providing the SEO add-on; it is carried in the add-on's price and is NEVER
// charged to a client or taken as credits. It is shown only to the agency, so
// the agency can see its margin.
//
// WHO SEES IT. Only an agency (the platform owner or an agency business,
// lib/agency.js), and only for the businesses it serves
// (resolveAgencyTenantId(client) === the caller). Anyone else gets
// { agency: false } and nothing else, so the Portal shows no card.

import { Router } from 'express';
import sql from 'mssql';

export const DATA_COST_WORDS = Object.freeze({
  title: 'SEO data cost this month',
  note: 'What the data provider charged us for each client\'s SEO checks (rank checks, AI answer checks). It is part of the SEO add-on price and is never charged to the client or taken as credits.',
  none: 'No SEO checks were bought this month.',
});

const PURPOSE_WORDS = Object.freeze({ rank: 'Rank checks', local_rank: 'Local rank checks', ai: 'AI answer checks', backlinks: 'Backlinks', keyword_data: 'Keyword data' });

/** 'YYYY-MM' -> [start, end) in UTC; anything else -> this month. Pure. */
export function monthWindow(month, now = new Date()) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  const y = m ? Number(m[1]) : now.getUTCFullYear();
  const mo = m ? Number(m[2]) - 1 : now.getUTCMonth();
  const valid = mo >= 0 && mo <= 11 && y >= 2020 && y <= 2100;
  const yy = valid ? y : now.getUTCFullYear();
  const mm = valid ? mo : now.getUTCMonth();
  const start = new Date(Date.UTC(yy, mm, 1));
  const end = new Date(Date.UTC(yy, mm + 1, 1));
  return { month: `${yy}-${String(mm + 1).padStart(2, '0')}`, start, end };
}

const round6 = (n) => Math.round(Number(n || 0) * 1e6) / 1e6;

/** Rows (tenant, site, domain, purpose, checks, usd) -> clients with sites. Pure. */
export function groupDataCost(rows, names = new Map()) {
  const clients = new Map();
  for (const r of rows || []) {
    const t = String(r.tenant_id).toUpperCase();
    const c = clients.get(t) || { tenantId: t, name: names.get(t) || null, usd: 0, checks: 0, sites: new Map() };
    const s = String(r.site_id).toUpperCase();
    const site = c.sites.get(s) || { siteId: s, domain: r.domain || null, usd: 0, checks: 0, byPurpose: [] };
    const usd = round6(r.usd);
    const checks = Number(r.checks || 0);
    site.usd = round6(site.usd + usd);
    site.checks += checks;
    site.byPurpose.push({ purpose: r.purpose || 'other', label: PURPOSE_WORDS[r.purpose] || 'Other checks', usd, checks });
    c.sites.set(s, site);
    c.usd = round6(c.usd + usd);
    c.checks += checks;
    clients.set(t, c);
  }
  return [...clients.values()]
    .map((c) => ({ ...c, sites: [...c.sites.values()].sort((a, b) => b.usd - a.usd) }))
    .sort((a, b) => b.usd - a.usd);
}

async function defaults() {
  const [{ getServicesPool }, agency, identity] = await Promise.all([
    import('../../db/servicesPool.js'),
    import('../../lib/agency.js'),
    import('../../lib/businessIdentityClient.js'),
  ]);
  return {
    getPool: getServicesPool,
    agencyOf: agency.resolveAgencyTenantId,
    isAgency: agency.isAgencyTenant,
    nameOf: async (tenantId) => {
      const id = await identity.getBusinessIdentity(tenantId);
      return id && id.found && id.name_source !== 'neutral' ? id.display_name : null;
    },
  };
}

/**
 * @param {object} [injected] test seam: { getPool, agencyOf, isAgency, nameOf, now }
 */
export function createSeoDataCostRouter(injected = null) {
  const router = Router();
  let depsPromise = injected ? Promise.resolve(injected) : null;
  const deps = () => (depsPromise ||= defaults());

  router.get('/agency/seo-data-cost', async (req, res) => {
    const caller = String(req.tenant?.tenantId || '').toUpperCase();
    try {
      const d = await deps();
      if (!caller || !(await d.isAgency(caller))) return res.json({ agency: false });
      const win = monthWindow(req.query?.month, d.now ? d.now() : new Date());
      const pool = await d.getPool();
      const r = await pool.request()
        .input('start', sql.DateTimeOffset, win.start)
        .input('end', sql.DateTimeOffset, win.end)
        .query(`/* seoDataCost:month */
          SELECT c.tenant_id, c.site_id, s.domain, c.purpose, checks = COUNT(*), usd = SUM(c.usd)
            FROM arion.seo_feed_cost c
            LEFT JOIN arion.site s ON s.site_id = c.site_id
           WHERE c.checked_at >= @start AND c.checked_at < @end
           GROUP BY c.tenant_id, c.site_id, s.domain, c.purpose`);
      const rows = r.recordset || [];
      // Only the businesses this agency serves (and itself).
      const tenants = [...new Set(rows.map((x) => String(x.tenant_id).toUpperCase()))];
      const mine = new Set();
      for (const t of tenants) {
        if (t === caller || String(await d.agencyOf(t)).toUpperCase() === caller) mine.add(t);
      }
      const kept = rows.filter((x) => mine.has(String(x.tenant_id).toUpperCase()));
      const names = new Map();
      for (const t of mine) names.set(t, await d.nameOf(t).catch(() => null));
      const clients = groupDataCost(kept, names);
      res.json({
        agency: true,
        month: win.month,
        totalUsd: round6(clients.reduce((a, c) => a + c.usd, 0)),
        clients,
        words: DATA_COST_WORDS,
      });
    } catch (e) {
      console.error('[arion/agency/seo-data-cost]', e);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'The SEO data cost could not be read just now.', status: 500 } });
    }
  });

  return router;
}

export default createSeoDataCostRouter;

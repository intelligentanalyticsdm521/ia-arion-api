// routes/arion/seoFeed.js — the per-site switch for our own rank checks
// (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3, 4, 5.2).
//
//   GET /seo/feed/switch?siteId=   whether rank checks are on for the site, the
//                                  next pull day, whether the data feed account
//                                  is set up (and the plain sentence when it is
//                                  not), the last few History rows; for the
//                                  agency, this month's data bill and the cap
//   PUT /seo/feed/switch           { siteId, on } flips arion.site.seo_feed_on
//                                  and records who flipped it (on the site row
//                                  and as a History row)
//
// GATE. Mounted in routes/arion.js under /seo, behind requireSeoAddon(), which
// names the catalog key arion_seo_rankings for /feed (SEO_ROUTE_FEATURES); the
// PUT is a write. Switching rank checks on spends the agency's money (the data
// bill is carried in the add-on's price, never charged to a client), so only
// the agency may flip it: the agency on its own site, or the agency acting for
// a client (the same rule as the AI spend cap in routes/arion.js). A client's
// own team sees the switch and the next pull day, not the bill.
//
// Production sites start OFF (migration 081). Nothing is bought here: the
// switch only lets the rank-check timer (arion-func) buy checks for the site.
import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { attachAgencyContext, agencyTenantIdOf, isAgencyCaller } from '../../lib/agency.js';
import { businessDisplayName } from '../../lib/businessIdentityClient.js';
import { feedConfig, FEED_NOT_CONFIGURED_MESSAGE } from '../../lib/serpFeed.js';
import { monthCapFor, monthCostUsd } from '../../lib/seoFeedCost.js';
import { nextPullDay, tierFeed, intervalDaysFor } from '../../lib/seoFeedPlan.js';

export const FEED_FEATURE = 'arion_seo_rankings';
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });

/** The words the switch shows. */
export const SWITCH_WORDS = Object.freeze({
  off: 'Rank checks: off',
  on: 'Rank checks: on',
  offExplained: 'Rank checks are off for this website. Nothing is checked until they are switched on.',
  onExplained: "Rank checks are on. Each check buys data at the add-on's price.",
});

/** The real database reads and writes; tests hand in a fake. */
export function createSeoFeedRepo({ getPool = getServicesPool } = {}) {
  return {
    async site(tenantId, siteId) {
      const pool = await getPool();
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .query(`
          SELECT site_id, tenant_id, domain, seo_addon_tier, seo_feed_on, seo_feed_month_cap_usd,
                 seo_feed_switched_at, seo_feed_switched_by
            FROM arion.site
           WHERE tenant_id = @tenantId AND site_id = @siteId`);
      return r.recordset?.[0] || null;
    },
    async monthCost(siteId, now) {
      return monthCostUsd(await getPool(), siteId, now);
    },
    async lastPostedAt(tenantId, siteId) {
      const pool = await getPool();
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .query(`SELECT MAX(posted_at) AS last_posted_at FROM arion.seo_feed_task WHERE tenant_id = @tenantId AND site_id = @siteId`);
      return r.recordset?.[0]?.last_posted_at || null;
    },
    async history(tenantId, siteId, limit = 10) {
      const pool = await getPool();
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('limit', sql.Int, limit)
        .query(`
          SELECT TOP (@limit) kind, detail_plain, checks, usd, by_label, happened_at
            FROM arion.seo_feed_history
           WHERE tenant_id = @tenantId AND site_id = @siteId
           ORDER BY happened_at DESC, history_id DESC`);
      return r.recordset || [];
    },
    /** Flip the switch and write the History row in one transaction. Returns { changed }. */
    async setSwitch(tenantId, siteId, on, { byUserId, byLabel, detail }) {
      const pool = await getPool();
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        const u = await new sql.Request(tx)
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, siteId)
          .input('on', sql.Bit, on ? 1 : 0)
          .input('byUserId', sql.UniqueIdentifier, byUserId || null)
          .input('byLabel', sql.NVarChar(400), byLabel || null)
          .query(`
            UPDATE arion.site
               SET seo_feed_on = @on,
                   seo_feed_switched_at = SYSDATETIMEOFFSET(),
                   seo_feed_switched_by = @byLabel,
                   seo_feed_switched_by_user_id = @byUserId
             WHERE tenant_id = @tenantId AND site_id = @siteId AND seo_feed_on <> @on`);
        const changed = (u.rowsAffected?.[0] || 0) > 0;
        if (changed) {
          await new sql.Request(tx)
            .input('tenantId', sql.UniqueIdentifier, tenantId)
            .input('siteId', sql.UniqueIdentifier, siteId)
            .input('kind', sql.NVarChar(20), on ? 'switched_on' : 'switched_off')
            .input('detail', sql.NVarChar(1000), detail)
            .input('byUserId', sql.UniqueIdentifier, byUserId || null)
            .input('byLabel', sql.NVarChar(400), byLabel || null)
            .query(`
              INSERT INTO arion.seo_feed_history (tenant_id, site_id, kind, detail_plain, by_user_id, by_label)
              VALUES (@tenantId, @siteId, @kind, @detail, @byUserId, @byLabel)`);
        }
        await tx.commit();
        return { changed };
      } catch (err) {
        try { await tx.rollback(); } catch { /* already rolled back */ }
        throw err;
      }
    },
  };
}

/** May this caller flip the switch (and see the bill)? The agency only. */
export function mayFlip(req) {
  return !!(req.isFounderActingOnClient || req.isAgencyCaller || isAgencyCaller(req));
}

/** "Brandon Sheriff", or "<agency> — Brandon Sheriff" when the agency acted for a client. */
export async function flippedByLabel(req, { agencyName = businessDisplayName } = {}) {
  const person = String(req.platformUser?.displayName || req.platformUser?.email || 'Someone on the team').slice(0, 200);
  if (!req.isFounderActingOnClient) return person;
  let org = null;
  try { org = await agencyName(agencyTenantIdOf(req)); } catch { org = null; }
  return org ? `${String(org).slice(0, 180)} — ${person}` : person;
}

const money = (n) => Math.round(Number(n || 0) * 100) / 100;

/** The GET body. Pure (given what the repo read). */
export function shapeSwitch({ site, configured, lastPostedAt, history, canSeeBill, monthUsd, now }) {
  const on = !!(site.seo_feed_on === true || site.seo_feed_on === 1);
  const plan = tierFeed(site.seo_addon_tier);
  const cfg = configured;
  const body = {
    siteId: site.site_id,
    on,
    label: on ? SWITCH_WORDS.on : SWITCH_WORDS.off,
    explained: !cfg.ok ? FEED_NOT_CONFIGURED_MESSAGE : on ? SWITCH_WORDS.onExplained : SWITCH_WORDS.offExplained,
    configured: cfg.ok,
    notConfiguredMessage: cfg.ok ? null : FEED_NOT_CONFIGURED_MESSAGE,
    tier: plan ? String(site.seo_addon_tier).toLowerCase() : null,
    cadence: plan ? plan.cadence : null,
    everyDays: plan ? intervalDaysFor(site.seo_addon_tier, 'tier') : null,
    keywordsCovered: plan ? plan.keywords : null,
    enginesCovered: plan ? plan.engines.length : null,
    nextPullDay: on && cfg.ok && plan ? nextPullDay(site.seo_addon_tier, lastPostedAt, now) : null,
    lastPulledAt: lastPostedAt ? new Date(lastPostedAt).toISOString() : null,
    switchedAt: site.seo_feed_switched_at ? new Date(site.seo_feed_switched_at).toISOString() : null,
    switchedBy: site.seo_feed_switched_by || null,
    canSwitch: canSeeBill,
    history: (history || []).map((h) => ({
      kind: h.kind, detail: h.detail_plain, checks: h.checks ?? null,
      ...(canSeeBill ? { usd: h.usd === null || h.usd === undefined ? null : Number(h.usd) } : {}),
      by: h.by_label || null, at: h.happened_at ? new Date(h.happened_at).toISOString() : null,
    })),
  };
  if (canSeeBill) {
    const cap = monthCapFor(site);
    body.monthCostUsd = money(monthUsd);
    body.monthCostExact = Number(monthUsd || 0);
    body.capUsd = cap.capUsd;
    body.capSource = cap.source;
    body.billWords = 'What we paid for this website\'s data this month. It is part of the add-on\'s price and is never charged to the client.';
  }
  return body;
}

/**
 * @param {object} [deps] { repo, env, now, agencyContext, agencyName, log }
 */
export function createSeoFeedRouter(deps = {}) {
  const repo = deps.repo || createSeoFeedRepo();
  const now = deps.now || (() => new Date());
  const env = deps.env || process.env;
  const log = deps.log || console;
  const router = Router();
  router.use(deps.agencyContext || attachAgencyContext());

  async function load(req, res, siteId) {
    const tenantId = req.tenant?.tenantId;
    if (!siteId) { bad(res, 400, 'MISSING_PARAM', 'siteId required'); return null; }
    if (!GUID_RE.test(String(siteId))) { bad(res, 400, 'VALIDATION_ERROR', 'siteId must be a GUID'); return null; }
    if (req.seoFeature && req.seoFeature.key !== FEED_FEATURE) {
      bad(res, 403, 'feature_not_in_plan', 'This needs the SEO add-on\'s rankings.');
      return null;
    }
    const site = await repo.site(tenantId, String(siteId));
    if (!site) { bad(res, 404, 'NOT_FOUND', 'Site not found'); return null; }
    return site;
  }

  async function answer(req, site) {
    const tenantId = req.tenant?.tenantId;
    const canSeeBill = mayFlip(req);
    const [lastPostedAt, history, monthUsd] = await Promise.all([
      repo.lastPostedAt(tenantId, site.site_id),
      repo.history(tenantId, site.site_id, 10),
      canSeeBill ? repo.monthCost(site.site_id, now()) : Promise.resolve(null),
    ]);
    return shapeSwitch({ site, configured: feedConfig(env), lastPostedAt, history, canSeeBill, monthUsd, now: now().getTime() });
  }

  router.get('/switch', async (req, res) => {
    try {
      const site = await load(req, res, req.query.siteId);
      if (!site) return undefined;
      return res.json(await answer(req, site));
    } catch (err) {
      log.error?.('[arion/seo/feed/switch GET]', err);
      return bad(res, 500, 'INTERNAL_ERROR', 'The rank check switch could not be read.');
    }
  });

  router.put('/switch', async (req, res) => {
    try {
      const { siteId, on } = req.body || {};
      if (typeof on !== 'boolean') return bad(res, 400, 'VALIDATION_ERROR', 'on must be true or false');
      const site = await load(req, res, siteId);
      if (!site) return undefined;
      if (!mayFlip(req)) {
        return bad(res, 403, 'FORBIDDEN', 'Only your agency can switch rank checks on or off for this website.');
      }
      const byLabel = await flippedByLabel(req, { agencyName: deps.agencyName });
      const domain = site.domain || 'this website';
      const detail = on
        ? `Rank checks switched on for ${domain} by ${byLabel}.`
        : `Rank checks switched off for ${domain} by ${byLabel}. Nothing more is bought for it until they are switched on again.`;
      const userId = GUID_RE.test(String(req.platformUser?.userId || '')) ? req.platformUser.userId : null;
      const { changed } = await repo.setSwitch(req.tenant.tenantId, site.site_id, on, { byUserId: userId, byLabel, detail });
      const fresh = (await repo.site(req.tenant.tenantId, site.site_id)) || site;
      return res.json({ ...(await answer(req, fresh)), changed });
    } catch (err) {
      log.error?.('[arion/seo/feed/switch PUT]', err);
      return bad(res, 500, 'INTERNAL_ERROR', 'The rank check switch could not be changed.');
    }
  });

  return router;
}

export default createSeoFeedRouter();

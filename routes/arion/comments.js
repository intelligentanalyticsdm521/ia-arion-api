// routes/arion/comments.js - the website's "Allow comments" switch, off by
// default (Settings > ARION > Publishing, 11 Nov 2026).
//
// Brandon, 11 Nov 2026: "They shouldn't even have comments on at all ... make
// sure our inhouse software has this flagged for turning it off automatically
// and then make sure posts are defaulted to off unless they turn them on."
//
//   GET /arion/sites/:siteId/comments   the switch (who flipped it, when), what
//                                       the website holds now (when it answers),
//                                       and the last few things the platform did.
//   PUT /arion/sites/:siteId/comments   { allowComments: true|false } - a business
//                                       admin. Saved on the site row FIRST (the
//                                       business's choice is ours to keep), then
//                                       sent to the website, which closes or
//                                       opens and answers. A website that did not
//                                       take it is said in plain words, with
//                                       applied:false; the daily visit sends it
//                                       again (lib/websiteBuilder/commentsConfig.js).
//
// Mounted in routes/arion.js under /sites/:siteId.
import { Router } from 'express';
import sql from 'mssql';
import { requireArionTenantAdmin } from '../../middleware/requireArionTenantAdmin.js';
import { fetchCommentsConfig } from '../../lib/websiteBuilder/pageClient.js';
import {
  allowCommentsOf, pushSiteCommentsConfig, recentCommentsLog,
} from '../../lib/websiteBuilder/commentsConfig.js';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Test seam: production never changes these. */
export const commentsDeps = {
  getPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  loadSite: async (pool, tenantId, siteId) => {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query('SELECT TOP 1 * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
    return r.recordset?.[0] || null;
  },
  saveSwitch: async (pool, { tenantId, siteId, on, byLabel, byUserId }) => {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('on', sql.Bit, on ? 1 : 0)
      .input('byLabel', sql.NVarChar(400), byLabel || null)
      .input('byUserId', sql.UniqueIdentifier, byUserId || null)
      .query(`
        UPDATE arion.site
           SET allow_comments = @on,
               allow_comments_switched_at = SYSDATETIMEOFFSET(),
               allow_comments_switched_by = @byLabel,
               allow_comments_switched_by_user_id = @byUserId
         WHERE tenant_id = @tenantId AND site_id = @siteId AND allow_comments <> @on`);
    return { changed: (r.rowsAffected?.[0] || 0) > 0 };
  },
  fetchCommentsConfig,
  pushSiteCommentsConfig,
  recentCommentsLog,
  byLabel: async (req) => {
    const { flippedByLabel } = await import('./seoFeed.js');
    return flippedByLabel(req);
  },
};

const err = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });

/** What the Portal shows for the website's own state. Pure. */
export function publicWebsite(r) {
  if (!r) return null;
  if (!r.ok) {
    return {
      reached: false,
      problem: r.error === 'not_found'
        ? 'Your website runs an older version of our plugin, which does not know this setting yet. It updates itself; until then the setting is kept here and sent again every day.'
        : r.error === 'site_not_connected' || r.error === 'no_domain_for_site'
          ? 'Your website is not connected yet, so the setting is kept here and sent when it is.'
          : 'We could not reach your website just now. The setting is kept here and sent again every day.',
    };
  }
  const d = r.data && typeof r.data === 'object' ? r.data : {};
  return {
    reached: true,
    allowComments: !!d.allow_comments,
    openItems: Number(d.open_items) || 0,
    pluginVersion: String(d.plugin_version || ''),
    lastEnforced: d.last_enforced
      ? { at: d.last_enforced.at || null, source: String(d.last_enforced.source || ''), closed: Number(d.last_enforced.closed) || 0, settingsFixed: Array.isArray(d.last_enforced.settings_fixed) ? d.last_enforced.settings_fixed : [] }
      : null,
    problem: null,
  };
}

/** The GET body. Pure (given what was read). */
export function shapeComments({ site, website, history }) {
  const isStatic = site?.publish_mode === 'static';
  return {
    siteId: site.site_id,
    allowComments: allowCommentsOf(site),
    switchedAt: site.allow_comments_switched_at ? new Date(site.allow_comments_switched_at).toISOString() : null,
    switchedBy: site.allow_comments_switched_by || null,
    staticSite: isStatic,
    website: isStatic ? null : publicWebsite(website),
    history: (history || []).map((h) => ({
      source: h.source,
      outcome: h.outcome,
      allowComments: !!h.allow_comments,
      closed: Number(h.closed_count) || 0,
      settingsFixed: h.settings_fixed ? String(h.settings_fixed).split(',') : [],
      detail: h.detail_plain || null,
      by: h.by_label || null,
      at: h.happened_at ? new Date(h.happened_at).toISOString() : null,
    })),
  };
}

export function createCommentsRouter(deps = commentsDeps) {
  const router = Router({ mergeParams: true });

  async function withSite(req, res) {
    const siteId = String(req.params.siteId || '');
    if (!GUID_RE.test(siteId)) { err(res, 400, 'VALIDATION_ERROR', 'That website reference is not valid.'); return null; }
    const pool = await deps.getPool();
    const site = await deps.loadSite(pool, req.tenant.tenantId, siteId);
    if (!site) { err(res, 404, 'NOT_FOUND', 'We could not find that website on your account.'); return null; }
    return { pool, site };
  }

  router.get('/comments', async (req, res) => {
    try {
      const ctx = await withSite(req, res);
      if (!ctx) return undefined;
      const isStatic = ctx.site.publish_mode === 'static';
      const [website, history] = await Promise.all([
        isStatic ? Promise.resolve(null) : deps.fetchCommentsConfig(ctx.site),
        deps.recentCommentsLog(ctx.pool, { tenantId: req.tenant.tenantId, siteId: ctx.site.site_id, limit: 5 }),
      ]);
      return res.json({ data: shapeComments({ site: ctx.site, website, history }) });
    } catch (e) {
      console.error('[arion/comments GET]', e);
      return err(res, 500, 'INTERNAL_ERROR', 'The comments setting could not be read.');
    }
  });

  router.put('/comments', requireArionTenantAdmin, async (req, res) => {
    const on = req.body?.allowComments;
    if (typeof on !== 'boolean') return err(res, 400, 'VALIDATION_ERROR', 'allowComments must be true or false.');
    const extra = Object.keys(req.body || {}).filter((k) => k !== 'allowComments');
    if (extra.length) return err(res, 400, 'NOT_A_SETTING', `We do not set "${extra[0]}" here.`);
    try {
      const ctx = await withSite(req, res);
      if (!ctx) return undefined;
      const byLabel = await deps.byLabel(req);
      const byUserId = GUID_RE.test(String(req.platformUser?.userId || '')) ? req.platformUser.userId : null;
      const { changed } = await deps.saveSwitch(ctx.pool, {
        tenantId: req.tenant.tenantId, siteId: ctx.site.site_id, on, byLabel, byUserId,
      });
      const fresh = (await deps.loadSite(ctx.pool, req.tenant.tenantId, ctx.site.site_id)) || { ...ctx.site, allow_comments: on };
      if (allowCommentsOf(fresh) !== on) {
        // The row did not take it: never a green tick.
        return err(res, 500, 'NOT_SAVED', 'The comments setting did not save. Nothing was changed.');
      }

      const isStatic = fresh.publish_mode === 'static';
      let pushed = null;
      if (!isStatic) {
        pushed = await deps.pushSiteCommentsConfig(ctx.pool, fresh, { source: 'setting', byLabel, byUserId });
      }
      const history = await deps.recentCommentsLog(ctx.pool, { tenantId: req.tenant.tenantId, siteId: fresh.site_id, limit: 5 });
      const website = pushed ? (pushed.pushed ? { ok: true, data: pushed.site } : { ok: false, error: pushed.outcome === 'plugin_too_old' ? 'not_found' : pushed.outcome }) : null;
      const applied = isStatic || !!pushed?.pushed;
      return res.json({
        data: {
          ...shapeComments({ site: fresh, website, history }),
          changed,
          applied,
          message: applied
            ? (on ? 'Comments are on. Each post takes comments only when you switch them on for that post.' : 'Comments are off on your website.')
            : publicWebsite(website)?.problem || 'Saved here. Your website did not take it yet; it is sent again every day.',
        },
      });
    } catch (e) {
      console.error('[arion/comments PUT]', e);
      return err(res, 500, 'INTERNAL_ERROR', 'The comments setting could not be changed.');
    }
  });

  return router;
}

export default createCommentsRouter();

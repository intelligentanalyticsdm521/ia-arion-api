// routes/arion/seoCompetitorWrite.js - Competitors > Add, written to OUR table
// first (arion.seo_competitor, lib/seoOwn/competitorWrite.js) and to the old
// rank tracker beside it while the two run side by side (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 and 5.7). Moved
// here from routes/arion.js (replace means delete: the old handler is gone from
// there) so the write order can be tested with stand-ins, the way
// routes/arion/seoTracked.js does the keyword add.
//
//   POST /seo/competitors/add  { siteId, domain }
//
// ORDER. 1) Ours, first and on its own: the claim counts the site's active
// competitors and refuses past the plan's limit (lib/seoOwn/limits.js). Our
// rank timers check the active competitors in arion.seo_competitor, so a
// competitor added here is checked by our own checks. 2) The old rank tracker,
// only while the site has a project there and is NOT switched off it
// (lib/seoOwn/switchOff.js isSwitchedOff, via seoTracked.js vendorProjectId).
// Its failure never undoes ours; the answer says what happened in plain words
// that name no vendor.
//
// There is no competitor remove route (the Competitors page has no remove).
//
// Mounted in routes/arion.js after router.use('/seo', requireSeoAddon()), so
// the path keeps its catalog key (arion_seo_competitors).

import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import * as competitorWrite from '../../lib/seoOwn/competitorWrite.js';
import { competitorAddDecision, competitorLimitFor } from '../../lib/seoOwn/limits.js';
import { vendorProjectId } from './seoTracked.js';

export const WORDS = Object.freeze({
  added: (domain) => `${domain} is on your competitor list. Our own rank checks include it from their next check.`,
  already: (domain) => `${domain} is already on your competitor list.`,
  notWritten: 'The competitor could not be added just now. Try again in a few minutes.',
  badAddress: 'That does not look like a web address. Type the competitor\'s website, for example example.com.',
  oldNotSetUp: 'The old rank tracker is not set up for this website, so only our own checks watch this competitor.',
  oldFull: 'The old rank tracker already watches as many competitors as the plan allows, so it was not added there. Our own checks watch it.',
  oldNoEngine: 'The old rank tracker refused it: it has no search engine set up for this website.',
  oldUnreachable: 'The old rank tracker could not be reached, so it was not added there. Our own checks watch it.',
  oursFailedOldTook: 'The old rank tracker took it, but our own list could not be updated just now. Add it again in a few minutes so our own checks watch it too.',
});

/** The old tracker's refusal, in plain words (from its HTTP status, never its own text). */
export function oldTrackerRefusalWords(status) {
  const s = Number(status);
  let why;
  if (s === 400 || s === 422) why = 'it did not accept that web address';
  else if (s === 401 || s === 403) why = 'it would not let us in';
  else if (s === 404) why = 'it could not find this website';
  else if (s === 409) why = 'it already has that competitor';
  else if (s === 429) why = 'it is too busy right now';
  else if (s >= 500) why = 'it was not answering';
  else why = 'it gave no reason';
  return `The old rank tracker refused it: ${why}.`;
}

const err = (res, status, code, message, extra = {}) => res.status(status).json({ error: { code, message, status, ...extra } });

async function defaultLoadSite(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('SELECT * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
  return r.recordset?.[0] || null;
}

/**
 * The old rank tracker's add: its list (to skip a website it already has and
 * to hold the plan's limit, since it bills by its count), a search engine id,
 * then the add. Never throws; the answer names no vendor.
 * @returns {Promise<{ ok: boolean, already?: boolean, skipped?: string, status?: number|null, message?: string, result?: object }>}
 */
export async function addToOldTracker(oldRaw, { projectId, domain, limit }) {
  try {
    const listNow = await oldRaw('GET', `/competitors/site/${encodeURIComponent(projectId)}`);
    const watched = listNow?.ok && Array.isArray(listNow.data) ? listNow.data : null;
    if (watched && watched.some((c) => competitorWrite.sameWebsite(c?.url || c?.name || c?.domain, domain))) {
      return { ok: true, already: true };
    }
    if (watched && watched.length >= limit) return { ok: false, skipped: 'full', message: WORDS.oldFull };
    const positionsRaw = await oldRaw('GET', `/sites/${encodeURIComponent(projectId)}/positions`);
    const seId = Array.isArray(positionsRaw?.data) && positionsRaw.data[0]?.site_engine_id;
    if (!seId) return { ok: false, message: WORDS.oldNoEngine };
    const addRaw = await oldRaw('POST', `/sites/${encodeURIComponent(projectId)}/competitors?se_id=${encodeURIComponent(seId)}`, { url: domain });
    if (!addRaw?.ok) {
      console.warn(`[arion/seo/competitors/add] the old rank tracker refused the add: HTTP ${addRaw?.status} ${String(addRaw?.errorText || '').slice(0, 200)}`);
      return { ok: false, status: addRaw?.status ?? null, message: oldTrackerRefusalWords(addRaw?.status) };
    }
    return { ok: true, result: addRaw.data || {} };
  } catch (e) {
    console.warn('[arion/seo/competitors/add] the old rank tracker could not be reached:', e.message);
    return { ok: false, message: WORDS.oldUnreachable };
  }
}

/**
 * @param {object} [deps] test seams: { getPool, loadSite, cw, oldRaw(method, path, body) }
 *   cw: lib/seoOwn/competitorWrite.js (the writes to our table)
 */
export function createSeoCompetitorWriteRouter(deps = {}) {
  const router = Router();
  const getPool = deps.getPool || getServicesPool;
  const loadSite = deps.loadSite || defaultLoadSite;
  const cw = deps.cw || competitorWrite;
  const oldRaw = async () => deps.oldRaw || (await import('../../lib/seranking.js')).rawRequest;

  router.post('/seo/competitors/add', async (req, res) => {
    const tenantId = req.tenant?.tenantId;
    const { siteId, domain } = req.body || {};
    if (!siteId) return err(res, 400, 'MISSING_PARAM', 'siteId required');
    if (typeof domain !== 'string' || !domain.trim()) return err(res, 400, 'VALIDATION_ERROR', 'domain required');
    const clean = cw.cleanCompetitorDomain(domain);
    if (!clean) return err(res, 400, 'VALIDATION_ERROR', WORDS.badAddress);
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, siteId);
      if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
      const limit = competitorLimitFor(site.seo_addon_tier);
      if (limit <= 0) {
        const d = competitorAddDecision({ rung: site.seo_addon_tier, existing: 0 });
        return err(res, d.status, d.code, d.message, { limit: d.limit });
      }
      const projectId = vendorProjectId(site);

      // 1. Ours, first and on its own (the claim holds the plan's limit).
      let ours;
      try {
        ours = await cw.addOurCompetitor(pool, { tenantId, siteId, domain: clean, cap: limit, userId: req.user?.userId || null });
      } catch (e) {
        console.error('[arion/seo/competitors/add] our table write failed:', e.message);
        ours = { error: true, outcome: null, competitorId: null };
      }
      if (ours.outcome === 'full') {
        const d = competitorAddDecision({ rung: site.seo_addon_tier, existing: limit });
        return err(res, d.status, d.code, d.message, { limit: d.limit });
      }

      // 2. The old rank tracker, side by side, only while it is on for the site.
      let vendor;
      let vendorResult = null;
      if (!projectId) {
        vendor = site.se_ranking_project_id
          ? { ok: false, skipped: 'switched_off' }
          : { ok: false, skipped: 'not_set_up', message: WORDS.oldNotSetUp };
      } else {
        const { result, ...rest } = await addToOldTracker(await oldRaw(), { projectId, domain: clean, limit });
        vendor = rest;
        vendorResult = result || null;
      }

      if (ours.error && !vendor.ok) return err(res, 500, 'INTERNAL_ERROR', WORDS.notWritten);
      if (ours.outcome === 'exists' && (!vendor.ok || vendor.already)) {
        return err(res, 409, 'ALREADY_WATCHED', WORDS.already(clean));
      }
      if (!ours.error && vendorResult?.id != null) {
        await cw.stampVendorCompetitorId(pool, { tenantId, siteId, competitorId: ours.competitorId, vendorId: vendorResult.id })
          .catch((e) => console.warn('[arion/seo/competitors/add] the old id was not stamped:', e.message));
      }
      return res.json({
        ok: true,
        competitor: {
          id: vendorResult?.id ?? (ours.competitorId != null ? Number(ours.competitorId) : null),
          domain: clean,
          visibility: vendorResult?.visibility ?? null,
        },
        ours: ours.error ? { ok: false } : { ok: true, outcome: ours.outcome },
        vendor,
        message: ours.error ? WORDS.oursFailedOldTook : WORDS.added(clean),
      });
    } catch (e) {
      console.error('[arion/seo/competitors/add]', e);
      return err(res, 500, 'INTERNAL_ERROR', WORDS.notWritten);
    }
  });

  return router;
}

export default createSeoCompetitorWriteRouter;

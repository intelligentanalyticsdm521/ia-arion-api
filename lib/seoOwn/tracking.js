// lib/seoOwn/tracking.js — "is SEO tracking set up for this site?", answered
// from OUR tables first and SE Ranking's project id as the fallback (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 "Copy" and 5.7;
// run 3). The things that used to ask only `se_ranking_project_id` (the ARION
// onboarding checklist, the integrations status, the website overview's SEO
// flag; LUMEN's "not tracking any search terms" alert and OLIVER's onboarding
// status ask the same question in their own SQL) ask this instead, so a site
// on our tables never reads as "not set up" when its SE Ranking project goes.
//
// ON OUR TABLES: the site has at least one active keyword in arion.seo_keyword
// AND at least one reading of its own in arion.seo_position (any source: the
// moved history, kept current nightly, or our own checks). The rank pages and
// the Intelligence rank reports move on a stricter rule (a reading from our own
// checks; lib/seoOwn/rankRead.js hasOwnRankRows), because they show numbers;
// this answers only "is it set up".
//
// THE FALLBACK. Until the site's switch-off its SE Ranking project id still
// answers yes; once it is switched off (arion.site.seo_se_ranking_off_at,
// lib/seoOwn/switchOff.js) only our tables answer. Nothing that reads
// se_ranking_project_id is deleted.
//
// BEFORE MIGRATION 079 the tables are named only when they exist, so the answer
// is "not on our tables" and the fallback answers. The switch-off column
// (migration 085) is named only when it exists, so before 085 no site is
// switched off.
import sql from 'mssql';
import { isSwitchedOff } from './switchOff.js';

/**
 * @returns {Promise<{ keywords: number, readings: boolean, onOurTables: boolean }>}
 */
export async function readSeoTrackingState(pool, { tenantId, siteId }) {
  if (!siteId) return { keywords: 0, readings: false, onOurTables: false };
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`/* tracking:state */
      DECLARE @off BIT = 0;
      IF COL_LENGTH(N'arion.site', N'seo_se_ranking_off_at') IS NOT NULL
        EXEC sys.sp_executesql
          N'SELECT @o = CASE WHEN seo_se_ranking_off_at IS NOT NULL THEN 1 ELSE 0 END FROM arion.site WHERE tenant_id = @t AND site_id = @s',
          N'@t UNIQUEIDENTIFIER, @s UNIQUEIDENTIFIER, @o BIT OUTPUT', @t = @tenantId, @s = @siteId, @o = @off OUTPUT;
      IF OBJECT_ID(N'arion.seo_keyword', N'U') IS NOT NULL AND OBJECT_ID(N'arion.seo_position', N'U') IS NOT NULL
        SELECT keywords = (SELECT COUNT(*) FROM arion.seo_keyword
                            WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active'),
               readings = CASE WHEN EXISTS (SELECT 1 FROM arion.seo_position
                                             WHERE tenant_id = @tenantId AND site_id = @siteId AND competitor_domain IS NULL)
                               THEN 1 ELSE 0 END,
               switched_off = @off
      ELSE SELECT keywords = 0, readings = 0, switched_off = @off`);
  const row = r.recordset?.[0] || {};
  const keywords = Number(row.keywords || 0);
  const readings = !!Number(row.readings || 0);
  return { keywords, readings, onOurTables: keywords > 0 && readings, switchedOff: !!Number(row.switched_off || 0) };
}

/** Where tracking is answered from: 'ours', 'se_ranking' (the fallback) or null. Pure. */
export function trackingSource(state, seRankingProjectId) {
  if (state?.onOurTables) return 'ours';
  if (seRankingProjectId) return 'se_ranking';
  return null;
}

/**
 * The state and its source for one site row; never throws (a failed read of
 * our tables falls back to the SE Ranking id, as before).
 * @param {object} site  an arion.site row (site_id, tenant_id, se_ranking_project_id)
 */
export async function seoTrackingFor(pool, site, { tenantId } = {}) {
  if (!site) return { tracking: false, source: null, state: null };
  let state = null;
  try {
    state = await readSeoTrackingState(pool, { tenantId: tenantId || site.tenant_id, siteId: site.site_id });
  } catch (e) {
    console.warn('[seoTracking] our tables could not be read; the earlier project id answers:', e.message);
  }
  // Switched off: from the row when the caller read the column, else from
  // arion.site itself (the checklist and the integrations status read only
  // their own columns), so the project id never answers after the switch-off.
  const off = isSwitchedOff(site) || !!state?.switchedOff;
  const source = trackingSource(state, off ? null : site.se_ranking_project_id);
  return { tracking: source !== null, source, state };
}

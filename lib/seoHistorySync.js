// lib/seoHistorySync.js — the nightly copy of SE Ranking's daily readings into
// our own table during the side by side month (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 and 5.7; run 2's
// notDone "keeping our tables current with SE Ranking during the side by side
// month").
//
// SE Ranking keeps reading every site every day until its switch-off, and
// arion-func's Market Monitor capture (03:17 UTC) stores those readings in
// arion.se_ranking_position_history. The run-1 mapping (lib/seoHistoryMap.js)
// moves them into arion.seo_position on mapped keyword and engine ids. This
// file runs that mapping as an apply, every night (arion-func 03:40 UTC rings
// POST /internal/seo-history-sync/tick), so the moved line does not stop on the
// day of the lead session's hand run.
//
// WHICH SITES. Only a site that has ALREADY moved: it has an engine map
// (arion.seo_se_ranking_engine) AND readings moved from the history
// (arion.seo_position, source 'se_ranking_history'). Both are written only by
// the lead session's hand run of scripts/_map_seranking_history.mjs --apply, on
// Brandon's word. A site that has never been moved is never touched here. A
// site switched off SE Ranking (arion.site.seo_se_ranking_off_at,
// lib/seoOwn/switchOff.js) is left out: the side by side month is over for it.
//
// NEVER A FIRST MAPPING, NEVER AN ENGINE MAP. The plan's engine maps are
// dropped before the apply: an engine the hand run did not map stays unmapped
// and its readings stay held (counted), exactly as the hand run left them. New
// keywords the site added in SE Ranking since are mapped by the same keyword
// rules (an existing keyword by id or text first, so a keyword our own add wrote
// is stamped, not doubled).
//
// IDEMPOTENT. Every insert is guarded by its natural key, and a reading by its
// history_id (unique index UX_seo_position_history_row): a second run the same
// night moves nothing.
//
// THE HISTORY. One row per site per run in arion.seo_feed_history, kind
// 'history_synced' (migration 084), with the readings copied in; the Rankings
// page's History shows it. Its words name no vendor.
//
// MONEY. Nothing here calls SE Ranking or any data feed: it reads one table of
// ours and writes others.
import sql from 'mssql';
import { readSnapshot, buildPlan, applyPlan } from './seoHistoryMap.js';
import { isSwitchedOff } from './seoOwn/switchOff.js';

export const HISTORY_KIND = 'history_synced';

/**
 * The nightly copy reads and moves only the readings of the last this-many
 * days (lib/seoHistoryMap.js readSnapshot / applyPlan `since`). A night that
 * failed is caught up by the next one as long as it runs within the window;
 * older readings are the hand run's (scripts/_map_seranking_history.mjs reads
 * the whole history). D-SEO-DAILY-RANK-READINGS-STOPPED (10 Dec 2026): reading
 * every site's whole history each night crossed production's 30 s request
 * timeout from 8 Dec, so every site failed and nothing was copied.
 */
export const NIGHTLY_WINDOW_DAYS = 14;
/** Readings moved per statement at night: each INSERT stays well inside the request timeout (2,000 took 3 s on production's biggest site). */
export const NIGHTLY_BATCH = 2000;

/** The first day inside the nightly window, as YYYY-MM-DD (UTC). */
export function nightlySince(now = new Date(), days = NIGHTLY_WINDOW_DAYS) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

/** The words one History row says (plain, no vendor name). */
export function historyWords(written) {
  const n = Number(written?.positions || 0);
  const k = Number(written?.keywords || 0);
  const kw = k ? ` ${k} keyword${k === 1 ? '' : 's'} added from it.` : '';
  if (!n) return `Nightly copy from the earlier tracker: nothing new to copy.${kw}`;
  return `Nightly copy from the earlier tracker: ${n} new reading${n === 1 ? '' : 's'} copied in.${kw}`;
}

/**
 * The sites already moved: an engine map and moved history readings, both
 * written by the hand run. Before migration 079 the answer is no sites.
 */
export async function readMovedSites(pool) {
  const r = await pool.request().query(`/* historySync:moved_sites */
    IF OBJECT_ID(N'arion.seo_se_ranking_engine', N'U') IS NOT NULL AND OBJECT_ID(N'arion.seo_position', N'U') IS NOT NULL
      SELECT m.site_id, MIN(CAST(m.tenant_id AS NVARCHAR(36))) AS tenant_id
        FROM arion.seo_se_ranking_engine m
       WHERE EXISTS (SELECT 1 FROM arion.seo_position p
                      WHERE p.site_id = m.site_id AND p.source = N'se_ranking_history')
       GROUP BY m.site_id`);
  return r.recordset || [];
}

/** Drop what only the hand run may write: engine maps (the first mapping). */
export function nightlyPlan(plan) {
  return { ...plan, engineMaps: [], counts: { ...plan.counts, enginesToMap: 0 } };
}

async function writeHistory(pool, { tenantId, siteId, written }) {
  await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('kind', sql.NVarChar(20), HISTORY_KIND)
    .input('detail', sql.NVarChar(1000), historyWords(written))
    .input('checks', sql.Int, Number(written?.positions || 0))
    .query(`/* historySync:history */
      INSERT INTO arion.seo_feed_history (tenant_id, site_id, kind, detail_plain, checks, usd, by_label)
      VALUES (@tenantId, @siteId, @kind, @detail, @checks, NULL, NULL)`);
}

/**
 * One nightly run.
 * @param {object} pool  an mssql pool (or a stand-in with .request())
 * @param {object} [opts] { log, siteIds (limit to these, for a test), batch,
 *        now (the run's clock), windowDays (default NIGHTLY_WINDOW_DAYS) }
 * @returns {Promise<{ sites, copied, keywordsAdded, failed, perSite }>}
 */
export async function runNightlyHistorySync(pool, { log = () => {}, siteIds = null, batch = NIGHTLY_BATCH, now = new Date(), windowDays = NIGHTLY_WINDOW_DAYS } = {}) {
  const only = siteIds ? new Set(siteIds.map((s) => String(s).toUpperCase())) : null;
  const since = nightlySince(now, windowDays);
  const moved = (await readMovedSites(pool)).filter((s) => !only || only.has(String(s.site_id).toUpperCase()));
  const summary = { sites: moved.length, copied: 0, keywordsAdded: 0, failed: 0, switchedOff: 0, perSite: [] };
  for (const s of moved) {
    const siteId = String(s.site_id);
    try {
      const row = (await pool.request().input('siteId', sql.UniqueIdentifier, siteId)
        .query('/* historySync:site */ SELECT * FROM arion.site WHERE site_id = @siteId')).recordset?.[0];
      if (isSwitchedOff(row)) {
        summary.switchedOff += 1;
        summary.perSite.push({ siteId, skipped: 'switched_off' });
        continue;
      }
      const snap = await readSnapshot(pool, { siteId, since });
      // mapEngines false: no engine map is planned, so keywords and readings
      // are planned only on the engines the hand run mapped (a keyword read
      // only on an unmapped engine is held, never created).
      const plan = nightlyPlan(buildPlan(snap, { engineLists: null, mapEngines: false }));
      const written = await applyPlan(pool, plan, { batch, log, since });
      await writeHistory(pool, { tenantId: s.tenant_id, siteId, written });
      summary.copied += written.positions;
      summary.keywordsAdded += written.keywords;
      summary.perSite.push({ siteId, copied: written.positions, keywordsAdded: written.keywords, held: plan.counts.held });
      log(`site ${siteId}: ${written.positions} readings copied, ${written.keywords} keywords added`);
    } catch (e) {
      summary.failed += 1;
      summary.perSite.push({ siteId, error: e.message.slice(0, 200) });
      log(`site ${siteId}: the nightly copy failed: ${e.message}`);
    }
  }
  return summary;
}

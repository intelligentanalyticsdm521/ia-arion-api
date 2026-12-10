// lib/seoOwn/switchOff.js — switching one site off SE Ranking (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 5.7 and 8; Brandon's
// decisions of 11 Oct 2026: one ship, the two systems side by side for a month
// in production, then the switch-off site by site; SE Ranking is cancelled by
// 1 Jan 2027).
//
// BUILT, NEVER RUN BY AN AGENT. scripts/_seo_switch_off_site.mjs is the only
// caller; the lead session runs it on Brandon's word.
//
// WHAT IT CHECKS: that our own tables serve every SEO page for the site, so
// nothing on the Portal, in LUMEN's alerts or in OLIVER's onboarding changes
// when the SE Ranking project goes (scope section 8, Phase 3):
//   keywords   the site has active keywords in arion.seo_keyword
//   readings   our own rank checks (source 'feed') have read the site in the
//              last 35 days, and our first one is at least 28 days old (the
//              side by side month)
//   audit      a crawl of ours finished in the last 35 days
//   links      a link check of ours (arion.seo_link_snapshot, the site's own
//              domain) in the last 120 days (backlinks are quarterly on Growth;
//              Bing's free read is weekly on every rung and is the only link
//              check Starter and Essentials have)
//   ai         on Growth and Authority: an AI answer check of ours in the last
//              35 days; on Starter and Essentials there are no AI checks, so it
//              passes and says why
//
// WHAT IT WRITES. A dry run writes NOTHING (with record: true it writes one
// arion.seo_switch_off row marked dry_run, for the record). apply: true writes
// the arion.seo_switch_off row and, only when every check passed, sets
// arion.site.seo_se_ranking_off_at / _by (the flag the SEO routes read to stop
// passing on to SE Ranking), both in one transaction. It never calls SE
// Ranking, never deletes a project and never touches se_ranking_project_id:
// it prints the project id for the lead to delete by hand after the month.

import sql from 'mssql';

export const SWITCH_OFF_WINDOW_DAYS = 35;
export const SIDE_BY_SIDE_DAYS = 28;
export const LINK_WINDOW_DAYS = 120;
const AI_RUNGS = ['growth', 'authority'];
const FEED_LINK_RUNGS = ['growth', 'authority'];

/** Is the site switched off SE Ranking (answered from our tables only)? */
export function isSwitchedOff(site) {
  return !!(site && site.seo_se_ranking_off_at);
}

const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const daysBetween = (a, b) => Math.floor((new Date(b).getTime() - new Date(a).getTime()) / 86400000);

/**
 * The checks, from the counts read for the site. PURE.
 * @param {object} c   readSwitchOffFacts(...) output
 * @param {object} site { seo_addon_tier }
 * @param {Date} now
 * @returns {Array<{ key, label, passed, detail }>}
 */
export function evaluateChecks(c, site, now = new Date()) {
  const rung = String(site?.seo_addon_tier || '').trim().toLowerCase();
  const out = [];
  out.push({
    key: 'keywords', label: 'Keywords are in our tables',
    passed: c.activeKeywords > 0,
    detail: c.activeKeywords > 0 ? `${c.activeKeywords} active keywords.` : 'No active keywords in our tables.',
  });
  const firstAge = c.firstFeedDay ? daysBetween(c.firstFeedDay, now) : null;
  const readingsOk = c.recentFeedReadings > 0 && firstAge != null && firstAge >= SIDE_BY_SIDE_DAYS;
  out.push({
    key: 'readings', label: 'Our own rank checks read the site, side by side for a month',
    passed: readingsOk,
    detail: c.recentFeedReadings === 0
      ? `No reading from our own rank checks in the last ${SWITCH_OFF_WINDOW_DAYS} days.`
      : firstAge < SIDE_BY_SIDE_DAYS
        ? `Our first rank check was ${firstAge} days ago; the two run side by side for ${SIDE_BY_SIDE_DAYS} days first.`
        : `${c.recentFeedReadings} readings in the last ${SWITCH_OFF_WINDOW_DAYS} days; our first check was ${firstAge} days ago (${ymd(c.firstFeedDay)}).`,
  });
  out.push({
    key: 'audit', label: 'A site audit of ours finished recently',
    passed: !!c.lastAuditAt && daysBetween(c.lastAuditAt, now) <= SWITCH_OFF_WINDOW_DAYS,
    detail: c.lastAuditAt ? `Our last audit finished on ${ymd(c.lastAuditAt)}.` : 'No site audit of ours has finished.',
  });
  // Where the site's own link check comes from (lib/seoLinks/plan.js): Bing
  // Webmaster Tools' inbound links, free and weekly, on every rung with Bing
  // connected; the data feed only on Growth and Authority. An Essentials site
  // with no Bing read has no link check by any route, so the line says which.
  const linkSource = FEED_LINK_RUNGS.includes(rung)
    ? 'On this plan it comes from the data feed (quarterly on Growth, monthly on Authority) or from Bing Webmaster Tools (weekly).'
    : `On the ${rung || 'current'} plan it comes only from Bing Webmaster Tools (free, weekly, the site connected to Bing); the data feed's link checks are Growth and Authority only. The site's SEO History says when Bing did not answer.`;
  out.push({
    key: 'links', label: 'A link check of ours is on file',
    passed: c.linksInstalled && !!c.lastLinkDay && daysBetween(c.lastLinkDay, now) <= LINK_WINDOW_DAYS,
    detail: !c.linksInstalled
      ? 'Our link check tables (migration 083) are not on this database.'
      : c.lastLinkDay ? `Our last link check of the site's own domain was on ${ymd(c.lastLinkDay)}.` : `No link check of ours for the site's own domain. ${linkSource}`,
  });
  if (AI_RUNGS.includes(rung)) {
    out.push({
      key: 'ai', label: 'Our own AI answer checks read the site',
      passed: c.recentAiAnswers > 0,
      detail: c.recentAiAnswers > 0 ? `${c.recentAiAnswers} AI answers checked in the last ${SWITCH_OFF_WINDOW_DAYS} days.` : `No AI answer check of ours in the last ${SWITCH_OFF_WINDOW_DAYS} days.`,
    });
  } else {
    out.push({ key: 'ai', label: 'Our own AI answer checks read the site', passed: true, detail: `The ${rung || 'current'} plan has no AI answer checks, so there is nothing to move.` });
  }
  return out;
}

/** The site row the script works on, by id (the lead names the site). */
export async function readSite(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query(`
    SELECT site_id, tenant_id, domain, seo_addon_tier, se_ranking_project_id, seo_se_ranking_off_at, seo_se_ranking_off_by
      FROM arion.site WHERE site_id = @siteId`);
  return r.recordset?.[0] || null;
}

/** The counts behind the checks. Reads only. */
export async function readSwitchOffFacts(pool, site, now = new Date()) {
  const since = new Date(now.getTime() - SWITCH_OFF_WINDOW_DAYS * 86400000);
  const linkSince = new Date(now.getTime() - LINK_WINDOW_DAYS * 86400000);
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, site.tenant_id)
    .input('siteId', sql.UniqueIdentifier, site.site_id)
    .input('since', sql.Date, since)
    .input('linkSince', sql.Date, linkSince)
    .query(`
      SELECT
        active_keywords = (SELECT COUNT(*) FROM arion.seo_keyword WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active'),
        recent_feed_readings = (SELECT COUNT(*) FROM arion.seo_position WHERE tenant_id = @tenantId AND site_id = @siteId AND competitor_domain IS NULL AND source = N'feed' AND checked_for >= @since),
        first_feed_day = (SELECT MIN(checked_for) FROM arion.seo_position WHERE tenant_id = @tenantId AND site_id = @siteId AND competitor_domain IS NULL AND source = N'feed'),
        last_audit_at = (SELECT MAX(finished_at) FROM arion.seo_audit_run WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'finished'),
        recent_ai_answers = (SELECT COUNT(*) FROM arion.seo_ai_answer WHERE tenant_id = @tenantId AND site_id = @siteId AND source <> N'se_ranking_history' AND checked_for >= @since),
        links_installed = CASE WHEN OBJECT_ID(N'arion.seo_link_snapshot', N'U') IS NULL THEN 0 ELSE 1 END;
      IF OBJECT_ID(N'arion.seo_link_snapshot', N'U') IS NOT NULL
        EXEC sp_executesql N'SELECT last_link_day = MAX(checked_for) FROM arion.seo_link_snapshot WHERE tenant_id = @t AND site_id = @s AND is_own = 1 AND checked_for >= @ls',
          N'@t UNIQUEIDENTIFIER, @s UNIQUEIDENTIFIER, @ls DATE', @t = @tenantId, @s = @siteId, @ls = @linkSince;`);
  const sets = r.recordsets || [r.recordset || []];
  const a = sets[0]?.[0] || {};
  const b = sets[1]?.[0] || {};
  return {
    activeKeywords: Number(a.active_keywords || 0),
    recentFeedReadings: Number(a.recent_feed_readings || 0),
    firstFeedDay: a.first_feed_day || null,
    lastAuditAt: a.last_audit_at || null,
    recentAiAnswers: Number(a.recent_ai_answers || 0),
    linksInstalled: Number(a.links_installed) === 1,
    lastLinkDay: b.last_link_day || null,
  };
}

/**
 * Record the switch-off. A dry run without `record` writes nothing and returns
 * { written: false }. Everything else is one transaction: the
 * arion.seo_switch_off row, and (apply, every check passed) the site's flag.
 * @returns {Promise<{ written: boolean, switched: boolean, switchOffId?: string }>}
 */
export async function recordSwitchOff(pool, { site, requestedBy, checks, apply = false, record = false }) {
  const allPassed = checks.every((c) => c.passed);
  if (!apply && !record) return { written: false, switched: false };
  const switching = apply && allPassed;
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const ins = await new sql.Request(tx)
      .input('tenantId', sql.UniqueIdentifier, site.tenant_id)
      .input('siteId', sql.UniqueIdentifier, site.site_id)
      .input('by', sql.NVarChar(400), String(requestedBy).slice(0, 400))
      .input('dry', sql.Bit, apply ? 0 : 1)
      .input('passed', sql.Bit, allPassed ? 1 : 0)
      .input('checks', sql.NVarChar(sql.MAX), JSON.stringify(checks))
      .input('project', sql.NVarChar(50), site.se_ranking_project_id == null ? null : String(site.se_ranking_project_id))
      .input('switching', sql.Bit, switching ? 1 : 0)
      .query(`
        INSERT INTO arion.seo_switch_off (tenant_id, site_id, requested_by, dry_run, all_passed, checks_json, se_ranking_project_id, switched_at)
        OUTPUT inserted.switch_off_id
        VALUES (@tenantId, @siteId, @by, @dry, @passed, @checks, @project, CASE WHEN @switching = 1 THEN SYSDATETIMEOFFSET() ELSE NULL END)`);
    if (switching) {
      await new sql.Request(tx)
        .input('tenantId', sql.UniqueIdentifier, site.tenant_id)
        .input('siteId', sql.UniqueIdentifier, site.site_id)
        .input('by', sql.NVarChar(400), String(requestedBy).slice(0, 400))
        .query(`UPDATE arion.site SET seo_se_ranking_off_at = SYSDATETIMEOFFSET(), seo_se_ranking_off_by = @by
                 WHERE tenant_id = @tenantId AND site_id = @siteId AND seo_se_ranking_off_at IS NULL`);
    }
    await tx.commit();
    return { written: true, switched: switching, switchOffId: String(ins.recordset[0].switch_off_id) };
  } catch (err) {
    try { await tx.rollback(); } catch { /* already rolled back */ }
    throw err;
  }
}

/**
 * The whole path for one site: read, check, record. The script's body.
 * @returns {Promise<{ site, checks, allPassed, written, switched, alreadySwitched, projectId }>}
 */
export async function switchOffSite(pool, { siteId, requestedBy, apply = false, record = false, now = new Date() }) {
  const site = await readSite(pool, siteId);
  if (!site) { const e = new Error(`No site ${siteId} on this database.`); e.code = 'no_site'; throw e; }
  if (isSwitchedOff(site)) {
    return { site, checks: [], allPassed: true, written: false, switched: false, alreadySwitched: true, projectId: site.se_ranking_project_id ?? null };
  }
  const checks = evaluateChecks(await readSwitchOffFacts(pool, site, now), site, now);
  const allPassed = checks.every((c) => c.passed);
  const w = await recordSwitchOff(pool, { site, requestedBy, checks, apply, record });
  return { site, checks, allPassed, written: w.written, switched: w.switched, alreadySwitched: false, projectId: site.se_ranking_project_id ?? null, switchOffId: w.switchOffId || null };
}

export default { isSwitchedOff, evaluateChecks, readSite, readSwitchOffFacts, recordSwitchOff, switchOffSite, SWITCH_OFF_WINDOW_DAYS, SIDE_BY_SIDE_DAYS, LINK_WINDOW_DAYS };

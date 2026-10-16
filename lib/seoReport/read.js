// lib/seoReport/read.js — what one client's SEO report is made from, read from
// OUR tables only (migration 079 and on), plus the names and branding from the
// one business identity. lib/seoReport/build.js turns this into the report.
//
// Nothing here calls SE Ranking or the data feed, and nothing here writes.
// Every read is scoped by the site's own business (tenant_id) and the site.
//
//   rank      arion.seo_keyword + arion.seo_position, the period and the one
//             before it, through the rank pages' own parser (parsePositions,
//             computeAggregateStats), so a number here is the number the
//             Rankings page shows for the same days
//   audit     the latest finished crawl of ours on or before the period's end,
//             and the one before it (arion.seo_audit_run)
//   links     the site's own latest link check and link strength (ours)
//             (readOwnLinkCheck, readLinkStrength: the links run's tables,
//             migration 083, when they are on this database)
//   ai        arion.seo_ai_answer per AI engine for the period and the one
//             before (lib/seoOwn/aiEngineCards.js)
//
// BRANDING. The report goes out in the AGENCY's name: the agency that serves
// the client (lib/agency.js resolveAgencyTenantId: an agency's client -> its
// agency, an agency -> itself, a business with no agency -> the platform's
// owner), its business identity (name, phone, website, logo) and its brand kit
// colours. The client is named by its own business identity. No literal name.

import sql from 'mssql';
import { parsePositions, computeAggregateStats } from '../serankingParse.js';
import { readActiveKeywords, readOwnBlocks } from '../seoOwn/rankRead.js';
import { aiEnginesForRung } from '../seoOwn/engines.js';

const dayAfter = (s) => new Date(new Date(`${s}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);

async function rankFor(pool, { tenantId, siteId }, start, end, keywords) {
  const cur = await readOwnBlocks(pool, { tenantId, siteId, start, end, keywords });
  const list = parsePositions(cur.blocks, { rangeStart: start, rangeEnd: end, engineMetaById: cur.engineMetaById });
  return { keywords: list, stats: computeAggregateStats(list) };
}

/** The latest two finished crawls of ours on or before `end`. */
export async function readAuditPair(pool, { tenantId, siteId, end }) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('until', sql.Date, dayAfter(end))
    .query(`
      SELECT TOP 2 audit_run_id, score, pages_crawled, errors_found, warnings_found, notices_found, summary_json, finished_at
        FROM arion.seo_audit_run
       WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'finished'
         AND finished_at < @until
       ORDER BY finished_at DESC, audit_run_id DESC`);
  const rows = r.recordset || [];
  return { latest: rows[0] || null, previous: rows[1] || null };
}

/** Keywords that started being tracked in the period. */
export async function readKeywordsAdded(pool, { tenantId, siteId, start, end }) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('start', sql.Date, start)
    .input('until', sql.Date, dayAfter(end))
    .query(`
      SELECT n = COUNT(*) FROM arion.seo_keyword
       WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active'
         AND source <> N'se_ranking'
         AND created_at >= @start AND created_at < @until`);
  return Number(r.recordset?.[0]?.n || 0);
}

/**
 * The site's own link check on or before the period's end: our own check only
 * (arion.seo_link_snapshot, the links run's migration 083: Bing's free inbound
 * links or the data feed's). { checkedOn, referringDomains, newDomains,
 * lostDomains, domain } or null, and null is said in words on the report.
 * There is NO fallback to the earlier tracker's backlink table
 * (arion.se_ranking_backlink_snapshot through lib/seoOwn/linkSnapshot.js): that
 * read ignored the period and would print another company's counts under
 * "Link strength (ours)". Replaced, and the fallback deleted.
 */
export async function readOwnLinkCheck(pool, { tenantId, siteId, period }) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('until', sql.Date, dayAfter(period.end))
    .query(`
      IF OBJECT_ID(N'arion.seo_link_snapshot', N'U') IS NOT NULL
        SELECT TOP 1 domain, checked_for, referring_domains, new_referring_domains, lost_referring_domains
          FROM arion.seo_link_snapshot
         WHERE tenant_id = @tenantId AND site_id = @siteId AND is_own = 1 AND checked_for < @until
         ORDER BY checked_for DESC, link_snapshot_id DESC
      ELSE
        SELECT TOP 0 CAST(NULL AS NVARCHAR(253)) AS domain`);
  const row = r.recordset?.[0];
  if (!row || !row.checked_for) return null;
  return {
    domain: row.domain,
    checkedOn: new Date(row.checked_for).toISOString().slice(0, 10),
    referringDomains: row.referring_domains == null ? null : Number(row.referring_domains),
    newDomains: row.new_referring_domains == null ? null : Number(row.new_referring_domains),
    lostDomains: row.lost_referring_domains == null ? null : Number(row.lost_referring_domains),
  };
}

/**
 * Link strength (ours) for the site's own domain: the latest on or before the
 * period's end and the latest on or before the end of the period before
 * (arion.seo_link_strength, migration 083, the links run's formula, labelled
 * ours). { score, priorScore, checkedOn } or null before 083 or before any
 * strength is worked out for the domain.
 */
export async function readLinkStrength(pool, { domain, period }) {
  const d = String(domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  if (!d) return null;
  const r = await pool.request()
    .input('domain', sql.NVarChar(253), d)
    .input('until', sql.Date, dayAfter(period.end))
    .input('priorUntil', sql.Date, period.priorEnd ? dayAfter(period.priorEnd) : period.start)
    .query(`
      IF OBJECT_ID(N'arion.seo_link_strength', N'U') IS NOT NULL
        SELECT
          cur_score = (SELECT TOP 1 strength FROM arion.seo_link_strength WHERE domain = @domain AND checked_for < @until ORDER BY checked_for DESC),
          cur_day   = (SELECT TOP 1 checked_for FROM arion.seo_link_strength WHERE domain = @domain AND checked_for < @until ORDER BY checked_for DESC),
          pri_score = (SELECT TOP 1 strength FROM arion.seo_link_strength WHERE domain = @domain AND checked_for < @priorUntil ORDER BY checked_for DESC)
      ELSE
        SELECT TOP 0 CAST(NULL AS INT) AS cur_score`);
  const row = r.recordset?.[0];
  if (!row || row.cur_score == null) return null;
  return {
    score: Number(row.cur_score),
    priorScore: row.pri_score == null ? null : Number(row.pri_score),
    checkedOn: row.cur_day ? new Date(row.cur_day).toISOString().slice(0, 10) : null,
  };
}

async function defaultReadAiCards(pool, args) {
  const { readAiEngineCards } = await import('../seoOwn/aiEngineCards.js');
  return readAiEngineCards(pool, args);
}

/**
 * Everything one report is made from.
 * @param {object} pool
 * @param {{ site: object, period: object, deps?: object }} args
 *   site: the arion.site row (site_id, tenant_id, domain, seo_addon_tier)
 */
export async function readReportInputs(pool, { site, period, deps = {} }) {
  const tenantId = site.tenant_id;
  const siteId = site.site_id;
  const keywords = await readActiveKeywords(pool, { tenantId, siteId });
  const [current, prior] = await Promise.all([
    rankFor(pool, { tenantId, siteId }, period.start, period.end, keywords),
    period.priorStart && period.priorEnd ? rankFor(pool, { tenantId, siteId }, period.priorStart, period.priorEnd, keywords) : Promise.resolve(null),
  ]);
  const audit = await readAuditPair(pool, { tenantId, siteId, end: period.end });
  let snapshot = null;
  try { snapshot = await (deps.readLinkCheck || readOwnLinkCheck)(pool, { tenantId, siteId, period }); } catch (e) { (deps.log || console).warn?.(`[seo-report] link check could not be read: ${e.message}`); }
  let strength = null;
  try { strength = await (deps.readLinkStrength || readLinkStrength)(pool, { domain: snapshot?.domain || site.domain, period }); } catch (e) { (deps.log || console).warn?.(`[seo-report] link strength could not be read: ${e.message}`); }
  const aiEngines = aiEnginesForRung(site.seo_addon_tier);
  const ai = aiEngines.length
    ? await (deps.readAiCards || defaultReadAiCards)(pool, {
      siteId, rung: site.seo_addon_tier,
      range: { current: { start: period.start, end: period.end }, prior: { start: period.priorStart || period.start, end: period.priorEnd || period.start } },
    })
    : [];
  const keywordsAdded = await readKeywordsAdded(pool, { tenantId, siteId, start: period.start, end: period.end });
  return { rank: { current, prior }, audit, links: { snapshot, strength }, ai, aiEngines, keywordsAdded };
}

/**
 * The client's name and the agency's branding, from the one business identity
 * and brand kit. Never throws (both clients never throw).
 * @returns {Promise<{ businessName: string, agency: { name, phone, website, logoUrl, colours } }>}
 */
export async function readBranding(siteTenantId, deps = {}) {
  const identity = deps.getBusinessIdentity || (await import('../businessIdentityClient.js')).getBusinessIdentity;
  const brandKit = deps.getBrandKit || (await import('../brandKitClient.js')).getBrandKit;
  const agencyOf = deps.resolveAgencyTenantId || (await import('../agency.js')).resolveAgencyTenantId;
  const client = await identity(siteTenantId);
  const agencyId = await agencyOf(siteTenantId);
  const [who, kit] = await Promise.all([identity(agencyId), brandKit(agencyId)]);
  return {
    businessName: client?.display_name || '',
    businessEmail: client?.email || null,
    agency: {
      name: who?.display_name || '',
      phone: who?.phone || null,
      website: who?.website_url || null,
      logoUrl: kit?.logo_url || who?.logo_url || null,
      colours: kit?.colours || null,
    },
  };
}

export default { readReportInputs, readBranding, readAuditPair, readKeywordsAdded, readOwnLinkCheck, readLinkStrength };

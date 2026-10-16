// lib/intelligence/ownSeo.js — what the four SEO Intelligence calculators read
// from OUR tables (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md
// sections 3 "Copy" and 5.7; run 3). The calculators (seoAuthority,
// competitivePresence, crawlDepth, schemaCoverage) used to call SE Ranking with
// the site's se_ranking_project_id; they now read these first and keep the SE
// Ranking read as the fallback until the site's switch-off.
//
//   rank   our own rank checks have read the site (a reading with source
//          'feed', the rule the rank pages move on: lib/seoOwn/rankRead.js
//          hasOwnRankRows) and it has active keywords: its keywords, its
//          competitors and the readings of the last 30 days. Else null.
//   audit  our own crawl has finished for the site (arion.seo_audit_run,
//          status 'finished'): the latest run's page counts, depth, error
//          pages, orphans and structured data from arion.seo_audit_page
//          (migration 080) and its structured-data issues. Else null.
//
// Every read names tenant_id and site_id. Tables are named only when they exist
// (a database without 079/080 reads "nothing of ours" and the fallback answers).
// The pure functions below turn these rows into the numbers each calculator
// scores; they are exported for the tests.
import sql from 'mssql';
import {
  hasOwnRankRows, readActiveKeywords, readRankRowsSince, readCompetitorList, analyseCompetitors,
} from '../seoOwn/rankRead.js';
import { ctrWeight } from '../serankingParse.js';

export const RANK_WINDOW_DAYS = 30;
const SCHEMA_ISSUE_RE = /schema|structured|json_?ld/i;

/** Our rank rows for the calculators, or null when our checks have not read the site. */
export async function readOwnRankForIntel(pool, { tenantId, siteId, now = new Date() }) {
  if (!(await hasOwnRankRows(pool, { tenantId, siteId }))) return null;
  const keywords = await readActiveKeywords(pool, { tenantId, siteId });
  if (!keywords.length) return null;
  const start = new Date(now.getTime() - RANK_WINDOW_DAYS * 86400000).toISOString().slice(0, 10);
  const [rows, competitors] = await Promise.all([
    readRankRowsSince(pool, { tenantId, siteId, start }),
    readCompetitorList(pool, { tenantId, siteId }),
  ]);
  return { keywords, rows, competitors };
}

/** Our latest finished crawl, summarised for the calculators, or null. */
export async function readOwnAuditForIntel(pool, { tenantId, siteId }) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`/* intel:own_audit */
      DECLARE @run BIGINT = NULL;
      IF OBJECT_ID(N'arion.seo_audit_run', N'U') IS NOT NULL
        SELECT TOP 1 @run = audit_run_id FROM arion.seo_audit_run
         WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'finished'
         ORDER BY finished_at DESC, audit_run_id DESC;
      SELECT run_id = @run;
      IF @run IS NOT NULL AND OBJECT_ID(N'arion.seo_audit_page', N'U') IS NOT NULL
      BEGIN
        SELECT pages_fetched     = SUM(CASE WHEN fetch_state = N'fetched' THEN 1 ELSE 0 END),
               pages_indexable   = SUM(CASE WHEN indexable = 1 THEN 1 ELSE 0 END),
               indexable_reached = SUM(CASE WHEN indexable = 1 AND depth IS NOT NULL THEN 1 ELSE 0 END),
               avg_depth         = AVG(CASE WHEN indexable = 1 AND depth IS NOT NULL THEN CAST(depth AS FLOAT) END),
               errors_4xx        = SUM(CASE WHEN fetch_state = N'fetched' AND COALESCE(final_status, http_status) BETWEEN 400 AND 499 THEN 1 ELSE 0 END),
               errors_5xx        = SUM(CASE WHEN fetch_state = N'fetched' AND COALESCE(final_status, http_status) >= 500 THEN 1 ELSE 0 END),
               orphans           = SUM(CASE WHEN indexable = 1 AND COALESCE(inlinks, 0) = 0 AND COALESCE(depth, -1) <> 0 THEN 1 ELSE 0 END),
               with_schema       = SUM(CASE WHEN indexable = 1 AND LEN(COALESCE(schema_types, N'')) > 0 THEN 1 ELSE 0 END)
          FROM arion.seo_audit_page
         WHERE audit_run_id = @run AND tenant_id = @tenantId AND site_id = @siteId AND kind = N'page';
        SELECT schema_types FROM arion.seo_audit_page
         WHERE audit_run_id = @run AND tenant_id = @tenantId AND site_id = @siteId AND kind = N'page'
           AND indexable = 1 AND LEN(COALESCE(schema_types, N'')) > 0;
      END
      ELSE
      BEGIN
        SELECT pages_fetched = NULL WHERE 1 = 0;
        SELECT schema_types = NULL WHERE 1 = 0;
      END
      IF @run IS NOT NULL AND OBJECT_ID(N'arion.seo_audit_issue', N'U') IS NOT NULL
        SELECT issue_key, n = COUNT(*), severity = MAX(severity) FROM arion.seo_audit_issue
         WHERE audit_run_id = @run AND tenant_id = @tenantId AND site_id = @siteId
         GROUP BY issue_key
      ELSE SELECT issue_key = NULL, n = 0, severity = NULL WHERE 1 = 0;`);
  const sets = r.recordsets || [];
  const runId = sets[0]?.[0]?.run_id ?? null;
  if (runId == null) return null;
  const agg = sets[1]?.[0] || null;
  if (!agg || agg.pages_fetched == null) return null;
  const n = (v) => (v == null ? 0 : Number(v));
  return {
    runId: String(runId),
    pagesCrawled: n(agg.pages_fetched),
    pagesIndexable: n(agg.pages_indexable),
    indexableReached: n(agg.indexable_reached),
    avgDepth: agg.avg_depth == null ? null : Number(agg.avg_depth),
    errors4xx: n(agg.errors_4xx),
    errors5xx: n(agg.errors_5xx),
    orphans: n(agg.orphans),
    withSchema: n(agg.with_schema),
    schemaTypes: countSchemaTypes((sets[2] || []).map((x) => x.schema_types)),
    schemaIssues: (sets[3] || []).filter((x) => SCHEMA_ISSUE_RE.test(String(x.issue_key || '')))
      .map((x) => ({ code: String(x.issue_key), count: Number(x.n) || 0, severity: x.severity || 'notice' })),
  };
}

/** Both, never throwing: a failed read of ours is "nothing of ours" (the fallback answers). */
export async function readOwnSeoForIntel(pool, { tenantId, siteId }) {
  const out = { rank: null, audit: null };
  try { out.rank = await readOwnRankForIntel(pool, { tenantId, siteId }); } catch (e) {
    console.warn('[intelligence/ownSeo] our rank rows could not be read:', e.message);
  }
  try { out.audit = await readOwnAuditForIntel(pool, { tenantId, siteId }); } catch (e) {
    console.warn('[intelligence/ownSeo] our crawl could not be read:', e.message);
  }
  return out;
}

/** "LocalBusiness, BreadcrumbList" per page -> [{ type, count }] by pages. Pure. */
export function countSchemaTypes(lists) {
  const m = new Map();
  for (const raw of lists || []) {
    const seen = new Set();
    for (const t of String(raw || '').split(',').map((s) => s.trim()).filter(Boolean)) {
      if (seen.has(t)) continue;
      seen.add(t);
      m.set(t, (m.get(t) || 0) + 1);
    }
  }
  return [...m.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}

/**
 * The rank numbers the two rank calculators score, from our rows. Pure.
 *   tracked       the site's active keywords
 *   ownTop10      keywords where the site is on page one
 *   gapCount      a competitor on page one and the site not in the first 100
 *   competitorWin a competitor on page one and the site at 11-100
 *   competitorRead how many keywords any competitor was read on
 *   ownVisibility our CTR-weighted visibility (%), the Rankings card's formula
 *   competitorVisibilities each read competitor's visibility (%) on the same keywords
 */
export function ownRankNumbers({ keywords = [], rows = [], competitors = [] }) {
  const a = analyseCompetitors({ rows, competitors, keywords });
  const compBest = new Map();
  for (const c of a.competitors) {
    for (const p of c.positions || []) {
      if (p.position == null) continue;
      const cur = compBest.get(p.keywordId);
      if (cur == null || p.position < cur) compBest.set(p.keywordId, p.position);
    }
  }
  // the site's own latest-best per keyword (as analyseCompetitors reads it)
  const own = new Map();
  const ownLatest = new Map();
  for (const r of rows) {
    if (r.competitor_domain) continue;
    const kw = String(r.seo_keyword_id);
    const eng = `${r.engine}@${r.place_key || ''}`;
    const day = r.checked_for instanceof Date ? r.checked_for.toISOString().slice(0, 10) : String(r.checked_for).slice(0, 10);
    const key = `${kw}|${eng}`;
    const prev = ownLatest.get(key);
    if (!prev || day > prev.day || (day === prev.day && String(r.checked_at) > String(prev.at))) {
      ownLatest.set(key, { kw, day, at: r.checked_at, pos: r.position == null ? null : Number(r.position) });
    }
  }
  for (const v of ownLatest.values()) {
    if (v.pos == null) { if (!own.has(v.kw)) own.set(v.kw, null); continue; }
    const cur = own.get(v.kw);
    if (cur == null || v.pos < cur) own.set(v.kw, v.pos);
  }
  const kwIds = keywords.map((k) => String(k.seo_keyword_id));
  let ownTop10 = 0; let gapCount = 0; let competitorWin = 0; let vis = 0;
  for (const kw of kwIds) {
    const o = own.get(kw) ?? null;
    const c = compBest.get(kw) ?? null;
    vis += ctrWeight(o || 0);
    if (o != null && o <= 10) ownTop10 += 1;
    if (c != null && c <= 10) {
      if (o == null || o > 100) gapCount += 1;
      else if (o > 10) competitorWin += 1;
    }
  }
  return {
    tracked: kwIds.length,
    ownTop10,
    gapCount,
    competitorWin,
    competitorRead: compBest.size,
    ownVisibility: kwIds.length ? Math.round((vis / kwIds.length) * 1000) / 10 : 0,
    competitorVisibilities: a.competitors.filter((c) => c.visibility != null).map((c) => Number(c.visibility)),
  };
}

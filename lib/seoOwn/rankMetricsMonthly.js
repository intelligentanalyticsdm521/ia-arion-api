// lib/seoOwn/rankMetricsMonthly.js — three monthly dashboard numbers that had
// no production writer (scope section 6, item 10): kw_visibility,
// comp_share_top10 and comp_avg_gap. The Search Visibility and Competitive
// Position dashboards declared them and production never wrote a row, so the
// cards stayed empty while the dev demo filled them.
//
// Source: the position readings, the site's own rows and its competitors', on
// the site's canonical engine (the engine with the most own-site rows, the
// rule the Insights aggregation uses). OUR readings (arion.seo_position, by
// seo_keyword_id, the moved SE Ranking history and our own checks as one
// series) once our own checks have read the site (source 'feed'; the moved
// history alone does not count); else arion.se_ranking_position_history as
// before, for the side by side month. The formulas are the same either way.
//
// Per month, per keyword: the average position over the days it ranked
// (a reading of 0 or less means "not in the results" and is left out of the
// average; a keyword with no ranking day that month counts as not ranking).
//   kw_visibility    our CTR-weighted visibility (lib/serankingParse.js
//                    ctrWeight, the same formula as the Rankings and Overview
//                    cards), averaged over the site's tracked keywords, x 100
//   comp_share_top10 of all page-one places held across the tracked keywords
//                    by the site and its competitors, the share that is the
//                    site's, in percent (written only when a competitor was read)
//   comp_avg_gap     the site's average position minus the best competitor's,
//                    over the keywords where both rank (positive = behind)

import sql from 'mssql';
import { ctrWeight } from '../serankingParse.js';

const ym = (d) => (d instanceof Date ? d.toISOString().slice(0, 7) : String(d).slice(0, 7));

/**
 * Monthly rows -> metric rows. Pure; exported for tests.
 * @param {Array<{ pm, keyword_id, competitor_domain, avg_pos }>} rows  avg_pos null = did not rank that month
 */
export function computeRankMetrics(rows) {
  const months = new Map(); // ym -> { own: Map(kw -> pos|null), comps: Map(kw -> [pos]) , compSeen }
  for (const r of rows || []) {
    const m = ym(r.pm);
    if (!months.has(m)) months.set(m, { own: new Map(), comps: new Map(), compSeen: false });
    const mo = months.get(m);
    const kw = String(r.keyword_id);
    const pos = r.avg_pos == null ? null : Number(r.avg_pos);
    if (r.competitor_domain == null) mo.own.set(kw, pos);
    else {
      mo.compSeen = true;
      if (!mo.comps.has(kw)) mo.comps.set(kw, []);
      if (pos != null) mo.comps.get(kw).push(pos);
    }
  }
  const out = [];
  for (const [m, mo] of months) {
    if (!mo.own.size) continue;
    const ownPositions = [...mo.own.values()];
    const vis = ownPositions.reduce((s, p) => s + (p == null ? 0 : ctrWeight(Math.max(1, Math.round(p)))), 0) / ownPositions.length;
    out.push({ ym: m, source: 'ours', key: 'kw_visibility', value: Math.round(vis * 1000) / 10 });

    if (mo.compSeen) {
      let ownTop10 = 0; let compTop10 = 0; const gaps = [];
      for (const [kw, p] of mo.own) {
        if (p != null && p <= 10) ownTop10 += 1;
        const cs = mo.comps.get(kw) || [];
        compTop10 += cs.filter((c) => c <= 10).length;
        if (p != null && cs.length) gaps.push(p - Math.min(...cs));
      }
      for (const [kw, cs] of mo.comps) if (!mo.own.has(kw)) compTop10 += cs.filter((c) => c <= 10).length;
      if (ownTop10 + compTop10 > 0) {
        out.push({ ym: m, source: 'ours', key: 'comp_share_top10', value: Math.round((ownTop10 / (ownTop10 + compTop10)) * 1000) / 10 });
      }
      if (gaps.length) {
        out.push({ ym: m, source: 'ours', key: 'comp_avg_gap', value: Math.round((gaps.reduce((s, g) => s + g, 0) / gaps.length) * 10) / 10 });
      }
    }
  }
  return out.sort((a, b) => a.ym.localeCompare(b.ym) || a.key.localeCompare(b.key));
}

/** Reads the last 13 months for one site and returns metric rows for mergeMetricRows. */
export async function readRankMetricsMonthly(pool, site) {
  const own = await pool.request()
    .input('tid', sql.UniqueIdentifier, site.tenant_id)
    .input('sid', sql.UniqueIdentifier, site.site_id)
    .query(`
      IF OBJECT_ID(N'arion.seo_position', N'U') IS NOT NULL
         AND EXISTS (SELECT 1 FROM arion.seo_position
                      WHERE tenant_id = @tid AND site_id = @sid AND competitor_domain IS NULL AND source = N'feed')
        SELECT TOP 1 engine FROM arion.seo_position
         WHERE tenant_id = @tid AND site_id = @sid AND competitor_domain IS NULL
         GROUP BY engine ORDER BY COUNT(*) DESC, engine`);
  const ownEngine = own.recordset?.[0]?.engine;
  if (ownEngine) {
    const r = await pool.request()
      .input('tid', sql.UniqueIdentifier, site.tenant_id)
      .input('sid', sql.UniqueIdentifier, site.site_id)
      .input('eng', sql.NVarChar(20), String(ownEngine))
      .query(`
        SELECT pm = DATEFROMPARTS(YEAR(checked_for), MONTH(checked_for), 1),
               keyword_id = seo_keyword_id,
               competitor_domain = LOWER(competitor_domain),
               avg_pos = AVG(CAST(position AS float))
          FROM arion.seo_position
         WHERE tenant_id = @tid AND site_id = @sid AND engine = @eng
           AND checked_for >= DATEADD(month, -13, GETUTCDATE())
         GROUP BY DATEFROMPARTS(YEAR(checked_for), MONTH(checked_for), 1), seo_keyword_id, LOWER(competitor_domain)`);
    return computeRankMetrics(r.recordset || []);
  }
  const pe = await pool.request()
    .input('sid', sql.UniqueIdentifier, site.site_id)
    .query(`
      SELECT TOP 1 site_engine_id FROM arion.se_ranking_position_history
       WHERE site_id = @sid AND competitor_domain IS NULL
       GROUP BY site_engine_id ORDER BY COUNT(*) DESC, site_engine_id`);
  const engineId = pe.recordset?.[0]?.site_engine_id;
  if (!engineId) return [];
  const r = await pool.request()
    .input('sid', sql.UniqueIdentifier, site.site_id)
    .input('eng', sql.NVarChar(40), String(engineId))
    .query(`
      SELECT pm = DATEFROMPARTS(YEAR(recorded_for), MONTH(recorded_for), 1),
             keyword_id,
             competitor_domain = LOWER(competitor_domain),
             avg_pos = AVG(CASE WHEN position > 0 THEN CAST(position AS float) END)
        FROM arion.se_ranking_position_history
       WHERE site_id = @sid AND site_engine_id = @eng
         AND recorded_for >= DATEADD(month, -13, GETUTCDATE())
       GROUP BY DATEFROMPARTS(YEAR(recorded_for), MONTH(recorded_for), 1), keyword_id, LOWER(competitor_domain)`);
  return computeRankMetrics(r.recordset || []);
}

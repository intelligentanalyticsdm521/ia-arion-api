// lib/seoOwn/strikingDistance.js — the IA Insights "Striking Distance" report
// (positions 11-20, one push from page one), from Search Console positions.
//
// Before (2026-07-26): built from SE Ranking's kw_position, ranked by SE
// Ranking's volume estimate. Scope section 7, Phase 1: striking distance comes
// from what Google itself reports for the site (the monthly gsc_query_position
// rows lib/insightsSnapshot.js writes), ranked by how often Google showed the
// search, with the clicks it got. A site with no Search Console data has no
// report rather than a borrowed one.

/**
 * @param {Map<string, Map<string, Array<number|null>>>} byMetric  metric -> (search -> monthly series)
 * @param {(metric: string, name: string) => number|null} latestOf  latest value of a metric for a search
 * @returns {object|null} the detail report, or null when nothing sits at 11-20
 */
export function strikingDistanceReport(byMetric, latestOf) {
  const positions = byMetric.get('gsc_query_position');
  if (!positions || !positions.size) return null;
  const lastOf = (s) => { for (let i = (s || []).length - 1; i >= 0; i--) if (s[i] != null) return s[i]; return null; };
  const items = [];
  for (const [name, series] of positions) {
    const cur = lastOf(series);
    if (cur == null || cur < 11 || cur > 20) continue;
    const extra = {};
    const impressions = latestOf('gsc_query_impressions', name);
    const clicks = latestOf('gsc_query_clicks', name);
    if (impressions != null) extra.impressions = impressions;
    if (clicks != null) extra.clicks = clicks;
    items.push({ name, series, ...(Object.keys(extra).length ? { extra } : {}) });
  }
  if (!items.length) return null;
  items.sort((a, b) => (b.extra?.impressions || 0) - (a.extra?.impressions || 0));
  return {
    id: 'striking_distance', section: 'search_visibility.keyword_rankings', label: 'Striking Distance — One Push from Page One',
    itemLabel: 'Search', primaryLabel: 'Position', format: 'position', higherIsBetter: false,
    source: 'search_console',
    columns: [
      { key: 'impressions', label: 'Times shown (month)', format: 'number' },
      { key: 'clicks', label: 'Clicks (month)', format: 'number' },
    ],
    items,
  };
}

// lib/seoOwn/opportunities.js — SEO > Opportunities, from the site's own
// Search Console positions (arion.gsc_data, written for every connected site
// by lib/searchConsoleSync.js).
//
// Before: the page listed SE Ranking keywords at positions 11-20, ranked by a
// volume SE Ranking estimated, and said "SE Ranking is analyzing keyword
// opportunities" when there were none. Now it lists what Google itself
// reports: the searches the site already appears for, where it sits, how many
// times it was shown and clicked, and which page Google showed. Three lists:
//   strikingDistance  average position 11-20 (page two: one push from page one)
//   nearTop3          average position 4-10 (page one, below the top three)
//   lowClickRate      on page one, shown at least MIN_IMPRESSIONS times, and
//                     clicked at under half the rate expected at that position
//                     (the title and description are the first thing to fix)
// "More clicks" is an estimate, labelled as one: impressions x our expected
// click rate at the target position (lib/serankingParse.js ctrWeight, the same
// curve as the visibility score), minus the clicks it already gets, per 30 days.

import sql from 'mssql';
import { ctrWeight } from '../serankingParse.js';
import { hasSearchToken, tokenColumnsSql } from '../gbpTokenAtRest.js';
import { readCache, normKeyword, isFresh } from '../seoKeywordData/cache.js';

export const DEFAULT_DAYS = 28;
export const MIN_IMPRESSIONS = 50;
export const LIST_LIMIT = 50;

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));
const round1 = (n) => Math.round(n * 10) / 10;

/** Estimated extra clicks per 30 days if the search reached `target`. */
export function moreClicksAt(target, { impressions, clicks, days }) {
  const per30 = 30 / Math.max(1, days);
  const expected = impressions * ctrWeight(target);
  return Math.max(0, Math.round((expected - clicks) * per30));
}

/** Aggregated query rows -> the three lists. Pure; exported for tests. */
export function buildOpportunities(rows, { days = DEFAULT_DAYS } = {}) {
  const items = (rows || []).map((r) => {
    const impressions = Number(r.impressions || 0);
    const clicks = Number(r.clicks || 0);
    const position = r.position == null ? null : round1(Number(r.position));
    return {
      query: r.query,
      position,
      impressions,
      clicks,
      clickRate: impressions > 0 ? round1((clicks / impressions) * 100) : 0,
      page: r.page || null,
    };
  }).filter((x) => x.query && x.position != null && x.impressions > 0);

  const byImpressions = (a, b) => b.impressions - a.impressions || a.position - b.position;
  const strikingDistance = items.filter((x) => x.position >= 11 && x.position <= 20)
    .map((x) => ({ ...x, moreClicksAtPosition5: moreClicksAt(5, { ...x, days }) }))
    .sort(byImpressions).slice(0, LIST_LIMIT);
  const nearTop3 = items.filter((x) => x.position >= 4 && x.position < 11)
    .map((x) => ({ ...x, moreClicksAtPosition2: moreClicksAt(2, { ...x, days }) }))
    .sort(byImpressions).slice(0, LIST_LIMIT);
  const lowClickRate = items.filter((x) => x.position < 11 && x.impressions >= MIN_IMPRESSIONS)
    .map((x) => {
      const expected = round1(ctrWeight(Math.max(1, Math.round(x.position))) * 100);
      return { ...x, expectedClickRate: expected };
    })
    .filter((x) => x.clickRate < x.expectedClickRate / 2)
    .map((x) => ({ ...x, moreClicksAtExpectedRate: Math.max(0, Math.round((x.impressions * x.expectedClickRate / 100 - x.clicks) * (30 / Math.max(1, days)))) }))
    .sort(byImpressions).slice(0, LIST_LIMIT);
  return { strikingDistance, nearTop3, lowClickRate, searchesFound: items.length };
}

/**
 * Our keyword data on each listed search, from the cache only (never bought
 * here): monthlySearches and our difficulty, or null (a dash) when the cache
 * has nothing for it. Never throws: without the cache the lists stand as they are.
 */
export async function withKeywordData(pool, lists, now = new Date()) {
  const all = [...lists.strikingDistance, ...lists.nearTop3, ...lists.lowClickRate];
  let cache = new Map();
  try {
    cache = await readCache(pool, all.map((x) => x.query));
  } catch {
    cache = new Map();
  }
  const add = (x) => {
    const row = cache.get(normKeyword(x.query));
    return { ...x, monthlySearches: row?.search_volume ?? null, difficulty: row?.difficulty ?? null, keywordDataFresh: row ? isFresh(row.fetched_at, now) : null };
  };
  return { ...lists, strikingDistance: lists.strikingDistance.map(add), nearTop3: lists.nearTop3.map(add), lowClickRate: lists.lowClickRate.map(add) };
}

/**
 * Everything the page shows for one site.
 * @returns {{ status: 'ok'|'not_connected'|'no_data'|'not_found', ... }}
 */
export async function readSearchConsoleOpportunities(pool, { tenantId, siteId, days = DEFAULT_DAYS }) {
  const siteRes = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`SELECT TOP 1 site_id, domain, gsc_connected, ${tokenColumnsSql()} FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId`);
  const site = siteRes.recordset?.[0];
  if (!site) return { status: 'not_found' };
  const connected = !!site.gsc_connected || hasSearchToken(site);

  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('days', sql.Int, days)
    .query(`
      WITH win AS (
        SELECT query, page, clicks, impressions, position
          FROM arion.gsc_data
         WHERE site_id = @siteId AND query IS NOT NULL
           AND report_date >= DATEADD(day, -@days, CAST(SYSUTCDATETIME() AS date))
      ), q AS (
        SELECT query,
               clicks = SUM(clicks),
               impressions = SUM(impressions),
               position = SUM(CAST(position AS float) * impressions) / NULLIF(SUM(impressions), 0)
          FROM win GROUP BY query
      ), p AS (
        SELECT query, page, rn = ROW_NUMBER() OVER (PARTITION BY query ORDER BY SUM(impressions) DESC, page)
          FROM win WHERE page IS NOT NULL GROUP BY query, page
      )
      SELECT q.query, q.clicks, q.impressions, q.position, p.page
        FROM q LEFT JOIN p ON p.query = q.query AND p.rn = 1;
      SELECT last_day = MAX(report_date), fetched_at = MAX(fetched_at) FROM arion.gsc_data WHERE site_id = @siteId;`);
  const sets = r.recordsets || [r.recordset || []];
  const rows = sets[0] || [];
  const lastDay = ymd(sets[1]?.[0]?.last_day);
  const fetchedAt = sets[1]?.[0]?.fetched_at ? new Date(sets[1][0].fetched_at).toISOString() : null;
  const base = { connected, days, lastDay, fetchedAt, source: 'search_console' };
  if (!rows.length) {
    return {
      ...base,
      status: connected ? 'no_data' : 'not_connected',
      message: connected
        ? 'Search Console has not reported any searches for this website in the last four weeks yet. New sites take a few weeks to show up; the list fills in as Google reports them.'
        : 'Connect Google Search Console in Settings to see the searches this website already shows up for.',
      strikingDistance: [], nearTop3: [], lowClickRate: [], searchesFound: 0,
    };
  }
  return { ...base, status: 'ok', ...(await withKeywordData(pool, buildOpportunities(rows, { days }))) };
}

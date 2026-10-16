// lib/seoOwn/keywordResearchFree.js — the free half of SEO > Keywords >
// research (POST /seo/keywords/research), beside the paid data source.
//
// Two free sources answer for the phrase the person typed:
//   bing           Bing's own keyword tool (GetKeywordStats with the phrase,
//                  GetRelatedKeywords for ideas): how often it was searched on
//                  Bing, week by week, and related phrases with their counts.
//                  The old call passed an empty phrase (scope section 6, item
//                  4); the phrase is now required and sent.
//   searchConsole  the searches containing the phrase that this website
//                  ALREADY shows up for on Google (arion.gsc_data, last 90
//                  days): position, impressions, clicks.
// Paid keyword data (volume, CPC, difficulty) stays with the data source the
// route already calls in Phase 1; DataForSEO replaces it in run 2.

import sql from 'mssql';
import { getKeywordStats, getRelatedKeywords } from '../bingWebmaster.js';

const round1 = (n) => Math.round(n * 10) / 10;

/** Bing's answer for one phrase, or { connected: false } when there is no Bing key. */
export async function bingKeywordResearch(phrase, { apiKey, country = 'us', language = 'en-US', deps = {} } = {}) {
  if (!apiKey) {
    return { connected: false, message: 'Connect Bing Webmaster Tools in Settings to add Bing search counts here.' };
  }
  const stats = deps.getKeywordStats || getKeywordStats;
  const related = deps.getRelatedKeywords || getRelatedKeywords;
  const [weekly, ideas] = await Promise.all([
    stats(apiKey, phrase, { country, language }).catch(() => null),
    related(apiKey, phrase, { country, language }).catch(() => null),
  ]);
  if (weekly == null && ideas == null) {
    return { connected: true, available: false, message: 'Bing did not answer just now. Try again in a few minutes.' };
  }
  const weeks = weekly || [];
  const latest = weeks.length ? weeks[weeks.length - 1] : null;
  return {
    connected: true,
    available: true,
    phrase,
    latestWeek: latest ? { date: latest.date, searches: latest.impressions, broadSearches: latest.broadImpressions } : null,
    weekly: weeks.map((w) => ({ date: w.date, searches: w.impressions, broadSearches: w.broadImpressions })),
    related: (ideas || []).map((r) => ({ phrase: r.query, searches: r.impressions, broadSearches: r.broadImpressions })),
  };
}

/** Searches containing the phrase that the site already appears for on Google. */
export async function searchConsoleMatches(pool, { siteId, phrase, days = 90, limit = 25 }) {
  const like = `%${String(phrase).replace(/[\\[\]%_]/g, (c) => `\\${c}`)}%`;
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('days', sql.Int, days)
    .input('like', sql.NVarChar(510), like)
    .input('limit', sql.Int, limit)
    .query(`
      SELECT TOP (@limit) query,
             clicks = SUM(clicks),
             impressions = SUM(impressions),
             position = SUM(CAST(position AS float) * impressions) / NULLIF(SUM(impressions), 0)
        FROM arion.gsc_data
       WHERE site_id = @siteId AND query IS NOT NULL
         AND report_date >= DATEADD(day, -@days, CAST(SYSUTCDATETIME() AS date))
         AND query LIKE @like ESCAPE '\\'
       GROUP BY query
       ORDER BY SUM(impressions) DESC`);
  return (r.recordset || []).map((x) => ({
    query: x.query,
    clicks: Number(x.clicks || 0),
    impressions: Number(x.impressions || 0),
    position: x.position == null ? null : round1(Number(x.position)),
  }));
}

/**
 * Both free blocks for the research response. Never throws: a source that
 * fails says so in words and the other still answers.
 */
export async function freeKeywordResearch(pool, { site, phrase, env = process.env, deps = {} }) {
  const apiKey = site?.bing_api_key || env.BING_WMT_API_KEY || null;
  const [bing, matches] = await Promise.all([
    bingKeywordResearch(phrase, { apiKey, deps }).catch(() => ({ connected: !!apiKey, available: false, message: 'Bing did not answer just now. Try again in a few minutes.' })),
    site ? searchConsoleMatches(pool, { siteId: site.site_id, phrase }).catch(() => null) : Promise.resolve([]),
  ]);
  return {
    bing,
    searchConsole: matches == null
      ? { available: false, message: 'The searches this site already shows up for could not be read just now.' }
      : { available: true, matches },
  };
}

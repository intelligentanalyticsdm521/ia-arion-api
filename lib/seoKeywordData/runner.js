// lib/seoKeywordData/runner.js - keeps the keyword data of tracked keywords
// current (POST /internal/seo-keyword-data/tick, rung hourly by arion-func's
// timer src/functions/seoKeywordData.js). One run:
//
//   1. FREE: copies volume, CPC and competition onto our own rank readings
//      that have none yet, from the cache (lib/seoKeywordData/cache.js
//      fillPositionsFromCache). This is how a reading the rank-check timer
//      wrote gets its numbers: within the hour, never with a call.
//   2. With the data feed account not set up, stop here and say so.
//   3. For every site whose switch is ON (arion.site.seo_feed_on, 081) with an
//      SEO add-on, the plan including arion_seo_keywords: its active tracked
//      keywords (the rung's keyword count at most), grouped by place, whose
//      cache row is missing or thirty days old, are bought in tasks of up to
//      1,000 (cost row first; the month's cap holds: one cap for rank, AI,
//      link and keyword data). Then step 1 runs again for that site.
// Never throws for one site.

import sql from 'mssql';
import { feedConfig, FEED_NOT_CONFIGURED_MESSAGE } from '../serpFeed.js';
import { featureDecision } from '../featureGate.js';
import { rungMeets } from '../../middleware/requireSeoAddon.js';
import { tierFeed } from '../seoFeedPlan.js';
import { getKeywordData, fillPositionsFromCache } from './cache.js';

export const KEYWORD_DATA_FEATURE_KEY = 'arion_seo_keywords';
export const KEYWORD_DATA_NOT_CONFIGURED_MESSAGE = 'Keyword data is not switched on yet: the data feed account is not set up.';
const DEFAULT_BUDGET_MS = 100_000;

async function installed(pool) {
  const r = await pool.request().query(`/* seoKeywordData:installed */
    SELECT has_switch = CASE WHEN COL_LENGTH('arion.site', 'seo_feed_on') IS NULL THEN 0 ELSE 1 END,
           has_cache = CASE WHEN OBJECT_ID('arion.seo_keyword_data', 'U') IS NULL THEN 0 ELSE 1 END,
           has_keywords = CASE WHEN OBJECT_ID('arion.seo_keyword', 'U') IS NULL THEN 0 ELSE 1 END`);
  const row = r.recordset?.[0] || {};
  return Number(row.has_switch) === 1 && Number(row.has_cache) === 1 && Number(row.has_keywords) === 1;
}

async function sites(pool) {
  const r = await pool.request().query(`/* seoKeywordData:sites */
    SELECT site_id, tenant_id, domain, seo_addon_tier, seo_feed_month_cap_usd, seo_feed_on
      FROM arion.site
     WHERE seo_feed_on = 1 AND seo_addon_tier IS NOT NULL AND LEN(LTRIM(RTRIM(seo_addon_tier))) > 0`);
  return r.recordset || [];
}

async function trackedKeywords(pool, siteId, limit) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('limit', sql.Int, limit)
    .query(`/* seoKeywordData:keywords */
      SELECT TOP (@limit) keyword, place_key FROM arion.seo_keyword
       WHERE site_id = @siteId AND status = N'active' ORDER BY seo_keyword_id`);
  return r.recordset || [];
}

/**
 * @param {object} pool
 * @param {object} [deps] { env, now, fetchImpl, getEntitlements, log, budgetMs, recordCost, onlySites }
 */
export async function runKeywordDataTick(pool, deps = {}) {
  const started = Date.now();
  const d = {
    env: deps.env || process.env,
    now: deps.now || (() => new Date()),
    fetchImpl: deps.fetchImpl || globalThis.fetch,
    log: deps.log || ((m) => console.log(`[seo-keyword-data] ${m}`)),
    budgetMs: deps.budgetMs ?? DEFAULT_BUDGET_MS,
    getEntitlements: deps.getEntitlements,
    recordCost: deps.recordCost,
  };
  const summary = { ok: true, configured: false, readingsFilled: 0, sites: 0, keywordsBought: 0, fromCache: 0, usd: 0, held: 0, refused: 0, notes: [], more: false };
  if (!(await installed(pool))) {
    summary.ok = false;
    summary.code = 'not_installed';
    summary.message = 'Keyword data needs migrations 079, 081 and 083 on this database; nothing was done.';
    return summary;
  }
  // A fill that fails (a slow database) is reported, not thrown: buying below does not depend on it.
  try {
    summary.readingsFilled += await fillPositionsFromCache(pool);
  } catch (err) {
    summary.ok = false;
    summary.fillFailed = err.message;
    summary.notes.push(`filling readings from the cache failed: ${err.message}`);
    d.log(`fill_positions failed: ${err.message}`);
  }
  const cfg = feedConfig(d.env);
  summary.configured = cfg.ok;
  if (!cfg.ok) {
    summary.notes.push(KEYWORD_DATA_NOT_CONFIGURED_MESSAGE);
    d.log(`${FEED_NOT_CONFIGURED_MESSAGE} No keyword data was bought.`);
    return summary;
  }
  const only = deps.onlySites || null;
  for (const site of (await sites(pool)).filter((s) => !only || only.has(String(s.site_id).toUpperCase()))) {
    if (Date.now() - started > d.budgetMs) { summary.more = true; break; }
    const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
    const plan = tierFeed(rung);
    if (!plan) continue;
    try {
      const gate = await featureDecision(site.tenant_id, KEYWORD_DATA_FEATURE_KEY, 'spend', { getEntitlements: d.getEntitlements });
      if (gate.action === 'refuse') { summary.refused += 1; continue; }
      if (gate.action !== 'run') { summary.held += 1; continue; }
      if (!rungMeets(rung, gate.entry?.addon_min_tier || null)) { summary.refused += 1; continue; }
      summary.sites += 1;
      const kws = await trackedKeywords(pool, site.site_id, plan.keywords);
      const byPlace = new Map();
      for (const k of kws) {
        const place = String(k.place_key || '');
        if (!byPlace.has(place)) byPlace.set(place, []);
        byPlace.get(place).push(k.keyword);
      }
      let boughtHere = 0;
      for (const [placeKey, list] of byPlace) {
        const got = await getKeywordData(pool, { keywords: list, placeKey, site, mayBuy: true, deps: d });
        summary.fromCache += got.fromCache;
        summary.keywordsBought += got.bought;
        boughtHere += got.bought;
        summary.usd = Math.round((summary.usd + got.usd) * 1e6) / 1e6;
        if (got.notBought) { summary.notes.push(`site ${site.site_id}: ${got.notBought.message}`); if (got.notBought.code === 'cap' || got.notBought.code === 'held' || got.notBought.code === 'not_installed') break; }
      }
      if (boughtHere) summary.readingsFilled += await fillPositionsFromCache(pool, { siteId: site.site_id });
    } catch (err) {
      summary.notes.push(`site ${site.site_id}: ${err.message}`);
      d.log(`site ${site.site_id}: ${err.message}`);
    }
  }
  return summary;
}

export default { runKeywordDataTick, KEYWORD_DATA_FEATURE_KEY, KEYWORD_DATA_NOT_CONFIGURED_MESSAGE };

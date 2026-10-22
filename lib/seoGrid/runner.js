// lib/seoGrid/runner.js - the Map grid's run (POST /internal/seo-grid/tick,
// rung by arion-func's timer). One run:
//
//   1. READ BACK (free): every bought pull not read yet is asked for; a
//      finished one is parsed (our place on the map, the listings with their
//      rating, reviews, photos, hours and claimed state) and written. A pull
//      not answered in GRID_EXPIRE_HOURS is given up ('expired'); its cost row
//      stays.
//   2. BUY (paid): with the data feed account not set up, stop here and say so:
//      nothing is claimed, nothing is called. Otherwise, for every site whose
//      switch is ON (arion.site.seo_feed_on = 1; every site starts off) at
//      Growth (monthly, 5 keywords x 25 points) or Authority (weekly, 10 x 49),
//      with the plan including arion_seo_rankings for the business and a
//      Business Profile location with coordinates: each keyword whose grid is
//      due. BEFORE a keyword's grid is started, the whole grid's price is
//      checked against the site's month (one cap for rank, AI, link, mention
//      and grid pulls, lib/seoFeedCost.js); a grid that could pass it is NOT
//      started, the History says so once a day and the site stops for this run.
//      The month's bill is read again before every point. Each point is
//      CLAIMED first, then bought; the cost row is written before the task id
//      is kept (lib/serpFeed.js postSerpTask).
//
// Never throws for one site; a site that fails is said in the summary.

import { feedConfig, postSerpTask, getSerpTask, FEED_NOT_CONFIGURED_MESSAGE, FEED_PROVIDER, LOCAL_DEPTH } from '../serpFeed.js';
import { recordFeedCost, monthCapFor, monthCostUsd, wouldPassCap } from '../seoFeedCost.js';
import { featureDecision } from '../featureGate.js';
import { gridTier, gridIntervalDays, isGridDue, gridPoints, radiusMilesFor, pointUsd, gridUsd, gridKeywordsFor, GRID_EXPIRE_HOURS } from './plan.js';
import { parseGridResult } from './parse.js';
import * as storeImpl from './store.js';

export const GRID_FEATURE_KEY = 'arion_seo_rankings';
export const GRID_NOT_CONFIGURED_MESSAGE = 'The map grid is not switched on yet: the data feed account is not set up.';
/** Answers after which a pull MAY have been charged though nothing came back; its claim stays. */
export const MAYBE_BOUGHT_CODES = Object.freeze(['feed_unreachable', 'cost_not_recorded']);
const DEFAULT_BUDGET_MS = 100_000;

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const isOn = (v) => v === true || Number(v) === 1;
const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6;

/**
 * @param {object} pool  the iadm_services pool
 * @param {object} [deps] { env, now, fetchImpl, getEntitlements, log, budgetMs, recordCost, onlySites, store }
 */
export async function runSeoGridTick(pool, deps = {}) {
  const started = Date.now();
  const d = {
    env: deps.env || process.env,
    now: deps.now || (() => new Date()),
    fetchImpl: deps.fetchImpl || globalThis.fetch,
    log: deps.log || ((m) => console.log(`[seo-grid] ${m}`)),
    budgetMs: deps.budgetMs ?? DEFAULT_BUDGET_MS,
    getEntitlements: deps.getEntitlements,
  };
  d.recordCost = deps.recordCost || ((row) => recordFeedCost(pool, row));
  const store = deps.store || storeImpl;
  const summary = {
    ok: true, configured: false, collected: 0, stillPending: 0, expired: 0, failed: 0,
    sites: 0, pointsBought: 0, usd: 0, skippedCap: 0, notDue: 0, noLocation: 0, refused: 0, held: 0, switchOff: 0, more: false, notes: [],
  };
  const has = await store.installed(pool);
  if (!has.grid || !has.switch) {
    summary.ok = false;
    summary.code = 'not_installed';
    summary.message = 'The map grid needs migrations 081 and 093 on this database; nothing was done.';
    d.log(summary.message);
    return summary;
  }
  const only = deps.onlySites || null;
  const keep = (s) => !only || only.has(String(s.site_id).toUpperCase());
  const cfg = feedConfig(d.env);
  summary.configured = cfg.ok;

  // ---- 1. Read back, free -------------------------------------------------
  if (cfg.ok) {
    const whoBySite = new Map();
    for (const p of (await store.postedPoints(pool)).filter(keep)) {
      if (Date.now() - started > d.budgetMs) { summary.more = true; break; }
      try {
        const ageHours = (d.now().getTime() - new Date(p.posted_at).getTime()) / 3_600_000;
        if (ageHours > GRID_EXPIRE_HOURS) {
          await store.markFailed(pool, p.grid_point_id, `No answer from the data feed in ${GRID_EXPIRE_HOURS} hours; the point was given up.`, 'expired');
          summary.expired += 1;
          continue;
        }
        const got = await getSerpTask('google_local', p.provider_task_id, d);
        if (!got.ok) { summary.notes.push(`point ${p.grid_point_id}: ${got.message}`); summary.stillPending += 1; continue; }
        if (got.state === 'pending') { summary.stillPending += 1; continue; }
        if (got.state === 'failed') { await store.markFailed(pool, p.grid_point_id, got.message); summary.failed += 1; continue; }
        const key = String(p.site_id).toUpperCase();
        if (!whoBySite.has(key)) {
          const center = await store.centerFor(pool, p.tenant_id, p.site_id);
          whoBySite.set(key, { domain: p.domain, placeId: center?.placeId || null, competitors: await store.competitorDomains(pool, p.site_id) });
        }
        const read = parseGridResult(got.result, whoBySite.get(key));
        await store.markDone(pool, p.grid_point_id, read);
        summary.collected += 1;
      } catch (err) {
        summary.failed += 1;
        summary.notes.push(`point ${p.grid_point_id}: ${err.message}`);
      }
    }
  }

  // ---- 2. Buy, paid --------------------------------------------------------
  if (!cfg.ok) {
    summary.notes.push(GRID_NOT_CONFIGURED_MESSAGE);
    d.log(`${FEED_NOT_CONFIGURED_MESSAGE} No map grid pulls were bought.`);
    return summary;
  }
  if (summary.more) return summary;
  const today = ymd(d.now());
  for (const site of (await store.gridSites(pool)).filter(keep)) {
    if (summary.more || Date.now() - started > d.budgetMs) { summary.more = true; break; }
    const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
    // The switch and the rung, read again here: never bought for otherwise.
    if (!isOn(site.seo_feed_on)) { summary.switchOff += 1; continue; }
    const plan = gridTier(rung);
    const days = gridIntervalDays(rung);
    if (!plan || days == null) continue;
    try {
      const gate = await featureDecision(site.tenant_id, GRID_FEATURE_KEY, 'spend', { getEntitlements: d.getEntitlements });
      if (gate.action === 'refuse') { summary.refused += 1; continue; }
      if (gate.action !== 'run') { summary.held += 1; d.log(`site ${site.site_id}: held (${gate.reason})`); continue; }
      const center = await store.centerFor(pool, site.tenant_id, site.site_id);
      if (!center) {
        summary.noLocation += 1;
        await store.writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'checks_failed', detail: 'Map grid not checked: the Business Profile location has no map coordinates yet. Nothing was bought.', checks: 0, usd: 0, oncePerDay: true });
        continue;
      }
      summary.sites += 1;
      const { capUsd } = monthCapFor(site);
      let monthUsd = await monthCostUsd(pool, site.site_id, d.now());
      const grid = gridPoints(center, plan.size, radiusMilesFor(site.service_area_json));
      const dayMap = await store.gridDays(pool, site.site_id, today);
      let boughtHere = 0;
      let usdHere = 0;
      let stopSite = false;
      for (const kw of gridKeywordsFor(await store.activeKeywords(pool, site.tenant_id, site.site_id), rung)) {
        if (stopSite || Date.now() - started > d.budgetMs) { summary.more = summary.more || !stopSite; break; }
        const seen = dayMap.get(Number(kw.seo_keyword_id)) || { lastBefore: null, todayClaims: 0 };
        const resuming = seen.todayClaims > 0 && seen.todayClaims < grid.points.length;
        if (!resuming && (seen.todayClaims >= grid.points.length || !isGridDue(seen.lastBefore, days, today))) { summary.notDue += 1; continue; }
        // The whole grid's price, before it is started (a half-bought grid is no use).
        const left = resuming ? grid.points.length - seen.todayClaims : grid.points.length;
        monthUsd = Math.max(await monthCostUsd(pool, site.site_id, d.now()), monthUsd);
        if (wouldPassCap(monthUsd, round6(left * pointUsd()), capUsd)) {
          summary.skippedCap += 1;
          const line = `Map grid skipped: the grid for "${kw.keyword}" could take this month's data bill past the site's cap of $${Number(capUsd).toFixed(2)} (so far $${monthUsd.toFixed(2)}). Nothing was bought.`;
          d.log(`site ${site.site_id}: ${line}`);
          await store.writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'skipped_cap', detail: line, checks: 0, usd: 0, oncePerDay: true });
          break;
        }
        for (const point of grid.points) {
          if (Date.now() - started > d.budgetMs) { summary.more = true; break; }
          // Read again before every point: the rank, AI and link runners share the cap.
          monthUsd = Math.max(await monthCostUsd(pool, site.site_id, d.now()), monthUsd);
          if (wouldPassCap(monthUsd, pointUsd(), capUsd)) { stopSite = true; summary.skippedCap += 1; break; }
          const claimId = await store.claimPoint(pool, { tenantId: site.tenant_id, siteId: site.site_id, keywordId: kw.seo_keyword_id, checkedFor: today, size: plan.size, point, spacingKm: grid.spacingKm });
          if (!claimId) continue;
          const bought = await postSerpTask({
            engine: 'google_local', keyword: kw.keyword, place: { coordinates: { lat: point.lat, lng: point.lng } },
            depth: LOCAL_DEPTH, languageCode: kw.language_code || 'en', tenantId: site.tenant_id, siteId: site.site_id,
            tag: `grid:${claimId}`,
          }, d);
          if (!bought.ok) {
            if (MAYBE_BOUGHT_CODES.includes(bought.code)) await store.markFailed(pool, claimId, bought.message);
            else await store.dropClaim(pool, claimId);
            summary.failed += 1;
            summary.notes.push(`${kw.keyword} point ${point.index}: ${bought.message}`);
            if (bought.code === 'feed_not_configured') { stopSite = true; }
            break;
          }
          await store.markPosted(pool, claimId, { provider: FEED_PROVIDER, taskId: bought.taskId, costId: bought.costId });
          monthUsd = round6(monthUsd + bought.usd); usdHere = round6(usdHere + bought.usd); boughtHere += 1;
        }
      }
      if (boughtHere > 0) {
        summary.pointsBought += boughtHere;
        summary.usd = round6(summary.usd + usdHere);
        await store.writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'checks_bought', detail: `Map grid: ${boughtHere} map point${boughtHere === 1 ? '' : 's'} bought.`, checks: boughtHere, usd: usdHere });
      }
    } catch (err) {
      summary.failed += 1;
      summary.notes.push(`site ${site.site_id}: ${err.message}`);
      d.log(`site ${site.site_id} (map grid): ${err.message}`);
    }
  }
  return summary;
}

export { gridUsd };
export default { runSeoGridTick, GRID_FEATURE_KEY, GRID_NOT_CONFIGURED_MESSAGE, MAYBE_BOUGHT_CODES };

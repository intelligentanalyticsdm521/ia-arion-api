// lib/seoFeedPlan.js — how often, how deep and how much the rank-check timer
// may buy for a site, by its SEO add-on rung. Pure; no database, no network.
//
// Brandon, 11 Oct 2026: rank checks are WEEKLY at most; monthly on Starter and
// Essentials, weekly on Growth and Authority. Never daily. The keyword and
// engine counts are the ladder's (lib/seoOnboarding.js TIER_CONFIG, pinned
// against this file by test/seo-feed-plan.test.mjs); depth is top 10 on
// Starter and Essentials and top 30 on Growth and Authority (the replacement
// read-through, 10 Oct 2026, section 1.1).
//
// THE WEEKLY CEILING IS IN CODE, NOT ONLY IN THE TABLE: intervalDaysFor never
// answers fewer than WEEKLY_CEILING_DAYS, whatever the table or a keyword says.
//
// ONE FILE, TWO HOMES, as lib/serpFeed.js: arion-func runs a BYTE-IDENTICAL
// copy (src/shared/seoFeedPlan.js), compared by arion-func
// test/seo-feed-copies.test.mjs. Change this file, then copy it there.

import { FEED_ENGINES, FEED_DEPTHS } from './serpFeed.js';

/** The fewest days between two checks of one keyword on one engine. Never lower. */
export const WEEKLY_CEILING_DAYS = 7;

/** Days a cadence word means. A word not here counts as monthly (the slower, cheaper one). */
export const CADENCE_DAYS = Object.freeze({ weekly: 7, monthly: 30 });

/** The rung -> what the timer may buy. Engines in the order they are kept when a list is cut. */
export const TIER_FEED = Object.freeze({
  starter: Object.freeze({ keywords: 10, engines: Object.freeze(['google_desktop', 'bing_desktop']), cadence: 'monthly', depth: 10 }),
  essentials: Object.freeze({ keywords: 25, engines: Object.freeze(['google_desktop', 'google_mobile', 'bing_desktop']), cadence: 'monthly', depth: 10 }),
  growth: Object.freeze({ keywords: 60, engines: Object.freeze(['google_desktop', 'google_mobile', 'bing_desktop']), cadence: 'weekly', depth: 30 }),
  authority: Object.freeze({ keywords: 150, engines: Object.freeze(['google_desktop', 'google_mobile', 'bing_desktop']), cadence: 'weekly', depth: 30 }),
});

/**
 * The daily scheduling run (arion-func functions/seoFeedSchedule.js), UTC.
 * 04:37, not :13: the AI answer timer rings at :13 every hour and spends from
 * the same monthly cap, so the two buying runs do not start together.
 */
export const SCHEDULE_UTC = Object.freeze({ hour: 4, minute: 37 });
/** A due check may run this many hours early, so a weekly pull keeps its weekday (the run itself takes minutes). */
export const EARLY_HOURS = 1;

/** The rung's plan, or null for a rung this code does not know (nothing is bought). */
export function tierFeed(tier, table = TIER_FEED) {
  const t = String(tier || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(table, t) ? table[t] : null;
}

const daysOf = (word, cadenceDays) => {
  const n = Number(cadenceDays[String(word || '').toLowerCase()]);
  return Number.isFinite(n) && n > 0 ? n : Number(cadenceDays.monthly) || 30;
};

/**
 * Days between two checks of a keyword: the slower of the rung's cadence and
 * the keyword's own ('tier' = the rung's), and never fewer than the weekly
 * ceiling.
 */
export function intervalDaysFor(tier, keywordCadence = 'tier', { table = TIER_FEED, cadenceDays = CADENCE_DAYS } = {}) {
  const plan = tierFeed(tier, table);
  const tierDays = plan ? daysOf(plan.cadence, cadenceDays) : daysOf('monthly', cadenceDays);
  const kw = String(keywordCadence || 'tier').toLowerCase();
  const kwDays = kw === 'tier' ? 0 : daysOf(kw, cadenceDays);
  return Math.max(WEEKLY_CEILING_DAYS, tierDays, kwDays);
}

/** Is a keyword's place set (its own place or a business location)? */
export function isLocated(keyword) {
  return !!(keyword && (keyword.location_id || String(keyword.place_key || '').trim()));
}

/**
 * The engines one keyword is checked on, never more than the rung's count.
 * A keyword's own list (seo_keyword.engines) is kept in its order, unknown
 * words dropped. A keyword with a place is checked on the local map first
 * (google_local), then the rung's engines, cut to the rung's count.
 * google_local is dropped for a keyword with no place.
 */
export function enginesFor(keyword, tier, table = TIER_FEED) {
  const plan = tierFeed(tier, table);
  if (!plan) return [];
  const located = isLocated(keyword);
  const own = String(keyword?.engines || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  let list = own.length ? own : (located ? ['google_local', ...plan.engines] : [...plan.engines]);
  list = [...new Set(list)].filter((e) => Object.prototype.hasOwnProperty.call(FEED_ENGINES, e) && (e !== 'google_local' || located));
  return list.slice(0, plan.engines.length);
}

/** Depth for the rung (top 10 or top 30). */
export function depthFor(tier, table = TIER_FEED) {
  const plan = tierFeed(tier, table);
  const d = plan ? Number(plan.depth) : 10;
  return FEED_DEPTHS.includes(d) ? d : 10;
}

/** Is a check due, given when the last one was bought? Pure. */
export function isDue(lastPostedAt, intervalDays, now = Date.now()) {
  if (!lastPostedAt) return true;
  const hours = (Number(now) - new Date(lastPostedAt).getTime()) / 3_600_000;
  const days = Math.max(WEEKLY_CEILING_DAYS, Number(intervalDays) || 0);
  return hours >= days * 24 - EARLY_HOURS;
}

/** The first scheduling run at or after `from`. */
export function nextScheduleRun(from) {
  const d = new Date(from);
  const run = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), SCHEDULE_UTC.hour, SCHEDULE_UTC.minute));
  if (run.getTime() < d.getTime()) run.setUTCDate(run.getUTCDate() + 1);
  return run;
}

/**
 * The day (YYYY-MM-DD, UTC) of the next scheduled pull for a site, from its
 * last bought check and its rung. The switch and the account are the caller's
 * to check.
 */
export function nextPullDay(tier, lastPostedAt, now = Date.now()) {
  const days = intervalDaysFor(tier, 'tier');
  const earliest = lastPostedAt ? new Date(new Date(lastPostedAt).getTime() + (days * 24 - EARLY_HOURS) * 3_600_000) : new Date(now);
  const from = earliest.getTime() > Number(now) ? earliest : new Date(now);
  return nextScheduleRun(from).toISOString().slice(0, 10);
}

/**
 * The checks a site may buy now. Pure.
 * @param {object} site      { seo_addon_tier }
 * @param {Array}  keywords  active seo_keyword rows (seo_keyword_id, keyword, engines, place_key, location_id, cadence)
 * @param {Map<string, Date>} lastPosted  "keywordId|engine" -> when its last check was bought
 * @returns {{ checks: Array<{ keyword, engine, depth }>, keywordsKept: number, keywordsLeftOut: number }}
 */
export function planChecks(site, keywords, lastPosted = new Map(), now = Date.now(), table = TIER_FEED) {
  const plan = tierFeed(site?.seo_addon_tier, table);
  if (!plan) return { checks: [], keywordsKept: 0, keywordsLeftOut: Array.isArray(keywords) ? keywords.length : 0 };
  const sorted = [...(keywords || [])].sort((a, b) => Number(a.seo_keyword_id) - Number(b.seo_keyword_id));
  const kept = sorted.slice(0, plan.keywords);
  const depth = depthFor(site.seo_addon_tier, table);
  const checks = [];
  for (const kw of kept) {
    const days = intervalDaysFor(site.seo_addon_tier, kw.cadence, { table });
    for (const engine of enginesFor(kw, site.seo_addon_tier, table)) {
      const last = lastPosted.get(`${kw.seo_keyword_id}|${engine}`) || null;
      if (isDue(last, days, now)) checks.push({ keyword: kw, engine, depth });
    }
  }
  return { checks, keywordsKept: kept.length, keywordsLeftOut: sorted.length - kept.length };
}

export default {
  WEEKLY_CEILING_DAYS, CADENCE_DAYS, TIER_FEED, SCHEDULE_UTC, EARLY_HOURS,
  tierFeed, intervalDaysFor, isLocated, enginesFor, depthFor, isDue, nextScheduleRun, nextPullDay, planChecks,
};

// lib/seoMentions/plan.js - how often and at what price the mention finder
// runs, by the site's SEO add-on rung (the replacement read-through, 10 Oct
// 2026, section 3.1 and extras 1 to 3). Pure; no database, no network.
//
//   own  pages that NAME the business (one web search of its name, then each
//        page read by our crawler): Authority WEEKLY
//   gap  pages that name two or more competitors but not the business (one
//        web search per competitor name, up to three): Authority MONTHLY
//   ai   the pages AI answers cite for the business's prompts (already
//        stored; reading them is free): Authority weekly
// Starter, Essentials and Growth run none (Brandon, 22 Oct 2026).
// THE CADENCE IS IN CODE: intervalDays never answers fewer than 7 days, and
// answers null (never) for a rung or scope not in the table.
//
// PRICES (DataForSEO Content Analysis, read 10 Oct 2026): $0.024 a search plus
// $0.000036 a row; a search reads at most SEARCH_LIMIT rows.

import { priceUsd } from '../serpFeed.js';

// Brandon, 22 Oct 2026: the mention finder is AUTHORITY only (Links & Mentions'
// Mentions tab); Growth has the Links tab (backlinks) and no mention finder.
export const MENTION_TIERS = Object.freeze({
  authority: Object.freeze({ own: 7, gap: 30, ai: 7 }),
});
export const MENTION_FLOOR_DAYS = 7;
/** Rows one web search reads at most. */
export const SEARCH_LIMIT = 100;
export const SEARCH_ROW_USD = 0.000036;
/** Competitor names searched for the mention gap, at most. */
export const GAP_COMPETITORS = 3;
/** Pages read by our crawler in one scope of one run, at most (free, but polite). */
export const PAGES_PER_SCOPE = 40;
/** Hosts whose pages are never listed: the business's own social profiles and the search engines. */
export const SKIP_HOSTS = Object.freeze([
  'facebook.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com', 'youtube.com', 'tiktok.com', 'pinterest.com',
  'google.com', 'bing.com', 'yahoo.com', 'duckduckgo.com', 'maps.apple.com',
]);

const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6;

/** Our price for one web search that answered `rows` rows. */
export function webSearchUsd(rows) {
  const n = Math.max(0, Math.min(SEARCH_LIMIT, Math.floor(Number(rows) || 0)));
  return round6(priceUsd('web_search_request', 1) + n * SEARCH_ROW_USD);
}

/** The most one web search can cost. */
export function maxSearchUsd() {
  return webSearchUsd(SEARCH_LIMIT);
}

/** Days between two runs of a scope for a rung, or null (never). */
export function intervalDays(tier, scope, table = MENTION_TIERS) {
  const t = String(tier || '').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(table, t)) return null;
  const n = Number(table[t]?.[scope]);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.max(MENTION_FLOOR_DAYS, n);
}

const dayOf = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
export function daysBetween(from, to) {
  const a = Date.parse(`${dayOf(from)}T00:00:00Z`);
  const b = Date.parse(`${dayOf(to)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Infinity;
  return Math.round((b - a) / 86400000);
}

/** Is a scope due, given the day of its last run? */
export function isDue(lastDay, days, today) {
  if (days == null) return false;
  if (!lastDay) return true;
  return daysBetween(lastDay, today) >= Math.max(MENTION_FLOOR_DAYS, days);
}

/** The next day a scope runs, or null. */
export function nextDay(lastDay, days, today) {
  if (days == null) return null;
  if (!lastDay) return dayOf(today);
  const due = new Date(Date.parse(`${dayOf(lastDay)}T00:00:00Z`) + Math.max(MENTION_FLOOR_DAYS, days) * 86400000).toISOString().slice(0, 10);
  return due > dayOf(today) ? due : dayOf(today);
}

export default { MENTION_TIERS, MENTION_FLOOR_DAYS, SEARCH_LIMIT, SEARCH_ROW_USD, GAP_COMPETITORS, PAGES_PER_SCOPE, SKIP_HOSTS, webSearchUsd, maxSearchUsd, intervalDays, daysBetween, isDue, nextDay };

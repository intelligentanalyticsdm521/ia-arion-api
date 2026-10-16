// lib/seoLinks/plan.js - how often, for which websites and at what price the
// link checks run, by the site's SEO add-on rung. Pure; no database, no network.
//
// Brandon, 11 Oct 2026: backlinks QUARTERLY on Growth and MONTHLY on
// Authority, from the data feed (the site's own domain and its competitors).
// Starter and Essentials buy no link checks. Bing Webmaster's inbound links for
// a connected site's own domain are free and read WEEKLY on every rung (the
// read-through, 10 Oct 2026, extra 11: "free backlinks for every tier from
// Bing").
//
// THE CADENCE IS IN CODE: feedIntervalDays answers null (never) for a rung
// that is not Growth or Authority, and never fewer than 30 days for any rung.
//
// PRICES (scope section 4; RESEARCH_SEO_PRICES section 1): one backlinks
// request $0.024 (lib/serpFeed.js FEED_PRICES_USD.backlinks_request) plus
// $0.000036 per row. One website's check is two requests: the summary (one
// row) and its referring domains (at most 1,000 rows), about $0.084.

import { priceUsd } from '../serpFeed.js';
import { competitorLimitFor } from '../seoOwn/limits.js';
import { bareDomain } from './diff.js';

/** Days between two data feed link checks of one website, by rung. */
export const LINK_FEED_DAYS = Object.freeze({ growth: 90, authority: 30 });
/** The fewest days between two data feed link checks, whatever the table says. */
export const LINK_FEED_FLOOR_DAYS = 30;
/** Days between two Bing reads of a site's own links (free). */
export const BING_LINK_DAYS = 7;
/** Rows one referring-domains request reads at most. */
export const REFERRING_DOMAINS_LIMIT = 1000;
/** The provider's price per row of a backlinks answer. */
export const BACKLINK_ROW_USD = 0.000036;

const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6;

/** Our price for one backlinks request that answered `rows` rows. */
export function backlinkRequestUsd(rows) {
  const n = Math.max(0, Math.floor(Number(rows) || 0));
  return round6(priceUsd('backlinks_request', 1) + n * BACKLINK_ROW_USD);
}

/** The most one website's check can cost: the summary plus a full page of referring domains. */
export function websiteCheckMaxUsd() {
  return round6(backlinkRequestUsd(1) + backlinkRequestUsd(REFERRING_DOMAINS_LIMIT));
}

/** Days between data feed link checks for a rung, or null when the rung buys none. */
export function feedIntervalDays(tier, table = LINK_FEED_DAYS) {
  const t = String(tier || '').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(table, t)) return null;
  const n = Number(table[t]);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.max(LINK_FEED_FLOOR_DAYS, n);
}

const dayOf = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));

/** Whole days from `from` (YYYY-MM-DD) to `to`. */
export function daysBetween(from, to) {
  const a = Date.parse(`${dayOf(from)}T00:00:00Z`);
  const b = Date.parse(`${dayOf(to)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Infinity;
  return Math.round((b - a) / 86400000);
}

/** Is a check due, given the last check's day? Pure. */
export function isLinkCheckDue(lastCheckedFor, intervalDays, today) {
  if (intervalDays == null) return false;
  if (!lastCheckedFor) return true;
  return daysBetween(lastCheckedFor, today) >= intervalDays;
}

/** The day the next check falls due (YYYY-MM-DD), or null when the rung buys none. */
export function nextCheckDay(lastCheckedFor, intervalDays, today) {
  if (intervalDays == null) return null;
  if (!lastCheckedFor) return dayOf(today);
  const due = new Date(Date.parse(`${dayOf(lastCheckedFor)}T00:00:00Z`) + intervalDays * 86400000).toISOString().slice(0, 10);
  return due > dayOf(today) ? due : dayOf(today);
}

/**
 * The websites a site's data feed check reads: its own domain first, then its
 * active competitors up to the rung's competitor count. Pure.
 * @returns {Array<{ domain, isOwn, competitorId }>}
 */
export function feedWebsitesFor(site, competitors = []) {
  const own = bareDomain(site?.domain);
  const out = own ? [{ domain: own, isOwn: true, competitorId: null }] : [];
  const seen = new Set(out.map((x) => x.domain));
  const limit = competitorLimitFor(site?.seo_addon_tier);
  for (const c of competitors || []) {
    if (out.length - (own ? 1 : 0) >= limit) break;
    const d = bareDomain(c?.domain);
    if (!d || seen.has(d)) continue;
    seen.add(d);
    out.push({ domain: d, isOwn: false, competitorId: c.seo_competitor_id == null ? null : Number(c.seo_competitor_id) });
  }
  return out;
}

export default {
  LINK_FEED_DAYS, LINK_FEED_FLOOR_DAYS, BING_LINK_DAYS, REFERRING_DOMAINS_LIMIT, BACKLINK_ROW_USD,
  backlinkRequestUsd, websiteCheckMaxUsd, feedIntervalDays, daysBetween, isLinkCheckDue, nextCheckDay, feedWebsitesFor,
};

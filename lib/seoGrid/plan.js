// lib/seoGrid/plan.js - the local rank grid (SEO > Keywords & Rankings > Map
// grid; the replacement read-through, 10 Oct 2026, extra 6). Pure: no
// database, no network.
//
// WHAT A GRID IS. A square of points over the business's service area, centred
// on its main Business Profile location. At each point one Google Maps pull is
// bought from the data feed (lib/serpFeed.js, engine google_local, purpose
// local_rank) with the point's coordinates, so the answer is the map pack a
// person standing there would see: our place in it, and the listings above us
// with their rating, reviews, photos, hours and whether they are claimed. The
// competitors' ratings come in the SAME pull; nothing more is bought for them.
//
// BY RUNG (the read-through, section 1.1; Brandon's cadence of 10 Oct 2026):
//   Growth     5 keywords, 5 x 5 = 25 points, MONTHLY  (about $0.08 a month)
//   Authority 10 keywords, 7 x 7 = 49 points, WEEKLY   (about $1.27 a month)
//   Starter and Essentials buy no grid.
// THE CADENCE IS IN CODE: gridIntervalDays never answers fewer than 7 days, and
// answers null (never) for a rung that is not in the table.

import { checkPriceUsd, LOCAL_DEPTH } from '../serpFeed.js';

/** The rung -> the grid it may buy. */
export const GRID_TIERS = Object.freeze({
  growth: Object.freeze({ keywords: 5, size: 5, days: 30 }),
  authority: Object.freeze({ keywords: 10, size: 7, days: 7 }),
});
/** The fewest days between two grids of one keyword, whatever the table says. */
export const GRID_FLOOR_DAYS = 7;
/** The grid's half-width when the service area does not say (miles). */
export const DEFAULT_RADIUS_MILES = 5;
/** Never wider or narrower than this, whatever the service area says (miles). */
export const RADIUS_LIMITS_MILES = Object.freeze({ min: 1, max: 25 });
const KM_PER_MILE = 1.609344;
const KM_PER_DEGREE_LAT = 111.32;
/** Posted pulls not read back in this many hours are given up ('expired'); their cost stays recorded. */
export const GRID_EXPIRE_HOURS = 72;

/** The rung's grid, or null when the rung buys none. */
export function gridTier(tier, table = GRID_TIERS) {
  const t = String(tier || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(table, t) ? table[t] : null;
}

/** Days between two grids of one keyword for a rung, or null (never). */
export function gridIntervalDays(tier, table = GRID_TIERS) {
  const plan = gridTier(tier, table);
  if (!plan) return null;
  const n = Number(plan.days);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.max(GRID_FLOOR_DAYS, n);
}

const dayOf = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));

/** Whole days from `from` to `to` (YYYY-MM-DD or Date). */
export function daysBetween(from, to) {
  const a = Date.parse(`${dayOf(from)}T00:00:00Z`);
  const b = Date.parse(`${dayOf(to)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Infinity;
  return Math.round((b - a) / 86400000);
}

/** Is a keyword's grid due, given the day of its last grid? */
export function isGridDue(lastCheckedFor, intervalDays, today) {
  if (intervalDays == null) return false;
  if (!lastCheckedFor) return true;
  return daysBetween(lastCheckedFor, today) >= Math.max(GRID_FLOOR_DAYS, intervalDays);
}

/** The day the next grid falls due, or null. */
export function nextGridDay(lastCheckedFor, intervalDays, today) {
  if (intervalDays == null) return null;
  if (!lastCheckedFor) return dayOf(today);
  const due = new Date(Date.parse(`${dayOf(lastCheckedFor)}T00:00:00Z`) + Math.max(GRID_FLOOR_DAYS, intervalDays) * 86400000).toISOString().slice(0, 10);
  return due > dayOf(today) ? due : dayOf(today);
}

/** The grid's half-width in miles from the site's service area (radius_miles), clamped. */
export function radiusMilesFor(serviceArea) {
  let area = serviceArea;
  if (typeof area === 'string') { try { area = JSON.parse(area); } catch { area = null; } }
  const n = Number(area?.radius_miles ?? area?.radiusMiles);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_RADIUS_MILES;
  return Math.min(RADIUS_LIMITS_MILES.max, Math.max(RADIUS_LIMITS_MILES.min, n));
}

/**
 * The grid's points, row by row from the north-west corner. Pure.
 * @returns {{ spacingKm: number, points: Array<{ index, row, col, lat, lng }> }}
 */
export function gridPoints(center, size, radiusMiles = DEFAULT_RADIUS_MILES) {
  const blank = (v) => v === null || v === undefined || String(v).trim() === '';
  const lat0 = blank(center?.lat) ? NaN : Number(center.lat);
  const lng0 = blank(center?.lng) ? NaN : Number(center.lng);
  if (!Number.isFinite(lat0) || !Number.isFinite(lng0) || Math.abs(lat0) > 85 || Math.abs(lng0) > 180) throw new Error('the grid needs the business location\'s coordinates');
  const n = Number(size);
  if (!Number.isInteger(n) || n < 3 || n > 9 || n % 2 === 0) throw new Error('the grid size must be an odd number from 3 to 9');
  const halfKm = Number(radiusMiles) * KM_PER_MILE;
  const spacingKm = (2 * halfKm) / (n - 1);
  const kmPerDegLng = KM_PER_DEGREE_LAT * Math.cos((lat0 * Math.PI) / 180);
  const mid = (n - 1) / 2;
  const points = [];
  for (let row = 0; row < n; row += 1) {
    for (let col = 0; col < n; col += 1) {
      const northKm = (mid - row) * spacingKm;
      const eastKm = (col - mid) * spacingKm;
      points.push({
        index: row * n + col, row, col,
        lat: Math.round((lat0 + northKm / KM_PER_DEGREE_LAT) * 1e6) / 1e6,
        lng: Math.round((lng0 + eastKm / kmPerDegLng) * 1e6) / 1e6,
      });
    }
  }
  return { spacingKm: Math.round(spacingKm * 100) / 100, points };
}

/** Dollars one grid point costs (one Maps pull, the 20 listings read). */
export function pointUsd() {
  return checkPriceUsd('google_local', LOCAL_DEPTH);
}

/** Dollars one keyword's whole grid costs on a rung (0 when the rung buys none). */
export function gridUsd(tier, table = GRID_TIERS) {
  const plan = gridTier(tier, table);
  return plan ? Math.round(plan.size * plan.size * pointUsd() * 1e6) / 1e6 : 0;
}

/**
 * The keywords a site's grid reads: its active keywords, lowest id first, up
 * to the rung's count. Pure.
 */
export function gridKeywordsFor(keywords, tier, table = GRID_TIERS) {
  const plan = gridTier(tier, table);
  if (!plan) return [];
  return [...(keywords || [])]
    .filter((k) => k && String(k.status || 'active') === 'active')
    .sort((a, b) => Number(a.seo_keyword_id) - Number(b.seo_keyword_id))
    .slice(0, plan.keywords);
}

export default {
  GRID_TIERS, GRID_FLOOR_DAYS, DEFAULT_RADIUS_MILES, RADIUS_LIMITS_MILES, GRID_EXPIRE_HOURS,
  gridTier, gridIntervalDays, daysBetween, isGridDue, nextGridDay, radiusMilesFor, gridPoints, pointUsd, gridUsd, gridKeywordsFor,
};

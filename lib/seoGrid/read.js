// lib/seoGrid/read.js - what SEO > Keywords & Rankings > Map grid shows for one
// site (GET /arion/seo/grid). Reads only; nothing here buys or writes.
//
//   - the plan: the rung's grid (size, keywords, how often), whether the site's
//     rank checks are switched on, whether the data feed is set up, whether the
//     Business Profile location has map coordinates, the next grid day
//   - the keywords with a grid, and for the chosen keyword its latest grid:
//     every point (our place, the listing first there), our average place, the
//     points where we are in the top 3
//   - the businesses on that grid (from the same pulls): their rating, reviews,
//     photos, claimed state, how many points they hold in the top 3, and, from
//     the grid before, how many reviews and photos they added and what changed
//     on their listing (review pace and the competitor listing watch, extras 7
//     and 16)
//   - our own review pace from the Business Profile (metric_monthly).
// Nothing checked yet says so; nothing is ever a made-up zero.

import sql from 'mssql';
import { feedConfig } from '../serpFeed.js';
import { gridTier, gridIntervalDays, nextGridDay, daysBetween } from './plan.js';

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));
/** A point where we are not among the listings read counts as this place in the average. */
export const NOT_FOUND_PLACE = 21;

const parse = (s) => { try { return JSON.parse(s || '[]') || []; } catch { return []; } };
const keyOf = (l) => (l.placeId ? `p:${l.placeId}` : l.domain ? `d:${l.domain}` : `n:${String(l.name || '').toLowerCase()}`);

/** The businesses on one grid, from its points' listings. Pure. */
export function businessesOnGrid(points) {
  const by = new Map();
  for (const p of points) {
    for (const l of p.listings || []) {
      const k = keyOf(l);
      const b = by.get(k) || {
        key: k, name: l.name, domain: l.domain, placeId: l.placeId, isOwn: false, isTracked: false,
        rating: null, reviews: null, photos: null, claimed: null, category: null, hours: null,
        pointsSeen: 0, pointsTop3: 0, rankSum: 0, bestRank: null,
      };
      b.isOwn = b.isOwn || !!l.isOwn;
      b.isTracked = b.isTracked || !!l.isTracked;
      // The listing's facts are the same at every point; the latest non-null wins.
      for (const f of ['rating', 'reviews', 'photos', 'claimed', 'category', 'hours', 'name', 'domain']) if (l[f] !== null && l[f] !== undefined) b[f] = l[f];
      b.pointsSeen += 1;
      if (l.rank <= 3) b.pointsTop3 += 1;
      b.rankSum += l.rank;
      b.bestRank = b.bestRank === null ? l.rank : Math.min(b.bestRank, l.rank);
      by.set(k, b);
    }
  }
  return [...by.values()].map((b) => ({ ...b, avgRank: b.pointsSeen ? Math.round((b.rankSum / b.pointsSeen) * 10) / 10 : null }))
    .sort((a, b) => b.pointsTop3 - a.pointsTop3 || (a.avgRank ?? 99) - (b.avgRank ?? 99));
}

/** What changed on each business since the grid before (pace and listing watch). Pure. */
export function withChanges(now, before, daysApart) {
  const prev = new Map((before || []).map((b) => [b.key, b]));
  return now.map((b) => {
    const p = prev.get(b.key);
    if (!p) return { ...b, change: null };
    const changes = [];
    if (p.claimed === false && b.claimed === true) changes.push('claimed its listing');
    if (p.category && b.category && p.category !== b.category) changes.push(`changed its category to ${b.category}`);
    if (p.hours && b.hours && p.hours !== b.hours) changes.push('changed its hours');
    const photosAdded = b.photos !== null && p.photos !== null ? b.photos - p.photos : null;
    if (photosAdded !== null && photosAdded > 0) changes.push(`added ${photosAdded} photo${photosAdded === 1 ? '' : 's'}`);
    const reviewsAdded = b.reviews !== null && p.reviews !== null ? b.reviews - p.reviews : null;
    const per30 = reviewsAdded !== null && daysApart > 0 ? Math.round((reviewsAdded * 30 / daysApart) * 10) / 10 : null;
    return { ...b, change: { since: p.day || null, reviewsAdded, reviewsPer30Days: per30, photosAdded, words: changes } };
  });
}

/** Summary of one grid's points. Pure. */
export function gridSummary(points) {
  const done = points.filter((p) => p.state === 'done');
  const found = done.filter((p) => p.position !== null);
  return {
    points: points.length,
    read: done.length,
    waiting: points.filter((p) => p.state === 'claimed' || p.state === 'posted').length,
    failed: points.filter((p) => p.state === 'failed' || p.state === 'expired').length,
    foundAt: found.length,
    top3At: found.filter((p) => p.position <= 3).length,
    averagePlace: done.length ? Math.round((done.reduce((s, p) => s + (p.position ?? NOT_FOUND_PLACE), 0) / done.length) * 10) / 10 : null,
  };
}

async function loadGrid(pool, siteId, keywordId, day) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('keywordId', sql.BigInt, keywordId)
    .input('day', sql.Date, day)
    .query(`/* seoGrid:read_points */
      SELECT point_index, grid_size, lat, lng, spacing_km, state, position, found_json, error_plain
        FROM arion.seo_grid_point
       WHERE site_id = @siteId AND seo_keyword_id = @keywordId AND checked_for = @day
       ORDER BY point_index`);
  return (r.recordset || []).map((p) => {
    const listings = parse(p.found_json);
    const first = listings.find((l) => l.rank === 1) || null;
    return {
      index: p.point_index, size: p.grid_size, row: Math.floor(p.point_index / p.grid_size), col: p.point_index % p.grid_size,
      lat: Number(p.lat), lng: Number(p.lng), spacingKm: Number(p.spacing_km), state: p.state,
      position: p.position === null ? null : Number(p.position),
      first: first ? { name: first.name, rating: first.rating, reviews: first.reviews, isOwn: !!first.isOwn } : null,
      listings,
      error: p.error_plain || null,
    };
  });
}

/**
 * @param {object} pool
 * @param {{ site: { site_id, tenant_id, seo_addon_tier, seo_feed_on }, keywordId?: number, now?: Date, env?: object }} args
 */
export async function readSiteGrid(pool, { site, keywordId = null, now = new Date(), env = process.env }) {
  const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
  const plan = gridTier(rung);
  const days = gridIntervalDays(rung);
  const out = {
    plan: plan ? { rung, size: plan.size, points: plan.size * plan.size, keywords: plan.keywords, cadence: days <= 7 ? 'weekly' : 'monthly' } : null,
    planWords: plan ? null : 'The map grid comes with the Growth and Authority SEO plans.',
    switchedOn: site.seo_feed_on === true || Number(site.seo_feed_on) === 1,
    feedReady: feedConfig(env).ok,
    hasLocation: false,
    nextGridDay: null,
    keywords: [],
    keyword: null,
    grid: null,
    summary: null,
    businesses: [],
    ownReviewPace: null,
  };
  const loc = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, site.tenant_id).input('siteId', sql.UniqueIdentifier, site.site_id)
    .query(`SELECT TOP 1 1 AS ok FROM arion.business_location WHERE tenant_id = @tenantId AND site_id = @siteId AND latitude IS NOT NULL AND longitude IS NOT NULL`);
  out.hasLocation = !!loc.recordset?.length;

  const kr = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).query(`/* seoGrid:read_keywords */
    SELECT k.seo_keyword_id, k.keyword, g.last_day, g.points
      FROM arion.seo_keyword k
      OUTER APPLY (SELECT last_day = MAX(checked_for), points = COUNT(*) FROM arion.seo_grid_point WHERE seo_keyword_id = k.seo_keyword_id) g
     WHERE k.site_id = @siteId AND k.status = N'active'
     ORDER BY CASE WHEN g.last_day IS NULL THEN 1 ELSE 0 END, k.seo_keyword_id`);
  out.keywords = (kr.recordset || []).map((k) => ({ id: Number(k.seo_keyword_id), keyword: k.keyword, lastGridDay: ymd(k.last_day) }));
  const lastAny = out.keywords.map((k) => k.lastGridDay).filter(Boolean).sort().pop() || null;
  out.nextGridDay = plan ? nextGridDay(lastAny, days, now) : null;

  const chosen = out.keywords.find((k) => k.id === Number(keywordId)) || out.keywords.find((k) => k.lastGridDay) || null;
  if (!chosen || !chosen.lastGridDay) { out.keyword = chosen; return out; }
  out.keyword = chosen;
  const points = await loadGrid(pool, site.site_id, chosen.id, chosen.lastGridDay);
  out.grid = { day: chosen.lastGridDay, size: points[0]?.size || null, spacingKm: points[0]?.spacingKm || null, points: points.map(({ listings, ...p }) => p) };
  out.summary = gridSummary(points);

  // The grid before, for the pace and the listing watch.
  const pr = await pool.request()
    .input('keywordId', sql.BigInt, chosen.id).input('day', sql.Date, chosen.lastGridDay)
    .query(`SELECT MAX(checked_for) AS prev FROM arion.seo_grid_point WHERE seo_keyword_id = @keywordId AND checked_for < @day AND state = N'done'`);
  const prevDay = ymd(pr.recordset?.[0]?.prev);
  const nowBiz = businessesOnGrid(points.filter((p) => p.state === 'done'));
  if (prevDay) {
    const before = businessesOnGrid((await loadGrid(pool, site.site_id, chosen.id, prevDay)).filter((p) => p.state === 'done')).map((b) => ({ ...b, day: prevDay }));
    out.businesses = withChanges(nowBiz, before, daysBetween(prevDay, chosen.lastGridDay)).slice(0, 12);
  } else {
    out.businesses = nowBiz.map((b) => ({ ...b, change: null })).slice(0, 12);
  }
  out.businesses = out.businesses.map(({ rankSum, ...b }) => b);

  const rp = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).query(`/* seoGrid:own_pace */
    SELECT TOP 1 period_month,
           pace = MAX(CASE WHEN metric_key = N'gbp_review_velocity' THEN value END),
           rating = MAX(CASE WHEN metric_key = N'gbp_rating' THEN value END),
           replied = MAX(CASE WHEN metric_key = N'gbp_response_rate' THEN value END)
      FROM arion.metric_monthly
     WHERE site_id = @siteId AND source = N'gbp' AND metric_key IN (N'gbp_review_velocity', N'gbp_rating', N'gbp_response_rate')
       AND (dimension IS NULL OR dimension = N'')
     GROUP BY period_month ORDER BY period_month DESC`);
  const own = rp.recordset?.[0];
  if (own && own.pace !== null) out.ownReviewPace = { month: ymd(own.period_month)?.slice(0, 7) || null, reviewsPerMonth: Number(own.pace), rating: own.rating === null ? null : Number(own.rating), replyRatePct: own.replied === null ? null : Number(own.replied) };
  return out;
}

export default { readSiteGrid, businessesOnGrid, withChanges, gridSummary, NOT_FOUND_PLACE };

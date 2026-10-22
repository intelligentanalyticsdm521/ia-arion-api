// lib/seoGrid/parse.js - one Google Maps pull, read for the grid. Pure.
//
// The answer's items of type 'maps_search' are the listings in map order
// (rank_group 1 = first). Each carries (DataForSEO's documentation, and the
// sandbox answer read 22 Oct 2026): title, domain, url, place_id, rating
// { value, votes_count }, total_photos, is_claimed, category, work_hours,
// phone, address. We keep, for every listing read, only what the Map grid page
// and the listing watch use. The business itself is found by its Google place
// id, else by its website.

import { sameSite, bareHost } from '../serpFeed.js';

/** How many listings of each pull are kept on the row. */
export const KEEP_LISTINGS = 20;

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
const whole = (v) => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null);

/** A listing's hours as one short line ("Mon 8:00-17:00, ..."), or null. */
export function hoursLine(workHours) {
  const t = workHours?.timetable;
  if (!t || typeof t !== 'object') return null;
  const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const pad = (n) => String(Number(n) || 0).padStart(2, '0');
  const parts = [];
  for (const d of days) {
    const slots = Array.isArray(t[d]) ? t[d] : null;
    if (!slots) continue;
    const s = slots.map((x) => `${Number(x?.open?.hour) || 0}:${pad(x?.open?.minute)}-${Number(x?.close?.hour) || 0}:${pad(x?.close?.minute)}`).join(' ');
    parts.push(`${d.slice(0, 3)} ${s}`);
  }
  return parts.length ? parts.join(', ').slice(0, 300) : null;
}

/**
 * @param {object} result  the provider's result object for one pull (or null: no listings)
 * @param {{ domain, placeId?, competitors?: string[] }} who
 * @returns {{ position: number|null, listings: Array<object>, itemsRead: number }}
 */
export function parseGridResult(result, { domain, placeId = null, competitors = [] } = {}) {
  const items = (Array.isArray(result?.items) ? result.items : []).filter((it) => it && it.type === 'maps_search');
  const compKeys = new Set((competitors || []).map(bareHost).filter(Boolean));
  let position = null;
  const listings = [];
  for (const it of items) {
    const rank = whole(it.rank_group);
    if (!rank) continue;
    const host = bareHost(it.domain || it.url || '');
    const isOwn = (placeId && it.place_id && String(it.place_id) === String(placeId)) || (!!host && sameSite(host, domain));
    if (isOwn && position === null) position = rank;
    if (listings.length >= KEEP_LISTINGS) continue;
    listings.push({
      rank,
      name: String(it.title || '').slice(0, 200) || null,
      domain: host || null,
      placeId: it.place_id ? String(it.place_id).slice(0, 120) : null,
      rating: num(it.rating?.value),
      reviews: whole(it.rating?.votes_count),
      photos: whole(it.total_photos),
      claimed: typeof it.is_claimed === 'boolean' ? it.is_claimed : null,
      category: it.category ? String(it.category).slice(0, 120) : null,
      hours: hoursLine(it.work_hours),
      isOwn: !!isOwn,
      isTracked: !!host && [...compKeys].some((c) => sameSite(host, c)),
    });
  }
  return { position, listings, itemsRead: items.length };
}

export default { KEEP_LISTINGS, hoursLine, parseGridResult };

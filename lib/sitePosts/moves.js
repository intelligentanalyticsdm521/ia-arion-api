// lib/sitePosts/moves.js — which website addresses a change moves, and where
// they go now (piece 6: a post's, landing page's, category's or tag's address
// changes; the old one redirects to the new one, so no link and no search
// result breaks). Pure; routes/arion/sitePosts.js hands the answer to
// lib/siteRedirects/store.js addAuto.

import { isLive } from './store.js';

const live = (p, now) => isLive({ status: p.status, trashed_at: p.trashed ? (p.trashedAt || true) : null, published_at: p.publishedAt }, now);

/** A post that was on the website moved (its address or its landing page changed). */
export function postMoves(before, beforeLanding, after, afterLanding, now = new Date()) {
  if (!before || !beforeLanding || !afterLanding || !live(before, now)) return [];
  const from = `/${beforeLanding.slug}/${before.slug}`;
  const to = `/${afterLanding.slug}/${after.slug}/`;
  return from === to.slice(0, -1) ? [] : [{ from, to }];
}

/** A landing page's address changed: it and every post on the website under it move. */
export function landingMoves(oldSlug, newSlug, posts, landingId, now = new Date()) {
  if (!oldSlug || oldSlug === newSlug) return [];
  const mine = posts.filter((p) => String(p.landingId).toLowerCase() === String(landingId).toLowerCase() && live(p, now));
  return [{ from: `/${oldSlug}`, to: `/${newSlug}/` }, ...mine.map((p) => ({ from: `/${oldSlug}/${p.slug}`, to: `/${newSlug}/${p.slug}/` }))];
}

/** A category's or tag's address changed. */
export function termMoves(kind, oldSlug, newSlug) {
  if (!oldSlug || oldSlug === newSlug || !['category', 'tag'].includes(kind)) return [];
  return [{ from: `/${kind}/${oldSlug}`, to: `/${kind}/${newSlug}/` }];
}

export default { postMoves, landingMoves, termMoves };

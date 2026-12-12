// lib/seRankingRetired.js — SE Ranking is retired.
//
// Brandon, 12 Dec 2026: "yes, no one should be on SE Ranking." Every SEO site
// was switched to our own tables (arion.seo_switch_off; MAG and Briarwood on
// 10 Dec, IA and Rolling In It on 12 Dec) and the SE Ranking account is being
// cancelled. Every SE Ranking HTTP call this service can make goes through
// seRankingRetired(): while it answers true, no request leaves, and each
// caller answers the way it already does when no SE Ranking key is set (no
// data, a "not configured" verdict, the fallback provider).
//
// A hand run that must read SE Ranking one more time (for example
// scripts/_map_seranking_history.mjs --engine-list) sets SERANKING_ENABLED=1
// for that run only. Production never sets it.

export const SE_RANKING_RETIRED_DETAIL = 'SE Ranking is retired (12 Dec 2026); no SE Ranking call is made. A hand run sets SERANKING_ENABLED=1.';

/** True unless SERANKING_ENABLED is exactly "1". */
export function seRankingRetired(env = process.env) {
  return String(env?.SERANKING_ENABLED ?? '').trim() !== '1';
}

export default { seRankingRetired, SE_RANKING_RETIRED_DETAIL };

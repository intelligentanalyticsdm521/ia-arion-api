// lib/seoLinks/strength.js - OUR link strength, 0 to 100 (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md section 5.6; the name is
// Brandon's decision of 11 Oct 2026). THE ONE PLACE the formula lives: the
// link runner writes arion.seo_link_strength with it, and the Competitors
// explainer prints STRENGTH_WORDS from the API, so the page and the number
// can never disagree. Pure; no database, no network.
//
// THE FORMULA (version ls-1):
//   points(site) = 0.75 x log10(1 + referring domains) + 0.25 x log10(1 + links)
//   ceiling      = the most points any website in the comparison has, and never
//                  less than a reference website with 1,000 referring domains
//                  and 10,000 links (3.25 points), so a small field is not
//                  stretched until a weak site reads 100
//   strength     = round(100 x points / ceiling), held between 0 and 100
// The comparison is every website a link check has read for our clients and
// their competitors (each website's latest check within LINK_STRENGTH_WINDOW_DAYS,
// the data feed's check before Bing's when both are there). Referring domains
// weigh three times as much as links: one website linking a thousand times is
// one vote, not a thousand.
//
// It is labelled ours everywhere it shows. No other company's score is read
// into it or shown beside it.

export const STRENGTH_FORMULA_VERSION = 'ls-1';
export const STRENGTH_LABEL = 'Link strength (ours)';
export const DOMAIN_WEIGHT = 0.75;
export const LINK_WEIGHT = 0.25;
export const REFERENCE = Object.freeze({ referringDomains: 1000, links: 10000 });
/** A check older than this is not used for the score. */
export const LINK_STRENGTH_WINDOW_DAYS = 400;

export const STRENGTH_WORDS = 'Link strength is our own figure, 0 to 100. For each website we take two numbers from its latest link check: how many other websites link to it, and how many links they make in all. Points = 0.75 x log10(1 + linking websites) + 0.25 x log10(1 + links). The website with the most points among every site we check for our clients and their competitors scores 100 and the rest are scaled to it; the scale never tops out below a website with 1,000 linking websites and 10,000 links, so a small field is not stretched. A dash means no link check has read that website yet.';

const nonNeg = (n) => {
  const x = Number(n);
  return Number.isFinite(x) && x > 0 ? x : 0;
};

/** The points one website earns. Pure. */
export function linkPoints(referringDomains, links) {
  return DOMAIN_WEIGHT * Math.log10(1 + nonNeg(referringDomains)) + LINK_WEIGHT * Math.log10(1 + nonNeg(links));
}

/** The reference website's points: the lowest the ceiling may be. */
export const REFERENCE_POINTS = linkPoints(REFERENCE.referringDomains, REFERENCE.links);

/** Strength from points and a ceiling. Pure. */
export function strengthFrom(points, ceiling) {
  const c = Math.max(Number(ceiling) || 0, REFERENCE_POINTS);
  const s = Math.round((100 * nonNeg(points)) / c);
  return Math.max(0, Math.min(100, s));
}

/**
 * Score every website in one comparison. Pure.
 * @param {Array<{ domain, referringDomains, links, source? }>} entries  one per website
 * @returns {{ ceiling: number, scored: Array<{ domain, strength, referringDomains, links, source, points }> }}
 */
export function scoreDomains(entries) {
  const seen = new Map();
  for (const e of entries || []) {
    const d = String(e?.domain || '').trim().toLowerCase();
    if (!d || seen.has(d)) continue;
    seen.set(d, { domain: d, referringDomains: Math.round(nonNeg(e.referringDomains)), links: Math.round(nonNeg(e.links)), source: e.source || null });
  }
  const list = [...seen.values()].map((x) => ({ ...x, points: linkPoints(x.referringDomains, x.links) }));
  // The reference floor is applied in ONE place, strengthFrom.
  const strongest = Math.max(0, ...list.map((x) => x.points));
  return { ceiling: Math.max(strongest, REFERENCE_POINTS), scored: list.map((x) => ({ ...x, strength: strengthFrom(x.points, strongest) })) };
}

/**
 * The newest usable check per website from a list of snapshot rows: the data
 * feed's before Bing's, each the latest within the window. Pure.
 * @param {Array<{ domain, source, checked_for, referring_domains, links }>} rows
 */
export function pickLatestPerDomain(rows, today = new Date(), windowDays = LINK_STRENGTH_WINDOW_DAYS) {
  const cutoff = new Date(new Date(today).getTime() - windowDays * 86400000).toISOString().slice(0, 10);
  const best = new Map();
  const rank = (src) => (src === 'feed' ? 2 : 1);
  for (const r of rows || []) {
    const day = r.checked_for instanceof Date ? r.checked_for.toISOString().slice(0, 10) : String(r.checked_for || '').slice(0, 10);
    if (!day || day < cutoff) continue;
    if (r.referring_domains == null) continue;
    const d = String(r.domain || '').toLowerCase();
    const cur = best.get(d);
    if (!cur || rank(r.source) > rank(cur.source) || (rank(r.source) === rank(cur.source) && day > cur.day)) {
      best.set(d, { domain: d, source: r.source, day, referringDomains: Number(r.referring_domains), links: Number(r.links || 0) });
    }
  }
  return [...best.values()];
}

export default {
  STRENGTH_FORMULA_VERSION, STRENGTH_LABEL, STRENGTH_WORDS, DOMAIN_WEIGHT, LINK_WEIGHT, REFERENCE, REFERENCE_POINTS,
  LINK_STRENGTH_WINDOW_DAYS, linkPoints, strengthFrom, scoreDomains, pickLatestPerDomain,
};

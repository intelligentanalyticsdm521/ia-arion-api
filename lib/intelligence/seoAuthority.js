// lib/intelligence/seoAuthority.js — SEO Authority Position calculator.
//
// REPORT 1 of 6 (single-source: the rank tracker).
//
// SEO without SE Ranking (run 3): OUR rank checks first. When our own checks
// have read the site (ctx.ownSeo.rank, lib/intelligence/ownSeo.js), own and
// competitor visibility are our CTR-weighted visibility (the Rankings card's
// formula, labelled ours) over the site's keywords, and referring domains come
// from the latest link check on file (ctx.ownSeo.links); otherwise the SE
// Ranking read below is the fallback until the site's switch-off. No vendor's
// score is quoted and the words a person reads name no vendor.
//
// Models the site's SEO authority position against the competitor pool the
// SE Ranking project is tracking. Composite of:
//   - SE Ranking visibility score (own site)
//   - Avg visibility across the project's competitor list
//   - Backlink stats (referring domains + dofollow count)
//
// Higher is better. Score = clamp(50 + ((own_vis - comp_avg) * 2) + bl_boost).
//
// Single-source compliance (locked 2026-06-21): reads ONLY SE Ranking.
// Acquisition Efficiency (which previously needed SPARK formToContactRate)
// has been folded out of ARION's report set — visit→form analytics belong
// in SPARK; cross-product funnel is ARGUS Cross-Platform territory.
//
// Falls back to insufficient_data when the SE Ranking project hasn't been
// provisioned yet (Lite tenants without SEO add-on) or when no competitors
// have been registered.

import { fmtNum, insufficient, result, applyAgeMultiplier } from './utils.js';
import { getSiteOverview, getProjectCompetitors, getBacklinkStats, getProjectKeywords } from '../seranking.js';
import { ownRankNumbers } from './ownSeo.js';

export const REPORT_KEY = 'seo_authority';

// F-Onb-D7 — signals this calculator consumes. Keys must match utils.js SIGNAL_REGISTRY.
export const SIGNALS_USED = [
  { key: 'seranking.own_visibility',     tier: 'paid-seranking', label: 'SE Ranking own visibility' },
  { key: 'seranking.competitor_avg',     tier: 'paid-seranking', label: 'SE Ranking competitor avg' },
  { key: 'seranking.referring_domains',  tier: 'paid-seranking', label: 'SE Ranking referring domains' },
  { key: 'seranking.dofollow_backlinks', tier: 'paid-seranking', label: 'SE Ranking dofollow backlinks' },
];

/** The authority position from OUR rank checks (ctx.ownSeo.rank). */
export function seoAuthorityFromOurs(ctx) {
  const n = ownRankNumbers(ctx.ownSeo.rank);
  if (n.tracked === 0) {
    return insufficient(REPORT_KEY, 'No tracked keywords', 'Add the searches your customers type on the Keywords page to begin authority scoring.', []);
  }
  // No link check on file: referring domains are UNKNOWN (null), never shown
  // or scored as 0 (a placeholder shown as data).
  const links = ctx.ownSeo.links || null;
  return scoreAuthority(ctx, {
    ownVisibility: n.ownVisibility,
    trackedKeywords: n.tracked,
    competitorVisibilities: n.competitorVisibilities.filter((v) => Number.isFinite(v) && v > 0),
    referringDomains: links ? Number(links.referringDomains || 0) : null,
    dofollowBacklinks: null,
    visibilityNote: 'our visibility (CTR-weighted, our rank checks)',
  });
}

function scoreAuthority(ctx, { ownVisibility, trackedKeywords, competitorVisibilities, referringDomains, dofollowBacklinks, visibilityNote }) {
  const competitorAvg = competitorVisibilities.length > 0
    ? competitorVisibilities.reduce((s, n) => s + n, 0) / competitorVisibilities.length
    : null;
  const linksKnown = referringDomains != null;
  const blBoost = linksKnown ? Math.min(referringDomains / 50, 1) * 15 : 0;
  const visGap = competitorAvg != null ? ownVisibility - competitorAvg : 0;
  const rawScore = 50 + (visGap * 2) + blBoost;
  const dampened = applyAgeMultiplier(rawScore, ctx?.siteAgeMultiplier ?? 1.0);
  const score = Math.round(dampened);

  const observations = [];
  if ((ctx?.siteAgeMultiplier ?? 1.0) < 1.0) {
    observations.push(`Site age multiplier: ${ctx.siteAgeMultiplier.toFixed(2)} — score dampened for new site`);
  }
  observations.push(`Own visibility: ${ownVisibility.toFixed(1)}% across ${trackedKeywords} tracked keywords.`);
  if (competitorAvg != null) {
    observations.push(`Competitor average: ${competitorAvg.toFixed(1)}% (${competitorVisibilities.length} competitors). You are ${visGap >= 0 ? 'ahead' : 'behind'} by ${Math.abs(visGap).toFixed(1)} points.`);
  } else {
    observations.push('No competitors tracked yet — head-to-head visibility comparison is unavailable.');
  }
  observations.push(!linksKnown
    ? 'Backlink profile: no link check is on file yet, so links are left out of this score.'
    : dofollowBacklinks == null
      ? `Backlink profile: ${fmtNum(referringDomains)} referring domains on the latest link check.`
      : `Backlink profile: ${fmtNum(referringDomains)} referring domains, ${fmtNum(dofollowBacklinks)} dofollow links.`);

  const actions = [];
  if (visGap < -5) {
    actions.push('Visibility gap of 5+ points is sustained ground loss. Run keyword gap analysis vs the top-3 competitors and prioritize the queries where they outrank you 1-10.');
  }
  if (linksKnown && referringDomains < 20) {
    actions.push('Referring domain count is low. Pursue 2-3 high-quality backlinks per month from industry directories, partner sites, and earned mentions.');
  }
  if (competitorVisibilities.length === 0) {
    actions.push('Add 3-5 known competitors on the Competitors page so head-to-head visibility can be tracked.');
  }

  return result(
    REPORT_KEY,
    score,
    [
      { key: 'own_visibility', value: Number(ownVisibility.toFixed(1)), weight: 0.5, note: visibilityNote },
      { key: 'competitor_avg', value: competitorAvg != null ? Number(competitorAvg.toFixed(1)) : null, weight: 0.3, note: `${competitorVisibilities.length} competitors` },
      { key: 'referring_domains', value: linksKnown ? referringDomains : null, weight: 0.2, note: linksKnown ? 'unique referring domains' : 'no link check on file yet' },
    ],
    competitorAvg != null
      ? `${visGap >= 0 ? '+' : ''}${visGap.toFixed(1)} points vs ${competitorVisibilities.length} competitors · ${ownVisibility.toFixed(1)}% visibility`
      : `${ownVisibility.toFixed(1)}% visibility · no competitors tracked`,
    observations,
    actions,
    competitorVisibilities.length > 0 ? 'ok' : 'partial',
    competitorVisibilities.length === 0 ? 'Add competitors for head-to-head scoring.' : undefined,
  );
}

export async function calculateSeoAuthority(ctx) {
  // Our rank checks first; SE Ranking below is the fallback.
  if (ctx?.ownSeo?.rank) return seoAuthorityFromOurs(ctx);

  const { seRankingProjectId, tenantId } = ctx;

  if (!seRankingProjectId) {
    return insufficient(
      REPORT_KEY,
      'Rank tracking not set up',
      'Add the SEO package and track your keywords — required for authority scoring.',
      ['The SEO Authority Position report compares your visibility against tracked competitors. Both need keyword tracking.'],
    );
  }

  // Fetch in parallel; each call is independently cache-able at the seranking lib layer.
  //
  // 2026-06-22 — `total_keywords` is NOT returned by SE Ranking's
  // `GET /sites/{projectId}` payload. The authoritative keyword count
  // lives on `GET /sites/{projectId}/keywords` (the keyword array). The
  // old code read `overview.total_keywords`, coerced `undefined → 0`, and
  // short-circuited every Authority-tier tenant with "no tracked keywords"
  // even when 98 keywords were actually tracked. Pull the count from the
  // keyword endpoint and only bail out when THAT returns empty.
  // 2026-06-22 — Sentinel-based failure detection. The seranking lib
  // swallows HTTP errors and returns null / []. Without separating
  // "API call failed" from "API returned 0 rows", an upstream 400 on
  // /sites/{id} produced ownVisibility=0 → score = 50 + 0 + 0 = 50,
  // implying a real "parity" reading when in fact we had no data.
  const FAIL = Symbol('fail');
  const [overview, competitors, backlinkStats, keywords] = await Promise.all([
    getSiteOverview(seRankingProjectId, tenantId).catch(() => FAIL),
    getProjectCompetitors(seRankingProjectId, tenantId).catch(() => FAIL),
    getBacklinkStats(seRankingProjectId, tenantId).catch(() => FAIL),
    getProjectKeywords(seRankingProjectId, tenantId).catch(() => FAIL),
  ]);

  // Hard-fail when the primary signal source errored.
  if (overview === FAIL || keywords === FAIL) {
    return insufficient(
      REPORT_KEY,
      'Rank tracker unavailable',
      'The rank tracker returned an error for the site overview or keywords — retrying on the next refresh cycle.',
      ['The rank tracker could not be read. Cached intelligence will refresh on the next 12-hour cycle or manual recalculate.'],
    );
  }

  // Treat secondary-source failures as "no data" for those slots without
  // killing the whole report. Backlinks + competitors are enrichments.
  const safeCompetitors = competitors === FAIL ? [] : competitors;
  const safeBacklinkStats = backlinkStats === FAIL ? null : backlinkStats;

  const ownVisibility = Number(overview?.visibility ?? overview?.visibility_score ?? 0);
  const trackedKeywords = Array.isArray(keywords) ? keywords.length : 0;

  if (trackedKeywords === 0) {
    return insufficient(
      REPORT_KEY,
      'No tracked keywords',
      'Add the searches your customers type on the Keywords page to begin authority scoring.',
      [`The project is registered but has 0 tracked keywords — visibility can't be measured without ranking targets.`],
    );
  }

  // Average competitor visibility (when SE Ranking returns it on the competitor list).
  const competitorVisibilities = Array.isArray(safeCompetitors)
    ? safeCompetitors.map((c) => Number(c?.visibility ?? c?.visibility_score ?? 0)).filter((v) => Number.isFinite(v) && v > 0)
    : [];
  const referringDomains = Number(safeBacklinkStats?.referring_domains ?? safeBacklinkStats?.refdomains ?? 0);
  const dofollowBacklinks = Number(safeBacklinkStats?.dofollow ?? safeBacklinkStats?.backlinks_dofollow ?? 0);
  return scoreAuthority(ctx, { ownVisibility, trackedKeywords, competitorVisibilities, referringDomains, dofollowBacklinks, visibilityNote: 'visibility %' });
}

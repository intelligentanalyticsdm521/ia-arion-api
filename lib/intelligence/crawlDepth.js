// lib/intelligence/crawlDepth.js — Crawl Depth Score calculator.
//
// REPORT 4 of 6 (single-source: the site audit).
//
// SEO without SE Ranking (run 3): OUR crawl first. When our crawler has
// finished an audit of the site (ctx.ownSeo.audit, lib/intelligence/ownSeo.js:
// arion.seo_audit_run / seo_audit_page), coverage is the indexable pages our
// crawler reached by links, depth is clicks from the home page, errors are the
// pages that answered 4xx/5xx, and orphans are indexable pages nothing links
// to. Otherwise the SE Ranking audit read below is the fallback until the
// site's switch-off. The words a person reads name no vendor.
//
// Measures how completely the SE Ranking crawler reached your site on its
// most recent audit. Composite of:
//   - % of pages reached vs declared indexable universe
//   - Average crawl depth (clicks from homepage) — closer to homepage =
//     better internal-link distribution
//   - 4xx/5xx ratio on crawl
//   - Orphaned-page count
//
// Higher is better. A high score means your site architecture is healthy
// enough for crawlers to find everything. A low score signals broken
// internal links, deep-buried pages, robots.txt issues, or server errors.
//
// Single-source compliance (locked 2026-06-21): reads ONLY SE Ranking
// audit data via getAuditSummary + getAuditSections.
//
// Falls back to insufficient_data when no audit has run yet (audits run
// quarterly on Starter, monthly on Essentials/Growth, weekly on Authority
// per the tier matrix).

import { fmtNum, insufficient, result, applyAgeMultiplier } from './utils.js';
import { getAuditSummary, getAuditSections, listSiteAudits } from '../seranking.js';

export const REPORT_KEY = 'crawl_depth';

// F-Onb-D7 — signals this calculator consumes. Keys must match utils.js SIGNAL_REGISTRY.
export const SIGNALS_USED = [
  { key: 'seranking.audit', tier: 'paid-seranking', label: 'SE Ranking site audit' },
];

/** Crawl depth from OUR latest finished crawl (ctx.ownSeo.audit). */
export function crawlDepthFromOurs(ctx) {
  const a = ctx.ownSeo.audit;
  if (!(a.pagesIndexable > 0)) {
    return insufficient(
      REPORT_KEY,
      'Audit found no indexable pages',
      'Our latest site audit found no page that search engines may index. Check robots.txt and noindex settings, then run the audit again.',
      [`${fmtNum(a.pagesCrawled)} pages read; none indexable.`],
    );
  }
  return scoreCrawl(ctx, {
    reached: a.indexableReached,
    pagesIndexable: a.pagesIndexable,
    pagesCrawled: a.pagesCrawled,
    avgDepth: a.avgDepth == null ? 0 : a.avgDepth,
    errors4xx: a.errors4xx,
    errors5xx: a.errors5xx,
    orphanCount: a.orphans,
    note: 'indexable pages our crawler reached by links',
  });
}

function scoreCrawl(ctx, { reached, pagesIndexable, pagesCrawled, avgDepth, errors4xx, errors5xx, orphanCount, note }) {
  const coverage = pagesIndexable > 0 ? Math.min(1, reached / pagesIndexable) : 0;
  const depthQuality = avgDepth > 0
    ? Math.max(0, Math.min(1, (8 - avgDepth) / 5))
    : 0.5;  // unknown depth — neutral
  const errorRate = pagesCrawled > 0 ? (errors4xx + errors5xx) / pagesCrawled : 0;
  const rawScore = coverage * 60 + depthQuality * 25 + Math.max(0, 1 - errorRate * 2) * 15;
  const dampened = applyAgeMultiplier(rawScore, ctx?.siteAgeMultiplier ?? 1.0);
  const score = Math.round(Math.max(0, Math.min(100, dampened)));

  const observations = [];
  if ((ctx?.siteAgeMultiplier ?? 1.0) < 1.0) {
    observations.push(`Site age multiplier: ${ctx.siteAgeMultiplier.toFixed(2)} — score dampened for new site`);
  }
  observations.push(`Crawl coverage: ${fmtNum(reached)} of ${fmtNum(pagesIndexable)} indexable pages reached (${(coverage * 100).toFixed(1)}%).`);
  observations.push(`Average crawl depth: ${avgDepth.toFixed(1)} clicks from homepage. ${avgDepth <= 3 ? 'Healthy — most content is 2-3 clicks deep.' : avgDepth <= 5 ? 'Moderate — some pages buried 5+ clicks from home.' : 'Deep — significant content is 6+ clicks from home, crawlers may skip it.'}`);
  if (errors4xx > 0 || errors5xx > 0) {
    observations.push(`Crawl errors: ${fmtNum(errors4xx)} 4xx + ${fmtNum(errors5xx)} 5xx. Every 4xx is an internal link pointing at a missing page; every 5xx is a transient hosting issue worth investigating.`);
  }
  if (orphanCount > 0) {
    observations.push(`${fmtNum(orphanCount)} orphaned pages — published but nothing internally links to them. Search engines won't discover these reliably.`);
  }

  const actions = [];
  if (coverage < 0.8) {
    actions.push(`Crawler reached only ${(coverage * 100).toFixed(0)}% of indexable pages. Audit your robots.txt + XML sitemap completeness, then run the site audit again.`);
  }
  if (avgDepth > 5) {
    actions.push(`Avg depth ${avgDepth.toFixed(1)} is too deep. Add category landing pages or expand site navigation — every level closer to home boosts discoverability.`);
  }
  if (errors4xx >= 5) {
    actions.push(`Fix the ${fmtNum(errors4xx)} 4xx errors first — these are broken internal links wasting crawl budget on dead targets.`);
  }
  if (orphanCount > 0) {
    actions.push(`Add internal links from related/category pages to the ${fmtNum(orphanCount)} orphaned URLs, or set them noindex if they're intentional dead-ends.`);
  }

  return result(
    REPORT_KEY,
    score,
    [
      { key: 'crawl_coverage_pct', value: Math.round(coverage * 100), weight: 0.6, note },
      { key: 'avg_crawl_depth', value: Number(avgDepth.toFixed(1)), weight: 0.25, note: 'clicks from homepage' },
      { key: 'error_rate_pct', value: Number((errorRate * 100).toFixed(1)), weight: 0.15, note: '4xx + 5xx vs crawled' },
    ],
    `${(coverage * 100).toFixed(0)}% coverage · depth ${avgDepth.toFixed(1)} · ${fmtNum(errors4xx + errors5xx)} errors`,
    observations,
    actions,
  );
}

export async function calculateCrawlDepth(ctx) {
  // Our crawl first; the SE Ranking audit below is the fallback.
  if (ctx?.ownSeo?.audit) return crawlDepthFromOurs(ctx);

  const { seRankingProjectId, tenantId } = ctx;
  let { seRankingAuditId } = ctx;

  if (!seRankingProjectId) {
    return insufficient(
      REPORT_KEY,
      'No site audit yet',
      'Add the SEO package to get a site audit — required for crawl analysis.',
      ['Crawl Depth reads the most recent site audit.'],
    );
  }

  // 2026-06-22 — Auto-self-heal: if the local site row has no audit id but
  // the SE Ranking project is connected, look up the most recent audit on
  // SE Ranking's side. This recovers from onboarding cases where
  // `startSiteAudit` ran but the returned id never persisted to
  // arion.site.se_ranking_audit_id.
  if (!seRankingAuditId) {
    const audits = await listSiteAudits(seRankingProjectId, tenantId).catch(() => []);
    // Prefer the most recent completed audit; fall back to the most recent.
    const sorted = (audits || []).slice().sort((a, b) => {
      const ta = Date.parse(b?.finished_at || b?.completed_at || b?.updated_at || b?.started_at || b?.created_at || 0) || 0;
      const tb = Date.parse(a?.finished_at || a?.completed_at || a?.updated_at || a?.started_at || a?.created_at || 0) || 0;
      return ta - tb;
    });
    const completed = sorted.find((a) => /complete|finished|done|ready/i.test(String(a?.status || '')));
    const pick = completed || sorted[0] || null;
    if (pick?.id) {
      seRankingAuditId = pick.id;
    }
  }

  if (!seRankingAuditId) {
    return insufficient(
      REPORT_KEY,
      'No audit run yet',
      'Run your first site audit — it seeds the crawl-depth baseline.',
      ['SEO tracking is set up but no audit has completed yet.'],
    );
  }

  const [summary, sections] = await Promise.all([
    getAuditSummary(seRankingAuditId, tenantId).catch(() => null),
    getAuditSections(seRankingAuditId, tenantId).catch(() => []),
  ]);

  if (!summary) {
    return insufficient(
      REPORT_KEY,
      'Audit data unavailable',
      'The site audit returned no summary — likely a passing hiccup. Refresh shortly.',
      ['getAuditSummary returned null. Cached intelligence will refresh on the next 12-hour cycle or manual recalculate.'],
    );
  }

  // SE Ranking audit summary returns crawl-level signals under various field
  // names depending on the audit version. Be defensive across both.
  const pagesCrawled = Number(summary?.pages_crawled ?? summary?.crawled_pages ?? summary?.total_pages ?? 0);
  const pagesIndexable = Number(summary?.pages_indexable ?? summary?.indexable_pages ?? summary?.indexable_count ?? pagesCrawled);
  const avgDepth = Number(summary?.average_depth ?? summary?.avg_depth ?? summary?.crawl_depth_avg ?? 0);
  const errors4xx = Number(summary?.errors_4xx ?? summary?.client_errors ?? 0);
  const errors5xx = Number(summary?.errors_5xx ?? summary?.server_errors ?? 0);

  // 2026-06-22 — If the audit summary returned but every crawl-level
  // signal is zero, the audit either hasn't completed crawling or the
  // summary endpoint returned a stub. Previously this path scored ~28
  // (depthQuality=0.5 + a 15-point error-rate-of-0 bonus). Detect the
  // all-zeros case and bail to no_data so the gauge reflects truth.
  if (pagesCrawled === 0 && pagesIndexable === 0 && avgDepth === 0) {
    return insufficient(
      REPORT_KEY,
      'Audit summary empty',
      'The site audit summary has no crawl-level signals — the audit may still be running. Run a fresh audit.',
      ['getAuditSummary returned a payload with 0 pages_crawled, 0 pages_indexable, and 0 avg_depth. Crawl Depth scoring requires at least one of these to be populated.'],
    );
  }

  // Orphans count — pull from sections if available.
  const orphanSection = Array.isArray(sections)
    ? sections.find((s) => /orphan/i.test(String(s?.code || s?.key || s?.name || '')))
    : null;
  const orphanCount = Number(orphanSection?.count ?? orphanSection?.total ?? 0);

  return scoreCrawl(ctx, { reached: pagesCrawled, pagesIndexable, pagesCrawled, avgDepth, errors4xx, errors5xx, orphanCount, note: 'pages reached vs indexable' });
}

// middleware/arionRouteFeatures.js — which catalog feature each ARION route
// belongs to, read by ONE mounted gate in front of /arion and /intelligence.
//
// Replaces middleware/requireArionTier.js and its PATH_MIN_TIER table (15 path
// patterns -> a minimum tier), deleted on 11 Oct 2026. That table was the
// third hand-written copy of "which ARION tier gets what" (beside the Portal's
// SubNav rules and FEATURE_TIER_MATRIX_FULL.md), and it fell back to the
// raise-only arion.site.arion_tier when the subscription carried no tier.
// Brandon, 11 Oct 2026: "I would think we have a feature list and then a
// subscription tier list and those are synced up."
//
// NOW: a path names a FEATURE KEY, never a tier. What the key needs (ARION
// Pro, ARION Standard, the SEO add-on) lives only in core.features, and
// whether this business has it is platform-api's answer, payload.features[key],
// read by middleware/requireFeature.js. FIRST MATCH WINS. A path that matches
// nothing is every ARION owner's (requireArionAccess already answered "do you
// own ARION?"). Routes added later declare requireFeature(key) directly.
//
// SEO (/arion/seo/*) is NOT in this table: SEO is the add-on, gated per site
// by middleware/requireSeoAddon.js, which reads the same catalog rows
// (arion_seo_*, addon seo, and the rung each needs).
//
// Each row's key is the catalog row whose `source` names the old pattern
// (platform-api db/seed/feature_catalog.json, "arion:PATH_MIN_TIER:<regex>").
// Where the old single pattern covered several pages that a path can tell
// apart (Search Console vs Sitemaps vs IndexNow; Business reviews vs posts vs
// locations), the row is split so a per-business override of one page does
// not move the others. Two rows have no old pattern and close a gap where
// the Portal locked a page the API let through: GET /analytics/report (the
// Analytics Reports page, arion_analytics_reports) and POST /hosting/pagespeed
// (the Hosting Performance page, arion_hosting_performance).
//
// ANALYTICS: GET /arion/analytics answers every GA4 panel in one response
// (sessions, users, channels, devices, top pages), so it cannot tell the
// Audience / Content / Conversions pages apart; it is arion_analytics_overview.
// The Portal gates those three pages on their own keys.
import { requireFeature, featureDecision, intentForMethod, logDecision, answerRefusal } from './requireFeature.js';

// intent: a POST that spends model credits or posts publicly names it, so an
// undecided plan holds it instead of letting it run (requireFeature's rule).
const SPEND_ON_POST = (req) => (String(req.method).toUpperCase() === 'POST' ? 'spend' : intentForMethod(req.method));
const SEND_ON_POST = (req) => (String(req.method).toUpperCase() === 'POST' ? 'send' : intentForMethod(req.method));
// Every write on these paths changes what the public sees on Google, Bing or
// Apple (a profile edit, a photo, a Q&A answer, a post or a reply taken
// down), so each one is a send: an undecided plan holds it.
const SEND_ON_WRITE = (req) => (intentForMethod(req.method) === 'write' ? 'send' : 'read');

export const ROUTE_FEATURES = Object.freeze([
  // Analytics Reports. GET /analytics/report is called only by the Portal's
  // Analytics Reports page (arion_analytics_reports), so the API locks it
  // where the menu does. First, so the Analytics overview row cannot catch it.
  { re: /\/analytics\/report\b/i, key: 'arion_analytics_reports' },
  // IA Insights Reports, ARION Standard and up since 8 Dec 2026 (Brandon, F3 "Lock Insights, keep
  // Redirects"; platform-api 216). Redirects & 404s (below) stays every plan.
  { re: /\/analytics\/insights\b/i, key: 'arion_ia_insights_reports' },

  // Analytics (GA4)
  { re: /\/(website-)?analytics\b/i, key: 'arion_analytics_overview' },
  { re: /\/ga4\b/i, key: 'arion_analytics_overview' },

  // Bing Places and Apple Business Connect, before the Bing Webmaster rows
  { re: /\/my-business\/apple\b/i, key: 'arion_business_apple_overview', intent: SEND_ON_WRITE },
  { re: /\/my-business\/bing\b/i, key: 'arion_business_bing_overview', intent: SEND_ON_WRITE },

  // Search Console, Bing Webmaster
  { re: /\/console\/bing\b/i, key: 'arion_search_bing_copilot' },
  { re: /\/(search-console|gsc|console)\b/i, key: 'arion_search_performance' },
  { re: /\/search\/performance\b/i, key: 'arion_search_performance' },
  { re: /\/search\/(indexing|url-inspection|submit-url)\b/i, key: 'arion_search_indexing' },
  { re: /\/search\/(sitemaps|generate-sitemap)\b/i, key: 'arion_search_sitemaps' },
  { re: /\/search\/indexnow\b/i, key: 'arion_search_bing_indexnow' },
  // Core Web Vitals had no row, so its route ran for any ARION owner whatever
  // the plan said (found 16 Oct 2026 with the stored-results rewrite).
  { re: /\/search\/core-web-vitals\b/i, key: 'arion_search_core_web_vitals' },
  { re: /\/bing\b/i, key: 'arion_search_bing_copilot' },

  // Security
  { re: /\/security\/firewall\b/i, key: 'arion_website_security_firewall' },
  { re: /\/plugin\/security\/wordfence-config\b/i, key: 'arion_website_security_firewall' },
  { re: /\/security\/vulnerabilities\b/i, key: 'arion_website_security_vulnerabilities' },
  { re: /\/sites\/[^/]+\/vulnerabilities\b/i, key: 'arion_website_security_vulnerabilities' },

  // Website, Hosting
  { re: /\/staging\b/i, key: 'arion_website_staging' },
  // Bring your current site over lands in Staging (routes/arion/siteMigration.js, 12 Nov 2026).
  { re: /\/sites\/[^/]+\/migration\b/i, key: 'arion_website_staging' },
  // A website's posts on the platform (routes/arion/sitePosts.js, 22 Oct 2026).
  { re: /\/site-posts\b/i, key: 'arion_website_posts' },
  // ARION SEO > Redirects & 404s (routes/arion/seoRedirects.js, 22 Oct 2026).
  { re: /\/seo-redirects\b/i, key: 'arion_seo_redirects' },
  // Take your website with you (routes/arion/siteExport.js, 22 Oct 2026): with Publishing.
  { re: /\/sites\/[^/]+\/export\b/i, key: 'arion_publishing' },
  { re: /\/hosting\/dns\b/i, key: 'arion_hosting_domain_dns' },
  // POST /hosting/pagespeed runs the test the Portal's Hosting Performance page shows.
  { re: /\/hosting\/pagespeed\b/i, key: 'arion_hosting_performance' },

  // Business Profile (Google, Bing Places, Apple)
  { re: /\/review-replies\b/i, key: 'arion_business_reviews', intent: SEND_ON_POST },
  { re: /\/sites\/[^/]+\/apple\b/i, key: 'arion_business_apple_overview' },
  { re: /\/business\/reviews\/[^/]+\/draft-reply\b/i, key: 'arion_business_reviews', intent: SPEND_ON_POST },
  { re: /\/(business|gbp)\/reviews\b/i, key: 'arion_business_reviews', intent: SEND_ON_WRITE },
  { re: /\/business\/posts\b/i, key: 'arion_business_posts', intent: SEND_ON_WRITE },
  { re: /\/business\/services\b/i, key: 'arion_business_services', intent: SEND_ON_WRITE },
  { re: /\/(business|gbp)\/insights\b/i, key: 'arion_business_insights' },
  // Choosing WHICH Google listing a website shows is part of connecting it (16 Nov 2026,
  // Google Business Profile self-connect): the picker's list and its choice are on every plan
  // that has Business Profile (ARION Free "connects and views"); the Locations page
  // (/business-locations, every listing of a multi-location business) stays Standard.
  { re: /\/gbp\/(locations|select-location)\b/i, key: 'arion_business_overview' },
  { re: /\/business-locations\b/i, key: 'arion_business_locations' },
  // 10 Nov 2026 (SCOPE_ARION_CATALOG_2026-11-10): ARION Free connects and VIEWS its Google profile;
  // changing it (edits, photos, questions, a new listing) is the full profile, Standard and up
  // (arion_business_manage). Connecting and disconnecting stay on every plan.
  { re: /\/business\/(update|media|qanda)\b/i, key: 'arion_business_manage', intent: SEND_ON_WRITE },
  { re: /\/gbp\/create-listing\b/i, key: 'arion_business_manage', intent: SEND_ON_WRITE },
  { re: /\/my-business\/[^/]+\/?$/i, key: 'arion_business_overview', writeKey: 'arion_business_manage', intent: SEND_ON_WRITE },
  { re: /\/gbp\/(dis)?connect\b/i, key: 'arion_business_overview' },
  { re: /\/(gbp|business-profile|google-business|my-business|business)\b/i, key: 'arion_business_overview', writeKey: 'arion_business_manage' },

  // IA Insights Intelligence (matrix §6)
  { re: /\/intelligence\b/i, key: 'arion_ia_insights_intelligence' },
]);

/** The first ROUTE_FEATURES row for a path (query string ignored), or null. */
export function featureForPath(path) {
  const p = String(path || '').split('?')[0];
  return ROUTE_FEATURES.find((x) => x.re.test(p)) || null;
}

/** The key a request is decided on: a row's writeKey for a change (POST, PUT, PATCH, DELETE), else its key. */
export function keyForRequest(row, method) {
  if (!row) return null;
  return row.writeKey && intentForMethod(method) === 'write' ? row.writeKey : row.key;
}

/**
 * The mounted gate: finds the path's feature and applies requireFeature's
 * rule to it. A path with no feature passes straight through.
 * @param {object} [deps] { getEntitlements } test seam
 */
export function arionRouteFeatures(deps = {}) {
  return async function arionRouteFeatureGate(req, res, next) {
    const path = String(req.originalUrl || req.path || '').split('?')[0];
    const row = featureForPath(path);
    if (!row) return next();
    const tenantId = req.tenant?.tenantId;
    if (!tenantId) return next();
    const intent = typeof row.intent === 'function' ? row.intent(req) : intentForMethod(req.method);
    const key = keyForRequest(row, req.method);
    const d = await featureDecision(tenantId, key, intent, deps);
    logDecision(d, tenantId, path);
    if (answerRefusal(res, d)) return undefined;
    req.feature = { key, allowed: d.entry ? d.entry.allowed : null, needs: d.needs || null };
    return next();
  };
}

export { requireFeature };
export default arionRouteFeatures;

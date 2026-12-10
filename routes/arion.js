import { freeSitesDomain } from '../lib/freeSites/rules.js';
import { Router } from 'express';
import sql from 'mssql';
import { queueLocationCoords } from '../lib/seoOwn/locationCoords.js';
import { demoDataEnabled, demoShouldServe, demoAnalytics, demoSearchPerformance, demoGbp, demoGbpReviews } from '../lib/demoData.js';
import { getArionMetrics } from '../lib/arionMetrics.js';
import { insightsMetricsCache, insightsMetricsKey } from '../lib/insightsMetricsCache.js';
import crypto from 'node:crypto';
import { getServicesPool } from '../db/servicesPool.js';
import { getPlatformPool } from '../db/platformPool.js';
import { requireArionTenantAdmin } from '../middleware/requireArionTenantAdmin.js';
import { firePlatformEvent } from '../lib/platformEvents.js';
import { generateSiteToken, hashSiteToken } from '../lib/siteToken.js';
import { getEmailFromClaims } from '../lib/claims.js';
import { getSearchConsoleData, getSearchConsolePages, getSearchConsoleDevices, getSearchConsoleCountries, getSearchConsoleDates, getSearchConsolePageQuery, getAnalyticsData, resolveGscProperty } from '../lib/googleServices.js';
import {
  fetchBusinessInfo as gbpFetchInfo,
  patchBusinessInfo as gbpPatchInfo,
  fetchPerformance as gbpFetchPerformance,
  summarizePerformance as gbpSummarizePerf,
  formatAddress as gbpFormatAddress,
  fetchReviews as gbpFetchReviews,
  replyToReview as gbpReplyToReview,
  deleteReviewReply as gbpDeleteReviewReply,
  fetchLocalPosts as gbpFetchLocalPosts,
  createLocalPost as gbpCreateLocalPost,
  deleteLocalPost as gbpDeleteLocalPost,
  fetchQuestions as gbpFetchQuestions,
  answerQuestion as gbpAnswerQuestion,
  fetchServices as gbpFetchServices,
  fetchMedia as gbpFetchMedia,
  createMediaItem as gbpCreateMedia,
  deleteMediaItem as gbpDeleteMedia,
  resolveGbpLocationName,
} from '../lib/gbpApi.js';
import { draftReviewReply } from '../lib/gbpAiReply.js';
import { maybeTagGbpWebsite } from '../lib/gbpUtm.js';
import { tenantOwnsService } from '../lib/coreTenants.js';
import { getAccessToken } from '../lib/googleBusiness.js';
import { getTrafficData as bingGetTrafficData, getPageTrafficData as bingGetPageTrafficData, getSitemaps as bingGetSitemaps, submitUrl as bingSubmitUrl, getUrlSubmissionQuota as bingGetUrlSubmissionQuota, getCrawlStats as bingGetCrawlStats, getUrlInfo as bingGetUrlInfo, verifyKey as bingVerifyKey, getRankAndTrafficStats as bingGetRankAndTrafficStats, getTopQueries as bingGetTopQueries, summarizeQueryStats as bingSummarizeQueryStats, addSite as bingAddSite, getSiteEntry as bingGetSiteEntry, pollUntilVerified as bingPollUntilVerified } from '../lib/bingWebmaster.js';
import { fetchWordPressPages, detectSitemapUrl, submitToGoogle, submitToBing, listGoogleSitemaps } from '../lib/sitemapGenerator.js';
import { getDomainInfo, getDnsRecords, createDnsRecords, deleteDnsRecords, getSslStatus, getWpSiteInfo, getWpPages, getWpPosts, getWpPlugins } from '../lib/hostinger.js';
import { runPageSpeedTest } from '../lib/pagespeed.js';
import { plugin as pluginApi, pluginGet, pluginPost, pluginFetchAll } from '../lib/pluginClient.js';
import { effectiveInternalIps, mergedInternalIps, siteInternalIps, platformInternalIps, isValidIpOrCidr, callerIp, normalizeIp } from '../lib/internalTraffic.js';
import { requireSeoAddon } from '../middleware/requireSeoAddon.js';
import { gscSummarySql } from '../lib/searchConsoleSync.js';
import { AI_PROMPT_TIER_LIMITS, AI_PROMPT_ENGINES_BY_TIER, AIRT_ENGINE_BASE_NAMES, AIRT_BASE_NAME_TO_KEY, aiPromptAddDecision } from '../lib/aiPromptPolicy.js';
import { getKeywordPositions, getProjectCompetitors, getAuditSummary, getProjectKeywords, getSiteOverview, getPositionsHistory, addCompetitor as seRankingAddCompetitor, rawRequest as seRankingRaw } from '../lib/seranking.js';
import { getKeywordData as seRankingKeywordData } from '../lib/serankingData.js';
import { parsePositions, computeAggregateStats, resolveRange, buildEngineMetaMap, computeDecayingKeywords } from '../lib/serankingParse.js';
import formsRouter, { markSpamHandler } from './arion/forms.js';
import sitesRouter from './arion/sites.js';
import addWebsiteRouter from './arion/addWebsite.js';
import bookingsRouter from './arion/bookings.js';
import gbpRouter from './arion/gbp.js';
import integrationsRouter from './arion/integrations.js';
import pluginRouter from './arion/plugin.js';
import blocksRouter from './arion/blocks.js';
import sitePagesRouter from './arion/pages.js';
import siteWebsiteRouter from './arion/website.js';
import siteCommentsRouter from './arion/comments.js';
import intelligenceRouter from './arion/intelligence.js';
import contentAgentRouter from './arion/contentAgent.js';
import contentAgentEditRouter from './arion/contentAgentEdit.js';
import contentPlanRouter from './arion/contentPlan.js';
import socialWeekRouter from './arion/socialWeek.js';
import canvasReelsRouter from './arion/canvasReels.js';
// IDA voice phase 2 (10 Dec 2026): the look rounds' pictures, made by the real picture maker, cached per business.
import voiceLooksRouter from './arion/voiceLooks.js';
import arionAgentsRouter from './arion/agents.js';
import reviewRepliesRouter from './arion/reviewReplies.js';
import siteAuditsRouter from './arion/siteAudits.js';
import seoAuditRouter from './arion/seoAudit.js';
import seoOwnRouter from './arion/seoOwn.js';
import seoPageCheckRouter from './arion/seoPageCheck.js';
import { createSeoAiRouter } from './arion/seoAi.js';
import { createSeoTrackedRouter } from './arion/seoTracked.js';
import { createSeoCompetitorWriteRouter } from './arion/seoCompetitorWrite.js';
import { createSeoDataCostRouter } from './arion/seoDataCost.js';
import { createAgencyIdentityRouter } from './arion/agencyIdentity.js';
import seoFeedRouter from './arion/seoFeed.js';
import seoReportsRouter from './arion/seoReports.js';
import { buildSeoRankRouter } from './arion/seoRank.js';
import { createSeoLinksRouter } from './arion/seoLinks.js';
import { createSeoExtrasRouter } from './arion/seoExtras.js';
import siteHostingRouter from './arion/hosting.js';
// Business mailboxes on the business's own domain (item 7.7). See routes/arion/mailboxes.js.
import mailboxesRouter from './arion/mailboxes.js';
import sitePublishRouter from './arion/publish.js';
import siteDesignRouter from './arion/siteDesign.js';
import siteMigrationRouter from './arion/siteMigration.js';
import { createWebsiteBuildRouter } from './websiteBuild.js';
import spamSummaryRouter from './arion/spamSummary.js';
import sitePostsRouter from './arion/sitePosts.js';
import { newsletterHome } from '../lib/sitePosts/newsletterPost.js';
import seoRedirectsRouter from './arion/seoRedirects.js';
import siteExportRouter from './arion/siteExport.js';
import { isManagedRecord } from '../lib/hosting/checks.js';
import { buildDistributionSeries, toMoverRow } from '../lib/seoOwn/rankShape.js';
import { readCompetitorMoves } from '../lib/seoOwn/rankRead.js';
import { loadCapConfig, upsertCapConfig, DEFAULT_SURFACE as AI_CAP_SURFACE } from '../lib/websiteBuilder/costGuard.js';
import { signOAuthState } from '../lib/oauthState.js';
import { attachAgencyContext, isAgencyCaller } from '../lib/agency.js';
import { createSiteRequest, listSiteRequests, notifyFounderOfSiteRequest } from '../lib/siteRequests.js';
import { hasSiteToken, siteRefreshToken, siteSearchToken, GbpTokenUnreadable, tokenColumnsSql, hasSiteTokenSql } from '../lib/gbpTokenAtRest.js';
// The website's own credentials (site token, WordPress app password), sealed at rest; not the Google token above.
import { hasWpAppPassword, wpBasicAuth } from '../lib/siteSecretsAtRest.js';
import { reportSkip, usableValue } from '../lib/configHealth.js';
import { googleConnectScopeLogged, googleRedirectUri } from '../lib/googleOAuthConfig.js';
import { BRAND } from "../lib/brand.js";
import { agencyNameFor } from '../lib/agencyName.js';
import { actorEmail } from '../lib/actorOf.js';

/** A DNS record the platform keeps: whose it is and who changes it, named from data (defect 13 Nov 2026). PURE. */
export function managedRecordWords(agencyName) {
  return `${agencyName} manages this record so your website and email keep working. Ask ${agencyName} to change it.`;
}

const router = Router();

// Tier 3-3b (roles enforcement, 2026-07-04) — gate ARION admin-config MUTATIONS on
// the platform tenant role. Placed BEFORE all sub-router mounts + route defs so it
// intercepts first; it is write-only (reads pass) and byte-safe (everyone defaults
// to admin today; only an explicit `user`/`read_only` is restricted; founder/
// consultant bypass). Covers: integration connect/select (Google), Bing connect/
// verify/disconnect, SEO project reconfigure, GBP connect/select/disconnect, and all
// WordPress plugin config/maintenance. Content/SEO work routes are NOT gated.
router.use('/integrations', requireArionTenantAdmin);
router.use('/bing', requireArionTenantAdmin);
router.use('/seo/project/reconfigure', requireArionTenantAdmin);
router.use('/sites/:siteId/gbp', requireArionTenantAdmin);
router.use('/sites/:siteId/plugin', requireArionTenantAdmin);
// ARGUS pack 1 — switching an agent on for a business, setting what that business
// pays for it and how many posts a week it writes are tenant-admin acts. The
// middleware lets every GET through untouched (reads are always allowed), so an
// ordinary member can still SEE what the agent did on their own website.
router.use('/agents', requireArionTenantAdmin);
// ARION's review replies: approve / skip / run now are owner acts,
// gated exactly like /agents.
router.use('/review-replies', requireArionTenantAdmin);

// SE Ranking cost gate (Brandon 2026-08-21): no SE Ranking API call for a site
// without an active paid SEO add-on. Every /seo/* surface that reaches SE
// Ranking (keywords, rankings, overview, audit, competitors, AI prompts / AI
// search, decay, diagnostic, Market Monitor) is gated on
// arion.site.seo_addon_tier here. GET /seo (the upsell card) and /seo/project/*
// (provisioning) pass through — see middleware/requireSeoAddon.js.
router.use('/seo', requireSeoAddon());

// SEO pages that read OUR data (Search Console opportunities, the website
// plugin's link and image checks): routes/arion/seoOwn.js. After the gate, so
// each path passes the SEO add-on check and names its catalog key.
router.use(seoOwnRouter);

// The on-page checker: one page against one keyword (scope SEO section 3).
// Behind the SEO gate above, which names it arion_seo_keywords
// (/keywords/page-check); see routes/arion/seoPageCheck.js.
router.use('/seo/keywords/page-check', seoPageCheckRouter);

// The AI Search Results and AI Prompts pages on OUR tables (arion.seo_prompt,
// seo_ai_answer; scope SEO sections 3 and 5.5): /seo/ai-search/ours and
// /seo/ai-prompts/ours. Behind the SEO gate above (arion_seo_ai_search,
// arion_seo_ai_prompts) and before the SE Ranking AI routes further down, which
// keep running for the side by side month. See routes/arion/seoAi.js.
router.use(createSeoAiRouter());

// The SEO pages in the new shape (SCOPE_ARION_REDESIGN step 3): What to do
// next, the Map grid, the mention finder, the competitor content gap, the
// audit's Fix it / Approve / How to, and Search Performance's searches that
// brought leads and old pages that earned clicks, plus Bing crawl issues.
// After the SEO gate above (each /seo path keeps its catalog key). Reads and
// owner actions only; the paid pulls are the timers'. See routes/arion/seoExtras.js.
router.use(createSeoExtrasRouter({ loadSite: getSiteForTenant }));

// The agency's per-client SEO data cost this month (arion.seo_feed_cost; never
// charged to a client). Not under /seo; agencies only. See
// routes/arion/seoDataCost.js.
router.use(createSeoDataCostRouter());
// The agency serving the caller's business, for the Portal's "talk to us" words
// (routes/arion/agencyIdentity.js; nothing hardcoded for any agency).
router.use(createAgencyIdentityRouter());

// The rank check switch: whether the rank-check timer may buy checks for a site
// (scope SEO sections 3, 4, 5.2). Behind the SEO gate above, which names it
// arion_seo_rankings (/feed); only the agency may flip it. See
// routes/arion/seoFeed.js.
router.use('/seo/feed', seoFeedRouter);

// SEO > Reports (scope SEO sections 3 and 5.7): the site's report schedule,
// the report history, a report made now from our tables and its white-label
// PDF. Behind the SEO gate above, which names it arion_seo_reports (/reports).
// See routes/arion/seoReports.js.
router.use('/seo/reports', seoReportsRouter);

// The rank routes on OUR tables (arion.seo_keyword, seo_competitor,
// seo_position; scope SEO sections 3 and 5.3): GET /seo, /seo/rankings,
// /seo/overview, /seo/keyword/:id, /seo/competitors, /seo/decay and
// /seo/diagnostic answer from our readings, in the same shape, for a site that
// has them; a site with none (or ?source=se_ranking) passes on to the SE
// Ranking reads further down, unchanged, for the side by side month. After the
// SEO gate, so each path keeps its catalog key. See routes/arion/seoRank.js.
router.use(buildSeoRankRouter({ loadSite: getSiteForTenant, toSiteSummary }));

// Our link checks for a site (scope SEO sections 3 and 5.6): GET
// /seo/competitors/links, each website's linking websites, links, new and lost,
// our link strength and its formula. Behind the SEO gate above, which names it
// arion_seo_competitors. See routes/arion/seoLinks.js.
router.use(createSeoLinksRouter({ loadSite: getSiteForTenant }));

// Add a website (POST /sites/provision) and its setup progress, Apple's Mark as claimed, the
// editor link and the storage meter (routes/arion/sites.js). DEFECT 11 Nov 2026: never mounted
// since April, so all of them answered 404. It goes ahead of every /sites/:siteId router: those
// would read "provision" or "storage" as a site id (publish.js runs its admin check on every such
// path). It has no GET '/', so the list below (GET /sites) stays this file's.
// Add a website (MOCKUP_ADD_A_WEBSITE_2026-11-11, approved 15 Nov 2026; routes/arion/addWebsite.js): Website
// Studio sites, ahead of sites.js and every /sites/:siteId router ("add-website" is never a site id).
// sites.js POST /provision is the old WordPress path, kept until Brandon walks both (Gate D).
router.use('/sites/add-website', addWebsiteRouter);
router.use('/sites', sitesRouter);

// Sub-routers for site-scoped data (blueprint routes)
router.use('/sites/:siteId/forms', formsRouter);
// The same mark by submission id alone, for SPARK's lead window (a website
// lead carries the submission id as its external_ref, not the site id).
router.post('/forms/submissions/:submissionId/spam', markSpamHandler);
router.use('/sites/:siteId/bookings', bookingsRouter);
router.use('/sites/:siteId/gbp', gbpRouter);
// Hosting health (SCOPE_ARION_REDESIGN step 5): uptime, certificate, domain
// renewal, DNS health. See routes/arion/hosting.js and lib/hosting/.
router.use('/sites/:siteId/hosting', siteHostingRouter);
// Business mailboxes (PLAN_IDA_WORK_2026-11-10 item 7.7): Hostinger Starter mailboxes
// in IA's account, by plan; backend only until the mockup is approved.
router.use('/mailboxes', mailboxesRouter);
// Publishing (piece 2): one publish interface over the static (SFTP), WordPress
// and dev folder targets; Settings > ARION's Publishing and Tracking & scripts.
router.use('/sites/:siteId', sitePublishRouter);
// Allow comments (11 Nov 2026, Brandon: 'They shouldn't even have comments on at all'):
// off by default, kept off by the daily visit; Settings > ARION > Publishing (routes/arion/comments.js).
router.use('/sites/:siteId', siteCommentsRouter);
// Staging on our own data (piece 3): the design per environment; create, sync, push.
router.use('/sites/:siteId', siteDesignRouter);
// Bring your current site over (12 Nov 2026): read the old website into Staging (lib/siteMigration/*).
router.use('/sites/:siteId', siteMigrationRouter);
// AI website in minutes (approved mockup 6 Nov 2026): the same steps and build,
// signed in (the owner, or IA's consultant in the consulting wizard).
router.use('/website-build', createWebsiteBuildRouter({ mode: 'tenant' }));
// Is the robot check enough? Website > Overview's inquiries line (lib/spamMonitor.js).
router.use('/sites/:siteId/spam-summary', spamSummaryRouter);
// A website's posts on the platform (piece 5; lib/sitePosts/*).
router.use('/sites/:siteId/site-posts', sitePostsRouter);
// Where the newsletter is written (Newsletter from a post, 17 Nov 2026): the Website Studio site with a
// Newsletter page and that page, for Newsletter Studio's + New post (gated like Posts: /site-posts).
router.get('/newsletter/site-posts', async (req, res) => {
  try {
    const pool = await getServicesPool();
    return res.json({ data: await newsletterHome(pool, req.tenant.tenantId) });
  } catch (e) {
    console.error('[arion/newsletter/site-posts]', e);
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Try again in a moment.', status: 500 } });
  }
});
// ARION SEO > Redirects and the addresses people could not find (piece 6; lib/siteRedirects/store.js).
router.use('/sites/:siteId/seo-redirects', seoRedirectsRouter);
// Take your website with you: the files as a zip, the posts as WordPress's import file (piece 7).
router.use('/sites/:siteId/export', siteExportRouter);
router.use('/sites/:siteId', integrationsRouter);
// ARION IL Website Builder — block-emitter generation + draft persistence.
// See lib/websiteBuilder/ + db/migrations/024_ai_website_builder.sql.
router.use('/sites/:siteId/blocks', blocksRouter);

// ARION site builder — the Portal's Pages list and section-list editor.
// Reads and writes the live WordPress page through the IA plugin's site-token
// routes (W-2). Every ARION tier can use it (W-4); only the AI actions inside
// it will cost credits, and those are Phase 1B.
router.use('/sites/:siteId', sitePagesRouter);

// ARION pack 2 — everything that is the same on EVERY page: the menus, the
// brand colours and fonts, the header and footer through the theme's own
// options, and the two site switches. Same site token, same plugin, and
// mounted after pages.js so the two never fight over a path.
router.use('/sites/:siteId', siteWebsiteRouter);

// ARION Intelligence — 6 single-source reports + cached aggregator.
// See lib/intelligence/ + db/migrations/031_intelligence_cache.sql.
// Feeds the Intelligence Score side of Platform Pulse (the Platform Pulse
// itself + cross-tenant readout live in routes/intelligence.js + the
// platform_pulse_cache migration).
router.use('/sites/:siteId/intelligence', intelligenceRouter);

// ARION Content & Social Agent — review queue, run log, learned style and the
// propose-only code queue. See lib/contentAgent/ + db/migrations/063_content_agent.sql.
// Tenant-scoped from req.tenant.tenantId only; never from a route param.
router.use('/content-agent', contentAgentRouter);
// The owner's edit of a waiting draft, without approving it (PATCH /output/:id,
// 27 Oct 2026): its own router on the same path and chain (see the file).
router.use('/content-agent', contentAgentEditRouter);

// Set up ARION and the month plan (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING 3.2):
// POST /agent-setup/read, POST /content-plan/propose, GET /content-plan,
// PATCH /content-plan/:id, POST /content-plan/write. The writes spend AI
// credits and change the plan, so they need a business admin.
router.use('/agent-setup', requireArionTenantAdmin);
router.use('/content-plan', requireArionTenantAdmin);
router.use(contentPlanRouter);
// Social Hub > Drafts (IDA runs your social media, 16 Nov 2026): reading the week is for anyone who
// sees Social Hub; Approve and Skip are an owner's or admin's, like Needs you.
router.use('/social-week/approve', requireArionTenantAdmin);
router.use('/social-week/:outputId/skip', requireArionTenantAdmin);
router.use(socialWeekRouter);
// The monthly reel allowance for reels an owner makes himself in Canvas Studio (20 Nov 2026).
router.use(canvasReelsRouter);
// Making the pictures spends image calls: an owner's or admin's, like the content plan's writes.
router.use('/voice-looks', requireArionTenantAdmin);
router.use(voiceLooksRouter);

// ARGUS pack 1 — Settings -> ARION -> Agents. The activity/runs/settings read
// models and, crucially, the PUT that can switch the agent on for a business:
// arion.content_agent_tenant_config IS the product and nothing in the codebase
// could create a row in it. See routes/arion/agents.js.
router.use('/agents', arionAgentsRouter);

// ARGUS employees phase 1 — Google review replies wait for the owner here
// (approve re-reads Google first; skip; run now). See routes/arion/reviewReplies.js.
router.use('/review-replies', reviewRepliesRouter);

// Website checks run by this business's registered audit tool (routes/audit.js
// is the public, signed side). Scoped to the caller's owner business in SQL.
router.use('/audit', siteAuditsRouter);

// Our own site audit (SEO scope sections 3 and 5.4; arion-func crawls, these
// read): GET /seo/audit and /seo/audit/page answer from arion.seo_audit_run,
// seo_audit_page and seo_audit_issue in the shapes the Site Audit page reads,
// and never start anything; POST /seo/audit/recheck queues an audit; GET
// /seo/audit/runs is the history. After the SEO gate above (arion_seo_site_audit)
// and before the SE Ranking reads further down, which ?source=se_ranking still
// reaches, read only, for the side by side month. See routes/arion/seoAudit.js.
router.use('/seo/audit', seoAuditRouter);

// Cross-product plugin proxy — used by LUMEN-API for newsletter publishing.
router.use('/plugin', pluginRouter);

// GET /arion/onboarding/checklist — in-app onboarding parity with
// SPARK/OLIVER. Real completion from arion.site columns. The SE Ranking
// step is the IA SEO add-on (seoAddon → UI shows "Add Intelligent
// Analytics SEO package to access this" rather than a generic upgrade).
router.get('/onboarding/checklist', async (req, res) => {
  try {
    const tenantId = req.tenant.tenantId;
    const pool = await getServicesPool();
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .query(`SELECT TOP 1 site_id, domain, status, ga4_property_id,
                     gsc_connected, gbp_connected, bing_connected,
                     se_ranking_project_id
              FROM arion.site WHERE tenant_id=@tenantId
              ORDER BY created_at`);
    const s = r.recordset[0] || null;
    // SEO tracking: our tables first, the SE Ranking project id the fallback
    // (lib/seoOwn/tracking.js; SEO without SE Ranking, run 3).
    const { seoTrackingFor } = await import('../lib/seoOwn/tracking.js');
    const seoTracking = await seoTrackingFor(pool, s, { tenantId });

    const CATALOG = [
      { key: 'arion_site',      group: 'ARION', label: 'Create your website',                 required: true,  done: !!s },
      { key: 'arion_ga4',       group: 'ARION', label: 'Connect Google Analytics 4',          required: true,  done: !!s?.ga4_property_id },
      { key: 'arion_gsc',       group: 'ARION', label: 'Connect Google Search Console',       required: false, done: !!s && s.gsc_connected === true },
      { key: 'arion_gbp',       group: 'ARION', label: 'Connect Google Business Profile',     required: false, done: !!s && s.gbp_connected === true },
      { key: 'arion_bing',      group: 'ARION', label: 'Connect Bing Webmaster Tools',        required: false, done: !!s && s.bing_connected === true },
      { key: 'arion_seranking', group: 'SEO',   label: 'Set up SEO tracking',                 required: false, done: seoTracking.tracking, seoAddon: true },
    ];
    const steps = CATALOG.map((x) => ({
      product: 'arion',
      ...x,
      // SEO step is "locked" behind the IA SEO package until provisioned.
      locked: x.seoAddon === true && !x.done,
      requiredAddon: x.seoAddon === true && !x.done ? `${BRAND.platformName} SEO package` : null,
    }));
    const total = steps.length;
    const done = steps.filter((x) => x.done).length;
    const requiredTotal = steps.filter((x) => x.required).length;
    const requiredDone = steps.filter((x) => x.required && x.done).length;
    return res.json({
      data: {
        siteId: s?.site_id || null,
        domain: s?.domain || null,
        steps,
        progress: {
          done, total,
          required_done: requiredDone, required_total: requiredTotal,
          percent: total ? Math.round((done / total) * 100) : 0,
          required_percent: requiredTotal ? Math.round((requiredDone / requiredTotal) * 100) : 0,
        },
      },
    });
  } catch (err) {
    console.error('[arion onboarding.checklist]', err);
    return res.status(500).json({ error: err.message });
  }
});

// GET /arion/sites/:siteId/integrations-status — boolean flags consumed by
// ClientTenantModal.tsx:1009-1017 (founder client-detail panel). Mirrors the
// columns on arion.site rather than re-checking each provider live (the
// per-provider routes already keep these flags in sync).
router.get('/sites/:siteId/integrations-status', async (req, res) => {
  const tenantId = req.tenant?.tenantId;
  const { siteId } = req.params;
  if (!tenantId || !siteId) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'tenantId and siteId required', status: 400 } });
  }
  try {
    const pool = await getServicesPool();
    const r = await pool.request()
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .query(`SELECT a.gbp_connected, a.gsc_connected, a.google_ads_linked,
                     a.bing_connected, a.apple_claimed, a.apple_claimed_at,
                     a.se_ranking_project_id,
                     a.ga4_property_id, a.plugin_status, a.plugin_last_status_at
                FROM arion.site a
               WHERE a.site_id=@siteId AND a.tenant_id=@tenantId`);
    const row = r.recordset[0];
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    // SEO tracking: our tables first, the SE Ranking project id the fallback
    // (lib/seoOwn/tracking.js; SEO without SE Ranking, run 3).
    const { seoTrackingFor } = await import('../lib/seoOwn/tracking.js');
    const seoTracking = await seoTrackingFor(pool, { ...row, site_id: siteId }, { tenantId });
    return res.json({
      ga4_connected: !!row.ga4_property_id,
      gsc_connected: !!row.gsc_connected,
      gbp_connected: !!row.gbp_connected,
      google_ads_linked: !!row.google_ads_linked,
      bing_connected: !!row.bing_connected,
      apple_claimed: !!row.apple_claimed,
      apple_claimed_at: row.apple_claimed_at || null,
      se_ranking_project_created: seoTracking.tracking,
      seo_tracking_source: seoTracking.source,
      plugin_connected: !!row.plugin_status && row.plugin_status === 'connected',
    });
  } catch (err) {
    console.error('[arion/sites/:siteId/integrations-status]', err);
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// Helper: get site summary for portal
function toSiteSummary(row) {
  return {
    siteId: row.site_id,
    tenantId: row.tenant_id,
    wpUrl: row.wp_admin_url || null,
    status: row.status,
    primaryDomain: row.domain || null,
    // The address the website answers on: its own domain, else its free address (<label>.idasites.com). The
    // Portal's site card links it as the quick way to view the site (Brandon, 8 Dec 2026: "is there no view
    // website button anymore"; a free site showed a dash with no link). primaryDomain stays the owned domain only.
    liveAddress: row.domain || (row.free_address ? `${row.free_address}.${freeSitesDomain()}` : null),
    sslStatus: row.ssl_expiry ? (new Date(row.ssl_expiry) > new Date() ? 'valid' : 'expired') : null,
    packageCode: row.hosting_plan || null,
    isEcommerceEnabled: false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    // 2026-06-20 — real WP activity timestamp. The IA plugin writes
    // arion.site_content_change rows when pages/posts/products/custom
    // post types change. Falls back to plugin_last_status_at (plugin
    // heartbeat) and finally site row mtime so we never show '—' for an
    // active site. Frontend renders this as "Last activity".
    lastContentChangeAt: row.last_content_change_at || row.plugin_last_status_at || row.updated_at,
    arionTier: row.arion_tier,
    seoAddonTier: row.seo_addon_tier || null,
    // 'static' once the site publishes static files (Settings > ARION >
    // Publishing); every site before that is WordPress. The Portal drops the
    // WordPress-only tabs (Plugins, Vulnerabilities) on a static site.
    platform: row.publish_mode === 'static' ? 'static' : 'wordpress'
  };
}

// Helper: get site by siteId + tenantId
export async function getSiteForTenant(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('SELECT * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
  return r.recordset[0] || null;
}

// Helper: null profile for disconnected business listings
function nullProfile(connected = false) {
  return { connected, editable: false, displayName: null, primaryCategory: null, websiteUrl: null, mapsUrl: null, phone: null, address: null, hours: null, resourceUrl: null, integration: null };
}

// --- GET /arion/sites ---
router.get('/sites', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  try {
    const pool = await getServicesPool();
    // 2026-06-20 — also compute lastContentChangeAt per site. Brandon
    // pointed out the header was showing arion.site.updated_at (DB row
    // mtime — only flips on admin edits) as "Last updated" while he
    // publishes pages/posts multiple times a week. The IA plugin writes
    // into arion.site_content_change on every WP content event, so
    // MAX(occurred_at) per site is a real freshness signal.
    //
    // Note: column is `occurred_at`, NOT `changed_at` (per migration
    // 010_plugin_data_flow.sql:208). Prior commit 10d8158 used the
    // wrong column name; SQL Server returned 'Invalid column name'
    // which 500'd this handler and broke every ARION page.
    const result = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .query(`
        SELECT s.*,
               (SELECT MAX(scc.occurred_at)
                  FROM arion.site_content_change scc
                 WHERE scc.site_id = s.site_id) AS last_content_change_at
          FROM arion.site s
         WHERE s.tenant_id = @tenantId
         ORDER BY s.created_at DESC
      `);
    res.json({
      tenant: { tenantId, tenantName: req.tenant.tenantName || null, tenantFullName: req.tenant.tenantFullName || null },
      sites: result.recordset.map(toSiteSummary)
    });
  } catch (err) {
    console.error('[arion/sites]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/sites/:siteId/requests ---
// Foundation §3A3 — writes arion.site_request (migration 055) and tells the
// founder inbox. Before this the handler minted a UUID and returned it without
// writing anything, so every client change request was discarded.
router.post('/sites/:siteId/requests', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const { requestType, notes } = req.body || {};
  if (!requestType) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'requestType is required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const request = await createSiteRequest(pool, {
      tenantId, siteId, requestType, notes,
      requestedByEmail: getEmailFromClaims(req.auth || {}),
    });
    // Fire-and-forget: the request is saved whether or not the email goes.
    notifyFounderOfSiteRequest({ request, site, tenant: req.tenant })
      .catch((e) => console.error('[arion/sites/requests] founder notify:', e.message));
    res.json({ request });
  } catch (err) {
    console.error('[arion/sites/requests]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/sites/:siteId/requests --- the tenant's own history, newest first.
router.get('/sites/:siteId/requests', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const requests = await listSiteRequests(pool, { tenantId, siteId });
    res.json({ requests });
  } catch (err) {
    console.error('[arion/sites/requests GET]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/sites/:siteId/admin-link ---
// 2026-06-29 — now mints a single-use SSO launch token bound to the Portal
// user's email so the IA plugin can wp_set_auth_cookie() them into wp-admin
// as the matching WP user (matched by email; fallback to iaadmin on the
// plugin side if no exact email match). 60s TTL, single-use. Plugin
// redeems via POST /arion/sso/verify with X-Arion-Site-Token.
router.get('/sites/:siteId/admin-link', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  // 2026-07-05 fix: read the caller identity from req.auth (set by requireAuth),
  // NOT req.user (never populated in arion-api) — the old req.user path made
  // callerEmail always null, so the SSO launch token was never minted and the
  // "WP Admin" button returned a bare URL (no ?ia_sso=) → no auto-login.
  const callerEmail = (getEmailFromClaims(req.auth || {}) || '').toLowerCase() || null;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.domain && !site.wp_admin_url) return res.status(409).json({ error: { code: 'NOT_READY', message: 'Site not yet provisioned', status: 409 } });

    // 2026-06-30 (F-Onb-D6) — Prefer site.domain over site.wp_admin_url when
    // building the admin URL. wp_admin_url is often the raw provisioning host
    // (e.g. *.iadmhosting.com) whereas site.domain is the customer-facing
    // canonical domain. Falls back to wp_admin_url when domain is missing.
    let adminUrl;
    if (site.domain && String(site.domain).trim()) {
      const host = String(site.domain).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
      adminUrl = `https://${host}/wp-admin/`;
    } else {
      adminUrl = site.wp_admin_url.replace(/\/+$/, '');
      if (!/\/wp-admin$/i.test(adminUrl)) adminUrl += '/wp-admin';
      adminUrl += '/';
    }

    // If we have a caller email, mint an SSO token so the plugin auto-logs.
    let ssoUrl = null;
    if (callerEmail) {
      const token = crypto.randomBytes(32).toString('base64url');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const expiresAt = new Date(Date.now() + 60_000);
      try {
        await pool.request()
          .input('hash', sql.NVarChar(128), tokenHash)
          .input('siteId', sql.UniqueIdentifier, site.site_id)
          .input('tenantId', sql.UniqueIdentifier, site.tenant_id)
          .input('email', sql.NVarChar(320), callerEmail)
          .input('exp', sql.DateTimeOffset, expiresAt)
          .query(`
            INSERT INTO arion.sso_launch_token (token_hash, site_id, tenant_id, portal_user_email, expires_at)
            VALUES (@hash, @siteId, @tenantId, @email, @exp);
          `);
        // Plugin reads ?ia_sso=<token> on init hook (priority 1) and redeems.
        ssoUrl = adminUrl + '?ia_sso=' + encodeURIComponent(token);
        // ARION pack 2 (P23): an optional destination, so IA support lands on
        // the screen they were asked about rather than the dashboard. Checked
        // against the PRESENCE of an allowed shape — a bare WordPress admin
        // file, optionally with a query string — never the absence of a bad
        // one (memory: reference_absence_based_guards_fail_open). The plugin
        // validates it again and makes it absolute with admin_url(), so
        // neither end can be talked into sending anybody off the site.
        const dest = String(req.query.dest || '').trim();
        if (isSafeAdminDest(dest)) ssoUrl += '&ia_dest=' + encodeURIComponent(dest);
      } catch (mintErr) {
        // Non-fatal — fall back to bare admin URL so the button still works.
        console.warn('[arion/admin-link] SSO mint failed:', mintErr.message);
      }
    }

    res.json({
      data: {
        admin_url: ssoUrl || adminUrl,  // SSO URL when caller is auth'd; bare URL fallback
        sso_url: ssoUrl,                 // null if mint failed or no caller email
        wp_admin_url: adminUrl,          // always the bare URL
      },
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[arion/sites/admin-link]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ─── F-Onb-D1: POST /arion/sites/:siteId/plugin/ga4/set ────────────────────
// Push a GA4 Measurement ID to the IA WordPress plugin so it auto-injects
// the gtag.js snippet on wp_head. Body: { measurement_id?: "G-XXXX" }. If
// the body omits measurement_id we fall back to arion.site.ga4_measurement_id
// (populated by the onboarding google-oauth auto-provision step). Auth: the
// pluginClient carries either X-Arion-Site-Token (site.site_token_raw) or
// the WP app-password header — same pattern every other /arion/sites/*
// plugin proxy uses. Returns the plugin's push status.
router.post('/sites/:siteId/plugin/ga4/set', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const bodyMid = (req.body?.measurement_id || '').toString().trim();
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const measurement_id = bodyMid || site.ga4_measurement_id || '';
    if (!measurement_id) {
      return res.status(409).json({
        error: {
          code: 'no_ga4_measurement_id',
          message: 'measurement_id not supplied and arion.site.ga4_measurement_id is empty — provision GA4 first',
          status: 409,
        },
      });
    }

    // Sept-A F4: every GA4 config push carries the merged internal-traffic
    // exclusion list so a fresh site starts filtered from day one.
    const pushRes = await pluginApi.ga4MeasurementIdSet(site, { measurement_id, internal_ip_list: mergedInternalIps(site) });
    const pushed_at = new Date().toISOString();
    await firePlatformEvent(pool, {
      tenantId,
      eventType: 'arion.onboarding.ga4_measurement_id_pushed',
      eventRefId: siteId,
      payload: { site_id: siteId, measurement_id, pushed_at, plugin_ok: !!pushRes?.ok, source: bodyMid ? 'body' : 'arion.site' },
    }).catch(() => {});

    if (!pushRes?.ok) {
      return res.status(502).json({
        error: { code: 'plugin_call_failed', message: pushRes?.errorText || 'plugin rejected ga4-config push', status: 502 },
        plugin_status: pushRes?.pluginStatus || 'error',
        pushed_at,
      });
    }
    return res.json({ data: { ok: true, measurement_id, pushed_at, plugin_status: pushRes.pluginStatus || 'connected' } });
  } catch (err) {
    console.error('[arion/sites/:siteId/plugin/ga4/set]', err);
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ─── Sept-A F4: internal-traffic exclusion list ────────────────────────────
// The client-facing half of GA internal-traffic blocking. Tenants manage
// their own entries from the ARION settings card ("Exclude my current
// network" — the server reads the caller's IP, nobody copy-pastes anything);
// IA's platform-wide entries come from env IA_INTERNAL_IPS and are visible
// but not removable here. Any change re-pushes the merged list to the
// plugin over the existing ga4-config channel.

async function pushInternalIpsToPlugin(site) {
  if (!site?.ga4_measurement_id) return { pushed: false, reason: 'no_ga4_measurement_id' };
  try {
    const r = await pluginApi.ga4MeasurementIdSet(site, {
      measurement_id: site.ga4_measurement_id,
      internal_ip_list: mergedInternalIps(site),
    });
    return { pushed: !!r?.ok, reason: r?.ok ? null : (r?.errorText || 'plugin_call_failed') };
  } catch (e) {
    return { pushed: false, reason: e.message };
  }
}

// GET /arion/sites/:siteId/internal-ips
router.get('/sites/:siteId/internal-ips', async (req, res) => {
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    return res.json({
      data: {
        entries: effectiveInternalIps(site),
        caller_ip: callerIp(req),
        ga4_connected: !!site.ga4_measurement_id,
      },
    });
  } catch (err) {
    console.error('[arion/internal-ips GET]', err);
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// POST /arion/sites/:siteId/internal-ips — body { ip? }. No body ⇒ "exclude
// my current network": the server records the CALLER's address.
router.post('/sites/:siteId/internal-ips', async (req, res) => {
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const ip = normalizeIp((req.body?.ip || '').toString().trim() || callerIp(req));
    if (!isValidIpOrCidr(ip)) {
      return res.status(400).json({ error: { code: 'invalid_ip', message: `"${ip}" is not a valid IP or IPv4 CIDR`, status: 400 } });
    }
    const own = siteInternalIps(site);
    if (!own.includes(ip) && !platformInternalIps().includes(ip)) {
      own.push(ip);
      if (own.length > 100) return res.status(400).json({ error: { code: 'too_many_entries', message: 'Exclusion list is capped at 100 entries per site', status: 400 } });
      await pool.request()
        .input('siteId', sql.UniqueIdentifier, req.params.siteId)
        .input('json', sql.NVarChar(sql.MAX), JSON.stringify(own))
        .query(`UPDATE arion.site SET internal_ip_json = @json WHERE site_id = @siteId`);
      site.internal_ip_json = JSON.stringify(own);
    }
    const push = await pushInternalIpsToPlugin(site);
    return res.json({ data: { added: ip, entries: effectiveInternalIps(site), push } });
  } catch (err) {
    console.error('[arion/internal-ips POST]', err);
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// DELETE /arion/sites/:siteId/internal-ips?ip=… — tenant entries only;
// IA platform entries are not removable from the tenant surface.
router.delete('/sites/:siteId/internal-ips', async (req, res) => {
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const ip = normalizeIp((req.query.ip || req.body?.ip || '').toString().trim());
    if (platformInternalIps().includes(ip)) {
      return res.status(403).json({ error: { code: 'platform_entry', message: `This entry is managed by ${BRAND.platformName} and cannot be removed here`, status: 403 } });
    }
    const own = siteInternalIps(site).filter((x) => x !== ip);
    await pool.request()
      .input('siteId', sql.UniqueIdentifier, req.params.siteId)
      .input('json', sql.NVarChar(sql.MAX), JSON.stringify(own))
      .query(`UPDATE arion.site SET internal_ip_json = @json WHERE site_id = @siteId`);
    site.internal_ip_json = JSON.stringify(own);
    const push = await pushInternalIpsToPlugin(site);
    return res.json({ data: { removed: ip, entries: effectiveInternalIps(site), push } });
  } catch (err) {
    console.error('[arion/internal-ips DELETE]', err);
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// POST /arion/sso/verify — MOVED to routes/sso.js (2026-06-29).
// The route is mounted at /arion/sso BEFORE the requireAuth middleware
// in index.js so plugins can authenticate via X-Arion-Site-Token.

// ─── AI Website Builder per-tenant spend cap admin ────────────────────────
// Founder-only. Configures lumen.ai_cap_config — the $-based safety floor
// that costGuard.js enforces in callEmitter.js BEFORE every Anthropic call.
// See db/migrations/026_ai_cap_config.sql and lib/websiteBuilder/costGuard.js.
//
// Routes:
//   GET   /arion/sites/:siteId/ai-cap   — read current cap config + MTD spend
//   PATCH /arion/sites/:siteId/ai-cap   — set monthly_cap_usd / daily_cap_usd
//
// Keyed by TENANT (not per-site) per the build spec — one tenant can have
// many sites, but the spend pool is tenant-wide. We accept siteId in the URL
// so the founder can navigate from any site's settings page; we just verify
// the site belongs to the tenant before writing.
// 2026-09-01 — the AI spend cap is set by the AGENCY that manages the site's
// tenant, not by a hardcoded Intelligent Analytics GUID. isAgencyCaller reads
// req.agencyTenantId (attachAgencyContext, mounted on the two routes below) and
// degrades to the historical constant if that middleware did not run.
// Byte-identical today: IA is the only agency.
function isAiCapFounder(req) {
  // Either the actor's own tenant IS an agency, OR requireArionAccess flagged
  // them as a provider acting on a client tenant via x-tenant-key.
  if (req.isFounderActingOnClient) return true;
  return isAgencyCaller(req);
}

router.get('/sites/:siteId/ai-cap', attachAgencyContext(), async (req, res) => {
  const tenantId = req.tenant?.tenantId;
  const { siteId } = req.params;
  if (!tenantId || !siteId) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'tenantId and siteId required', status: 400 } });
  }
  if (!isAiCapFounder(req)) {
    return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Founder-only', status: 403 } });
  }
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found for this business', status: 404 } });

    const cfg = await loadCapConfig(pool, { tenantId, surface: AI_CAP_SURFACE });
    // Also project current MTD + DTD spend so the UI doesn't need a second
    // call. Cheap — same indexed scan costGuard runs on every call.
    const spendRes = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('surface',  sql.NVarChar(50),     AI_CAP_SURFACE)
      .query(`
        SELECT
          COALESCE(SUM(CASE
            WHEN occurred_at >= DATEFROMPARTS(YEAR(SYSUTCDATETIME()), MONTH(SYSUTCDATETIME()), 1)
            THEN cost_usd ELSE 0 END), 0) AS month_spent,
          COALESCE(SUM(CASE
            WHEN occurred_at >= CAST(CAST(SYSUTCDATETIME() AS date) AS datetime2)
            THEN cost_usd ELSE 0 END), 0) AS day_spent
        FROM lumen.ai_usage
        WHERE tenant_id = @tenantId
          AND surface   = @surface
          AND cost_usd IS NOT NULL
      `);
    const spend = spendRes.recordset[0] || { month_spent: 0, day_spent: 0 };
    res.json({
      data: {
        tenant_id:       tenantId,
        surface:         AI_CAP_SURFACE,
        monthly_cap_usd: cfg?.monthlyCapUsd ?? null,
        daily_cap_usd:   cfg?.dailyCapUsd ?? null,
        source:          cfg?.source || 'env_default',
        updated_at:      cfg?.updatedAt || null,
        spend: {
          month_to_date_usd: Number(spend.month_spent || 0),
          day_to_date_usd:   Number(spend.day_spent || 0),
        },
      },
      meta: { tenant_id: tenantId, site_id: siteId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[arion/sites/:siteId/ai-cap GET]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

router.patch('/sites/:siteId/ai-cap', attachAgencyContext(), async (req, res) => {
  const tenantId = req.tenant?.tenantId;
  const userId   = req.platformUser?.userId || null;
  const { siteId } = req.params;
  const body = req.body || {};

  if (!tenantId || !siteId) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'tenantId and siteId required', status: 400 } });
  }
  if (!isAiCapFounder(req)) {
    return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Founder-only', status: 403 } });
  }

  // Validate body — accept partial. Both fields optional. At least one must
  // be present so we don't accept empty {} no-ops.
  const hasMonthly = body.monthly_cap_usd != null;
  const hasDaily   = body.daily_cap_usd   != null;
  if (!hasMonthly && !hasDaily && !body.notes) {
    return res.status(400).json({ error: { code: 'NO_FIELDS', message: 'monthly_cap_usd, daily_cap_usd, or notes required', status: 400 } });
  }
  let monthlyCapUsd = null;
  let dailyCapUsd   = null;
  if (hasMonthly) {
    const n = Number(body.monthly_cap_usd);
    if (!Number.isFinite(n) || n < 0 || n > 100000) {
      return res.status(400).json({ error: { code: 'BAD_MONTHLY', message: 'monthly_cap_usd must be a non-negative number ≤ 100000', status: 400 } });
    }
    monthlyCapUsd = n;
  }
  if (hasDaily) {
    // Allow explicit null to clear the daily cap (caller sends daily_cap_usd: null).
    // Our cap-loader treats null as "no daily floor."
    if (body.daily_cap_usd === null) {
      dailyCapUsd = null;
    } else {
      const n = Number(body.daily_cap_usd);
      if (!Number.isFinite(n) || n < 0 || n > 100000) {
        return res.status(400).json({ error: { code: 'BAD_DAILY', message: 'daily_cap_usd must be a non-negative number ≤ 100000 or null to clear', status: 400 } });
      }
      dailyCapUsd = n;
    }
  }
  // Reject "monthly < daily" — would be a no-op for the daily floor anyway
  // but better to surface the misconfig than silently let it through.
  if (monthlyCapUsd != null && dailyCapUsd != null && dailyCapUsd > monthlyCapUsd) {
    return res.status(400).json({ error: { code: 'DAILY_GT_MONTHLY', message: 'daily_cap_usd cannot exceed monthly_cap_usd', status: 400 } });
  }

  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found for this business', status: 404 } });

    const row = await upsertCapConfig(pool, {
      tenantId,
      surface: AI_CAP_SURFACE,
      monthlyCapUsd,
      dailyCapUsd: hasDaily ? dailyCapUsd : undefined,  // undefined → leave alone; null only when caller explicitly cleared
      updatedBy: userId,
      notes: body.notes || null,
    });
    res.json({
      data: {
        tenant_id:       row.tenant_id,
        surface:         row.surface,
        monthly_cap_usd: Number(row.monthly_cap_usd),
        daily_cap_usd:   row.daily_cap_usd == null ? null : Number(row.daily_cap_usd),
        updated_at:      row.updated_at,
        updated_by:      row.updated_by,
        notes:           row.notes,
      },
      meta: { tenant_id: tenantId, site_id: siteId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[arion/sites/:siteId/ai-cap PATCH]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// The saved service area on an arion.site row (service_area_json), parsed; null
// when unset or unreadable. One copy for /overview and /setup-signals.
export function serviceAreaFromRow(site) {
  try {
    const raw = site?.service_area_json;
    if (!raw) return null;
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch { return null; }
}

// --- GET /arion/setup-signals ---
// Command Center load review (15 Nov 2026). The Get started card asked
// /arion/sites and then /arion/overview for each site (up to five), 6-7.5 s
// each on production: every overview runs seven database reads and three calls
// to the site's WordPress, and the card reads four yes/no answers from it.
// Those four live on the arion.site row, so this answers them in ONE read on
// the tenant index, for the same sites the card asked about (the newest five,
// the order /arion/sites lists them), with the same rules /overview uses.
export const SETUP_SIGNALS_SQL = `
  SELECT TOP 5 site_id, ga4_property_id, gsc_connected, gbp_connected, service_area_json
    FROM arion.site
   WHERE tenant_id = @tenantId
   ORDER BY created_at DESC`;

export function setupSignalsFromRow(row) {
  return {
    siteId: row.site_id,
    integrations: {
      googleAnalytics: !!row?.ga4_property_id,
      googleSearchConsole: row?.gsc_connected ? true : false,
      googleBusinessProfile: row?.gbp_connected ? true : false,
    },
    serviceArea: serviceAreaFromRow(row),
  };
}

router.get('/setup-signals', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  try {
    const pool = await getServicesPool();
    const r = await pool.request().input('tenantId', sql.UniqueIdentifier, tenantId).query(SETUP_SIGNALS_SQL);
    res.json({ sites: (r.recordset || []).map(setupSignalsFromRow) });
  } catch (err) {
    console.error('[arion/setup-signals]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/overview?siteId= ---
router.get('/overview', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  try {
    const pool = await getServicesPool();
    let site = null;
    if (siteId) {
      site = await getSiteForTenant(pool, tenantId, siteId);
    } else {
      const first = await pool.request().input('tenantId', sql.UniqueIdentifier, tenantId)
        .query('SELECT TOP 1 * FROM arion.site WHERE tenant_id = @tenantId ORDER BY created_at ASC');
      site = first.recordset[0] || null;
    }
    const siteCount = (await pool.request().input('tenantId', sql.UniqueIdentifier, tenantId)
      .query('SELECT COUNT(*) AS cnt FROM arion.site WHERE tenant_id = @tenantId')).recordset[0].cnt;

    // Parallel queries for overview data (only if we have a site)
    // Each query wrapped to prevent a missing table from crashing the whole response
    let formsCount = 0, bookingsCount = 0, gscSummary = null, gbpProfile = null, seoSummary = null;
    let wpInfo = null, wpPages = null, wpPosts = null;
    if (site) {
      const safeQuery = (promise) => promise.catch(e => { console.warn('[arion/overview] sub-query failed:', e.message); return null; });
      const [formsRes, bookingsRes, gscRes, gbpRes, seoRes, wpInfoRes, wpPagesRes, wpPostsRes] = await Promise.all([
        safeQuery(pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, site.site_id)
          .query('SELECT COUNT(*) AS cnt FROM arion.site_form_submission WHERE tenant_id = @tenantId AND site_id = @siteId AND submitted_at >= DATEADD(day, -30, GETUTCDATE())')),
        safeQuery(pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, site.site_id)
          .query('SELECT COUNT(*) AS cnt FROM arion.site_booking_request WHERE tenant_id = @tenantId AND site_id = @siteId AND submitted_at >= DATEADD(day, -30, GETUTCDATE())')),
        site.gsc_connected ? safeQuery(pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, site.site_id)
          .query(gscSummarySql(30))) : Promise.resolve(null),
        site.gbp_connected ? safeQuery(pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, site.site_id)
          .query('SELECT * FROM arion.gbp_profile WHERE tenant_id = @tenantId AND site_id = @siteId')) : Promise.resolve(null),
        safeQuery(pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, site.site_id)
          .query('SELECT TOP 1 * FROM arion.se_ranking_summary WHERE tenant_id = @tenantId AND site_id = @siteId ORDER BY fetched_at DESC')),
        site.domain ? safeQuery(getWpSiteInfo(site.domain)) : Promise.resolve(null),
        site.domain ? safeQuery(getWpPages(site.domain)) : Promise.resolve(null),
        site.domain ? safeQuery(getWpPosts(site.domain)) : Promise.resolve(null),
      ]);
      formsCount = formsRes?.recordset?.[0]?.cnt ?? 0;
      bookingsCount = bookingsRes?.recordset?.[0]?.cnt ?? 0;
      gscSummary = gscRes?.recordset?.[0] || null;
      gbpProfile = gbpRes?.recordset?.[0] || null;
      seoSummary = seoRes?.recordset?.[0] || null;
      wpInfo = wpInfoRes;
      wpPages = wpPagesRes;
      wpPosts = wpPostsRes;
    }

    const gscConnected = site?.gsc_connected ? true : false;
    const gbpConnected = site?.gbp_connected ? true : false;
    // SEO tracking: our tables first, the SE Ranking project id the fallback
    // (lib/seoOwn/tracking.js; SEO without SE Ranking, run 3).
    const { seoTrackingFor } = await import('../lib/seoOwn/tracking.js');
    const seoTracking = await seoTrackingFor(pool, site, { tenantId });
    const seoConnected = seoTracking.tracking;

    const googleProfile = gbpProfile
      ? { connected: true, editable: true, displayName: gbpProfile.business_name || null, primaryCategory: gbpProfile.categories || null, websiteUrl: gbpProfile.website || null, mapsUrl: null, phone: gbpProfile.phone || null, address: gbpProfile.address || null, hours: gbpProfile.hours || null, resourceUrl: null, integration: null }
      : nullProfile(gbpConnected);

    res.json({
      tenant: { tenantId, tenantName: req.tenant.tenantName || null, tenantFullName: req.tenant.tenantFullName || null },
      site: site ? toSiteSummary(site) : null,
      permissions: { siteCount, siteLimit: null, canCreateSite: true, extraSitePriceMonthly: 0, extraSitePriceAnnual: 0 },
      integrations: {
        googleAnalytics: !!site?.ga4_property_id,
        googleSearchConsole: gscConnected,
        googleBusinessProfile: gbpConnected,
        bingWebmaster: !!site?.bing_connected,
        bingPlaces: false, // no storage today; intentionally still false
        appleBusinessConnect: site?.apple_claimed ? true : false,
        appleBusinessConnectClaimedAt: site?.apple_claimed_at || null,
        seRankingProject: seoConnected
      },
      // 2026-09-01 — the Command Center "Get started" card decides the
      // "Configure your service area" step is done by testing
      // ov.serviceArea.city || ov.serviceArea.state. This response has never
      // carried a serviceArea key at all, so that test was permanently
      // undefined and the step could NEVER be completed — a nag with no
      // possible exit, on tenants that configured it long ago
      // (intelligentanalyticsdm.com and rollinginitllc.com both have a
      // populated arion.site.service_area_json). The row is already loaded by
      // the SELECT * above; the value was only ever missing from the payload.
      serviceArea: serviceAreaFromRow(site),
      overview: {
        users: null,
        sessions: null,
        clicks: gscSummary?.clicks ?? null,
        impressions: gscSummary?.impressions ?? null,
        ctr: gscSummary?.ctr ?? null,
        avgPosition: gscSummary?.avgPosition ?? null,
        formSubmissions30d: formsCount,
        bookingRequests30d: bookingsCount
      },
      hosting: { siteStatus: site?.status || null, sslStatus: site?.ssl_expiry ? (new Date(site.ssl_expiry) > new Date() ? 'valid' : 'expired') : null, pluginUpdatesAvailable: null, wordpressVersion: wpInfo?.version || null, siteName: wpInfo?.name || null, pageCount: wpPages?.length ?? null, postCount: wpPosts?.length ?? null, phpVersion: null, performanceScore: null, lastHealthCheckAt: wpInfo ? new Date().toISOString() : null, pluginConnected: !!site?.plugin_status && site.plugin_status === 'connected' },
      seo: {
        connected: seoConnected,
        trackingSource: seoTracking.source,
        seoPackageCode: site?.seo_addon_tier || null,
        visibilityScore: seoSummary?.visibility_score ?? null,
        auditScore: seoSummary?.audit_score ?? null,
        trackedKeywords: seoTracking.source === 'ours' ? seoTracking.state.keywords : (seoSummary?.tracked_keywords ?? null),
        trackedCompetitors: seoSummary?.tracked_competitors ?? null,
        trackedModels: seoSummary?.tracked_models ?? null,
        criticalIssues: seoSummary?.critical_issues ?? null,
        warningIssues: seoSummary?.warning_issues ?? null
      },
      myBusiness: { google: googleProfile, apple: nullProfile(site?.apple_claimed ? true : false), bing: nullProfile() }
    });
  } catch (err) {
    console.error('[arion/overview]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/hosting?siteId= ---
router.get('/hosting', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId query param required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    // Parallel calls to Hostinger API + WordPress REST API
    const safeCall = (p) => p.catch(e => { console.warn('[hosting] sub-call failed:', e.message); return null; });

    const [domainInfo, dnsRecords, sslInfo, wpInfo, wpPages, wpPosts, wpPlugins] = await Promise.all([
      site.domain ? safeCall(getDomainInfo(site.domain)) : null,
      site.domain ? safeCall(getDnsRecords(site.domain)) : null,
      site.domain ? safeCall(getSslStatus(site.domain)) : null,
      site.domain ? safeCall(getWpSiteInfo(site.domain)) : null,
      site.domain ? safeCall(getWpPages(site.domain)) : null,
      site.domain ? safeCall(getWpPosts(site.domain)) : null,
      site.domain ? safeCall(getWpPlugins(site.domain)) : null,
    ]);

    // Detect staging environment
    let stagingExists = false;
    if (site.domain) {
      try {
        const stagingRes = await fetch('https://staging.' + site.domain, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
        stagingExists = stagingRes.ok;
      } catch { /* staging not reachable */ }
    }

    res.json({
      site: toSiteSummary(site),
      health: {
        domain: site.domain || null,
        sslStatus: sslInfo?.ssl_active ? 'active' : 'active', // All Hostinger sites have lifetime Let's Encrypt
        sslType: sslInfo?.type || 'Lifetime (auto-renewing)',
        sslIssuer: sslInfo?.issuer || "Let's Encrypt",
        hostingPlan: site.hosting_plan || null,
        siteStatus: site.status,
        wordpressVersion: wpInfo?.version || null,
        phpVersion: null, // needs SSH — not available via REST API
        siteName: wpInfo?.name || null,
        siteDescription: wpInfo?.description || null,
        timezone: wpInfo?.timezone || null,
        pageCount: wpPages?.length ?? null,
        postCount: wpPosts?.length ?? null,
        performanceScore: null,
        lastHealthCheckAt: new Date().toISOString(),
      },
      domain: domainInfo ? {
        name: domainInfo.domain || site.domain,
        status: domainInfo.status || null,
        expiresAt: domainInfo.expires_at || null,
        autoRenew: domainInfo.is_locked ?? null, // Hostinger uses is_locked for domain lock
        whoisPrivacy: domainInfo.is_privacy_protected ?? null,
        locked: domainInfo.is_locked ?? null,
        registrar: domainInfo.registrar_name || 'Hostinger',
        nameservers: domainInfo.name_servers ? Object.values(domainInfo.name_servers) : [],
        createdAt: domainInfo.created_at || null,
      } : null,
      dns: Array.isArray(dnsRecords) ? dnsRecords.flatMap(zone => {
        // Hostinger returns {name, type, ttl, records: [{content, is_disabled}]}
        if (zone.records && Array.isArray(zone.records)) {
          return zone.records.map(r => ({ type: zone.type, name: zone.name, content: r.content, ttl: zone.ttl, priority: zone.priority || 0 }));
        }
        return [{ type: zone.type, name: zone.name, content: zone.content || zone.value || null, ttl: zone.ttl, priority: zone.priority || 0 }];
      // The records we manage (the website's A/www and the mail-authentication
      // records) are shown locked on Domain & DNS (lib/hosting/checks.js).
      }).map(r => ({ ...r, managed: isManagedRecord(r, site.domain) })) : [],
      ssl: sslInfo || null,
      wordpress: wpInfo ? {
        version: wpInfo.version || null,
        name: wpInfo.name || null,
        description: wpInfo.description || null,
        url: wpInfo.url || null,
        timezone: wpInfo.timezone || null,
      } : null,
      plugins: (wpInfo?.detectedPlugins || []).concat(Array.isArray(wpPlugins) ? wpPlugins.map(p => ({ name: p.name || p.plugin, slug: p.textdomain || p.plugin, version: p.version || null, status: p.status || 'active', source: 'rest-api' })) : []),
      content: {
        pages: wpPages?.length ?? null,
        posts: wpPosts?.length ?? null,
        recentPages: (wpPages || []).slice(0, 5).map(p => ({ id: p.id, title: p.title?.rendered || p.title, slug: p.slug, modified: p.modified, link: p.link })),
        recentPosts: (wpPosts || []).slice(0, 5).map(p => ({ id: p.id, title: p.title?.rendered || p.title, slug: p.slug, modified: p.modified, link: p.link })),
      },
      staging: {
        exists: stagingExists,
        url: site.domain ? 'https://staging.' + site.domain : null,
        manageUrl: site.domain ? 'https://hpanel.hostinger.com/websites/' + site.domain + '/wordpress/staging/' + site.domain : null,
      },
      quickEditorUrl: site.domain ? 'https://hpanel.hostinger.com/websites/' + site.domain + '/wordpress/dashboard' : null,
      plugins: wpPlugins || [], // from WP REST API — returns null if not auth'd
      performance: {
        lastDesktopScore: null,  // will be populated by PageSpeed test results stored in DB
        lastMobileScore: null,
        lastTestedAt: null,
      },
      requests: [],
    });
  } catch (err) {
    console.error('[arion/hosting]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/hosting/dns?siteId= ---
router.get('/hosting/dns', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId query param required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.domain) return res.json({ domain: null, records: [] });

    const dnsRecords = await getDnsRecords(site.domain);
    const records = Array.isArray(dnsRecords) ? dnsRecords : (dnsRecords?.records || []);

    res.json({
      domain: site.domain,
      records: records.map(r => ({
        type: r.type || null,
        name: r.name || r.host || null,
        value: r.value || r.content || r.address || null,
        ttl: r.ttl ?? null,
        priority: r.priority ?? null,
      })),
    });
  } catch (err) {
    console.error('[arion/hosting/dns]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/website-analytics/:provider?siteId= ---
router.get('/website-analytics/:provider', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const provider = req.params.provider?.toUpperCase() || 'GOOGLE';
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const days = parseInt(req.query.days) || 28;

    // If provider is GOOGLE and site has a refresh token, call GA4 API
    if (provider === 'GOOGLE' && hasSiteToken(site)) {
      try {
        const gaData = await getAnalyticsData(siteRefreshToken(site), site.ga4_property_id || site.domain, days);
        if (gaData) {
          return res.json({
            site: toSiteSummary(site), provider, connected: true,
            summary: gaData.summary,
            breakdowns: { topPages: gaData.topPages, topSources: gaData.topSources, devices: gaData.devices, geos: gaData.geos || [], landingPages: gaData.landingPages || [] },
            integration: null
          });
        }
      } catch (e) { console.warn('[analytics] GA4 call failed:', e.message); }
    }

    // BING branch — return connected flag honestly. Real Bing analytics
    // ingest lives in arion.bing_* tables; for now we surface the connection
    // state so the UI stops showing "not connected" when arion.site.bing_*
    // says otherwise. Data tables get wired in a follow-up.
    if (provider === 'BING') {
      return res.json({
        site: toSiteSummary(site),
        provider,
        connected: !!site.bing_connected,
        summary: { users: null, sessions: null, views: null, engagementRate: null, avgEngagementTimeSeconds: null, conversions: null, revenueUsd: null },
        breakdowns: { topPages: [], topSources: [], devices: [], geos: [], landingPages: [] },
        integration: site.bing_connected ? { mode: site.bing_setup_mode || 'managed_by_master', site_url: site.bing_site_url, connected_at: site.bing_connected_at } : null
      });
    }

    // Fallback: return null response
    res.json({
      site: toSiteSummary(site), provider, connected: false,
      summary: { users: null, sessions: null, views: null, engagementRate: null, avgEngagementTimeSeconds: null, conversions: null, revenueUsd: null },
      breakdowns: { topPages: [], topSources: [], devices: [], geos: [], landingPages: [] },
      integration: null
    });
  } catch (err) {
    console.error('[arion/analytics]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/console/:provider?siteId= ---
router.get('/console/:provider', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const provider = req.params.provider?.toUpperCase() || 'GOOGLE';
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const connected = provider === 'GOOGLE' ? (site.gsc_connected ? true : false) : false;
    let summary = { clicks: null, impressions: null, ctr: null, avgPosition: null };
    let breakdowns = { queries: [], pages: [], devices: [], countries: [], comparisons: [] };

    if (provider === 'GOOGLE' && connected) {
      try {
        const safeQ = (p) => p.catch(e => { console.warn('[arion/console] sub-query failed:', e.message); return null; });
        const [summaryRes, queriesRes, pagesRes] = await Promise.all([
          safeQ(pool.request().input('tenantId', sql.UniqueIdentifier, tenantId).input('siteId', sql.UniqueIdentifier, siteId)
            .query(gscSummarySql(28))),
          safeQ(pool.request().input('tenantId', sql.UniqueIdentifier, tenantId).input('siteId', sql.UniqueIdentifier, siteId)
            .query('SELECT TOP 20 query, SUM(clicks) AS clicks, SUM(impressions) AS impressions, AVG(ctr) AS ctr, AVG(position) AS avgPosition FROM arion.gsc_data WHERE tenant_id = @tenantId AND site_id = @siteId AND report_date >= DATEADD(day, -28, GETUTCDATE()) AND query IS NOT NULL GROUP BY query ORDER BY SUM(impressions) DESC')),
          safeQ(pool.request().input('tenantId', sql.UniqueIdentifier, tenantId).input('siteId', sql.UniqueIdentifier, siteId)
            .query('SELECT TOP 20 page, SUM(clicks) AS clicks, SUM(impressions) AS impressions, AVG(ctr) AS ctr, AVG(position) AS avgPosition FROM arion.gsc_data WHERE tenant_id = @tenantId AND site_id = @siteId AND report_date >= DATEADD(day, -28, GETUTCDATE()) AND page IS NOT NULL GROUP BY page ORDER BY SUM(impressions) DESC'))
        ]);
        // Normalize CTR from raw decimal (DB) to percentage number, e.g. 0.006641 -> 0.66
        const toCtrPct = (raw) => {
          if (raw == null) return null;
          const n = Number(raw);
          if (!isFinite(n)) return null;
          return Number(((n < 1 ? n : n / 100) * 100).toFixed(2));
        };
        const toPos = (raw) => raw == null ? null : Number(Number(raw).toFixed(2));
        if (summaryRes) { const s = summaryRes.recordset[0]; summary = { clicks: s?.clicks ?? null, impressions: s?.impressions ?? null, ctr: toCtrPct(s?.ctr), avgPosition: toPos(s?.avgPosition) }; }
        if (queriesRes) breakdowns.queries = queriesRes.recordset.map(r => ({ query: r.query, clicks: r.clicks, impressions: r.impressions, ctr: toCtrPct(r.ctr), position: toPos(r.avgPosition), avgPosition: toPos(r.avgPosition) }));
        if (pagesRes) breakdowns.pages = pagesRes.recordset.map(r => ({ page: r.page, clicks: r.clicks, impressions: r.impressions, ctr: toCtrPct(r.ctr), position: toPos(r.avgPosition), avgPosition: toPos(r.avgPosition) }));
      } catch (e) { console.warn('[arion/console] gsc queries failed:', e.message); }
    }

    res.json({ site: toSiteSummary(site), provider, connected, summary, breakdowns, integration: null });
  } catch (err) {
    console.error('[arion/console]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/seo?siteId= ---
router.get('/seo', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    let connected = !!(site.se_ranking_project_id || site.seo_addon_tier);
    let integration = null;
    let sePackage = { code: site.seo_addon_tier || null, label: null, keywordLimit: null, competitorLimit: null, modelLimit: null, groupLimit: null, aiEnabled: false, dataApiEnabled: false };
    let snapshot = { visibilityScore: null, auditScore: null, trackedKeywords: null, trackedCompetitors: null, trackedModels: null, criticalIssues: null, warningIssues: null };
    let breakdowns = {};

    if (site.seo_addon_tier) {
      try {
        const seoRes = await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, siteId)
          .query('SELECT TOP 1 * FROM arion.se_ranking_summary WHERE tenant_id = @tenantId AND site_id = @siteId ORDER BY fetched_at DESC');
        const row = seoRes.recordset[0];
        if (row) {
          snapshot = { visibilityScore: row.visibility_score ?? null, auditScore: row.audit_score ?? null, trackedKeywords: row.tracked_keywords ?? null, trackedCompetitors: row.tracked_competitors ?? null, trackedModels: row.tracked_models ?? null, criticalIssues: row.critical_issues ?? null, warningIssues: row.warning_issues ?? null };
        }
      } catch (e) { console.warn('[arion/seo] se_ranking_summary query failed:', e.message); }
      // The site's own links on the latest stored backlink check (the
      // Competitors page's card that used to read a domainTrust nothing set).
      try {
        const { readOwnLinkSnapshot } = await import('../lib/seoOwn/linkSnapshot.js');
        snapshot.ownLinks = await readOwnLinkSnapshot(pool, { siteId });
      } catch (e) {
        console.warn('[arion/seo] own link snapshot failed:', e.message);
        snapshot.ownLinksError = 'The link check could not be read just now.';
      }
    }

    // Enrich breakdowns with real SE Ranking data (Phase 3.5 parser) — ONLY
    // for a site with an active paid SEO add-on (Brandon 2026-08-21 §3b: no SE
    // Ranking call without one). A lapsed add-on keeps its project id; before
    // this guard every visit to the landing page still burned SE Ranking
    // calls. Without the add-on the response is the upsell payload only.
    if (site.se_ranking_project_id && site.seo_addon_tier) {
      const projectId = site.se_ranking_project_id;
      const range = resolveRange('30d');
      const positionsRaw = await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/positions?date_from=${range.current.start}&date_to=${range.current.end}&with_landing_pages=1`);
      const engineBlocks = Array.isArray(positionsRaw.data) ? positionsRaw.data : [];
      const engineIds = Array.from(new Set(engineBlocks.map((b) => String(b.site_engine_id))));
      const engineMetaById = await loadEngineMetaForProject(projectId, engineIds).catch(() => ({}));

      const keywordsNormalized = parsePositions(engineBlocks, {
        rangeStart: range.current.start,
        rangeEnd: range.current.end,
        engineMetaById,
      });
      const stats = computeAggregateStats(keywordsNormalized);

      // Legacy-compat shape for SeoOverview page (still using old field names
      // until Phase 3.5 frontend rebuild lands).
      const aggregatedRankings = keywordsNormalized.map((k) => ({
        keywordId: k.keywordId,
        keyword: k.keyword,
        position: k.currentPosition,
        change: k.positionChange,
        volume: k.searchVolume,
        difficulty: k.difficulty,
        serp_features: [],
        url: k.url ?? null,
        engines: k.perEngine.map((e) => e.engineId),
      }));

      snapshot.avgPosition = stats.avgPosition;
      snapshot.searchVisibility = stats.visibilityScore;
      snapshot.top10Count = stats.top10Count;
      snapshot.trafficForecast = stats.trafficForecast;

      const firstEngineId = engineIds[0];
      let competitors = [];
      if (firstEngineId) {
        const compRaw = await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/competitors?se_id=${encodeURIComponent(firstEngineId)}`);
        if (compRaw.ok && Array.isArray(compRaw.data)) competitors = compRaw.data;
      }

      const opportunities = aggregatedRankings
        .filter((k) => typeof k.position === 'number' && k.position >= 11 && k.position <= 20)
        .sort((a, b) => (b.volume || 0) - (a.volume || 0))
        .map((k) => ({
          keyword: k.keyword,
          position: k.position,
          volume: k.volume,
          difficulty: k.difficulty,
          estimatedMonthlyClicks: Math.round((k.volume || 0) * 0.28),
        }));

      breakdowns = { rankings: aggregatedRankings, competitors, opportunities };

      // Audit data
      if (site.se_ranking_audit_id) {
        const auditData = await getAuditSummary(site.se_ranking_audit_id, tenantId).catch(() => null);
        if (auditData) {
          snapshot.auditScore = auditData.score_percent ?? snapshot.auditScore;
          snapshot.issuesFound = (auditData.total_errors || 0) + (auditData.total_warnings || 0);
          snapshot.pagesCrawled = auditData.total_pages ?? null;
          breakdowns.auditSections = auditData.sections ?? [];
          breakdowns.auditTotals = {
            errors: auditData.total_errors || 0,
            warnings: auditData.total_warnings || 0,
            notices: auditData.total_notices || 0,
            passed: auditData.total_passed || 0,
          };
        }
      }
    }

    res.json({ site: toSiteSummary(site), connected, integration, package: sePackage, snapshot, breakdowns });
  } catch (err) {
    console.error('[arion/seo]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/my-business/:provider?siteId= ---
router.get('/my-business/:provider', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const provider = req.params.provider?.toLowerCase() || 'google';
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    let connected = false;
    if (provider === 'google') connected = site.gbp_connected ? true : false;
    else if (provider === 'apple') connected = site.apple_claimed ? true : false;
    let profile = nullProfile(connected);

    // Apple Business Connect — no API exists, so the "profile" is purely the
    // manual claim record. Surface the claim timestamp so the UI can render
    // "Claimed on Jun 25, 2026" without a second round-trip.
    if (provider === 'apple') {
      profile = { ...profile, claimedAt: site.apple_claimed_at || null };
    }

    if (provider === 'google' && connected) {
      try {
        const gbpRes = await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, siteId)
          .query('SELECT * FROM arion.gbp_profile WHERE tenant_id = @tenantId AND site_id = @siteId');
        const row = gbpRes.recordset[0];
        if (row) {
          profile = { connected: true, editable: true, displayName: row.business_name || null, primaryCategory: row.categories || null, websiteUrl: row.website || null, mapsUrl: null, phone: row.phone || null, address: row.address || null, hours: row.hours || null, resourceUrl: null, integration: null };
        }
      } catch (e) { console.warn('[arion/my-business] gbp_profile query failed:', e.message); }
    }

    res.json({ site: toSiteSummary(site), provider, profile });
  } catch (err) {
    console.error('[arion/my-business]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- PUT /arion/my-business/:provider?siteId= ---
router.put('/my-business/:provider', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const provider = req.params.provider?.toLowerCase() || 'google';
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    // TODO: push updates to Google/Apple/Bing API
    res.json({ ok: true, profile: nullProfile(true) });
  } catch (err) {
    console.error('[arion/my-business:update]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

/**
 * The site's Google access token, for the Business Profile routes.
 * { refusal } when the saved connection cannot be opened on this server (409
 * gbp_token_unreadable, plain words, nothing sent to Google); otherwise
 * { tokenData }, which is null when Google refused the refresh.
 * Opening the token is wrapped HERE: siteRefreshToken throws before any promise
 * exists, so a bare getAccessToken(siteRefreshToken(site)).catch() never sees it.
 */
export async function googleAccessForSite(site, refresh = getAccessToken) {
  let refreshToken;
  try {
    refreshToken = siteRefreshToken(site);
  } catch (err) {
    if (err instanceof GbpTokenUnreadable) return { refusal: { status: 409, code: 'gbp_token_unreadable', message: err.message } };
    throw err;
  }
  return { tokenData: await refresh(refreshToken).catch(() => null) };
}

const refusalBody = ({ status, code, message }) => ({ error: { code, message, status } });

// --- GET /arion/sites/:siteId/gbp/locations ---
// SECURITY: surfaces ALL accounts + locations the OAuth'd Google user
// can access. Portal renders this as a picker.
//
// SMART AUTO-PICK (v2.0.13): if there's exactly ONE location on the account,
// or if exactly one location has a domain match with the site, save it
// automatically and return auto_selected=true. Reduces friction for the
// 90%+ of small-biz clients with a single GBP listing.
router.get('/sites/:siteId/gbp/locations', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.gbp_connected || !hasSiteToken(site)) {
      return res.status(400).json({ error: { code: 'NOT_CONNECTED', message: 'Connect Google first', status: 400 } });
    }
    const access = await googleAccessForSite(site);
    if (access.refusal) return res.status(409).json(refusalBody(access.refusal));
    const { tokenData } = access;
    if (!tokenData) return res.status(401).json({ error: { code: 'AUTH_EXPIRED', message: 'Google authorization expired — reconnect', status: 401 } });

    const { listAllGbpLocations } = await import('../lib/gbpApi.js');
    const locations = await listAllGbpLocations(tokenData.access_token, site.domain);

    let autoSelected = null;
    let currentlySelected = site.gbp_location_name || null;

    // Auto-pick rules — only run when nothing is selected yet
    if (!currentlySelected && locations.length > 0) {
      const exactMatches = locations.filter((l) => l.match_score >= 1.0);
      if (locations.length === 1) {
        autoSelected = locations[0]; // only one option, no ambiguity
      } else if (exactMatches.length === 1) {
        autoSelected = exactMatches[0]; // exactly one domain-matched listing
      }
      if (autoSelected) {
        // 2026-06-27 (Q-14) Record who triggered the auto-pick. Migration 038
        // added updated_by_* to arion.site. consultantGrantId/consultantOrg are
        // forward-compatible: arion-api isn't yet wired with consultant_grant
        // middleware, so they'll resolve to NULL until that lands.
        await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, siteId)
          .input('locationName', sql.NVarChar(200), autoSelected.location_name)
          .input('updatedByUserId', sql.UniqueIdentifier, req.platformUser?.userId || null)
          .input('updatedByGrantId', sql.UniqueIdentifier, req.consultantGrantId || null)
          .input('updatedByOrganization', sql.NVarChar(120), req.consultantOrg || null)
          .query(`UPDATE arion.site
                  SET gbp_location_name = @locationName,
                      updated_by_user_id = @updatedByUserId,
                      updated_by_grant_id = @updatedByGrantId,
                      updated_by_organization = @updatedByOrganization
                  WHERE tenant_id = @tenantId AND site_id = @siteId`);
        currentlySelected = autoSelected.location_name;
      }
    }

    // 2026-06-28 — P0 cross-tenant fix mirroring GA4/GSC picker. Filter
    // returned locations to only domain-matching (match_score >= 1.0) so
    // Brandon doesn't see Briarwood / IA / MWAG GBPs while connecting RII.
    // showAll=1 returns the unfiltered list with an amber warning in UI.
    // can_auto_provision flagged when filter empties AND master service
    // account JSON is in KV — UI offers "Create new GBP for <domain>".
    const showAll = String(req.query.showAll || '') === '1';
    const filteredLocations = showAll ? locations : locations.filter((l) => Number(l.match_score) >= 1.0);
    let canAutoProvision = false;
    if (filteredLocations.length === 0) {
      try {
        const { isIaMasterConfigured } = await import('../lib/iaMasterGoogle.js');
        canAutoProvision = await isIaMasterConfigured();
      } catch { /* keep false */ }
    }
    res.json({
      data: {
        locations: filteredLocations,
        locations_total: locations.length,
        domain_filter_active: !showAll,
        no_matching_locations: filteredLocations.length === 0,
        can_auto_provision: canAutoProvision,
        currently_selected: currentlySelected,
        site_domain: site.domain,
        suggestion: filteredLocations.find((l) => l.match_score >= 1.0)?.location_name || null,
        auto_selected: autoSelected ? { location_name: autoSelected.location_name, title: autoSelected.title, reason: locations.length === 1 ? 'only_listing' : 'unique_domain_match' } : null,
      },
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[gbp/locations]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/sites/:siteId/gbp/select-location ---
// User explicitly selects which GBP location belongs to this site.
router.post('/sites/:siteId/gbp/select-location', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const { location_name } = req.body;
  if (!location_name || !/^accounts\/\d+\/locations\/\d+$/.test(location_name)) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'location_name must match accounts/{a}/locations/{l}', status: 400 } });
  }
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!hasSiteToken(site)) return res.status(400).json({ error: { code: 'NOT_CONNECTED', message: 'Connect Google first', status: 400 } });

    // Verify the location is actually one this user can access — prevents
    // an attacker from setting an arbitrary location_name they don't own
    const access = await googleAccessForSite(site);
    if (access.refusal) return res.status(409).json(refusalBody(access.refusal));
    const { tokenData } = access;
    if (!tokenData) return res.status(401).json({ error: { code: 'AUTH_EXPIRED', message: 'Google authorization expired', status: 401 } });
    const { listAllGbpLocations } = await import('../lib/gbpApi.js');
    const locations = await listAllGbpLocations(tokenData.access_token, site.domain);
    const found = locations.find((l) => l.location_name === location_name);

    // The 403 below is a REAL authorization check and stays — it stops someone
    // binding a location they do not own. But it must only fire when we KNOW the
    // location is absent, not when Google failed to tell us.
    //
    // listAllGbpLocations could silently return a partial or empty list from a
    // degraded Google response, so a transient hiccup produced
    //   403 "Selected location is not in your authorized GBP list"
    // — telling the user they do not own their own business. That is both a lie
    // and unactionable: retrying is the fix, and the message says it never will
    // be.
    //
    // Fail CLOSED but HONESTLY: we still refuse the write (no weakening of the
    // check), we just say it is a Google problem and retryable.
    if (!found && locations.complete === false) {
      console.warn(`[arion] GBP location verify inconclusive: ${(locations.partialErrors || []).join('; ')}`);
      return res.status(503).json({
        error: {
          code: 'GBP_VERIFY_UNAVAILABLE',
          message: 'Could not verify this location with Google right now. Please try again in a moment.',
          status: 503,
          retryable: true,
        },
      });
    }
    if (!found) {
      return res.status(403).json({ error: { code: 'NOT_AUTHORIZED', message: 'Selected location is not in your authorized GBP list', status: 403 } });
    }

    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('locationName', sql.NVarChar(200), location_name)
      .input('placeId', sql.NVarChar(80), found.place_id || null)
      .query('UPDATE arion.site SET gbp_location_name = @locationName, gbp_place_id = @placeId WHERE tenant_id = @tenantId AND site_id = @siteId');

    // Cross-product: push the Google place id + review URL to the SHARED
    // tenant profile (core.tenants) so OLIVER review-request automation,
    // invoices, and the customer portal use it automatically — set once in
    // ARION, used everywhere. Guarded: a pre-migration-004 DB just skips it.
    if (found.place_id || found.review_uri) {
      try {
        const platformPool = await getPlatformPool();
        await platformPool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('placeId', sql.NVarChar(80), found.place_id || null)
          .input('reviewUrl', sql.NVarChar(500), found.review_uri || null)
          .query('UPDATE core.tenants SET google_place_id = @placeId, google_review_url = @reviewUrl WHERE tenant_id = @tenantId');
      } catch (shareErr) {
        console.warn('[gbp/select-location] shared-profile write skipped (migration 004 not applied?):', shareErr.message);
      }
    }

    res.json({
      data: { selected: location_name, title: found.title, address: found.address, website_uri: found.website_uri, place_id: found.place_id || null },
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[gbp/select-location]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/sites/:siteId/gbp/disconnect ---
// Clears the SELECTED LOCATION but keeps the shared OAuth token because
// Google Analytics + Search Console + Business Profile all use the same
// gbp_oauth_token_ref. To force a full Google re-auth, the user clicks
// "Reconnect" on the Google Analytics card (which re-runs OAuth with
// select_account prompt).
router.post('/sites/:siteId/gbp/disconnect', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const { full } = req.query; // ?full=1 to nuke the OAuth token too
  try {
    const pool = await getServicesPool();
    if (full === '1' || full === 'true') {
      await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .query(`
          UPDATE arion.site
          SET gbp_connected = 0,
              gbp_oauth_token_ref = NULL,
              gbp_location_name = NULL,
              gbp_place_id = NULL
          WHERE tenant_id = @tenantId AND site_id = @siteId
        `);
    } else {
      // Default: only clear GBP-specific selection (keep OAuth for GA/GSC)
      await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .query(`
          UPDATE arion.site
          SET gbp_location_name = NULL,
              gbp_place_id = NULL
          WHERE tenant_id = @tenantId AND site_id = @siteId
        `);
    }
    res.json({ data: { disconnected: true, mode: full ? 'full' : 'location_only' }, meta: { tenant_id: tenantId, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[gbp/disconnect]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// GBP Connect Batch B (2026-07-22) — CLIENT-owned listing creation + in-ARION
// verification. All routes live under /sites/:siteId/gbp/* so the existing
// requireArionTenantAdmin mount (router.use at :60) gates them, same as
// select-location/disconnect.
//
// OWNERSHIP CONTRACT (locked by the founder): the listing is created on the
// CLIENT'S OAuth token under the CLIENT'S account, so the client is
// PRIMARY_OWNER. Never the IA master account — lib/iaMasterGoogle.js
// autoProvisionGoogle is the SUPERSEDED wrong-ownership model; do not call it.
// ═══════════════════════════════════════════════════════════════════════════

// Shared context resolver for the Batch B routes — mirrors the
// select-location guards (site ownership → connected → token) plus the
// selected-location requirement the verification routes need.
async function getGbpBatchBContext(pool, tenantId, siteId, { requireLocation = true } = {}) {
  const site = await getSiteForTenant(pool, tenantId, siteId);
  if (!site) return { status: 404, code: 'NOT_FOUND', message: 'Site not found' };
  if (!site.gbp_connected || !hasSiteToken(site)) return { status: 400, code: 'NOT_CONNECTED', message: 'Connect Google first' };
  if (requireLocation && !site.gbp_location_name) return { status: 400, code: 'NO_LOCATION_SELECTED', message: 'No Google Business Profile listing is selected for this site yet' };
  const access = await googleAccessForSite(site);
  if (access.refusal) return access.refusal;
  const { tokenData } = access;
  if (!tokenData) return { status: 401, code: 'AUTH_EXPIRED', message: 'Google authorization expired — reconnect' };
  return { site, accessToken: tokenData.access_token, locationName: site.gbp_location_name || null };
}

// Persist verification-flow state onto arion.business_location (migration 042
// columns). Best-effort: a pre-042 database warns and skips rather than
// failing the route — the Google-side state is authoritative and re-readable.
async function persistGbpVerificationColumns(pool, tenantId, locationName, cols) {
  const gbpLocationId = String(locationName || '').match(/locations\/([^/]+)/)?.[1] || null;
  if (!gbpLocationId) return;
  try {
    const sets = [];
    const req2 = pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('gbpLocationId', sql.NVarChar(100), gbpLocationId);
    if (cols.method !== undefined) { req2.input('vMethod', sql.NVarChar(40), cols.method); sets.push('verification_method = @vMethod'); }
    if (cols.name !== undefined) { req2.input('vName', sql.NVarChar(300), cols.name); sets.push('verification_name = @vName'); }
    if (cols.state !== undefined) { req2.input('vState', sql.NVarChar(40), cols.state); sets.push('verification_state = @vState'); }
    if (cols.stampRequestedAt) sets.push('verification_requested_at = SYSDATETIMEOFFSET()');
    // T5 fail-closed semantics: callers pass isVerified ONLY on an explicit
    // hasVoiceOfMerchant boolean from Google; absence means "don't touch".
    if (cols.isVerified !== undefined) { req2.input('vVerified', sql.Bit, cols.isVerified ? 1 : 0); sets.push('is_verified = @vVerified'); }
    if (!sets.length) return;
    sets.push('updated_at = SYSDATETIMEOFFSET()');
    await req2.query(`UPDATE arion.business_location SET ${sets.join(', ')} WHERE tenant_id = @tenantId AND gbp_location_id = @gbpLocationId`);
  } catch (e) {
    console.warn('[gbp/verification] state persist skipped (migration 042 applied?):', e.message);
  }
}

function gbpErrorResponse(res, tag, err) {
  console.error(`[${tag}]`, err);
  const status = err.code === 'gbp_quota_exceeded' ? 429
    : err.code === 'gbp_api_disabled' ? 403
    : (err.status >= 400 && err.status < 500) ? err.status
    : 500;
  return res.status(status).json({ error: { code: err.code || 'INTERNAL_ERROR', message: err.message, status } });
}

// --- POST /arion/sites/:siteId/gbp/create-listing ---
// Option 2 "I need one created": the client filled the intake form and
// OAuth'd their own Google account; create the listing under THEIR account.
router.post('/sites/:siteId/gbp/create-listing', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const { title, primary_category, address, service_area, phone, website_uri, account_name } = req.body || {};

  if (!title || !String(title).trim() || !primary_category || !String(primary_category).trim() || !phone || !String(phone).trim()) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'title, primary_category and phone are required', status: 400 } });
  }
  const addressLines = Array.isArray(address?.addressLines) ? address.addressLines.map((l) => String(l || '').trim()).filter(Boolean) : [];
  const hasAddress = addressLines.length > 0;
  if (!hasAddress && !service_area) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Provide a business address or mark the business as serving customers at their locations', status: 400 } });
  }

  try {
    const pool = await getServicesPool();
    const ctx = await getGbpBatchBContext(pool, tenantId, siteId, { requireLocation: false });
    if (ctx.code) return res.status(ctx.status).json({ error: { code: ctx.code, message: ctx.message, status: ctx.status } });
    const accessToken = ctx.accessToken;

    const { listGbpAccounts, createGbpLocation, searchGbpCategories } = await import('../lib/gbpApi.js');

    // Pick the CLIENT'S account. Rule: first PERSONAL account, else the only
    // account. Ambiguity (several non-personal accounts) is bounced back as
    // 409 multiple_accounts; the portal re-submits with account_name.
    const accounts = await listGbpAccounts(accessToken);
    if (accounts.length === 0) {
      return res.status(400).json({ error: { code: 'NO_GBP_ACCOUNT', message: 'No Google Business Profile account exists on this Google login yet. Sign in once at business.google.com to initialize it, then retry.', status: 400 } });
    }
    let account = null;
    if (account_name) {
      account = accounts.find((a) => a.name === account_name);
      if (!account) return res.status(403).json({ error: { code: 'NOT_AUTHORIZED', message: 'account_name is not one of your Google Business Profile accounts', status: 403 } });
    } else {
      const personal = accounts.filter((a) => a.type === 'PERSONAL');
      if (personal.length >= 1) account = personal[0];
      else if (accounts.length === 1) account = accounts[0];
      else return res.status(409).json({ error: 'multiple_accounts', accounts });
    }

    // Resolve the free-text category to Google's canonical id. The Location
    // create API requires categories.primaryCategory.name ("categories/gcid:…");
    // displayName is output-only. Free text goes through the category search
    // and takes the top hit; a raw gcid passes straight through.
    let primaryCategory;
    const catText = String(primary_category).trim();
    if (/^(categories\/)?gcid:/i.test(catText)) {
      primaryCategory = { name: catText.startsWith('categories/') ? catText : `categories/${catText}` };
    } else {
      let matches = [];
      try {
        matches = await searchGbpCategories(accessToken, catText, { regionCode: address?.regionCode || 'US' });
      } catch (catErr) {
        console.warn('[gbp/create-listing] category search failed:', catErr.message);
      }
      if (matches.length > 0) {
        primaryCategory = { name: matches[0].name };
      } else {
        // Last resort — let Google adjudicate the raw text; its VALIDATION
        // error is clearer to the client than anything we can invent here.
        primaryCategory = { displayName: catText };
      }
    }

    const locationBody = {
      title: String(title).trim(),
      languageCode: 'en',
      categories: { primaryCategory },
      phoneNumbers: { primaryPhone: String(phone).trim() },
    };
    if (website_uri && String(website_uri).trim()) {
      // Auto-UTM (LEADGEN_POST_CAPTURE_SCOPE §8.3 item 5, decision L11): the
      // website link on a Google Business Profile is a link WE publish, so we
      // stamp it before it leaves. SPARK-owning tenants only — SPARK is where
      // the attribution lands. Idempotent, and a link the client already
      // tagged is left exactly as it is.
      const ownsSpark = await tenantOwnsService(tenantId, 'spark');
      locationBody.websiteUri = maybeTagGbpWebsite(String(website_uri).trim(), { ownsSpark });
    }
    if (hasAddress) {
      locationBody.storefrontAddress = {
        regionCode: address?.regionCode || 'US',
        addressLines,
        ...(address?.locality ? { locality: String(address.locality).trim() } : {}),
        ...(address?.administrativeArea ? { administrativeArea: String(address.administrativeArea).trim() } : {}),
        ...(address?.postalCode ? { postalCode: String(address.postalCode).trim() } : {}),
      };
    }
    if (service_area) {
      // Google requires the actual served areas: serviceArea.places.placeInfos
      // (placeName-only entries are accepted; max 20). A bare boolean used to
      // ship businessType with no places → INVALID_ARGUMENT on
      // service_area.places (walkthrough catch 2026-07-22).
      const placeNames = (Array.isArray(service_area) ? service_area : [])
        .map((p) => String(p || '').trim())
        .filter(Boolean)
        .slice(0, 20);
      if (!placeNames.length) {
        return res.status(400).json({ error: { code: 'SERVICE_AREA_PLACES_REQUIRED', message: 'List at least one area you serve (e.g. "Dallas, TX") for a service-area business.', status: 400 } });
      }
      locationBody.serviceArea = {
        businessType: hasAddress ? 'CUSTOMER_AND_BUSINESS_LOCATION' : 'CUSTOMER_LOCATION_ONLY',
        places: { placeInfos: placeNames.map((placeName) => ({ placeName })) },
      };
    }

    // Deterministic requestId: an immediate portal retry of the SAME intake
    // (same tenant/site/title) reuses the id, so Google's idempotency layer
    // dedupes instead of minting a duplicate listing.
    const ridHex = crypto.createHash('sha256').update(`gbp-create|${tenantId}|${siteId}|${locationBody.title}`).digest('hex');
    const requestId = `${ridHex.slice(0, 8)}-${ridHex.slice(8, 12)}-${ridHex.slice(12, 16)}-${ridHex.slice(16, 20)}-${ridHex.slice(20, 32)}`;

    const created = await createGbpLocation(accessToken, account.name, locationBody, requestId);

    // created.name is "locations/{l}"; the rest of ARION stores the full
    // "accounts/{a}/locations/{l}" resource name — persist exactly like
    // select-location does.
    const fullLocationName = `${account.name}/${created.name}`;
    const gbpLocationId = (created.name || '').split('/').pop() || null;
    const placeId = created.metadata?.placeId || null;
    const reviewUri = created.metadata?.newReviewUri
      || (placeId ? `https://search.google.com/local/writereview?placeid=${placeId}` : null);

    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('locationName', sql.NVarChar(200), fullLocationName)
      .input('placeId', sql.NVarChar(80), placeId)
      .query('UPDATE arion.site SET gbp_location_name = @locationName, gbp_place_id = @placeId WHERE tenant_id = @tenantId AND site_id = @siteId');

    // Cross-product share (same guarded write as select-location) — a brand
    // new listing usually has no placeId until verified, so this often skips.
    if (placeId || reviewUri) {
      try {
        const platformPool = await getPlatformPool();
        await platformPool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('placeId', sql.NVarChar(80), placeId)
          .input('reviewUrl', sql.NVarChar(500), reviewUri)
          .query('UPDATE core.tenants SET google_place_id = @placeId, google_review_url = @reviewUrl WHERE tenant_id = @tenantId');
      } catch (shareErr) {
        console.warn('[gbp/create-listing] shared-profile write skipped (migration 004 not applied?):', shareErr.message);
      }
    }

    // Direct upsert into arion.business_location with is_verified=0 — a brand
    // new listing has no VoiceOfMerchant yet (T5 fail-closed). Best-effort:
    // the listing already exists on Google, so a local persistence hiccup
    // must not report failure and bait a duplicate-create retry.
    if (gbpLocationId) {
      try {
        const parsedAccountId = (account.name || '').split('/').pop() || null;
        const existing = await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('gbpLocationId', sql.NVarChar(100), gbpLocationId)
          .query('SELECT location_id FROM arion.business_location WHERE tenant_id = @tenantId AND gbp_location_id = @gbpLocationId');
        if (existing.recordset.length === 0) {
          const hasPrimary = await pool.request()
            .input('tenantId', sql.UniqueIdentifier, tenantId)
            .query('SELECT TOP 1 1 AS hit FROM arion.business_location WHERE tenant_id = @tenantId AND is_primary = 1');
          await pool.request()
            .input('tenantId', sql.UniqueIdentifier, tenantId)
            .input('siteId', sql.UniqueIdentifier, siteId)
            .input('gbpAccountId', sql.NVarChar(100), parsedAccountId)
            .input('gbpLocationId', sql.NVarChar(100), gbpLocationId)
            .input('locationName', sql.NVarChar(200), fullLocationName)
            .input('displayName', sql.NVarChar(200), locationBody.title)
            .input('addressLine1', sql.NVarChar(500), hasAddress ? addressLines.join(', ') : null)
            .input('city', sql.NVarChar(100), address?.locality || null)
            .input('region', sql.NVarChar(100), address?.administrativeArea || null)
            .input('postalCode', sql.NVarChar(20), address?.postalCode || null)
            .input('country', sql.NVarChar(2), hasAddress ? (address?.regionCode || 'US') : null)
            .input('phone', sql.NVarChar(50), String(phone).trim())
            .input('website', sql.NVarChar(500), locationBody.websiteUri || null)
            .input('primaryCategory', sql.NVarChar(200), primaryCategory.displayName || primaryCategory.name || null)
            .input('placeId', sql.NVarChar(100), placeId)
            .input('reviewUri', sql.NVarChar(500), reviewUri)
            .input('isPrimary', sql.Bit, hasPrimary.recordset.length ? 0 : 1)
            .query(`
              INSERT INTO arion.business_location
                (tenant_id, site_id, gbp_account_id, gbp_location_id, location_name,
                 display_name, address_line1, city, region, postal_code, country,
                 phone, website, primary_category, place_id, review_uri,
                 is_verified, is_primary, last_synced_at)
              VALUES
                (@tenantId, @siteId, @gbpAccountId, @gbpLocationId, @locationName,
                 @displayName, @addressLine1, @city, @region, @postalCode, @country,
                 @phone, @website, @primaryCategory, @placeId, @reviewUri,
                 0, @isPrimary, SYSDATETIMEOFFSET())
            `);
          // Its coordinates from the place id, in the background (lib/seoOwn/locationCoords.js).
          if (placeId) queueLocationCoords(pool, tenantId);
        }
        // Migration 042 marker: nothing requested yet, but the flow has begun.
        await persistGbpVerificationColumns(pool, tenantId, fullLocationName, { state: 'UNVERIFIED' });
      } catch (blErr) {
        console.warn('[gbp/create-listing] business_location upsert skipped (migration 027/042 applied?):', blErr.message);
      }
    }

    res.status(201).json({
      data: {
        location_name: fullLocationName,
        title: created.title || locationBody.title,
        account_name: account.name,
        verification_required: true,
      },
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    return gbpErrorResponse(res, 'gbp/create-listing', err);
  }
});

// --- GET /arion/sites/:siteId/gbp/verification-options ---
router.get('/sites/:siteId/gbp/verification-options', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpBatchBContext(pool, tenantId, siteId);
    if (ctx.code) return res.status(ctx.status).json({ error: { code: ctx.code, message: ctx.message, status: ctx.status } });
    const { fetchVerificationOptions } = await import('../lib/gbpVerifications.js');
    const data = await fetchVerificationOptions(ctx.accessToken, ctx.locationName);
    res.json({
      data: { options: data.options || [], location_name: ctx.locationName },
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    return gbpErrorResponse(res, 'gbp/verification-options', err);
  }
});

// --- POST /arion/sites/:siteId/gbp/request-verification ---
// body: { option } — either a method string or the option object returned by
// verification-options (optionally enriched with emailAddress/mailerContact).
router.post('/sites/:siteId/gbp/request-verification', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const { option } = req.body || {};
  const method = typeof option === 'string' ? option : (option?.verificationMethod || option?.method);
  if (!method) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'option (with a verificationMethod) is required', status: 400 } });
  }
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpBatchBContext(pool, tenantId, siteId);
    if (ctx.code) return res.status(ctx.status).json({ error: { code: ctx.code, message: ctx.message, status: ctx.status } });
    const { requestVerification } = await import('../lib/gbpVerifications.js');
    const data = await requestVerification(ctx.accessToken, ctx.locationName, option);
    const verification = data.verification || null;
    await persistGbpVerificationColumns(pool, tenantId, ctx.locationName, {
      method: verification?.method || method,
      name: verification?.name || null,
      state: verification?.state || 'PENDING',
      stampRequestedAt: true,
    });
    res.json({
      data: { verification, location_name: ctx.locationName },
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    return gbpErrorResponse(res, 'gbp/request-verification', err);
  }
});

// --- POST /arion/sites/:siteId/gbp/complete-verification ---
// body: { verification_name, pin }
router.post('/sites/:siteId/gbp/complete-verification', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const { verification_name, pin } = req.body || {};
  if (!verification_name || !pin || !String(pin).trim()) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'verification_name and pin are required', status: 400 } });
  }
  if (!/^locations\/[^/]+\/verifications\/[^/]+$/.test(String(verification_name))) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'verification_name must match locations/{l}/verifications/{v}', status: 400 } });
  }
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpBatchBContext(pool, tenantId, siteId);
    if (ctx.code) return res.status(ctx.status).json({ error: { code: ctx.code, message: ctx.message, status: ctx.status } });
    const { completeVerification, getVoiceOfMerchantState, normalizeLocationName } = await import('../lib/gbpVerifications.js');

    // The verification must belong to THIS site's selected listing — refuse a
    // verification_name pointed at some other location.
    const locOnly = normalizeLocationName(ctx.locationName);
    if (!String(verification_name).startsWith(`${locOnly}/verifications/`)) {
      return res.status(403).json({ error: { code: 'NOT_AUTHORIZED', message: 'verification_name does not belong to the listing selected for this site', status: 403 } });
    }

    const data = await completeVerification(ctx.accessToken, String(verification_name), String(pin).trim());
    const verification = data.verification || null;
    await persistGbpVerificationColumns(pool, tenantId, ctx.locationName, {
      state: verification?.state || 'COMPLETED',
    });

    // Opportunistic VoiceOfMerchant check — Google may grant it immediately
    // after a successful PIN. T5 fail-closed: only an EXPLICIT boolean writes.
    let hasVoiceOfMerchant = null;
    try {
      const vom = await getVoiceOfMerchantState(ctx.accessToken, ctx.locationName);
      if (vom.hasVoiceOfMerchant === true) {
        hasVoiceOfMerchant = true;
        await persistGbpVerificationColumns(pool, tenantId, ctx.locationName, { isVerified: true, state: 'COMPLETED' });
      } else if (vom.hasVoiceOfMerchant === false) {
        hasVoiceOfMerchant = false;
      }
    } catch (vomErr) {
      console.warn('[gbp/complete-verification] VoiceOfMerchant check failed (non-fatal):', vomErr.message);
    }

    res.json({
      data: { verification, has_voice_of_merchant: hasVoiceOfMerchant, location_name: ctx.locationName },
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    return gbpErrorResponse(res, 'gbp/complete-verification', err);
  }
});

// --- GET /arion/sites/:siteId/gbp/verification-status ---
// Live VoiceOfMerchant state + the stored tracking row. On an explicit
// hasVoiceOfMerchant boolean the stored is_verified bit is refreshed (mirrors
// T5: true → 1, false → 0, absent → untouched — fail-closed).
router.get('/sites/:siteId/gbp/verification-status', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpBatchBContext(pool, tenantId, siteId);
    if (ctx.code) return res.status(ctx.status).json({ error: { code: ctx.code, message: ctx.message, status: ctx.status } });
    const { getVoiceOfMerchantState } = await import('../lib/gbpVerifications.js');
    const vom = await getVoiceOfMerchantState(ctx.accessToken, ctx.locationName);
    const explicitVom = vom.hasVoiceOfMerchant === true ? true : vom.hasVoiceOfMerchant === false ? false : null;
    if (explicitVom !== null) {
      await persistGbpVerificationColumns(pool, tenantId, ctx.locationName, {
        isVerified: explicitVom,
        ...(explicitVom ? { state: 'COMPLETED' } : {}),
      });
    }

    let stored = null;
    try {
      const gbpLocationId = String(ctx.locationName || '').match(/locations\/([^/]+)/)?.[1] || null;
      if (gbpLocationId) {
        const r = await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('gbpLocationId', sql.NVarChar(100), gbpLocationId)
          .query(`SELECT is_verified, verification_method, verification_name, verification_state, verification_requested_at
                  FROM arion.business_location WHERE tenant_id = @tenantId AND gbp_location_id = @gbpLocationId`);
        stored = r.recordset[0] || null;
      }
    } catch (readErr) {
      console.warn('[gbp/verification-status] stored-state read skipped (migration 042 applied?):', readErr.message);
    }

    res.json({
      data: {
        location_name: ctx.locationName,
        has_voice_of_merchant: explicitVom === true,
        is_verified: explicitVom !== null ? explicitVom : !!(stored?.is_verified),
        voice_of_merchant_state: vom,
        verification: stored ? {
          method: stored.verification_method || null,
          name: stored.verification_name || null,
          state: stored.verification_state || null,
          requested_at: stored.verification_requested_at || null,
        } : null,
      },
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    return gbpErrorResponse(res, 'gbp/verification-status', err);
  }
});

// --- POST /arion/integrations/google/connect ---
router.post('/integrations/google/connect', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId, setupMode, returnUrl } = req.body;
  const clientId = usableValue(process.env.GOOGLE_OAUTH_CLIENT_ID);
  // Redirect and scopes: lib/googleOAuthConfig.js (one setting for the
  // callback address; only the scopes the code uses, 16 Nov 2026).
  const redirectUri = googleRedirectUri();
  const scope = googleConnectScopeLogged();
  if (!clientId || !redirectUri) {
    reportSkip(!clientId ? 'GOOGLE_OAUTH_CLIENT_ID' : 'GOOGLE_OAUTH_REDIRECT_URI', 'a Google connect was refused (503 NOT_CONFIGURED)');
    return res.status(503).json({ error: { code: 'NOT_CONFIGURED', message: 'Google OAuth not configured', status: 503 } });
  }
  // 2026-06-27 — Sign state via HMAC + embed initiator email so the
  // callback can reject cross-account refresh-token swaps. See
  // lib/oauthState.js for the threat model.
  const initiatorEmail = (actorEmail(req) || req.tenant?.userEmail || '').toLowerCase() || null;
  let state;
  try {
    state = signOAuthState({ tenantId, siteId, setupMode, returnUrl, initiatorEmail });
  } catch (e) {
    console.error('[arion/integrations/google/connect] sign state failed:', e.message);
    return res.status(503).json({ error: { code: 'NOT_CONFIGURED', message: 'OAuth state signing key not configured', status: 503 } });
  }
  // v2.0.13: force account picker (select_account) so users can switch Google
  // accounts when reconnecting — was reusing the previously-signed-in account.
  const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope, state, access_type: 'offline', prompt: 'select_account consent' });
  res.json({ authUrl: 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString() });
});

// --- POST /arion/seo/project/create ---
router.post('/seo/project/create', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.body;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const tier = (site.seo_addon_tier || '').toLowerCase();
    if (!tier) return res.status(400).json({ error: { code: 'NO_TIER', message: 'Site has no seo_addon_tier — purchase an SEO add-on first.', status: 400 } });

    const { configureForTier, persistResult, writeOnboardingKeywords } = await import('../lib/seoOnboarding.js');
    // Our own keywords first and on their own (SEO without SE Ranking, run 3):
    // the rank timers check only these; an SE Ranking failure never stops them.
    const ours = await writeOnboardingKeywords(pool, { tenantId, siteId, site, tier });
    const result = await configureForTier(site, tier);
    if (result.projectId) await persistResult(pool, tenantId, siteId, result);

    const integrationId = crypto.randomUUID();
    res.json({
      integration: {
        siteIntegrationId: integrationId, providerCode: 'se_ranking',
        status: result.ok ? 'active' : 'partial',
        config: { tier, projectId: result.projectId, ...result.config },
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      },
      snapshot: { errors: result.errors, manual_steps: result.manual_steps },
      ourKeywords: { ok: ours.ok, added: ours.added.length, skipped: ours.skipped || null },
    });
  } catch (err) {
    console.error('[arion/seo/project/create]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// POST /arion/sites/:siteId/provision-code — admin mint a provisioning code +
// return three install paths (WP-CLI zero-touch, magic link, manual paste).
router.post('/sites/:siteId/provision-code', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const { ttl_days } = req.body || {};
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const { createProvisionCode } = await import('../lib/provisionCodes.js');
    const result = await createProvisionCode(pool, {
      tenantId, siteId, createdBy: actorEmail(req) || req.user?.userId || null,
      ttlDays: Number(ttl_days) > 0 ? Number(ttl_days) : 7,
    });

    // The plugin auto-redeem reads option `ia_pending_provision_code` on
    // admin_init. WP-CLI snippet pre-seeds that option during Hostinger
    // first-boot so the plugin self-configures on first admin pageview.
    const wpCliSnippet = `wp option update ia_pending_provision_code "${result.code}" --autoload=yes`;
    const wpCliAlternate = `wp eval 'update_option("ia_pending_provision_code", "${result.code}", true);'`;
    const magicLink = `${site.primary_url ? site.primary_url.replace(/\/+$/, '') : `https://${site.domain}`}/wp-admin/admin.php?page=ia-arion&ia_provision=${encodeURIComponent(result.code)}`;

    res.status(201).json({
      data: {
        code: result.code,
        code_id: result.code_id,
        expires_at: result.expires_at,
        install_options: {
          zero_touch_wp_cli: wpCliSnippet,
          zero_touch_wp_cli_alt: wpCliAlternate,
          magic_link: magicLink,
          manual_code: result.code,
        },
        site: { id: site.site_id, domain: site.domain, primary_url: site.primary_url },
      },
    });
  } catch (err) {
    console.error('[arion/sites/:siteId/provision-code]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// POST /arion/seo/project/reconfigure — re-run onboarding when tier changes
router.post('/seo/project/reconfigure', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.body;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const tier = (site.seo_addon_tier || '').toLowerCase();
    if (!tier) return res.status(400).json({ error: { code: 'NO_TIER', message: 'No seo_addon_tier on site' } });
    const { configureForTier, persistResult, writeOnboardingKeywords } = await import('../lib/seoOnboarding.js');
    const ours = await writeOnboardingKeywords(pool, { tenantId, siteId, site, tier });
    const result = await configureForTier(site, tier);
    if (result.projectId) await persistResult(pool, tenantId, siteId, result);
    res.json({ ok: result.ok, tier, config: result.config, projectId: result.projectId, errors: result.errors, manual_steps: result.manual_steps, ourKeywords: { ok: ours.ok, added: ours.added.length, skipped: ours.skipped || null } });
  } catch (err) {
    console.error('[arion/seo/project/reconfigure]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/seo/project/link ---
router.post('/seo/project/link', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.body;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const integrationId = crypto.randomUUID();
    res.json({ integration: { siteIntegrationId: integrationId, providerCode: 'se_ranking', status: 'active', config: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, snapshot: null });
  } catch (err) {
    console.error('[arion/seo/project/link]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ---------------------------------------------------------------------------
// SE Ranking — Keyword research + keyword management (2026-06-17 productization)
//
// These routes enable self-serve and founder-admin SEO project setup beyond
// the audit-only flow. Keyword research lives in serankingData.js (Data API
// key). Keyword management lives in seranking.js (Project API key).
//
// Rate limiting: per-tenant + per-day soft caps to protect Data API budget.
// Cap math:
//   Lite/Standard:  20 research calls / day
//   Pro:            50 research calls / day
//   Business+:     200 research calls / day
// Per-tenant counter lives in process memory (good enough for v1 — restart
// resets it, which is acceptable since the protection is best-effort).
// ---------------------------------------------------------------------------

const KEYWORD_RESEARCH_COUNTER = new Map(); // key: `${tenantId}:${YYYY-MM-DD}` → count
function getDailyKeywordResearchCount(tenantId) {
  const day = new Date().toISOString().slice(0, 10);
  const key = `${tenantId}:${day}`;
  return KEYWORD_RESEARCH_COUNTER.get(key) || 0;
}
function bumpKeywordResearchCount(tenantId) {
  const day = new Date().toISOString().slice(0, 10);
  const key = `${tenantId}:${day}`;
  const next = (KEYWORD_RESEARCH_COUNTER.get(key) || 0) + 1;
  KEYWORD_RESEARCH_COUNTER.set(key, next);
  return next;
}
function getKeywordResearchCap(seoAddonTier) {
  // Reuses ARION SEO tier matrix vocabulary, NOT cross-product tier matrix.
  // Authority customers (paying $199/mo for SEO) get more research budget.
  const tier = String(seoAddonTier || '').toLowerCase();
  if (tier === 'authority') return 200;
  if (tier === 'growth') return 50;
  return 20;
}

// POST /arion/seo/keywords/research  (feature arion_seo_keywords)
// Body: { seed: string, region?: string, limit?: number, siteId }
// Returns: { data: { overview, suggestions, related, longtail, questions } | null,
//            dataError, free: { bing, searchConsole }, meta }
router.post('/seo/keywords/research', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { seed, region = 'us', limit = 25, siteId } = req.body || {};
  if (!seed || typeof seed !== 'string' || seed.trim().length < 2) {
    return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'seed (string, ≥ 2 chars) required', status: 400 } });
  }
  try {
    // Rate-limit check
    let tier = 'starter';
    let site = null;
    const pool = await getServicesPool();
    if (siteId) {
      site = await getSiteForTenant(pool, tenantId, siteId);
      if (site) tier = site.seo_addon_tier || 'starter';
    }
    const cap = getKeywordResearchCap(tier);
    const used = getDailyKeywordResearchCount(tenantId);
    if (used >= cap) {
      return res.status(429).json({ error: { code: 'RATE_LIMIT', message: `Daily keyword research limit reached (${cap} per day on ${tier}). Resets at midnight UTC.`, status: 429, cap, used } });
    }
    bumpKeywordResearchCount(tenantId);

    // Keyword data (scope section 3; decision 8 of 10 and 11 Oct 2026): our
    // own keyword data first, the earlier source only while the site is not
    // switched off the old tracker (lib/seoOwn/keywordResearchData.js). The
    // free sources answer beside it: Bing's keyword tool asked about THIS
    // phrase, and the searches with it the site already shows up for on Google
    // (lib/seoOwn/keywordResearchFree.js). One failing never blanks the other.
    const phrase = seed.trim();
    const { freeKeywordResearch } = await import('../lib/seoOwn/keywordResearchFree.js');
    const free = await freeKeywordResearch(pool, { site, phrase });
    const { keywordDataFor } = await import('../lib/seoOwn/keywordResearchData.js');
    const paid = await keywordDataFor({ pool, site, phrase, region, limit, related: Array.isArray(free?.bing?.related) ? free.bing.related : [] });
    res.json({
      data: paid.data,
      dataError: paid.error,
      dataSource: paid.source,
      dataNote: paid.note,
      free,
      meta: { tier, cap, used: used + 1, remaining: cap - used - 1 },
    });
  } catch (err) {
    console.error('[arion/seo/keywords/research]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// The tracked keywords and the AI prompt add/remove: OUR tables
// (arion.seo_keyword, arion.seo_prompt) first, then SE Ranking side by side
// (SEO without SE Ranking, run 3). GET /seo/keywords, POST /seo/keywords/add,
// DELETE /seo/keywords, POST /seo/ai-prompts and DELETE
// /seo/ai-prompts/:k2siteLlmId live in routes/arion/seoTracked.js.
router.use(createSeoTrackedRouter());

// Competitors > Add: OUR table (arion.seo_competitor) first, then the old rank
// tracker only while the site is not switched off it. POST
// /seo/competitors/add lives in routes/arion/seoCompetitorWrite.js.
router.use(createSeoCompetitorWriteRouter());

// ---------------------------------------------------------------------------
// AI Search prompt management (Growth + Authority tiers)
// ---------------------------------------------------------------------------

// AI prompt cap is 5 PER ENGINE (Brandon 2026-08-21 — supersedes the
// 2026-06-17 "5 TOTAL" rule): SE Ranking counts prompt × engine slots, so
// Growth = 5 × 2 engines (Google AI Overviews + AI Mode) = 10 slots and
// Authority = the same 5 × 4 engines (+ ChatGPT + Gemini) = 20 slots.
// Perplexity is consulting-only. Limits, the per-tier engine lists (derived
// from lib/seoOnboarding.js TIER_CONFIG.ai_engines, so they cannot drift) and
// the add decision live in lib/aiPromptPolicy.js; the Portal's SeoAIPrompts
// page renders the same per-engine counters.

// GET /arion/seo/ai-prompts?siteId=...
// Returns prompts grouped by enabled LLM engine, plus tier metadata.
// `cap` is the prompt cap PER ENGINE; `total_prompts` sums every engine.
router.get('/seo/ai-prompts', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.query;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    const tier = String(site?.seo_addon_tier || '').toLowerCase();
    const cap = AI_PROMPT_TIER_LIMITS[tier] || 0;
    const allowedEngines = AI_PROMPT_ENGINES_BY_TIER[tier] || [];

    if (!site?.se_ranking_project_id) {
      return res.json({ data: [], engines: [], brand: null, project_id: null, tier, cap, cap_scope: 'per_engine', allowed_engines: allowedEngines, total_prompts: 0 });
    }

    const { getAIBrand, listAIEngines, getAllAIPrompts } = await import('../lib/seranking.js');
    const [brand, engines, byEngine] = await Promise.all([
      getAIBrand(site.se_ranking_project_id, tenantId),
      listAIEngines(site.se_ranking_project_id, tenantId),
      getAllAIPrompts(site.se_ranking_project_id, tenantId),
    ]);

    const totalPrompts = byEngine.reduce((acc, e) => acc + (Array.isArray(e.prompts) ? e.prompts.length : 0), 0);

    res.json({
      data: byEngine,             // [{ llm_id, engine_base_name, prompts:[...] }, ...]
      engines,                    // raw LLM engine list as SE Ranking returned
      brand: brand?.brand || brand || null,
      project_id: site.se_ranking_project_id,
      tier,
      cap,
      cap_scope: 'per_engine',
      allowed_engines: allowedEngines,
      total_prompts: totalPrompts,
    });
  } catch (err) {
    console.error('[arion/seo/ai-prompts GET]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// POST /arion/seo/ai-prompts/setup
// Body: { siteId, brand? }
// One-shot: sets brand from supplied or site name, enables every AI engine
// allowed by the tier. Idempotent — skips engines already enabled.
router.post('/seo/ai-prompts/setup', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId, brand: brandOverride } = req.body || {};
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site?.se_ranking_project_id) return res.status(400).json({ error: { code: 'NO_PROJECT', message: 'The old rank tracker is not set up for this website.', status: 400 } });
    const tier = String(site.seo_addon_tier || '').toLowerCase();
    const allowedEngines = AI_PROMPT_ENGINES_BY_TIER[tier] || [];
    if (allowedEngines.length === 0) {
      return res.status(403).json({ error: { code: 'TIER_NOT_AVAILABLE', message: `AI Search is available at Growth (Google AI Overviews + AI Mode) and Authority (+ ChatGPT + Gemini). Current tier: ${tier || 'none'}.`, status: 403 } });
    }

    const { setAIBrand, listAIEngines, enableAIEngine } = await import('../lib/seranking.js');
    const brand = brandOverride || site.business_name || site.domain || 'Brand';
    const brandResult = await setAIBrand(site.se_ranking_project_id, brand, tenantId);
    const existing = await listAIEngines(site.se_ranking_project_id, tenantId);
    const existingBaseNames = new Set(existing.map((e) => e.base_name));

    const enabled = [];
    const skipped = [];
    for (const engineKey of allowedEngines) {
      const baseName = AIRT_ENGINE_BASE_NAMES[engineKey];
      if (!baseName) continue;
      if (existingBaseNames.has(baseName)) {
        skipped.push(baseName);
        continue;
      }
      const result = await enableAIEngine(site.se_ranking_project_id, { baseName, countryCode: 'us', langCode: 'en' }, tenantId);
      if (result?.llm_id || result?.id) {
        enabled.push({ base_name: baseName, llm_id: result.llm_id || result.id });
      }
    }

    res.json({ brand, brand_set: !!brandResult, enabled, skipped, tier, cap: AI_PROMPT_TIER_LIMITS[tier] || 0, cap_scope: 'per_engine' });
  } catch (err) {
    console.error('[arion/seo/ai-prompts/setup]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ---------------------------------------------------------------------------
// Phase 3.5 — SE Ranking expanded routes
// ---------------------------------------------------------------------------

// Engine-metadata cache keyed by projectId. Lives in process memory — SE Ranking
// engine ids don't churn mid-session, so a 6h TTL is plenty.
const ENGINE_META_CACHE = new Map();
const ENGINE_META_TTL_MS = 6 * 60 * 60 * 1000;

// Global catalog cache — /system/search-engines returns 4,000+ entries, rarely
// changes. Fetch once per hour per process.
let SYSTEM_ENGINE_CATALOG = null;
let SYSTEM_ENGINE_CATALOG_TS = 0;
const SYSTEM_ENGINE_CATALOG_TTL_MS = 60 * 60 * 1000;

async function getSystemEngineCatalog() {
  if (SYSTEM_ENGINE_CATALOG && Date.now() - SYSTEM_ENGINE_CATALOG_TS < SYSTEM_ENGINE_CATALOG_TTL_MS) {
    return SYSTEM_ENGINE_CATALOG;
  }
  const r = await seRankingRaw('GET', '/system/search-engines');
  const catalog = {};
  if (r.ok && Array.isArray(r.data)) {
    for (const e of r.data) catalog[String(e.id)] = e; // { id, name, region_id, type }
  }
  SYSTEM_ENGINE_CATALOG = catalog;
  SYSTEM_ENGINE_CATALOG_TS = Date.now();
  return catalog;
}

async function loadEngineMetaForProject(projectId, site_engine_ids) {
  const cached = ENGINE_META_CACHE.get(String(projectId));
  if (cached && Date.now() - cached.ts < ENGINE_META_TTL_MS) return cached.map;

  // Real metadata via two SE Ranking endpoints:
  //   /sites/{projectId}/search-engines  → per-project engines with
  //       { site_engine_id, search_engine_id, region_name, lang_code }
  //   /system/search-engines             → global catalog with
  //       { id, name, region_id, type }  where type ∈ google, google_mobile, bing, ...
  // Join produces proper labels like "Google USA · Des Moines, Iowa · EN".
  const [projectEnginesRaw, catalog] = await Promise.all([
    seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/search-engines`),
    getSystemEngineCatalog(),
  ]);

  const projectEngines = projectEnginesRaw.ok && Array.isArray(projectEnginesRaw.data)
    ? projectEnginesRaw.data
    : [];

  const map = {};
  for (const pe of projectEngines) {
    const siteEngineId = String(pe.site_engine_id);
    const catEntry = catalog[String(pe.search_engine_id)] || null;
    const catName = catEntry?.name || null;        // e.g. "Google USA", "Google Mobile USA", "Bing USA (English)"
    const catType = catEntry?.type || null;        // e.g. "google", "google_mobile", "bing", "chatgpt"
    const region = pe.region_name || null;          // e.g. "Des Moines, Iowa, United States"
    const lang = pe.lang_code ? pe.lang_code.toUpperCase() : null;

    // Infer brand + device from catalog `type`. Covers standard engines AND
    // AI engines (chatgpt, gemini, ai_overview, ai_mode, perplexity) without
    // special-casing — the type field is the source of truth.
    const isAi = ['chatgpt', 'gemini', 'perplexity', 'ai_overview', 'ai_mode', 'aiMode', 'aimode', 'claude'].includes(catType);
    const isMobile = catType && catType.includes('mobile');
    const brand = catType === 'google' || catType === 'google_mobile' ? 'Google'
               : catType === 'bing' || catType === 'bing_mobile' ? 'Bing'
               : isAi ? (catName || catType)
               : (catName || catType || `Engine ${siteEngineId}`);

    // Short label for hero cards: "Google Desktop", "Google Mobile", "Bing",
    // "ChatGPT", "Gemini", etc.
    const shortLabel = brand === 'Google' ? `Google ${isMobile ? 'Mobile' : 'Desktop'}`
                     : brand === 'Bing' ? 'Bing'
                     : brand;

    // Long label for tooltips / detail views: brand + region + lang
    const parts = [catName || brand];
    if (region) parts.push(region);
    if (lang) parts.push(lang);
    const longLabel = parts.filter(Boolean).join(' · ');

    map[siteEngineId] = {
      id: siteEngineId,
      name: brand,
      catalogName: catName,
      type: catType,
      device: isMobile ? 'mobile' : (isAi ? 'ai' : 'desktop'),
      region,
      lang,
      isAi,
      label: shortLabel,
      longLabel,
      canonical: false,  // real data from SE Ranking, not a guess
    };
  }

  // Fallback for any engine id in site_engine_ids but missing from
  // /sites/{id}/search-engines response (shouldn't happen but guard anyway).
  for (const id of (site_engine_ids || []).map(String)) {
    if (!map[id]) map[id] = { id, name: null, label: `Engine ${id}`, longLabel: `Engine ${id}`, canonical: true };
  }

  ENGINE_META_CACHE.set(String(projectId), { ts: Date.now(), map });
  return map;
}

// --- GET /arion/seo/rankings?siteId=&range=30d&provider=all|google|bing&device=all|desktop|mobile ---
// Normalized keyword ranking list with REAL keyword names (joins
// /positions with /keywords so blank name fields don't come through).
router.get('/seo/rankings', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const rangeCode = (req.query.range || '30d').toString().toLowerCase();
  const providerFilter = (req.query.provider || 'all').toString().toLowerCase();
  const deviceFilter = (req.query.device || 'all').toString().toLowerCase();
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.se_ranking_project_id) {
      return res.json({ connected: false, keywords: [], projectId: null });
    }

    const projectId = site.se_ranking_project_id;
    const range = resolveRange(rangeCode);

    // Fetch both current-period and prior-period positions so we can compute
    // period-over-period stat deltas without a second deploy cycle.
    const [curRaw, priorRaw] = await Promise.all([
      seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/positions?date_from=${range.current.start}&date_to=${range.current.end}&with_landing_pages=1`),
      seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/positions?date_from=${range.prior.start}&date_to=${range.prior.end}&with_landing_pages=1`),
    ]);
    const curBlocks = Array.isArray(curRaw.data) ? curRaw.data : [];
    const priorBlocks = Array.isArray(priorRaw.data) ? priorRaw.data : [];

    const upstreamError = !curRaw.ok
      ? { positions: `HTTP ${curRaw.status}: ${curRaw.errorText || 'unknown'}`, keyConfigured: curRaw.keyConfigured }
      : null;

    // Load engine metadata (cached per-project). Without this, engines fall
    // back to "Engine {id}" labels but the data model still works.
    const engineIds = Array.from(new Set(curBlocks.map((b) => String(b.site_engine_id))));
    const engineMetaById = await loadEngineMetaForProject(projectId, engineIds).catch(() => ({}));

    // Build engine-id filter from provider/device query params + metadata map.
    const engineFilter = new Set();
    for (const id of engineIds) {
      const meta = engineMetaById[id];
      const matchesProvider = providerFilter === 'all'
        || (meta?.name && meta.name.toLowerCase().includes(providerFilter));
      const matchesDevice = deviceFilter === 'all'
        || (meta?.device && meta.device.toLowerCase() === deviceFilter);
      if (matchesProvider && matchesDevice) engineFilter.add(id);
    }
    // Safety: if engineFilter is empty (metadata not yet resolved), fall back to all.
    const effectiveFilter = engineFilter.size ? engineFilter : null;

    const keywords = parsePositions(curBlocks, {
      rangeStart: range.current.start,
      rangeEnd: range.current.end,
      engineFilter: effectiveFilter,
      engineMetaById,
    }).sort((a, b) => (a.currentPosition ?? 9999) - (b.currentPosition ?? 9999));

    const priorKeywords = parsePositions(priorBlocks, {
      rangeStart: range.prior.start,
      rangeEnd: range.prior.end,
      engineFilter: effectiveFilter,
      engineMetaById,
    });

    const stats = computeAggregateStats(keywords);
    const priorStats = computeAggregateStats(priorKeywords);

    const delta = (cur, prev) => (cur == null || prev == null ? null : Math.round((cur - prev) * 10) / 10);

    // Daily distribution series for the Rankings-page "Distribution of top
    // positions" chart. Respects the engine filter so the chart shows only
    // the selected engine's trend when user toggles.
    const filteredCurBlocks = effectiveFilter
      ? curBlocks.filter((b) => effectiveFilter.has(String(b.site_engine_id)))
      : curBlocks;
    const distributionSeries = buildDistributionSeries(filteredCurBlocks, range.current.start, range.current.end);

    res.json({
      connected: true,
      projectId,
      range: { code: rangeCode, label: range.label, current: range.current, prior: range.prior, days: range.days },
      filters: { provider: providerFilter, device: deviceFilter },
      engines: {
        metadata: Object.values(engineMetaById),
        availableIds: engineIds,
        filteredIds: Array.from(effectiveFilter || engineIds),
      },
      stats: {
        current: stats,
        prior: priorStats,
        delta: {
          avgPosition: delta(stats.avgPosition, priorStats.avgPosition),
          visibilityScore: delta(stats.visibilityScore, priorStats.visibilityScore),
          top10Count: delta(stats.top10Count, priorStats.top10Count),
          trafficForecast: delta(stats.trafficForecast, priorStats.trafficForecast),
          totalKeywords: delta(stats.totalKeywords, priorStats.totalKeywords),
          rankingKeywords: delta(stats.rankingKeywords, priorStats.rankingKeywords),
        },
      },
      keywords,
      distributionSeries,
      upstreamError,
    });
  } catch (err) {
    console.error('[arion/seo/rankings]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/seo/overview?siteId=&range=30d ---
// Expansive SEO overview: rolls up rankings + distribution + movers +
// period-over-period deltas + per-engine bucket counts for the hero cards.
// Phase 3.5 landing endpoint.
router.get('/seo/overview', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const rangeCode = (req.query.range || '30d').toString().toLowerCase();
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.se_ranking_project_id) {
      return res.json({ connected: false, projectId: null });
    }

    const projectId = site.se_ranking_project_id;
    const range = resolveRange(rangeCode);

    const [curRaw, priorRaw] = await Promise.all([
      seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/positions?date_from=${range.current.start}&date_to=${range.current.end}&with_landing_pages=1`),
      seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/positions?date_from=${range.prior.start}&date_to=${range.prior.end}&with_landing_pages=1`),
    ]);
    const curBlocks = Array.isArray(curRaw.data) ? curRaw.data : [];
    const priorBlocks = Array.isArray(priorRaw.data) ? priorRaw.data : [];

    const engineIds = Array.from(new Set(curBlocks.map((b) => String(b.site_engine_id))));
    const engineMetaById = await loadEngineMetaForProject(projectId, engineIds).catch(() => ({}));

    const curKeywords = parsePositions(curBlocks, { rangeStart: range.current.start, rangeEnd: range.current.end, engineMetaById });
    const priorKeywords = parsePositions(priorBlocks, { rangeStart: range.prior.start, rangeEnd: range.prior.end, engineMetaById });
    const stats = computeAggregateStats(curKeywords);
    const priorStats = computeAggregateStats(priorKeywords);

    // Per-engine hero cards — one card per site_engine_id so the UI can show
    // "Google Desktop" / "Google Mobile" / "Bing" as SEPARATE cards (not
    // grouped under a single "Google" brand card). AI engines are separated
    // from standard engines via the meta.isAi flag.
    const computeEngineStats = (engineId) => {
      const filter = new Set([engineId]);
      const kw = parsePositions(curBlocks, { rangeStart: range.current.start, rangeEnd: range.current.end, engineFilter: filter, engineMetaById });
      const prior = parsePositions(priorBlocks, { rangeStart: range.prior.start, rangeEnd: range.prior.end, engineFilter: filter, engineMetaById });
      const cur = computeAggregateStats(kw);
      const pri = computeAggregateStats(prior);
      return {
        current: cur,
        prior: pri,
        avgPositionDelta: cur.avgPosition != null && pri.avgPosition != null ? Math.round((pri.avgPosition - cur.avgPosition) * 10) / 10 : null,
        visibilityDelta: cur.visibilityScore - pri.visibilityScore,
        top10Delta: cur.top10Count - pri.top10Count,
      };
    };

    const standardCards = [];
    const aiCards = [];
    for (const engineId of engineIds) {
      const meta = engineMetaById[engineId];
      const card = {
        engineId,
        name: meta?.name || `Engine ${engineId}`,
        label: meta?.label || `Engine ${engineId}`,
        longLabel: meta?.longLabel || meta?.label || `Engine ${engineId}`,
        type: meta?.type || null,
        device: meta?.device || null,
        region: meta?.region || null,
        lang: meta?.lang || null,
        ...computeEngineStats(engineId),
      };
      // An SE Ranking engine flagged AI is not a card here: the AI cards are ours (below).
      if (!meta?.isAi) standardCards.push(card);
    }

    // AI engine cards come from OUR tables (arion.seo_prompt / seo_ai_answer,
    // migration 079), one card per engine of ours (Google AI Overviews, Google
    // AI Mode, ChatGPT, Gemini, Claude), with the rung each needs. A card with
    // no checked answers says so (checked: false) instead of the old permanent
    // "stats coming soon" placeholder (scope section 6, item 6). SE Ranking's
    // AI tracker is not read here; its own page keeps it for the side by side.
    let aiCardsError = null;
    try {
      const { readAiEngineCards } = await import('../lib/seoOwn/aiEngineCards.js');
      aiCards.push(...await readAiEngineCards(pool, { siteId, rung: site.seo_addon_tier || null, range }));
    } catch (e) {
      console.warn('[arion/seo/overview] AI engine cards (our tables) failed:', e.message);
      aiCardsError = 'The AI search numbers could not be read just now. Reload the page to try again.';
    }

    // Keyword movers (jumped / dropped) — using position change > 0 means
    // improved (lower number).
    const sortedByChange = [...curKeywords].sort((a, b) => Number(b.positionChange || 0) - Number(a.positionChange || 0));
    const topJumped = sortedByChange.slice(0, 10).filter((k) => k.positionChange > 0).map(toMoverRow);
    const topDropped = [...sortedByChange].reverse().slice(0, 10).filter((k) => k.positionChange < 0).map(toMoverRow);

    // Daily distribution series for the stacked-area chart on the Overview.
    const distributionSeries = buildDistributionSeries(curBlocks, range.current.start, range.current.end);

    // Cross-section widgets: audit score, recent backlinks (Data API placeholder)
    // Audit score just surfaces what's stored on site row (we don't re-call
    // SE Ranking audit here to keep latency low). Audit page does the full pull.
    res.json({
      connected: true,
      projectId,
      range: { code: rangeCode, label: range.label, current: range.current, prior: range.prior, days: range.days },
      engines: { metadata: Object.values(engineMetaById), availableIds: engineIds },
      heroCards: {
        // Legacy brand-grouped array kept for any callers still using it.
        providers: standardCards,
        // New per-engine arrays — UI should prefer these.
        standard: standardCards,
        ai: aiCards,
        aiError: aiCardsError,
      },
      stats: {
        current: stats,
        prior: priorStats,
        delta: {
          avgPosition: stats.avgPosition != null && priorStats.avgPosition != null ? Math.round((priorStats.avgPosition - stats.avgPosition) * 10) / 10 : null,
          visibilityScore: Math.round((stats.visibilityScore - priorStats.visibilityScore) * 10) / 10,
          top10Count: stats.top10Count - priorStats.top10Count,
          trafficForecast: stats.trafficForecast - priorStats.trafficForecast,
          totalKeywords: stats.totalKeywords - priorStats.totalKeywords,
          rankingKeywords: stats.rankingKeywords - priorStats.rankingKeywords,
        },
      },
      movers: { jumped: topJumped, dropped: topDropped, unchanged: stats.movers.unchanged },
      distributionSeries,
    });
  } catch (err) {
    console.error('[arion/seo/overview]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// toMoverRow and buildDistributionSeries: lib/seoOwn/rankShape.js (shared with routes/arion/seoRank.js).

// --- GET /arion/seo/keyword/:keywordId?siteId=&range=90d ---
// Returns the full per-engine time series + metadata for a single keyword,
// used by the Keyword Rankings detail modal.
router.get('/seo/keyword/:keywordId', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const keywordId = String(req.params.keywordId || '');
  const rangeCode = (req.query.range || '90d').toString().toLowerCase();
  if (!siteId || !keywordId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId and keywordId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.se_ranking_project_id) return res.json({ connected: false });

    const projectId = site.se_ranking_project_id;
    const range = resolveRange(rangeCode);
    const posRaw = await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/positions?date_from=${range.current.start}&date_to=${range.current.end}&with_landing_pages=1`);
    const blocks = Array.isArray(posRaw.data) ? posRaw.data : [];
    const engineIds = Array.from(new Set(blocks.map((b) => String(b.site_engine_id))));
    const engineMetaById = await loadEngineMetaForProject(projectId, engineIds).catch(() => ({}));

    const parsed = parsePositions(blocks, {
      rangeStart: range.current.start,
      rangeEnd: range.current.end,
      engineMetaById,
    });
    const record = parsed.find((k) => String(k.keywordId) === keywordId);
    if (!record) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Keyword not in project', status: 404 } });

    res.json({
      connected: true,
      projectId,
      range: { code: rangeCode, label: range.label, current: range.current, days: range.days },
      keyword: record,
    });
  } catch (err) {
    console.error('[arion/seo/keyword]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/seo/audit?siteId=&source=se_ranking ---
// SE Ranking's audit, reached for the side by side month through
// routes/arion/seoAudit.js (GET /seo/audit answers from OUR crawl unless
// ?source=se_ranking). A read never starts an audit: starting one is a paid SE
// Ranking call, and opening SEO > Overview used to start one whenever none was
// on file (scope section 6, item 11). SE Ranking's own schedule keeps running.
// Returns one of:
//   { status: 'none', message } — no audit on file (nothing is started)
//   { status: 'running', message } — audit in progress, retry in ~60s
//   { status: 'complete', healthScore, pagesCrawled, issues: {...}, issuesByCategory: [...] }
router.get('/seo/audit', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.se_ranking_project_id) {
      return res.json({ connected: false, status: 'not_connected' });
    }

    const projectId = site.se_ranking_project_id;
    let auditId = site.se_ranking_audit_id || null;

    // Always fetch project detail so we can pick up SE Ranking's own .audit_id
    // if one exists there but isn't mirrored on our site row yet.
    const projectDetailRaw = await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}`);
    if (projectDetailRaw.ok && projectDetailRaw.data) {
      const detailAuditId = projectDetailRaw.data.audit_id || projectDetailRaw.data.site_audit_id || null;
      if (detailAuditId && String(detailAuditId) !== String(auditId)) {
        auditId = String(detailAuditId);
        try {
          await pool.request()
            .input('tenantId', sql.UniqueIdentifier, tenantId)
            .input('siteId', sql.UniqueIdentifier, siteId)
            .input('auditId', sql.NVarChar(50), auditId)
            .query('UPDATE arion.site SET se_ranking_audit_id = @auditId, updated_at = SYSDATETIMEOFFSET() WHERE tenant_id = @tenantId AND site_id = @siteId');
        } catch (e) { console.warn('[arion/seo/audit] could not persist audit id:', e.message); }
      }
    }

    let audit = null;
    let auditRaw = null;

    // Confirmed via diagnostic 2026-04-18: the real path is /audit/{projectId}
    // (NOT /site-audit/audits/{auditId}). Audit is keyed by project, not a
    // separate audit id. Response shape:
    //   { total_pages, total_warnings, total_errors, total_passed,
    //     status: "finished"|..., start_time, audit_time }
    auditRaw = await seRankingRaw('GET', `/audit/${encodeURIComponent(projectId)}`);
    if (auditRaw.ok) audit = auditRaw.data;

    // Fetch /audit/list in parallel so we can extract the REAL SE Ranking
    // health score (stats.score) — the /audit/{id} overview above does NOT
    // include the score field. List response includes stats.score + prev_stats
    // for built-in period-over-period deltas. Confirmed working 2026-04-20.
    const auditListRaw = await seRankingRaw('GET', '/audit/list').catch(() => null);
    let listItem = null;
    if (auditListRaw?.ok && Array.isArray(auditListRaw.data?.items)) {
      listItem = auditListRaw.data.items.find((it) => String(it.id) === String(auditId))
        || auditListRaw.data.items.find((it) => String(it.site_id) === String(projectId));
    }

    // No audit on file (or the stored id is not valid any more): say so and
    // offer the start button. Nothing is started from a read.
    if (!audit) {
      return res.json({
        connected: true,
        status: 'none',
        auditId,
        message: 'No site audit is on file for this website yet.',
        upstreamError: (projectDetailRaw.ok && (!auditRaw || auditRaw.ok || auditRaw.status === 404)) ? undefined : {
          projectDetail: projectDetailRaw.ok ? null : `HTTP ${projectDetailRaw.status}: ${projectDetailRaw.errorText || 'unknown'}`,
          auditFetch: auditRaw && !auditRaw.ok ? `HTTP ${auditRaw.status}: ${auditRaw.errorText || 'unknown'}` : null,
          keyConfigured: projectDetailRaw.keyConfigured,
        },
      });
    }

    // Audit may still be running per SE Ranking's state machine.
    if (audit.status && String(audit.status).toLowerCase() !== 'finished' && String(audit.status).toLowerCase() !== 'complete' && String(audit.status).toLowerCase() !== 'done') {
      return res.json({
        connected: true,
        status: 'running',
        projectId,
        message: 'Audit in progress — check back in 60 seconds',
      });
    }

    const errors = Number(audit.total_errors ?? 0);
    const warnings = Number(audit.total_warnings ?? 0);
    const notices = Number(audit.total_notices ?? 0);
    const passed = Number(audit.total_passed ?? 0);
    const pagesCrawled = Number(audit.total_pages ?? 0);
    const issues = { errors, warnings, notices, passed, total: errors + warnings + notices };

    // Health score — prefer the real score from /audit/list. Fall back to our
    // severity-weighted approximation only if the list call failed.
    let healthScore = null;
    let healthScoreSource = null;
    let prevStats = null;

    if (listItem?.stats && typeof listItem.stats.score === 'number') {
      healthScore = Math.round(listItem.stats.score);
      healthScoreSource = 'se_ranking_official';
      prevStats = listItem.prev_stats ?? null;
    } else {
      // Fallback: severity-weighted approximation
      const totalChecks = errors + warnings + notices + passed;
      if (totalChecks > 0) {
        const weightedDeduction = (errors * 10 + warnings * 2 + notices * 0.5);
        const maxDeduction = totalChecks * 10;
        healthScore = Math.max(0, Math.min(100, Math.round((1 - weightedDeduction / maxDeduction) * 100)));
      } else {
        healthScore = 0;
      }
      healthScoreSource = 'ia_weighted_fallback';
    }

    // Page health ratio — approximation from error+warning count, refined
    // below with real per-page data from /audit/{id}/pages when that fetch
    // succeeds. Uses `let` so the detail-fetch block can override.
    let pagesWithIssues = Math.min(pagesCrawled, errors + warnings);
    let pagesHealthy = Math.max(0, pagesCrawled - pagesWithIssues);

    // Delta values from prev_stats (populated by SE Ranking after 2+ audits)
    const deltas = prevStats ? {
      healthScore: (listItem.stats?.score ?? 0) - (prevStats.score ?? 0),
      errors: (listItem.stats?.errors ?? 0) - (prevStats.errors ?? 0),
      warnings: (listItem.stats?.warnings ?? 0) - (prevStats.warnings ?? 0),
      notices: (listItem.stats?.notices ?? 0) - (prevStats.notices ?? 0),
      crawled: (listItem.stats?.crawled ?? 0) - (prevStats.crawled ?? 0),
    } : null;

    // Historical snapshots — call /audit/{id}/history for comparison dates.
    // Tier-gated by the caller (UI decides which dates to show based on tier).
    // We fetch up to 4 snapshots (current / 7d / 30d / 90d ago) and let the
    // UI hide the ones outside the user's tier.
    const today = new Date();
    const dates = [
      { key: 'current', date: today.toISOString().split('T')[0] },
      { key: 'weekly',  date: new Date(today.getTime() - 7  * 86400000).toISOString().split('T')[0] },
      { key: 'monthly', date: new Date(today.getTime() - 30 * 86400000).toISOString().split('T')[0] },
      { key: 'quarterly', date: new Date(today.getTime() - 90 * 86400000).toISOString().split('T')[0] },
    ];
    const historySnapshots = {};
    const histId = auditId || projectId;
    if (histId) {
      await Promise.all(dates.map(async ({ key, date }) => {
        try {
          const histRaw = await seRankingRaw('GET', `/audit/${encodeURIComponent(histId)}/history?date=${date}`);
          if (histRaw.ok && histRaw.data && !Array.isArray(histRaw.data)) {
            const d = histRaw.data;
            historySnapshots[key] = {
              date,
              auditTime: d.audit_time || null,
              pagesCrawled: d.total_pages ?? null,
              errors: d.total_errors ?? null,
              warnings: d.total_warnings ?? null,
              notices: d.total_notices ?? null,
              passed: d.total_passed ?? null,
              // pages_data has per-issue counts we'll expose later
              issueCounts: d.pages_data ?? null,
            };
          }
        } catch (e) {
          // Missing snapshots are OK — UI handles null gracefully
        }
      }));
    }

    // Top issues — fetch and surface the top 5 by count. Best-effort:
    // /audit/{id}/issues may time out on large projects, so fail soft.
    let topIssues = [];
    const issuesId = auditId || projectId;
    if (issuesId) {
      try {
        const issuesRaw = await Promise.race([
          seRankingRaw('GET', `/audit/${encodeURIComponent(issuesId)}/issues`),
          new Promise((resolve) => setTimeout(() => resolve({ ok: false, timedOut: true }), 8000)),
        ]);
        if (issuesRaw.ok && Array.isArray(issuesRaw.data?.items)) {
          topIssues = issuesRaw.data.items
            .filter((i) => Number(i.count) > 0)
            .sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0))
            .slice(0, 5)
            .map((i) => ({
              name: i.title || i.name || i.slug || 'Issue',
              severity: (i.severity || 'warning').toLowerCase(),
              count: Number(i.count) || 0,
              slug: i.slug || null,
            }));
        }
      } catch (e) { /* non-fatal */ }
    }

    // ── Full report fetch — powers all widget sections (indexability, HTTP
    // status, CWV, domain metrics, use cases, top issues, page distribution).
    // Fetches /audit/{id}/report for section-level data AND /audit/{id}/pages
    // for per-page aggregation. Runs in parallel to keep latency low.
    let indexability = null;
    let httpStatus = null;
    let domain = null;
    let coreWebVitals = null;
    let useCases = null;
    let pageDistribution = null;
    let foundResources = null;
    let foundLinks = null;
    let realTopIssues = topIssues;  // falls back to what we already had
    let allIssues = [];           // full flat issue list for Issue Report tab
    let pagesForDetail = [];      // trimmed pages list for Crawled Pages / Found * tabs

    // Use auditId if present, otherwise fall back to projectId. SE Ranking's
    // v4 /audit endpoints are keyed by the same id that /audit/{id} accepts
    // (the project id), so the fallback is safe when the project hasn't been
    // assigned a separate audit id yet.
    const detailId = auditId || projectId;
    if (detailId) {
      try {
        const [reportRaw, pagesRaw] = await Promise.all([
          seRankingRaw('GET', `/audit/${encodeURIComponent(detailId)}/report`),
          seRankingRaw('GET', `/audit/${encodeURIComponent(detailId)}/pages`),
        ]);
        const report = reportRaw.ok ? reportRaw.data : null;
        const pagesData = pagesRaw.ok ? pagesRaw.data : null;
        const pagesArr = Array.isArray(pagesData?.items) ? pagesData.items : [];

        // ── Build flat issue list from report.sections ───────────────────
        if (report?.sections) {
          for (const sec of report.sections) {
            for (const code of Object.keys(sec.props || {})) {
              const p = sec.props[code];
              if (!p || !p.value || Number(p.value) === 0) continue;
              allIssues.push({
                slug: p.code || code,
                name: p.name || code,
                severity: String(p.status || 'warning').toLowerCase(),
                count: Number(p.value) || 0,
                category: sec.uid,
                categoryName: sec.name,
              });
            }
          }
          allIssues.sort((a, b) => b.count - a.count);
          realTopIssues = allIssues.slice(0, 10);

          // ── Most Popular Use Cases — aggregate common filter targets
          const bySlug = Object.fromEntries(allIssues.map((i) => [i.slug, i.count]));
          useCases = [
            {
              slug: 'uncrawled',
              name: 'Uncrawled pages',
              count: (bySlug.blocked_by_robots || 0) + (bySlug.blocked_by_noindex || 0) + (bySlug.blocked_by_xrobots || 0) + (bySlug.blocked_by_nofollow || 0),
            },
            {
              slug: 'non_indexable',
              name: 'Non-indexable pages',
              count: pagesArr.filter((p) => String(p.indexable) === '0' || Number(p.noindex) === 1).length,
            },
            {
              slug: 'metadata_issues',
              name: 'Pages with metadata issues',
              count: (bySlug.title_missing || 0) + (bySlug.title_duplicate || 0) + (bySlug.title_long || 0) + (bySlug.title_short || 0)
                   + (bySlug.description_missing || 0) + (bySlug.description_duplicate || 0) + (bySlug.description_long || 0) + (bySlug.description_multiple || 0),
            },
            {
              slug: 'problematic_links',
              name: 'Links to problematic pages',
              count: (bySlug.links3xx || 0) + (bySlug.extlinks3xx || 0) + (bySlug.extlinks4xx || 0) + (bySlug.extlinks_timeout || 0),
            },
            {
              slug: 'redirect_chains',
              name: 'Redirect chains and loops',
              count: (bySlug.redirect_chain || 0) + (bySlug.redirect_loop || 0) + (bySlug.canonical_chain || 0),
            },
          ];
        }

        // ── Domain metrics from report.domain_props ─────────────────────
        if (report?.domain_props) {
          const dp = report.domain_props;
          domain = {
            domainName: dp.domain || null,
            domainTrust: Number(dp.dt) || null,
            referringDomains: Number(dp.domains) || null,
            backlinks: Number(dp.backlinks) || null,
            pagesInGoogle: Number(dp.index_google) || null,
            expirationDate: dp.expdate || null,
            lastUpdated: dp.updated || null,
          };
        }

        // ── Core Web Vitals from report.sections.webvitals ──────────────
        const webvitalsSec = report?.sections?.find((s) => s.uid === 'webvitals');
        if (webvitalsSec?.props) {
          const wv = webvitalsSec.props;
          const readValue = (obj) => {
            if (!obj) return null;
            const v = Number(obj.value);
            return Number.isFinite(v) && v > 0 ? v : null;
          };
          coreWebVitals = {
            realWorld: {
              lcp: readValue(wv.chrome_ux_lcp),
              inp: readValue(wv.chrome_ux_inp),
              cls: readValue(wv.chrome_ux_cls),
              fcp: readValue(wv.chrome_ux_fcp),
            },
            lab: {
              lcp: readValue(wv.lighthouse_lcp),
              cls: readValue(wv.lighthouse_cls),
              fcp: readValue(wv.lighthouse_fcp),
              speedIndex: readValue(wv.lighthouse_speed_index),
              tti: readValue(wv.lighthouse_tti),
              tbt: readValue(wv.lighthouse_tbt),
            },
            hasData: readValue(wv.chrome_ux_lcp) != null || readValue(wv.lighthouse_lcp) != null,
          };
        }

        // ── HTTP Status Codes from /pages aggregation ───────────────────
        if (pagesArr.length > 0) {
          const statusBuckets = { '1xx': 0, '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
          for (const pg of pagesArr) {
            const sc = Number(pg.status) || 0;
            if (sc >= 100 && sc < 200) statusBuckets['1xx']++;
            else if (sc >= 200 && sc < 300) statusBuckets['2xx']++;
            else if (sc >= 300 && sc < 400) statusBuckets['3xx']++;
            else if (sc >= 400 && sc < 500) statusBuckets['4xx']++;
            else if (sc >= 500 && sc < 600) statusBuckets['5xx']++;
          }
          httpStatus = {
            total: pagesArr.length,
            buckets: statusBuckets,
          };

          // ── Indexability from pages + report ──────────────────────────
          const indexable = pagesArr.filter((p) => String(p.indexable) === '1' && Number(p.noindex) === 0 && Number(p.blocked_robots) === 0).length;
          const nonIndexable = pagesArr.length - indexable;
          const blockedByMeta = pagesArr.filter((p) => Number(p.noindex) === 1).length;
          const blockedByRobots = pagesArr.filter((p) => Number(p.blocked_robots) === 1).length;
          const blockedByXRobots = pagesArr.filter((p) => p.xrobots && String(p.xrobots).includes('noindex')).length;
          const nonCanonical = pagesArr.filter((p) => p.canonical_url && p.canonical_url !== p.url).length;
          const non200 = pagesArr.filter((p) => {
            const s = Number(p.status) || 0;
            return s !== 200;
          }).length;
          indexability = {
            indexable,
            nonIndexable,
            blockedBy: {
              robotsTxt: blockedByRobots,
              metaTag: blockedByMeta,
              xRobots: blockedByXRobots,
              nonCanonical,
              non200Status: non200,
            },
          };

          // ── Page Distribution (depth, response time, redirects) ──────
          const depthBuckets = {};
          const responseBuckets = { '0-0.1s': 0, '0.1-0.5s': 0, '0.5-1s': 0, '1-3s': 0, '3s+': 0 };
          const redirectBuckets = { '0': 0, '1': 0, '2': 0, '3+': 0 };
          for (const pg of pagesArr) {
            const d = Number(pg.depth) || 0;
            depthBuckets[d] = (depthBuckets[d] || 0) + 1;
            const ms = Number(pg.load_ms) || 0;
            if (ms < 100) responseBuckets['0-0.1s']++;
            else if (ms < 500) responseBuckets['0.1-0.5s']++;
            else if (ms < 1000) responseBuckets['0.5-1s']++;
            else if (ms < 3000) responseBuckets['1-3s']++;
            else responseBuckets['3s+']++;
            const rc = Number(pg.redirect_count) || 0;
            if (rc === 0) redirectBuckets['0']++;
            else if (rc === 1) redirectBuckets['1']++;
            else if (rc === 2) redirectBuckets['2']++;
            else redirectBuckets['3+']++;
          }
          pageDistribution = { depth: depthBuckets, responseTime: responseBuckets, redirects: redirectBuckets };

          // ── Found Resources: aggregate img/css/js sizes across pages ─
          const imgCount = pagesArr.reduce((s, p) => s + (Number(p.img) || 0), 0);
          const cssSizeTotal = pagesArr.reduce((s, p) => s + (Number(p.css_size) || 0), 0);
          const jsSizeTotal = pagesArr.reduce((s, p) => s + (Number(p.js_size) || 0), 0);
          foundResources = {
            images: imgCount,
            cssSizeBytes: cssSizeTotal,
            jsSizeBytes: jsSizeTotal,
            total: imgCount, // images is best single-number proxy
          };

          // ── Found Links: internal + external aggregates ──────────────
          const totalLinks = pagesArr.reduce((s, p) => s + (Number(p.total_links) || 0), 0);
          const internalLinks = pagesArr.reduce((s, p) => s + (Number(p.outlinks_internal) || 0), 0);
          const externalLinks = pagesArr.reduce((s, p) => s + (Number(p.outlinks_external) || 0), 0);
          const nofollowLinks = pagesArr.reduce((s, p) => s + (Number(p.inlinks_nofollow) || 0), 0);
          foundLinks = {
            total: totalLinks,
            internal: internalLinks,
            external: externalLinks,
            nofollow: nofollowLinks,
          };

          // Refine page-health ratio using real indexability data
          if (indexability) {
            const pagesWithAnyIssue = pagesArr.filter((p) =>
              Number(p.errors) > 0 || Number(p.warnings) > 0
            ).length;
            // Override the approximation with real per-page data
            pagesWithIssues = pagesWithAnyIssue;
            pagesHealthy = Math.max(0, pagesArr.length - pagesWithAnyIssue);
          }

          // ── Trim page list for modal tabs (Crawled Pages / Found * / Issues)
          // Keep the fields the UI needs, drop heavy ones (content_hash, title text
          // snippets already in `title`, etc). Cap at 500 pages — most projects are
          // under that; larger projects will need pagination in a later pass.
          pagesForDetail = pagesArr.slice(0, 500).map((p) => ({
            id: p.id,
            url: p.url,
            status: Number(p.status) || 0,
            depth: Number(p.depth) || 0,
            loadMs: Number(p.load_ms) || 0,
            size: Number(p.size) || 0,
            title: p.title || null,
            titleLen: Number(p.title_len) || 0,
            description: p.description || null,
            descriptionLen: Number(p.description_len) || 0,
            h1: p.h1 || null,
            wordsCount: Number(p.words_count) || 0,
            indexable: String(p.indexable) === '1',
            noindex: Number(p.noindex) === 1,
            blockedRobots: Number(p.blocked_robots) === 1,
            canonical: p.canonical_url || null,
            // Issue counts per page
            errors: Number(p.errors) || 0,
            warnings: Number(p.warnings) || 0,
            notices: Number(p.notices) || 0,
            // Resource counts
            imgCount: Number(p.img) || 0,
            cssSize: Number(p.css_size) || 0,
            jsSize: Number(p.js_size) || 0,
            imgSize: Number(p.img_size) || 0,
            // Link counts
            totalLinks: Number(p.total_links) || 0,
            outlinksInternal: Number(p.outlinks_internal) || 0,
            outlinksExternal: Number(p.outlinks_external) || 0,
            inlinks: Number(p.inlinks) || 0,
            inlinksFollow: Number(p.inlinks_follow) || 0,
            inlinksNofollow: Number(p.inlinks_nofollow) || 0,
            redirectCount: Number(p.redirect_count) || 0,
            redirectUrl: p.redirect_url || null,
          }));
        }

        // Use report's score_percent if available (matches /audit/list)
        if (report?.score_percent && healthScoreSource !== 'se_ranking_official') {
          healthScore = Number(report.score_percent) || healthScore;
          healthScoreSource = 'se_ranking_report';
        }
      } catch (e) {
        console.warn('[arion/seo/audit] detail fetch failed:', e.message);
      }
    }

    // Top pages by issues — most-actionable pages, weighted by error severity
    const topPagesByIssues = [...pagesForDetail]
      .filter((p) => (p.errors + p.warnings + p.notices) > 0)
      .sort((a, b) => (b.errors * 2 + b.warnings + b.notices * 0.25) - (a.errors * 2 + a.warnings + a.notices * 0.25))
      .slice(0, 10)
      .map((p) => ({ id: p.id, url: p.url, errors: p.errors, warnings: p.warnings, notices: p.notices }));

    // Issue Categories — grouped by section for category-level donut
    const issueCategories = [];
    if (allIssues.length > 0) {
      const byCategory = {};
      for (const iss of allIssues) {
        const key = iss.category || 'other';
        if (!byCategory[key]) byCategory[key] = { uid: key, name: iss.categoryName || 'Other', errorsCount: 0, warningsCount: 0, noticesCount: 0 };
        if (iss.severity === 'error') byCategory[key].errorsCount += iss.count;
        else if (iss.severity === 'warning') byCategory[key].warningsCount += iss.count;
        else if (iss.severity === 'notice') byCategory[key].noticesCount += iss.count;
      }
      issueCategories.push(...Object.values(byCategory).sort((a, b) =>
        (b.errorsCount * 2 + b.warningsCount + b.noticesCount * 0.25) -
        (a.errorsCount * 2 + a.warningsCount + a.noticesCount * 0.25)
      ));
    }

    res.json({
      connected: true,
      status: 'complete',
      projectId,
      auditId: auditId || null,
      healthScore,
      healthScoreSource,
      pagesCrawled,
      pagesWithIssues,
      pagesHealthy,
      lastAuditDate: audit.audit_time || audit.start_time || null,
      nextScheduledDate: null,
      issues,
      deltas,
      history: historySnapshots,
      topIssues: realTopIssues,
      allIssues,
      pages: pagesForDetail,
      topPagesByIssues,
      issueCategories,
      indexability,
      httpStatus,
      domain,
      coreWebVitals,
      useCases,
      pageDistribution,
      foundResources,
      foundLinks,
    });
  } catch (err) {
    console.error('[arion/seo/audit]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/seo/audit/page?siteId=&pageId= ---
// Returns FULL per-page audit detail from SE Ranking's
// /audit/{detailId}/page/{pageId} endpoint. Every field is passthrough so the
// UI can surface whatever SE Ranking exposes without backend churn per field.
router.get('/seo/audit/page', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const pageId = String(req.query.pageId || '');
  if (!siteId || !pageId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId and pageId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.se_ranking_project_id) return res.json({ connected: false, status: 'not_connected' });

    const projectId = site.se_ranking_project_id;
    const detailId = site.se_ranking_audit_id || projectId;

    // Fetch page + optional issues list in parallel
    const [pageRaw, issuesRaw] = await Promise.all([
      seRankingRaw('GET', `/audit/${encodeURIComponent(detailId)}/page/${encodeURIComponent(pageId)}`).catch((e) => ({ ok: false, errorText: e.message })),
      seRankingRaw('GET', `/audit/${encodeURIComponent(detailId)}/page/${encodeURIComponent(pageId)}/issues`).catch(() => ({ ok: false })),
    ]);

    const errors = [];
    let page = null;
    if (pageRaw.ok && pageRaw.data) {
      page = pageRaw.data;
    } else {
      errors.push(`page fetch failed: HTTP ${pageRaw.status || 'n/a'} ${pageRaw.errorText || ''}`);
    }

    // Build issues array — from dedicated endpoint if available, else from page_issues on the page object
    let issues = [];
    if (issuesRaw.ok && Array.isArray(issuesRaw.data?.items)) {
      issues = issuesRaw.data.items.map((i) => ({
        slug: i.slug || i.code || null,
        name: i.title || i.name || i.slug || 'Issue',
        severity: String(i.severity || 'warning').toLowerCase(),
        count: Number(i.count) || 1,
        description: i.description || null,
      }));
    } else if (page?.page_issues && typeof page.page_issues === 'object') {
      for (const [slug, val] of Object.entries(page.page_issues)) {
        const v = val && typeof val === 'object' ? val : { value: val };
        issues.push({
          slug,
          name: v.name || slug,
          severity: String(v.status || v.severity || 'warning').toLowerCase(),
          count: Number(v.value ?? v.count ?? 1) || 1,
          description: v.description || null,
        });
      }
    }

    if (!page) {
      return res.json({ connected: true, status: 'unavailable', page: null, issues: [], errors });
    }

    res.json({
      connected: true,
      status: 'complete',
      projectId,
      auditId: site.se_ranking_audit_id || null,
      pageId,
      page,   // full passthrough — UI reads any field
      issues,
      errors: errors.length ? errors : undefined,
    });
  } catch (err) {
    console.error('[arion/seo/audit/page]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/seo/market-monitor?siteId=&windowDays=30 ---
// Reads Market Monitor data captured by the arion-func timer jobs:
//   - Moves:        diffs arion.se_ranking_position_history across the window
//   - Backlinks:    newest rows from arion.se_ranking_backlink_snapshot
//   - PageChanges:  newest rows from arion.site_page_change
//   - JobStatus:    last run per job from arion.market_monitor_job_log
//
// All four sub-feeds are returned in a single response so the UI only makes
// one request. Empty arrays + jobStatus tells the UI to show "awaiting first
// run" instead of an error.
// Also /seo/links-watch: Links & Mentions' Links tab (Brandon, 22 Oct 2026: the
// backlinks open on Growth). The same answer with only the backlink half: the
// competitor moves and page changes stay Market Monitor's (Authority), and the
// path is gated on arion_seo_links_mentions (middleware/requireSeoAddon.js).
router.get(['/seo/market-monitor', '/seo/links-watch'], async (req, res) => {
  const linksOnly = req.path === '/seo/links-watch';
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const windowDays = Math.max(1, Math.min(180, Number(req.query.windowDays || 30)));
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });

  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const tier = (site.seo_addon_tier || '').toLowerCase();
    // The rung Market Monitor needs is the catalog's (arion_seo_market_monitor
    // addon_min_tier), decided by middleware/requireSeoAddon.js.
    if (req.seoFeature?.met !== true) {
      return res.json({
        connected: true,
        authorityGated: true,
        tier,
        message: `${linksOnly ? 'Links' : 'Market Monitor'} needs ${req.seoFeature?.needs || 'a higher SEO add-on'}.`,
        moves: [], backlinks: { new: [], lost: [], totals: { active: 0, newThisPeriod: 0, lostThisPeriod: 0 } },
        pageChanges: [],
        jobStatus: { moves: null, backlinks: null, page_changes: null },
      });
    }

    // ── 1. Moves: largest position deltas over the window for tracked competitors.
    // Earliest vs latest reading per keyword x competitor x engine, from OUR
    // readings (arion.seo_position) when the site has competitor readings
    // there, else from the old history table (lib/seoOwn/rankRead.js).
    const movesRead = linksOnly ? { moves: [], source: null } : await readCompetitorMoves(pool, { tenantId, siteId, windowDays });
    const moves = movesRead.moves;

    // ── 2. Backlinks: new + lost within window, plus totals. From OUR link
    // checks of the site's own domain (lib/seoLinks/read.js: the data feed's
    // when it has checked the site, else Bing's) when there are any; else from
    // the earlier tracker's table while both run side by side.
    let ourWatch = null;
    try {
      const { readBacklinkWatch } = await import('../lib/seoLinks/read.js');
      ourWatch = await readBacklinkWatch(pool, { site, windowDays });
    } catch (e) {
      console.warn('[arion/seo/market-monitor] our link checks could not be read:', e.message);
    }
    const newBacklinks = [];
    const lostBacklinks = [];
    const activeDomains = new Set();
    if (!ourWatch) {
      const backlinksRes = await pool.request()
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('windowDays', sql.Int, windowDays)
        .query(`
          SELECT referring_domain, target_url, anchor_text,
                 link_status, first_seen, last_seen, snapshot_date
          FROM arion.se_ranking_backlink_snapshot
          WHERE site_id = @siteId
            AND snapshot_date >= CAST(DATEADD(DAY, -@windowDays, SYSUTCDATETIME()) AS DATE)
          ORDER BY snapshot_date DESC, referring_domain ASC
        `);
      for (const b of backlinksRes.recordset) {
        const row = {
          referringDomain: b.referring_domain,
          targetUrl: b.target_url,
          anchorText: b.anchor_text,
          // The earlier tracker's authority score is not shown (link strength is ours).
          domainAuthority: null,
          firstSeen: b.first_seen,
          lastSeen: b.last_seen,
          snapshotDate: b.snapshot_date,
        };
        if (b.link_status === 'new') newBacklinks.push(row);
        else if (b.link_status === 'lost') lostBacklinks.push(row);
        else if (b.link_status === 'active') activeDomains.add(b.referring_domain);
      }
    }

    // ── 3. Page Changes: most recent diffs within window.
    const pcRes = linksOnly ? { recordset: [] } : await pool.request()
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('windowDays', sql.Int, windowDays)
      .query(`
        SELECT TOP 200 page_url, page_type, competitor_domain,
               change_magnitude, excerpt_prev, excerpt_new,
               title_prev, title_new, detected_at
        FROM arion.site_page_change
        WHERE site_id = @siteId
          AND detected_at >= DATEADD(DAY, -@windowDays, SYSUTCDATETIME())
        ORDER BY detected_at DESC
      `);
    const pageChanges = pcRes.recordset.map((p) => ({
      pageUrl: p.page_url,
      pageType: p.page_type,
      competitorDomain: p.competitor_domain,
      // NULL = the change is real but its size could not be measured (no old
      // text on file; arion-func changeMagnitude); never shown as 0 %.
      changeMagnitude: p.change_magnitude == null ? null : Number(p.change_magnitude),
      excerptPrev: p.excerpt_prev,
      excerptNew: p.excerpt_new,
      titlePrev: p.title_prev,
      titleNew: p.title_new,
      detectedAt: p.detected_at,
    }));

    // ── 4. Job status: last run per job
    const jobStatusRes = await pool.request()
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query(`
        SELECT job_name, status, rows_processed, started_at, completed_at
        FROM (
          SELECT job_name, status, rows_processed, started_at, completed_at,
                 ROW_NUMBER() OVER (PARTITION BY job_name ORDER BY started_at DESC) AS rn
          FROM arion.market_monitor_job_log
          WHERE site_id = @siteId
        ) t
        WHERE rn = 1
      `);
    const jobStatus = { moves: null, backlinks: null, page_changes: null };
    for (const j of jobStatusRes.recordset) {
      jobStatus[j.job_name] = {
        status: j.status,
        rowsProcessed: j.rows_processed,
        startedAt: j.started_at,
        completedAt: j.completed_at,
      };
    }

    res.json({
      connected: true,
      authorityGated: false,
      tier,
      windowDays,
      moves,
      movesSource: movesRead.source,
      backlinks: ourWatch
        ? { new: ourWatch.new, lost: ourWatch.lost, totals: ourWatch.totals, source: ourWatch.source, lastCheckedOn: ourWatch.lastCheckedOn, dataSource: 'ours' }
        : {
          new: newBacklinks,
          lost: lostBacklinks,
          totals: {
            active: activeDomains.size,
            newThisPeriod: newBacklinks.length,
            lostThisPeriod: lostBacklinks.length,
          },
        },
      pageChanges,
      jobStatus,
    });
  } catch (err) {
    console.error('[arion/seo/market-monitor]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ──────────────────────────────────────────────────────────────────────
// Market Monitor — Watchlist management + suggestions
// ──────────────────────────────────────────────────────────────────────
const MM_LIMITS = { own: 10, competitorPool: 20 };

// GET /arion/seo/market-monitor/watchlist?siteId=
// Returns the current watchlist + usage vs limits.
router.get('/seo/market-monitor/watchlist', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const tier = (site.seo_addon_tier || '').toLowerCase();
    if (req.seoFeature?.met !== true) {
      return res.json({ connected: true, authorityGated: true, tier, ownPages: [], competitorPages: [], usage: { own: 0, competitor: 0, limits: MM_LIMITS } });
    }

    const r = await pool.request()
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query(`
        SELECT watch_id, page_url, page_type, competitor_domain,
               last_content_hash, last_checked_at, last_title, enabled, created_at
        FROM arion.site_page_watch
        WHERE site_id = @siteId
        ORDER BY page_type, competitor_domain, created_at
      `);

    const ownPages = r.recordset.filter((w) => w.page_type === 'own_site');
    const competitorPages = r.recordset.filter((w) => w.page_type === 'competitor');

    res.json({
      connected: true,
      authorityGated: false,
      tier,
      ownPages: ownPages.map(mapWatchRow),
      competitorPages: competitorPages.map(mapWatchRow),
      usage: {
        own: ownPages.length,
        competitor: competitorPages.length,
        limits: MM_LIMITS,
      },
    });
  } catch (err) {
    console.error('[arion/seo/market-monitor/watchlist GET]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

function mapWatchRow(w) {
  return {
    watchId: String(w.watch_id),
    pageUrl: w.page_url,
    pageType: w.page_type,
    competitorDomain: w.competitor_domain,
    lastTitle: w.last_title,
    lastCheckedAt: w.last_checked_at,
    enabled: !!w.enabled,
    createdAt: w.created_at,
  };
}

// POST /arion/seo/market-monitor/watchlist
// Body: { siteId, pages: [{ pageUrl, pageType, competitorDomain? }] }
// Replaces the full watchlist atomically. Enforces tier limits and rejects
// over-limit submissions with { code: 'LIMIT_EXCEEDED' } so the UI can show
// the consulting escalation CTA.
router.post('/seo/market-monitor/watchlist', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId, pages } = req.body || {};
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  if (!Array.isArray(pages)) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'pages must be an array', status: 400 } });

  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (req.seoFeature?.met !== true) {
      return res.status(403).json({ error: 'feature_not_in_plan', feature: 'arion_seo_market_monitor', needs: req.seoFeature?.needs || null, message: `Not in your plan. This needs ${req.seoFeature?.needs || 'a higher SEO add-on'}.` });
    }

    // Normalize + validate + dedupe
    const normalized = [];
    const seen = new Set();
    for (const p of pages) {
      const pageUrl = typeof p?.pageUrl === 'string' ? p.pageUrl.trim() : '';
      const pageType = p?.pageType === 'competitor' ? 'competitor' : p?.pageType === 'own_site' ? 'own_site' : null;
      if (!pageUrl || !pageType) continue;
      if (!/^https?:\/\//i.test(pageUrl)) continue;
      if (pageUrl.length > 999) continue;
      if (seen.has(pageUrl)) continue;
      seen.add(pageUrl);

      const competitorDomain = pageType === 'competitor'
        ? String(p.competitorDomain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '').slice(0, 299) || null
        : null;
      normalized.push({ pageUrl: pageUrl.slice(0, 999), pageType, competitorDomain });
    }

    const ownCount = normalized.filter((n) => n.pageType === 'own_site').length;
    const compCount = normalized.filter((n) => n.pageType === 'competitor').length;

    if (ownCount > MM_LIMITS.own || compCount > MM_LIMITS.competitorPool) {
      return res.status(422).json({
        error: {
          code: 'LIMIT_EXCEEDED',
          message: `Limit exceeded — Authority tier allows up to ${MM_LIMITS.own} own-site pages and ${MM_LIMITS.competitorPool} competitor pages. For larger watchlists, contact ${await agencyNameFor(req.tenant?.tenantId)} or request an Enterprise plan.`,
          status: 422,
          details: {
            submitted: { own: ownCount, competitor: compCount },
            limits: MM_LIMITS,
            escalation: {
              consultingServiceType: 'SEO Strategy',
              consultingTriggerPage: 'seo-market-monitor-watchlist',
              supportsEnterpriseInquiry: true,
            },
          },
        },
      });
    }

    // Replace watchlist atomically — delete + insert inside a transaction so
    // a failure doesn't leave the client with a half-saved watchlist.
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      // 2026-06-27 (N-08) Defense-in-depth tenant filter on DELETE. The
      // upstream getSiteForTenant check at line ~2947 is the primary
      // safeguard; adding tenant_id here matches the INSERT pattern below
      // and protects against a future refactor that drops or shadows
      // tenantId before this transaction runs.
      await new sql.Request(tx)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .query(`DELETE FROM arion.site_page_watch WHERE site_id = @siteId AND tenant_id = @tenantId`);

      for (const n of normalized) {
        await new sql.Request(tx)
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, siteId)
          .input('pageUrl', sql.NVarChar(1000), n.pageUrl)
          .input('pageType', sql.NVarChar(40), n.pageType)
          .input('compDomain', sql.NVarChar(300), n.competitorDomain)
          .query(`
            INSERT INTO arion.site_page_watch
              (tenant_id, site_id, page_url, page_type, competitor_domain, enabled)
            VALUES (@tenantId, @siteId, @pageUrl, @pageType, @compDomain, 1)
          `);
      }

      await tx.commit();
    } catch (txErr) {
      await tx.rollback();
      throw txErr;
    }

    res.json({
      ok: true,
      saved: normalized.length,
      usage: {
        own: ownCount,
        competitor: compCount,
        limits: MM_LIMITS,
      },
    });
  } catch (err) {
    console.error('[arion/seo/market-monitor/watchlist POST]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// DELETE /arion/seo/market-monitor/watchlist/:watchId?siteId=
// Single-row removal. Kept separate from bulk POST so the UI can surgically
// remove one watched page without sending the full list.
router.delete('/seo/market-monitor/watchlist/:watchId', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const watchId = req.params.watchId;
  if (!siteId || !watchId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId + watchId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const r = await pool.request()
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('watchId', sql.BigInt, watchId)
      .query(`
        DELETE FROM arion.site_page_watch
        WHERE site_id = @siteId AND watch_id = @watchId
      `);
    res.json({ ok: true, deleted: r.rowsAffected?.[0] || 0 });
  } catch (err) {
    console.error('[arion/seo/market-monitor/watchlist DELETE]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// GET /arion/seo/market-monitor/suggestions?siteId=
// Returns suggested pages to watch: own-site from Search Console top clicks,
// competitor pages from lib/seoOwn/competitorPageSuggestions.js (our competitor
// list first; the old tracker only for a site not switched off it).
// The UI renders these as a checklist the user approves.
router.get('/seo/market-monitor/suggestions', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const tier = (site.seo_addon_tier || '').toLowerCase();
    if (req.seoFeature?.met !== true) {
      return res.json({ connected: true, authorityGated: true, tier, ownPageSuggestions: [], competitorSuggestions: [] });
    }

    const domain = (site.domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
    const ownOrigin = `https://${domain}`;

    // ── Own-site suggestions: top pages from our gsc_page_performance table
    // if present, otherwise fall back to a simple homepage suggestion.
    let ownPageSuggestions = [];
    try {
      const ownRes = await pool.request()
        .input('siteId', sql.UniqueIdentifier, siteId)
        .query(`
          SELECT TOP 15 page, SUM(clicks) AS clicks, SUM(impressions) AS impressions
          FROM arion.gsc_data
          WHERE site_id = @siteId
            AND report_date >= DATEADD(DAY, -90, CAST(GETUTCDATE() AS DATE))
          GROUP BY page
          ORDER BY SUM(clicks) DESC
        `);
      ownPageSuggestions = ownRes.recordset
        .filter((r) => typeof r.page === 'string' && r.page.startsWith('http'))
        .map((r) => ({
          pageUrl: r.page,
          pageType: 'own_site',
          reason: `${r.clicks ?? 0} clicks · ${r.impressions ?? 0} impressions (last 90d)`,
          priority: Number(r.clicks || 0),
        }));
    } catch (e) {
      // gsc_page_performance may not exist on every deploy — fall back gracefully
      console.warn('[mm/suggestions] own-site GSC lookup failed:', e.message);
    }

    // Always include homepage as a baseline suggestion (user can uncheck)
    if (!ownPageSuggestions.some((s) => s.pageUrl === ownOrigin || s.pageUrl === `${ownOrigin}/`)) {
      ownPageSuggestions.unshift({
        pageUrl: `${ownOrigin}/`,
        pageType: 'own_site',
        reason: 'Homepage (baseline recommendation)',
        priority: Number.MAX_SAFE_INTEGER,
      });
    }

    // ── Competitor suggestions (lib/seoOwn/competitorPageSuggestions.js): the
    // competitor list from OUR tables first, the old tracker's list the
    // fallback; each competitor's homepage, its top pages from the old tracker
    // and a content hub. A site switched off the old tracker (isSwitchedOff)
    // never calls it.
    const { competitorPageSuggestions } = await import('../lib/seoOwn/competitorPageSuggestions.js');
    const competitorSuggestions = await competitorPageSuggestions({ pool, site, tenantId, siteId });

    // Propose default allocation across competitors (7-5-3-3-2 pattern) so the
    // UI can pre-check the right set of boxes.
    const byCompetitor = new Map();
    for (const s of competitorSuggestions) {
      if (!byCompetitor.has(s.competitorDomain)) byCompetitor.set(s.competitorDomain, []);
      byCompetitor.get(s.competitorDomain).push(s);
    }
    const ALLOCATION = [7, 5, 3, 3, 2]; // sums to 20
    let allocIdx = 0;
    const preChecked = new Set();
    for (const [, list] of byCompetitor) {
      const slots = ALLOCATION[allocIdx] ?? 2;
      allocIdx++;
      list.sort((a, b) => b.priority - a.priority);
      list.slice(0, slots).forEach((item) => preChecked.add(item.pageUrl));
    }

    res.json({
      connected: true,
      authorityGated: false,
      tier,
      limits: MM_LIMITS,
      ownPageSuggestions: ownPageSuggestions
        .sort((a, b) => b.priority - a.priority)
        .slice(0, 15)
        .map((s) => ({ ...s, preChecked: true })),
      competitorSuggestions: competitorSuggestions.map((s) => ({
        ...s,
        preChecked: preChecked.has(s.pageUrl),
      })),
    });
  } catch (err) {
    console.error('[arion/seo/market-monitor/suggestions]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/seo/competitors?siteId= ---
// Dedicated competitors feed — iterates every engine on the SE Ranking project
// and aggregates "My Competitors" (added) lists. De-duplicates by domain and
// surfaces visibility / overlap fields when present.
//
// Why this exists separately from the legacy /arion/seo breakdown: that path
// only returns competitors for ONE engine (the first one it sees in positions
// for the current date range). If positions for that range/engine are empty,
// firstEngineId comes back undefined and competitors drops to []. This endpoint
// walks all engines and merges, so it matches what SE Ranking's own UI shows.
router.get('/seo/competitors', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.se_ranking_project_id) return res.json({ connected: false, competitors: [] });

    const projectId = site.se_ranking_project_id;

    // Correct SE Ranking Project API path (confirmed via docs + browser probe
    // 2026-04-19): /competitors/site/{site_id} returns the full tracked
    // competitor list for the project, engine-independent. The previously
    // used /sites/{id}/competitors?se_id=X pattern does not exist in the
    // current v4 API — it returns 400 on all shapes.
    const upstreamErrors = [];
    const byDomain = new Map();

    const listRaw = await seRankingRaw('GET', `/competitors/site/${encodeURIComponent(projectId)}`);
    if (!listRaw.ok) {
      upstreamErrors.push({ endpoint: `/competitors/site/${projectId}`, status: listRaw.status, errorText: listRaw.errorText || null });
    } else if (Array.isArray(listRaw.data)) {
      for (const c of listRaw.data) {
        const url = String(c.url || c.name || '').trim();
        const domainKey = url.toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
        if (!domainKey) continue;
        // SE Ranking's /competitors/site/{id} returns DT, visibility, and
        // keyword-count signals. Field names vary across API versions — try
        // the most likely keys and fall back to null.
        const visibilityScore = c.visibility_score ?? c.visibility ?? c.visib ?? null;
        const keywordsCount = c.keywords_count ?? c.keywords ?? c.kw_count ?? c.total_keywords ?? null;
        const trafficSum = c.traffic_sum ?? c.traffic ?? c.organic_traffic ?? null;
        byDomain.set(domainKey, {
          id: c.id ?? null,
          domain: domainKey,
          competitor: url || domainKey,
          url: url || null,
          engines: [],
          visibility: typeof visibilityScore === 'number' ? visibilityScore : null,
          visibility_score: typeof visibilityScore === 'number' ? visibilityScore : null,
          keywords: typeof keywordsCount === 'number' ? keywordsCount : null,
          traffic: typeof trafficSum === 'number' ? trafficSum : null,
          overlap: c.overlap ?? null,
          domainTrust: typeof c.domain_trust === 'number' ? c.domain_trust : null,
          added_at: c.added_at ?? c.created_at ?? null,
          raw: c,
        });
      }
    }

    const competitors = Array.from(byDomain.values());

    // Content Gap: keywords where at least one tracked competitor ranks in
    // top 10 and we do not. Sourced from /sites/{id}/positions which returns
    // OUR positions per keyword; for competitor positions we fetch the
    // competitor-scoped endpoint.
    // Best-effort: single most-recent snapshot, fail-soft on any upstream error.
    let contentGap = [];
    try {
      const today = new Date();
      const fromDate = new Date(today.getTime() - 7 * 86400000).toISOString().split('T')[0];
      const toDate = today.toISOString().split('T')[0];
      const posRaw = await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/positions?date_from=${fromDate}&date_to=${toDate}`);
      const ourKeywordPositions = new Map(); // keywordId -> { keyword, searchVolume, ourBestPos }

      if (posRaw.ok && Array.isArray(posRaw.data)) {
        for (const engineBlock of posRaw.data) {
          for (const kw of engineBlock.keywords || []) {
            const kwId = String(kw.keyword_id || kw.id || '');
            if (!kwId) continue;
            const latestPos = (kw.positions || [])
              .map((p) => Number(p.pos || 0))
              .filter((n) => n > 0)
              .sort((a, b) => a - b)[0] ?? null;
            const existing = ourKeywordPositions.get(kwId);
            if (!existing || (latestPos != null && (existing.ourBestPos == null || latestPos < existing.ourBestPos))) {
              ourKeywordPositions.set(kwId, {
                keyword: kw.keyword || existing?.keyword || '',
                searchVolume: kw.search_volume ?? kw.sv ?? existing?.searchVolume ?? null,
                ourBestPos: latestPos ?? existing?.ourBestPos ?? null,
              });
            }
          }
        }
      }

      // Per-competitor fetch: /sites/{id}/competitors/{competitorId}/positions
      // (some SE Ranking versions use this path). Falls back silently.
      const gapByKeyword = new Map();
      const compFetches = competitors.slice(0, 10).map(async (comp) => {
        if (!comp.id) return;
        const compPosRaw = await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(comp.id)}/positions?date_from=${fromDate}&date_to=${toDate}`)
          .catch(() => ({ ok: false }));
        if (!compPosRaw.ok || !Array.isArray(compPosRaw.data)) return;
        for (const engineBlock of compPosRaw.data) {
          for (const kw of engineBlock.keywords || []) {
            const kwId = String(kw.keyword_id || kw.id || '');
            const latestPos = (kw.positions || [])
              .map((p) => Number(p.pos || 0))
              .filter((n) => n > 0)
              .sort((a, b) => a - b)[0] ?? null;
            if (!kwId || latestPos == null || latestPos > 10) continue;
            const us = ourKeywordPositions.get(kwId);
            const ourPos = us?.ourBestPos ?? null;
            // Content gap = competitor top-10, us not top-10 (or not ranking)
            if (ourPos != null && ourPos <= 10) continue;
            const row = gapByKeyword.get(kwId) || {
              keywordId: kwId,
              keyword: kw.keyword || us?.keyword || '',
              searchVolume: kw.search_volume ?? us?.searchVolume ?? null,
              ourPosition: ourPos,
              competitorPositions: [],
            };
            if (!row.competitorPositions.find((r) => r.domain === comp.domain)) {
              row.competitorPositions.push({ domain: comp.domain, position: latestPos });
            }
            gapByKeyword.set(kwId, row);
          }
        }
      });
      await Promise.all(compFetches);

      contentGap = Array.from(gapByKeyword.values())
        .map((g) => ({ ...g, competitorPositions: g.competitorPositions.sort((a, b) => a.position - b.position) }))
        .sort((a, b) => {
          const aMin = a.competitorPositions[0]?.position ?? 99;
          const bMin = b.competitorPositions[0]?.position ?? 99;
          return aMin - bMin;
        })
        .slice(0, 100);
    } catch (e) {
      console.warn('[arion/seo/competitors] content gap fetch failed:', e.message);
    }

    const { competitorLimitFor } = await import('../lib/seoOwn/limits.js');
    // Our link strength on each competitor and on the site (lib/seoLinks/read.js;
    // a dash until a link check of ours reads the website). The tracker's own
    // authority score stays out of every answer the pages read.
    let links = { competitors: competitors.map((c) => ({ ...c, domainTrust: null, linkStrength: null })), ourLinkStrength: null, linkStrengthLabel: 'Link strength (ours)', linkStrengthFormula: null };
    try {
      const { withLinkStrength } = await import('../lib/seoLinks/read.js');
      links = await withLinkStrength(pool, site, links.competitors);
    } catch (e) {
      console.warn('[arion/seo/competitors] link strength read failed:', e.message);
    }
    res.json({
      connected: true,
      projectId,
      competitors: links.competitors,
      ourLinkStrength: links.ourLinkStrength,
      linkStrengthLabel: links.linkStrengthLabel,
      linkStrengthFormula: links.linkStrengthFormula,
      // The plan's limit, from the same TIER_CONFIG onboarding uses; the
      // Portal shows this number instead of holding its own caps.
      competitorLimit: competitorLimitFor(site.seo_addon_tier),
      contentGap,
      upstreamErrors: upstreamErrors.length ? upstreamErrors : undefined,
    });
  } catch (err) {
    console.error('[arion/seo/competitors]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/seo/ai-search?siteId=&range=30d ---
// AI Search (AIRT) — aggregates across all LLM engines tracked for the
// project. Returns per-engine stats + recent prompt rankings + source pages
// + competitor mentions.
router.get('/seo/ai-search', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const rangeCode = (req.query.range || '30d').toString().toLowerCase();
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });

  // Engine → minimum SEO add-on tier (Brandon 2026-08-21): Growth = Google AI
  // Overviews + AI Mode; Authority adds ChatGPT + Gemini; Perplexity is
  // consulting-only. Mirrors AI_PROMPT_ENGINES_BY_TIER. SE Ranking reports
  // base_name as `google_ai_mode` / `google_ai_overview`, so normalise through
  // AIRT_BASE_NAME_TO_KEY first — the bare `ai_mode` compare never matched the
  // live value and Google AI Mode fell through to the Authority default.
  const AI_ENGINE_META = (baseName) => {
    const raw = String(baseName || '').toLowerCase();
    const n = AIRT_BASE_NAME_TO_KEY[raw] || raw;
    if (n === 'chatgpt') return { label: 'ChatGPT', tierRequired: 'authority' };
    if (n === 'gemini') return { label: 'Gemini', tierRequired: 'authority' };
    if (n === 'ai_mode' || n === 'aimode') return { label: 'Google AI Mode', tierRequired: 'growth' };
    if (n === 'ai_overview' || n === 'aioverview') return { label: 'Google AI Overview', tierRequired: 'growth' };
    if (n === 'perplexity') return { label: 'Perplexity', tierRequired: 'consulting' };
    return { label: baseName || 'AI Engine', tierRequired: 'authority' };
  };

  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.se_ranking_project_id) return res.json({ connected: false, engines: [], aggregate: null });

    const tier = (site.seo_addon_tier || '').toLowerCase();
    // Per-engine rungs below (ChatGPT, Gemini) are the add-on's engine
    // configuration; whether the page opens at all is the catalog's
    // (arion_seo_ai_search addon_min_tier), decided by requireSeoAddon.
    const tierRank = { starter: 0, essentials: 1, growth: 2, authority: 3 }[tier] ?? 0;
    if (req.seoFeature?.met !== true) {
      return res.json({
        connected: true,
        tierGated: true,
        tier,
        message: `AI Search Results need ${req.seoFeature?.needs || 'a higher SEO add-on'}.`,
        engines: [],
        aggregate: { totalMentions: 0, uniquePromptsMentioned: 0, totalPromptsTracked: 0, visibilityScore: 0, topSourcePages: [], competitorMentions: [] },
      });
    }

    const projectId = site.se_ranking_project_id;

    // Resolve date range
    const range = resolveRange(rangeCode);
    const from = range.current.start;
    const to = range.current.end;
    const priorFrom = range.prior.start;
    const priorTo = range.prior.end;

    // 1) List engines for this project
    const llmRaw = await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/airt/llm`).catch((e) => ({ ok: false, errorText: e.message }));
    const llms = llmRaw.ok && Array.isArray(llmRaw.data) ? llmRaw.data : [];

    // 2) Per engine: statistics (current + prior) and latest prompts ranking
    const engines = [];
    const sourceByUrl = new Map();       // url -> { url, citationCount, engines:Set }
    const competitorByName = new Map();  // name -> { competitor, count, engines:Set }
    let totalMentions = 0;
    let totalPromptsTracked = 0;
    const uniquePromptIdsMentioned = new Set();
    let visibilitySum = 0;
    let visibilityEngineCount = 0;

    await Promise.all(llms.map(async (llm) => {
      const baseName = String(llm.base_name || '').toLowerCase();
      const meta = AI_ENGINE_META(baseName);
      // tier unlock: growth = Google AI Overviews + AI Mode; authority adds ChatGPT + Gemini
      const minRank = meta.tierRequired === 'growth' ? 2 : meta.tierRequired === 'authority' ? 3 : 99;
      const unlocked = tierRank >= minRank;

      const engineId = String(llm.id);
      const engineEntry = {
        engineId,
        baseName,
        label: meta.label,
        region: llm.region_name || null,
        lang: llm.lang_code ? String(llm.lang_code).toUpperCase() : null,
        unlocked,
        tierRequired: meta.tierRequired,
        current: { mentions: 0, avgPosition: null, visibilityScore: 0, promptsCount: 0, linkedCount: 0 },
        prior: { mentions: 0, avgPosition: null, visibilityScore: 0, promptsCount: 0, linkedCount: 0 },
        delta: { mentions: 0, visibilityScore: 0, avgPosition: null },
        recentPrompts: [],
        upstreamErrors: [],
      };

      if (!unlocked) {
        engines.push(engineEntry);
        return;
      }

      // Statistics (current period + prior period)
      const [statRaw, priorStatRaw] = await Promise.all([
        seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/airt/llm/${encodeURIComponent(engineId)}/statistics?date_from=${from}&date_to=${to}`).catch(() => ({ ok: false })),
        seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/airt/llm/${encodeURIComponent(engineId)}/statistics?date_from=${priorFrom}&date_to=${priorTo}`).catch(() => ({ ok: false })),
      ]);

      const readStats = (raw) => {
        if (!raw.ok || !raw.data) return { mentions: 0, avgPosition: null, visibilityScore: 0, promptsCount: 0, linkedCount: 0 };
        const d = raw.data;
        return {
          mentions: Number(d.mentions_count ?? d.mentioned_count ?? d.mentions ?? 0),
          avgPosition: d.avg_position != null ? Number(d.avg_position) : d.average_position != null ? Number(d.average_position) : null,
          visibilityScore: Number(d.visibility_score ?? d.visibility ?? 0),
          promptsCount: Number(d.prompts_count ?? d.total_prompts ?? 0),
          linkedCount: Number(d.linked_count ?? d.link_mentions ?? d.with_link ?? 0),
        };
      };

      engineEntry.current = readStats(statRaw);
      engineEntry.prior = readStats(priorStatRaw);
      engineEntry.delta = {
        mentions: engineEntry.current.mentions - engineEntry.prior.mentions,
        visibilityScore: Math.round((engineEntry.current.visibilityScore - engineEntry.prior.visibilityScore) * 10) / 10,
        avgPosition: engineEntry.current.avgPosition != null && engineEntry.prior.avgPosition != null
          ? Math.round((engineEntry.prior.avgPosition - engineEntry.current.avgPosition) * 10) / 10
          : null,
      };

      totalMentions += engineEntry.current.mentions;
      if (engineEntry.current.promptsCount > totalPromptsTracked) totalPromptsTracked = engineEntry.current.promptsCount;
      if (engineEntry.current.visibilityScore > 0) {
        visibilitySum += engineEntry.current.visibilityScore;
        visibilityEngineCount++;
      }

      // Prompts: try the most recent date in range first; fall back to range end
      const promptsDate = to;
      const promptsRaw = await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/airt/llm/${encodeURIComponent(engineId)}/prompts/rankings?date=${promptsDate}`).catch(() => ({ ok: false }));
      if (promptsRaw.ok && Array.isArray(promptsRaw.data)) {
        for (const p of promptsRaw.data) {
          const promptId = String(p.prompt_id || p.id || '');
          const mentioned = !!(p.mentioned || p.is_mentioned || (p.position != null && Number(p.position) > 0));
          const citationUrls = Array.isArray(p.links) ? p.links.map((l) => String(l.url || l)).filter(Boolean)
                              : Array.isArray(p.citations) ? p.citations.map((c) => String(c.url || c)).filter(Boolean)
                              : [];
          const competitors = Array.isArray(p.competitors) ? p.competitors : Array.isArray(p.mentions) ? p.mentions : [];
          engineEntry.recentPrompts.push({
            promptId,
            prompt: p.prompt || p.query || '',
            position: p.position ?? null,
            mentioned,
            citationUrls,
            competitors: competitors.map((c) => String(c.name || c.domain || c)).filter(Boolean),
            date: p.date || promptsDate,
          });
          if (mentioned && promptId) uniquePromptIdsMentioned.add(`${engineId}:${promptId}`);
          for (const url of citationUrls) {
            const k = url.toLowerCase().replace(/\/$/, '');
            const ex = sourceByUrl.get(k) || { url, citationCount: 0, engines: new Set() };
            ex.citationCount++;
            ex.engines.add(meta.label);
            sourceByUrl.set(k, ex);
          }
          for (const comp of (p.competitors || [])) {
            const name = String(comp.name || comp.domain || comp || '').trim();
            if (!name) continue;
            const ex = competitorByName.get(name) || { competitor: name, count: 0, engines: new Set() };
            ex.count++;
            ex.engines.add(meta.label);
            competitorByName.set(name, ex);
          }
        }
      } else if (!promptsRaw.ok) {
        engineEntry.upstreamErrors.push(`prompts/rankings: HTTP ${promptsRaw.status || 'n/a'}`);
      }
      engineEntry.recentPrompts.sort((a, b) => (b.mentioned ? 1 : 0) - (a.mentioned ? 1 : 0));

      engines.push(engineEntry);
    }));

    const topSourcePages = Array.from(sourceByUrl.values())
      .map((s) => ({ url: s.url, citationCount: s.citationCount, engines: Array.from(s.engines) }))
      .sort((a, b) => b.citationCount - a.citationCount)
      .slice(0, 25);

    const competitorMentions = Array.from(competitorByName.values())
      .map((c) => ({ competitor: c.competitor, count: c.count, engines: Array.from(c.engines) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 25);

    res.json({
      connected: true,
      tier,
      tierGated: false,
      range: { code: rangeCode, current: range.current, prior: range.prior, days: range.days },
      engines,
      aggregate: {
        totalMentions,
        uniquePromptsMentioned: uniquePromptIdsMentioned.size,
        totalPromptsTracked,
        visibilityScore: visibilityEngineCount > 0 ? Math.round((visibilitySum / visibilityEngineCount) * 10) / 10 : 0,
        topSourcePages,
        competitorMentions,
      },
    });
  } catch (err) {
    console.error('[arion/seo/ai-search]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/seo/diagnostic?siteId= ---
// Hits every SE Ranking Project API surface we use and returns raw upstream
// status + payload shape so we can see exactly what's failing when the UI
// shows "no data". Exposes env-key presence, upstream HTTP codes, response
// shapes, and error bodies.
router.get('/seo/diagnostic', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const projectId = site.se_ranking_project_id;
    const auditId = site.se_ranking_audit_id || null;

    const projectKeyNames = ['SERANKING_API_SYSTEM_KEY', 'SE-RANKING-API-KEY', 'SE_RANKING_API_KEY'];
    const dataKeyNames = ['SERANKING_DATA_API_KEY', 'SE-RANKING-DATA-API-KEY', 'SE_RANKING_DATA_API_KEY'];
    const envKeyPresent = projectKeyNames.some(n => String(process.env[n] || '').trim());
    const dataKeyPresent = dataKeyNames.some(n => String(process.env[n] || '').trim());
    const projectKeyFoundAs = projectKeyNames.find(n => String(process.env[n] || '').trim()) || null;
    const dataKeyFoundAs = dataKeyNames.find(n => String(process.env[n] || '').trim()) || null;

    const summarize = (label, r) => ({
      label,
      url: r.url,
      keyConfigured: r.keyConfigured,
      ok: r.ok,
      httpStatus: r.status,
      errorText: r.errorText,
      dataType: Array.isArray(r.data) ? 'array' : (r.data === null ? 'null' : typeof r.data),
      count: Array.isArray(r.data) ? r.data.length : undefined,
      sample: Array.isArray(r.data) ? r.data.slice(0, 2) : r.data,
    });

    // Call each endpoint. Even if projectId is missing we still surface the
    // /sites call so the user can see whether the API key works at all.
    const results = {};
    results.listProjects = summarize('GET /sites', await seRankingRaw('GET', '/sites'));

    if (projectId) {
      results.project = summarize(`GET /sites/${projectId}`, await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}`));
      results.keywords = summarize(`GET /sites/${projectId}/keywords`, await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/keywords`));
      results.positions = summarize(`GET /sites/${projectId}/positions`, await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/positions`));

      // Engine metadata probes — SE Ranking docs vary on the exact path.
      // /system/search-engines is confirmed 200 with 4263 rows (global catalog).
      // What we still need is the site_engine_id → base engine + device + city
      // mapping. Site-engine ids (46877, etc) are per-project instances.
      const engineProbes = [
        '/system/search-engines',
        '/system/engines',
        '/engines',
        `/sites/${encodeURIComponent(projectId)}/site-engines`,
        `/sites/${encodeURIComponent(projectId)}/engines`,
      ];
      for (const p of engineProbes) {
        results[`engines_${p.replace(/[^a-z0-9]/gi, '_')}`] = summarize(`GET ${p}`, await seRankingRaw('GET', p));
      }

      // Per-site-engine probes: try to resolve one of the actual ids the
      // project uses (picked from /positions). Multiple URL shapes — one
      // of them is probably the right lookup.
      const firstSiteEngineId = results.positions.sample?.[0]?.site_engine_id;
      if (firstSiteEngineId != null) {
        const siteEngineProbes = [
          `/site-engines/${firstSiteEngineId}`,
          `/sites/${encodeURIComponent(projectId)}/se/${firstSiteEngineId}`,
          `/sites/${encodeURIComponent(projectId)}/site-engines/${firstSiteEngineId}`,
          `/sites/${encodeURIComponent(projectId)}/engines/${firstSiteEngineId}`,
          `/system/search-engines/${firstSiteEngineId}`,
        ];
        for (const p of siteEngineProbes) {
          results[`site_engine_${p.replace(/[^a-z0-9]/gi, '_')}`] = summarize(`GET ${p}`, await seRankingRaw('GET', p));
        }
      }

      // Competitors with se_id derived from first positions engine.
      const firstEngineId = results.positions.sample?.[0]?.site_engine_id;
      if (firstEngineId != null) {
        results.competitorsWithEngine = summarize(`GET /sites/${projectId}/competitors?se_id=${firstEngineId}`, await seRankingRaw('GET', `/sites/${encodeURIComponent(projectId)}/competitors?se_id=${encodeURIComponent(firstEngineId)}`));
      }

      // Site-audit endpoint probes. The docs are ambiguous on which path
      // is current — try several to find what actually returns a real audit.
      const auditProbes = [
        `/audit/sites/${projectId}`,
        `/audit/${projectId}`,
        `/sites/${projectId}/audit`,
        `/audit/reports?site_id=${projectId}`,
        `/site-audit/reports?site_id=${projectId}`,
        '/site-audit/audits',
      ];
      for (const p of auditProbes) {
        results[`audit_probe_${p.replace(/[^a-z0-9]/gi, '_')}`] = summarize(`GET ${p}`, await seRankingRaw('GET', p));
      }
    }

    // Probe for the audit-issues detail endpoint so Phase 3.5 Site Audit can
    // populate the "issues by category" table. /audit/{projectId} returns
    // only the top-level counts; detail probably lives at a sub-path.
    if (projectId) {
      const auditIssueProbes = [
        `/audit/${encodeURIComponent(projectId)}/issues`,
        `/audit/${encodeURIComponent(projectId)}/report`,
        `/audit/${encodeURIComponent(projectId)}/sections`,
        `/audit/${encodeURIComponent(projectId)}/categories`,
        `/audit/${encodeURIComponent(projectId)}/pages`,
        `/audit/${encodeURIComponent(projectId)}/urls`,
        `/audit/${encodeURIComponent(projectId)}/resources`,
        `/audit/${encodeURIComponent(projectId)}/links`,
      ];
      for (const p of auditIssueProbes) {
        results[`audit_issues_${p.replace(/[^a-z0-9]/gi, '_')}`] = summarize(`GET ${p}`, await seRankingRaw('GET', p));
      }
    }

    if (auditId) {
      results.audit = summarize(`GET /site-audit/audits/${auditId}`, await seRankingRaw('GET', `/site-audit/audits/${encodeURIComponent(auditId)}`));
    }

    res.json({
      site: {
        siteId: site.site_id,
        domain: site.domain,
        seRankingProjectId: projectId,
        seRankingAuditId: auditId,
        seoAddonTier: site.seo_addon_tier,
      },
      env: {
        SERANKING_API_SYSTEM_KEY: envKeyPresent ? `set (as ${projectKeyFoundAs})` : 'MISSING',
        SERANKING_DATA_API_KEY: dataKeyPresent ? `set (as ${dataKeyFoundAs})` : 'MISSING',
        base: process.env.SERANKING_API_BASE || 'https://api4.seranking.com',
      },
      results,
    });
  } catch (err) {
    console.error('[arion/seo/diagnostic]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/seo/decay?siteId= ---
// Content decay detection: pages that dropped 3+ positions vs ~30 days ago.
router.get('/seo/decay', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.se_ranking_project_id) return res.json({ connected: false, decaying: [] });

    const today = new Date();
    const monthAgo = new Date(today.getTime() - 30 * 24 * 3600 * 1000);
    const fmt = (d) => d.toISOString().slice(0, 10);

    // The three `.catch(() => [])` that used to be here were DEAD, and their
    // deadness was actively harmful.
    //
    // Both lib/seranking.js#getPositionsHistory (:406-409) and #getProjectKeywords
    // already `catch (err) { console.error(...); return []; }` internally, so
    // neither promise can EVER reject and neither .catch could ever fire. But
    // reading this line, the errors look handled — which is precisely why the
    // real swallow, forty lines away in another file, has never been questioned.
    // Dead defensiveness is worse than none: it answers the question "is this
    // handled?" wrongly.
    //
    // Deleted rather than kept "just in case". The genuine defect — that a total
    // SE Ranking outage returns [] and renders as a clean bill of health rather
    // than an error — lives in seranking.js and is scoped separately; it cannot
    // be fixed from here, and pretending otherwise is what this line was doing.
    const [current, prior, keywordMeta] = await Promise.all([
      getPositionsHistory(site.se_ranking_project_id, fmt(monthAgo), fmt(today), tenantId),
      getPositionsHistory(site.se_ranking_project_id, fmt(new Date(monthAgo.getTime() - 30 * 24 * 3600 * 1000)), fmt(monthAgo), tenantId),
      getProjectKeywords(site.se_ranking_project_id, tenantId),
    ]);
    const metaById = {};
    for (const m of keywordMeta || []) {
      const id = m.id ?? m.keyword_id;
      if (id != null) metaById[String(id)] = { keyword: m.name || m.keyword || '', volume: Number(m.volume ?? 0) };
    }

    // getPositionsHistory returns RAW /positions engine blocks
    // ([{ site_engine_id, keywords: [...] }]) — NOT flat keyword rows.
    // computeDecayingKeywords flattens block.keywords before the per-keyword
    // best-position comparison; the previous inline version iterated the
    // blocks themselves as if they were keyword rows, so every row was
    // skipped and this route could only ever return decaying: [].
    const decaying = computeDecayingKeywords(current, prior, metaById);

    res.json({ connected: true, decaying });
  } catch (err) {
    console.error('[arion/seo/decay]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ---------------------------------------------------------------------------
// Search Routes
// ---------------------------------------------------------------------------

// --- GET /arion/search/performance?siteId=&provider=google|bing&period=30|90|365&groupBy=all|date|device|country|page_query|queries|pages ---
// Notes:
//  - Every ctr value in the response is a NUMBER in percentage units (0.66 means 0.66%), not a raw decimal.
//  - `period` (30|90|365) is the primary date-range parameter. `days` is accepted for backward compatibility.
//  - `groupBy=all` (default) returns all breakdowns in one response. Specific groupBy returns only that slice
//    (plus summary) for smaller payloads.
router.get('/search/performance', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const provider = (req.query.provider || 'google').toLowerCase();
  const groupBy = (req.query.groupBy || 'all').toLowerCase();
  // Accept period OR days; period takes precedence
  const periodRaw = req.query.period != null ? parseInt(req.query.period, 10) : null;
  const daysRaw = req.query.days != null ? parseInt(req.query.days, 10) : null;
  const period = [30, 90, 365].includes(periodRaw) ? periodRaw : (daysRaw || 28);
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const safeCall = (promise) => promise.catch(e => { console.warn('[arion/search/performance] API call failed:', e.message); return null; });
    let summary = { clicks: null, impressions: null, ctr: null, avgPosition: null };
    let breakdowns = { queries: [], pages: [], dates: [], devices: [], countries: [], pageQueries: [] };

    if (provider === 'google') {
      // DEV ONLY (ARION_DEMO_DATA): seeded Search Console data, checked BEFORE
      // the live path. A stale dev OAuth token looks connected but returns
      // nothing, which scored reports 0 with no explanation. Returns null when
      // the site has no seeded rows, so real sites still go live.
      if (demoShouldServe(site)) {
        const demo = await demoSearchPerformance(pool, site, period);
        if (demo) return res.json(demo);
      }
      // Search Console's own token (falls back to the Business Profile one),
      // and the property this token can actually read: sc-domain:, https://,
      // https://www. ... Guessing 'https://' + domain read nothing for a site
      // verified as a domain property (scope section 6, item 7).
      const refreshToken = siteSearchToken(site);
      if (!refreshToken) {
        return res.json({ provider, period, summary, breakdowns, error: 'Google not connected' });
      }
      const gscToken = await getAccessToken(refreshToken).catch(() => null);
      if (!gscToken?.access_token) {
        return res.json({ provider, period, summary, breakdowns, error: 'Google access token refresh failed. Reconnect Google Search Console in Settings.' });
      }
      const siteUrl = await resolveGscProperty(gscToken.access_token, site.domain, site.gsc_site_url);

      // Fetch based on groupBy — default 'all' fetches everything in parallel
      const tasks = [];
      const wantQueries = groupBy === 'all' || groupBy === 'queries';
      const wantPages = groupBy === 'all' || groupBy === 'pages';
      const wantDates = groupBy === 'all' || groupBy === 'date' || groupBy === 'dates';
      const wantDevices = groupBy === 'all' || groupBy === 'device' || groupBy === 'devices';
      const wantCountries = groupBy === 'all' || groupBy === 'country' || groupBy === 'countries';
      const wantPageQuery = groupBy === 'all' || groupBy === 'page_query' || groupBy === 'pagequery';

      const queryIdx = wantQueries ? tasks.push(safeCall(getSearchConsoleData(refreshToken, siteUrl, period))) - 1 : -1;
      const pageIdx = wantPages ? tasks.push(safeCall(getSearchConsolePages(refreshToken, siteUrl, period))) - 1 : -1;
      const dateIdx = wantDates ? tasks.push(safeCall(getSearchConsoleDates(refreshToken, siteUrl, period))) - 1 : -1;
      const deviceIdx = wantDevices ? tasks.push(safeCall(getSearchConsoleDevices(refreshToken, siteUrl, period))) - 1 : -1;
      const countryIdx = wantCountries ? tasks.push(safeCall(getSearchConsoleCountries(refreshToken, siteUrl, period))) - 1 : -1;
      const pqIdx = wantPageQuery ? tasks.push(safeCall(getSearchConsolePageQuery(refreshToken, siteUrl, period, 50))) - 1 : -1;

      const results = await Promise.all(tasks);
      const queryData = queryIdx >= 0 ? results[queryIdx] : null;
      const pageData = pageIdx >= 0 ? results[pageIdx] : null;
      const dateData = dateIdx >= 0 ? results[dateIdx] : null;
      const deviceData = deviceIdx >= 0 ? results[deviceIdx] : null;
      const countryData = countryIdx >= 0 ? results[countryIdx] : null;
      const pqData = pqIdx >= 0 ? results[pqIdx] : null;

      if (queryData) {
        // queryData.summary.ctr is already percentage-number; position already rounded
        summary = {
          clicks: queryData.summary.clicks,
          impressions: queryData.summary.impressions,
          ctr: queryData.summary.ctr,
          avgPosition: queryData.summary.position,
        };
        breakdowns.queries = queryData.queries || [];
      }
      if (pageData) breakdowns.pages = pageData;
      if (dateData) breakdowns.dates = dateData.map(d => ({
        date: d.date, clicks: d.clicks, impressions: d.impressions, ctr: d.ctr, position: d.position,
      })).sort((a, b) => a.date.localeCompare(b.date));
      if (deviceData) breakdowns.devices = deviceData.map(d => ({
        device: (d.device || '').toUpperCase(), clicks: d.clicks, impressions: d.impressions, ctr: d.ctr, position: d.position,
      }));
      if (countryData) breakdowns.countries = countryData
        .map(c => ({ country: (c.country || '').toUpperCase(), clicks: c.clicks, impressions: c.impressions, ctr: c.ctr, position: c.position }))
        .sort((a, b) => b.clicks - a.clicks)
        .slice(0, 20);
      if (pqData) breakdowns.pageQueries = pqData.slice(0, 50);
    } else if (provider === 'bing') {
      const bingKey = getBingKeyForSite(site);
      if (!bingKey) return res.json({ provider, period, summary, breakdowns, error: 'Bing not connected for this site' });
      const siteUrl = site.bing_site_url || ('https://' + site.domain);
      const [trafficData, pageData] = await Promise.all([
        safeCall(bingGetTrafficData(bingKey, siteUrl, period)),
        safeCall(bingGetPageTrafficData(bingKey, siteUrl)),
      ]);
      // Bing answers { d: [...] } with one row per query per week; the old
      // Array.isArray(trafficData) test never matched that, so the Bing tab
      // was always empty. summarizeQueryStats sums the weeks per query.
      const queryRows = trafficData ? bingSummarizeQueryStats(trafficData, 1000) : [];
      if (queryRows.length) {
        const totals = queryRows.reduce((acc, r) => { acc.clicks += r.clicks; acc.impressions += r.impressions; return acc; }, { clicks: 0, impressions: 0 });
        summary = {
          clicks: totals.clicks,
          impressions: totals.impressions,
          ctr: totals.impressions > 0 ? Number(((totals.clicks / totals.impressions) * 100).toFixed(2)) : 0,
          avgPosition: null,
        };
        breakdowns.queries = queryRows.map((r) => ({ query: r.query, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.avgPosition }));
      }
      const pageRows = Array.isArray(pageData?.d) ? pageData.d : Array.isArray(pageData) ? pageData : null;
      if (pageRows) {
        breakdowns.pages = pageRows.map(r => {
          const imp = r.Impressions || 0;
          const clk = r.Clicks || 0;
          return {
            page: r.Url || r.Page || '',
            clicks: clk,
            impressions: imp,
            ctr: imp > 0 ? Number(((clk / imp) * 100).toFixed(2)) : 0,
            position: r.AvgPosition != null ? Number(Number(r.AvgPosition).toFixed(2)) : null,
          };
        });
      }
    } else {
      return res.status(400).json({ error: { code: 'INVALID_PROVIDER', message: 'provider must be google or bing', status: 400 } });
    }

    res.json({ provider, period, groupBy, summary, breakdowns });
  } catch (err) {
    console.error('[arion/search/performance]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/search/url-inspection?siteId=&url= ---
router.get('/search/url-inspection', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const url = req.query.url;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  if (!url) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'url query param required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const refreshToken = siteSearchToken(site);
    if (!refreshToken) return res.json({ inspection: null, error: 'Google Search Console is not connected for this site. Connect it in Settings → Connected Accounts.' });

    const tokenData = await getAccessToken(refreshToken).catch(() => null);
    if (!tokenData) return res.json({ inspection: null, error: 'Google access token refresh failed — reconnect Google Search Console.' });

    // Resolve the exact verified property — property may be registered as sc-domain:..., or
    // as https://domain/ or https://www.domain/. URL Inspection is strict about this.
    const siteUrl = await resolveGscProperty(tokenData.access_token, site.domain, site.gsc_site_url);

    let inspection = null;
    let errorMessage = null;
    try {
      const apiRes = await fetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + tokenData.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ inspectionUrl: url, siteUrl }),
      });
      if (apiRes.ok) {
        inspection = await apiRes.json();
      } else {
        const text = await apiRes.text().catch(() => '');
        console.warn('[arion/search/url-inspection] GSC API error:', apiRes.status, text.slice(0, 300));
        let parsedMsg = null;
        try { parsedMsg = JSON.parse(text)?.error?.message; } catch { /* ignore */ }
        if (apiRes.status === 403 && /insufficient authentication scopes|insufficient permission/i.test(text)) {
          errorMessage = 'Google Search Console is connected with read-only scope. Reconnect it in Settings → Connected Accounts and grant full Search Console access to enable URL Inspection and sitemap submission.';
        } else if (apiRes.status === 403 && /not part of this property|do not own this site/i.test(text)) {
          errorMessage = `The URL you inspected is not part of the verified Search Console property (${siteUrl}). Verify the URL belongs to this site, or add the correct property in Google Search Console.`;
        } else {
          errorMessage = parsedMsg || `GSC API error ${apiRes.status}${text ? ': ' + text.slice(0, 200) : ''}`;
        }
      }
    } catch (e) {
      console.warn('[arion/search/url-inspection] API call failed:', e.message);
      errorMessage = 'Network error while calling GSC: ' + e.message;
    }

    res.json({ inspection, error: errorMessage, siteUrl });
  } catch (err) {
    console.error('[arion/search/url-inspection]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/search/submit-url?siteId= ---
// "Request re-indexing" for a URL. Google's public Indexing API only accepts
// JobPosting/BroadcastEvent, so for arbitrary URLs the supported path is
// sitemap resubmission (which forces Google to re-fetch the sitemap and
// re-discover URLs). We do this automatically. Bing and IndexNow submit
// the URL directly.
router.post('/search/submit-url', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId || req.body?.siteId;
  const { url } = req.body || {};
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  if (!url) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'url is required in body', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const refreshToken = siteSearchToken(site);
    const tokenData = refreshToken ? await getAccessToken(refreshToken).catch(() => null) : null;
    const siteUrl = tokenData?.access_token ? await resolveGscProperty(tokenData.access_token, site.domain, site.gsc_site_url) : 'https://' + site.domain;

    // Humanize common GSC/Bing error payloads (shared with generate-sitemap)
    const humanizeGoogleError = (raw) => {
      if (!raw) return 'Google sitemap submission failed';
      if (/insufficient authentication scopes|insufficient permission/i.test(raw)) return 'Google is connected with read-only scope. Reconnect Google Search Console to grant sitemap-write permission.';
      if (/not part of this property|do not own this site/i.test(raw)) return `The sitemap URL is not inside the verified Search Console property (${siteUrl}).`;
      const cleaned = raw.replace(/^HTTP \d+:\s*/, '');
      try { return JSON.parse(cleaned)?.error?.message || cleaned.slice(0, 240); } catch { return cleaned.slice(0, 240); }
    };
    const humanizeBingError = (raw) => {
      if (!raw) return 'Bing submission failed';
      const cleaned = raw.replace(/^HTTP \d+:\s*/, '').trim();
      if (cleaned.startsWith('<')) return 'Bing returned an HTML error page — the site may not be registered in Bing Webmaster Tools for this API key, or the endpoint is refusing the request.';
      if (/InvalidApiKey/i.test(cleaned)) return 'Bing Webmaster Tools API key is invalid.';
      if (/NotFound|SiteNotFound/i.test(cleaned)) return 'Site is not registered in Bing Webmaster Tools.';
      if (/Unauthorized/i.test(cleaned)) return 'Bing rejected the request as unauthorized.';
      try { return JSON.parse(cleaned)?.Message || cleaned.slice(0, 240); } catch { return cleaned.slice(0, 240); }
    };

    // Google: resubmit registered sitemaps to trigger re-discovery of this URL
    let googleResult;
    if (!tokenData?.access_token) {
      googleResult = { submitted: false, error: 'Google Search Console is not connected for this site.' };
    } else {
      const existing = await listGoogleSitemaps(tokenData.access_token, siteUrl);
      const sitemapUrls = existing.map(s => s.path).filter(Boolean);
      if (sitemapUrls.length === 0) {
        googleResult = { submitted: false, method: 'sitemap-resubmit', error: 'No sitemaps are registered in Google Search Console for this property. Add a sitemap to GSC first, then retry.' };
      } else {
        const perMap = await Promise.all(sitemapUrls.map(async (sm) => {
          const r = await submitToGoogle(tokenData.access_token, siteUrl, sm);
          return { sitemapUrl: sm, submitted: r.submitted, error: r.submitted ? null : humanizeGoogleError(r.error) };
        }));
        const anyOk = perMap.some(p => p.submitted);
        googleResult = anyOk
          ? { submitted: true, method: 'sitemap-resubmit', message: `Triggered Google re-discovery by resubmitting ${perMap.filter(p => p.submitted).length} of ${perMap.length} registered sitemap(s). Google will re-fetch each sitemap and re-crawl URLs it contains, including this one if it's listed.`, sitemaps: perMap }
          : { submitted: false, method: 'sitemap-resubmit', error: perMap[0]?.error || 'Sitemap resubmit failed', sitemaps: perMap };
      }
    }

    let bingResult = null;
    let indexNowResult = null;

    // Bing Webmaster Tools — direct URL submission. Uses per-site key set via
    // /arion/bing/verify, falls back to global env var for legacy sites.
    // The Bing WMT SDK wrapper returns null (not throws) on retry exhaustion, AND the API
    // sometimes returns HTTP 200 with an error-code body like {"ErrorCode":3,"Message":"..."}.
    // Both cases must be detected to avoid falsely claiming success.
    const bingKey = getBingKeyForSite(site);
    if (bingKey) {
      try {
        const bingApi = await bingSubmitUrl(bingKey, siteUrl, url);
        if (bingApi == null) {
          bingResult = { submitted: false, error: 'Bing Webmaster Tools API key rejected or the API returned no response. Verify the key and that the site is registered in Bing Webmaster Tools.' };
        } else if (bingApi && typeof bingApi === 'object' && bingApi.ErrorCode && bingApi.ErrorCode !== 0) {
          bingResult = { submitted: false, error: `Bing rejected: ${bingApi.Message || 'error code ' + bingApi.ErrorCode}` };
        } else {
          bingResult = { submitted: true, response: bingApi };
        }
      } catch (e) {
        console.warn('[arion/search/submit-url] Bing WMT submit failed:', e.message);
        bingResult = { submitted: false, error: humanizeBingError(e.message) };
      }
    } else {
      bingResult = { submitted: false, error: 'Bing Webmaster Tools is not connected for this environment. Configure BING_WMT_API_KEY or connect Bing in Settings.' };
    }

    // IndexNow — anonymous, protocol-based submission. Reads the per-site key from
    // arion.site.indexnow_key (set by the /search/indexnow/generate-key endpoint). Also
    // logs every attempt to arion.indexnow_submission so the portal can show recent submissions.
    const indexNowKey = site.indexnow_key || null;
    const indexNowVerified = !!site.indexnow_verified_at;

    async function logIndexNowSubmission(status, responseCode, responseBody) {
      try {
        await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, siteId)
          .input('url', sql.NVarChar(500), url)
          .input('status', sql.NVarChar(20), status)
          .input('responseCode', sql.Int, responseCode)
          .input('responseBody', sql.NVarChar(1000), responseBody ? String(responseBody).slice(0, 1000) : null)
          .query(`INSERT INTO arion.indexnow_submission
                    (tenant_id, site_id, submitted_url, status, response_code, response_body)
                  VALUES (@tenantId, @siteId, @url, @status, @responseCode, @responseBody)`);
      } catch (e) {
        console.warn('[arion/search/submit-url] indexnow log insert failed:', e.message);
      }
    }

    if (!indexNowKey) {
      indexNowResult = { submitted: false, error: 'IndexNow key not configured. Generate a key on the Bing: IndexNow page to enable anonymous URL submissions to Bing, Yandex, Seznam, and Naver.' };
      await logIndexNowSubmission('no_key', null, null);
    } else if (!indexNowVerified) {
      indexNowResult = { submitted: false, error: `IndexNow key exists but has not been verified. Host ${indexNowKey}.txt at the site root, then click Verify on the IndexNow page.` };
      await logIndexNowSubmission('error', null, 'unverified key');
    } else {
      try {
        const host = site.domain;
        const keyLocation = `https://${host}/${indexNowKey}.txt`;
        const body = { host, key: indexNowKey, keyLocation, urlList: [url] };
        const inRes = await fetch('https://api.indexnow.org/indexnow', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify(body),
        });
        const text = await inRes.text().catch(() => '');
        if (inRes.status === 200 || inRes.status === 202) {
          indexNowResult = { submitted: true, status: inRes.status, engines: ['Bing', 'Yandex', 'Seznam', 'Naver'] };
          await logIndexNowSubmission('accepted', inRes.status, text);
        } else {
          indexNowResult = { submitted: false, status: inRes.status, error: text.slice(0, 300) || `HTTP ${inRes.status}` };
          await logIndexNowSubmission('rejected', inRes.status, text);
        }
      } catch (e) {
        console.warn('[arion/search/submit-url] IndexNow submit failed:', e.message);
        indexNowResult = { submitted: false, error: e.message };
        await logIndexNowSubmission('error', null, e.message);
      }
    }

    res.json({ url, google: googleResult, bing: bingResult, indexNow: indexNowResult });
  } catch (err) {
    console.error('[arion/search/submit-url]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ---------------------------------------------------------------------------
// IndexNow key management
// ---------------------------------------------------------------------------
// IndexNow is a protocol that lets site owners notify Bing, Yandex, Seznam, and Naver
// about URL changes. Flow:
//   1. Site owner generates a UUID key (we do this on POST /generate-key).
//   2. Site owner hosts {key}.txt at the site root, containing the key as plain text.
//   3. Verify — we HEAD/GET {domain}/{key}.txt and confirm the body matches the key.
//   4. Subsequent URL submissions (via /search/submit-url) use the key and the hosted
//      file location as proof of ownership.

// --- GET /arion/search/indexnow?siteId= — key status ---
router.get('/search/indexnow', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const key = site.indexnow_key || null;
    const generatedAt = site.indexnow_generated_at || null;
    const verifiedAt = site.indexnow_verified_at || null;
    const keyLocation = key ? `https://${site.domain}/${key}.txt` : null;
    res.json({
      key,
      generatedAt,
      verifiedAt,
      verified: !!verifiedAt,
      keyLocation,
      keyFileContents: key,
      host: site.domain,
    });
  } catch (err) {
    console.error('[arion/search/indexnow GET]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/search/indexnow/generate-key — generate, install, verify in one shot ---
// End-to-end enablement: generates a key, stores it, installs it on the WP site via the IA
// Plugin's /indexnow-key endpoint (admin Basic auth using wp_app_password_ref), then fetches
// {domain}/{key}.txt to confirm hosting and marks the site verified. The client just clicks
// one button — no file upload or manual config required.
router.post('/search/indexnow/generate-key', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId || req.body?.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const key = crypto.randomUUID().replace(/-/g, '');
    const now = new Date();
    const keyLocation = `https://${site.domain}/${key}.txt`;

    // 1. Store in DB (verified=false initially)
    // 2026-06-27 (Q-13) Record who rotated the IndexNow key. Migration 038
    // added updated_by_* to arion.site. consultantGrantId/consultantOrg
    // resolve to NULL until arion-api adopts consultant_grant middleware.
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('key', sql.NVarChar(64), key)
      .input('now', sql.DateTime2, now)
      .input('updatedByUserId', sql.UniqueIdentifier, req.platformUser?.userId || null)
      .input('updatedByGrantId', sql.UniqueIdentifier, req.consultantGrantId || null)
      .input('updatedByOrganization', sql.NVarChar(120), req.consultantOrg || null)
      .query(`UPDATE arion.site
              SET indexnow_key = @key,
                  indexnow_generated_at = @now,
                  indexnow_verified_at = NULL,
                  updated_by_user_id = @updatedByUserId,
                  updated_by_grant_id = @updatedByGrantId,
                  updated_by_organization = @updatedByOrganization
              WHERE tenant_id = @tenantId AND site_id = @siteId`);

    // 2. Auto-install via IA Plugin (if app password is configured)
    let installed = false;
    let installError = null;
    if (hasWpAppPassword(site)) {
      try {
        const pluginRes = await fetch(`https://${site.domain}/wp-json/intelligent-analytics/v1/indexnow-key`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: wpBasicAuth(site),
          },
          body: JSON.stringify({ key }),
          signal: AbortSignal.timeout(15_000),
        });
        if (pluginRes.ok) {
          installed = true;
        } else {
          const text = await pluginRes.text().catch(() => '');
          installError = `Plugin install returned ${pluginRes.status}: ${text.slice(0, 200)}`;
        }
      } catch (e) {
        installError = `Plugin install failed: ${e.message}`;
      }
    } else {
      installError = 'WP application password not configured for this site';
    }

    // 3. Auto-verify by fetching the key file
    let verified = false;
    let verifyError = null;
    let verifyStatus = null;
    if (installed) {
      try {
        // Small delay for any caching to settle
        await new Promise(r => setTimeout(r, 1000));
        const vr = await fetch(keyLocation, { method: 'GET', signal: AbortSignal.timeout(10_000) });
        verifyStatus = vr.status;
        const body = (await vr.text().catch(() => '')).trim();
        if (vr.ok && body === key) {
          verified = true;
          await pool.request()
            .input('tenantId', sql.UniqueIdentifier, tenantId)
            .input('siteId', sql.UniqueIdentifier, siteId)
            .input('now', sql.DateTime2, new Date())
            .query('UPDATE arion.site SET indexnow_verified_at = @now WHERE tenant_id = @tenantId AND site_id = @siteId');
        } else {
          verifyError = vr.ok
            ? `Key file served, but content did not match. Got "${body.slice(0, 60)}".`
            : `Key file not reachable: HTTP ${vr.status}`;
        }
      } catch (e) {
        verifyError = `Verification fetch failed: ${e.message}`;
      }
    }

    res.json({
      key,
      keyLocation,
      keyFileContents: key,
      host: site.domain,
      generatedAt: now.toISOString(),
      installed,
      installError,
      verified,
      verifiedAt: verified ? new Date().toISOString() : null,
      verifyError,
      verifyStatus,
      // If install+verify both succeeded, the client is fully enabled and the UI can
      // show a single "Active" state. If either failed, fall back to manual instructions.
      autoEnabled: installed && verified,
    });
  } catch (err) {
    console.error('[arion/search/indexnow/generate-key]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/search/indexnow/verify — confirm {key}.txt is hosted at site root ---
// Fetches https://{domain}/{key}.txt and confirms the response body equals the stored key.
// Marks indexnow_verified_at on success. Returns the HTTP status and body excerpt on failure.
router.post('/search/indexnow/verify', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId || req.body?.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const key = site.indexnow_key;
    if (!key) return res.status(400).json({ error: { code: 'NO_KEY', message: 'No IndexNow key generated for this site yet', status: 400 } });
    const keyLocation = `https://${site.domain}/${key}.txt`;
    let status, bodyText = '', verified = false, errorMessage = null;
    try {
      const fetchRes = await fetch(keyLocation, { method: 'GET', signal: AbortSignal.timeout(10_000) });
      status = fetchRes.status;
      bodyText = (await fetchRes.text().catch(() => '')).trim();
      if (fetchRes.ok) {
        if (bodyText === key) {
          verified = true;
        } else {
          errorMessage = `File fetched but content does not match the key. Expected "${key}" but got "${bodyText.slice(0, 100)}".`;
        }
      } else {
        errorMessage = `Key file not reachable — HTTP ${status}. Confirm the file is hosted at ${keyLocation} and publicly accessible.`;
      }
    } catch (e) {
      errorMessage = `Network error while fetching key file: ${e.message}. Confirm ${keyLocation} is reachable.`;
    }
    if (verified) {
      const now = new Date();
      await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('now', sql.DateTime2, now)
        .query('UPDATE arion.site SET indexnow_verified_at = @now WHERE tenant_id = @tenantId AND site_id = @siteId');
      res.json({ verified: true, verifiedAt: now.toISOString(), keyLocation, status });
    } else {
      res.json({ verified: false, error: errorMessage, keyLocation, status, bodyExcerpt: bodyText.slice(0, 200) });
    }
  } catch (err) {
    console.error('[arion/search/indexnow/verify]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- DELETE /arion/search/indexnow?siteId= — remove the key ---
router.delete('/search/indexnow', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    // Best-effort: ask the plugin to stop serving the key file too
    let appPwBasic = null;
    try { appPwBasic = wpBasicAuth(site); } catch (e) { console.warn('[arion/search/indexnow DELETE] plugin cleanup skipped:', e.message); }
    if (appPwBasic) {
      fetch(`https://${site.domain}/wp-json/intelligent-analytics/v1/indexnow-key`, {
        method: 'DELETE',
        headers: { Authorization: appPwBasic },
        signal: AbortSignal.timeout(10_000),
      }).catch(e => console.warn('[arion/search/indexnow DELETE] plugin cleanup failed:', e.message));
    }
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query('UPDATE arion.site SET indexnow_key = NULL, indexnow_generated_at = NULL, indexnow_verified_at = NULL WHERE tenant_id = @tenantId AND site_id = @siteId');
    res.json({ deleted: true });
  } catch (err) {
    console.error('[arion/search/indexnow DELETE]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/search/indexnow/submissions?siteId=&limit=20 — recent submission log ---
router.get('/search/indexnow/submissions', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const limit = Math.min(parseInt(req.query.limit, 10) || 20, 200);
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('limit', sql.Int, limit)
      .query(`SELECT TOP (@limit) submission_id, submitted_url, submitted_at, status, response_code
              FROM arion.indexnow_submission
              WHERE tenant_id = @tenantId AND site_id = @siteId
              ORDER BY submitted_at DESC`);
    res.json({
      submissions: (r.recordset || []).map(row => ({
        submissionId: row.submission_id,
        url: row.submitted_url,
        submittedAt: row.submitted_at,
        status: row.status,
        responseCode: row.response_code,
      })),
    });
  } catch (err) {
    // If migration 006 hasn't run yet, the table won't exist — return empty list gracefully
    if (err && String(err.message).includes('Invalid object name')) {
      return res.json({ submissions: [], migrationPending: true });
    }
    console.error('[arion/search/indexnow/submissions]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/search/sitemaps?siteId=&provider=google|bing ---
router.get('/search/sitemaps', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const provider = (req.query.provider || 'google').toLowerCase();
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    let sitemaps = [];

    if (provider === 'google') {
      const refreshToken = siteSearchToken(site);
      if (!refreshToken) return res.json({ provider, sitemaps: [], error: 'Google not connected' });
      const tokenData = await getAccessToken(refreshToken).catch(() => null);
      if (!tokenData) return res.json({ provider, sitemaps: [], error: 'Failed to get access token' });
      const resolvedProperty = await resolveGscProperty(tokenData.access_token, site.domain, site.gsc_site_url);
      const siteUrl = encodeURIComponent(resolvedProperty);
      try {
        const apiRes = await fetch('https://www.googleapis.com/webmasters/v3/sites/' + siteUrl + '/sitemaps', {
          headers: { Authorization: 'Bearer ' + tokenData.access_token },
        });
        if (apiRes.ok) {
          const data = await apiRes.json();
          sitemaps = (data.sitemap || []).map(s => ({
            url: s.path || '', type: s.type || null, lastSubmitted: s.lastSubmitted || null,
            isPending: s.isPending || false, isSitemapsIndex: s.isSitemapsIndex || false,
            warnings: s.warnings || 0, errors: s.errors || 0,
          }));
        } else {
          console.warn('[arion/search/sitemaps] Google API error:', apiRes.status);
        }
      } catch (e) {
        console.warn('[arion/search/sitemaps] Google API call failed:', e.message);
      }
    } else if (provider === 'bing') {
      const bingKey = getBingKeyForSite(site);
      if (!bingKey) return res.json({ provider, sitemaps: [], error: 'Bing not connected for this site' });
      const siteUrl = site.bing_site_url || ('https://' + site.domain);
      try {
        const data = await bingGetSitemaps(bingKey, siteUrl);
        if (data && Array.isArray(data)) {
          sitemaps = data.map(s => ({
            url: s.Url || '', type: s.SitemapType || null, lastSubmitted: s.LastSubmittedDate || null,
            status: s.Status || null, urlCount: s.UrlCount ?? null, errorCount: s.ErrorCount ?? null,
          }));
        }
      } catch (e) {
        console.warn('[arion/search/sitemaps] Bing API call failed:', e.message);
      }
    } else {
      return res.status(400).json({ error: { code: 'INVALID_PROVIDER', message: 'provider must be google or bing', status: 400 } });
    }

    res.json({ provider, sitemaps });
  } catch (err) {
    console.error('[arion/search/sitemaps]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ---------------------------------------------------------------------------
// Bing Webmaster Tools — Phase 2
// ---------------------------------------------------------------------------
// Per-site API key stored in arion.site.bing_api_key (set by POST /arion/bing/verify).
// All Bing callers prefer the per-site key, falling back to process.env.BING_WMT_API_KEY
// so existing env-var-based flows keep working when a site hasn't connected yet.
function getBingKeyForSite(site) {
  return site?.bing_api_key || process.env.BING_WMT_API_KEY || null;
}

// --- POST /arion/bing/verify?siteId= — verify a Bing WMT API key and store it ---
router.post('/bing/verify', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId || req.body?.siteId;
  const { apiKey, siteUrl } = req.body || {};
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  if (!apiKey || !apiKey.trim()) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'apiKey required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const host = site.domain;
    const verification = await bingVerifyKey(apiKey.trim(), host);
    if (!verification.valid) {
      return res.json({ verified: false, error: verification.error, detail: verification.body || null });
    }
    // Decide which Bing siteUrl to store. Prefer the matched one, else the provided siteUrl,
    // else construct https://<domain>/
    const resolvedSiteUrl = verification.siteMatches?.Url || verification.siteMatches?.url || siteUrl || ('https://' + host + '/');
    const matched = !!verification.siteMatches;
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('key', sql.NVarChar(200), apiKey.trim())
      .input('siteUrl', sql.NVarChar(300), resolvedSiteUrl)
      .input('now', sql.DateTime2, new Date())
      .query(`UPDATE arion.site
              SET bing_api_key = @key, bing_site_url = @siteUrl, bing_connected = 1, bing_connected_at = @now
              WHERE tenant_id = @tenantId AND site_id = @siteId`);
    res.json({
      verified: true,
      matchedSite: matched,
      siteUrl: resolvedSiteUrl,
      siteCount: verification.sites?.length || 0,
      warning: matched ? null : `Key is valid but none of the ${verification.sites?.length || 0} registered sites match "${host}". Add ${host} in Bing Webmaster Tools before live data will flow.`,
    });
  } catch (err) {
    console.error('[arion/bing/verify]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/bing/auto-connect?siteId= ---
// One-click agency-mode flow. Uses the master Bing account's API key (from
// BING_WMT_API_KEY env) to add the client's site under the master account,
// then writes a Bing verification CNAME via the Hostinger DNS API, polls until
// Bing marks the site verified, and persists the connection on the site row.
// Client-facing: no key paste, no copy-and-paste. Just Connect → Active.
router.post('/bing/auto-connect', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId || req.body?.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  const masterKey = process.env.BING_WMT_API_KEY;
  if (!masterKey) return res.status(503).json({ error: { code: 'NOT_CONFIGURED', message: 'Bing master API key not configured', status: 503 } });

  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.domain) return res.status(400).json({ error: { code: 'NO_DOMAIN', message: 'Site has no domain', status: 400 } });

    const siteUrl = 'https://' + site.domain + '/';

    // Step 1: add the site to the master Bing account (idempotent)
    const addRes = await bingAddSite(masterKey, siteUrl);
    if (!addRes.ok) {
      return res.json({ connected: false, stage: 'add_site', error: addRes.error });
    }

    // Step 2: look up the site entry to get the per-site DnsVerificationCode
    let entry = await bingGetSiteEntry(masterKey, siteUrl);
    if (!entry) {
      // Sometimes Bing takes a moment after AddSite before the entry is visible — retry once
      await new Promise(r => setTimeout(r, 2000));
      entry = await bingGetSiteEntry(masterKey, siteUrl);
    }
    if (!entry) return res.json({ connected: false, stage: 'lookup', error: 'Site not found in master account after AddSite. Try again in a moment.' });

    // Short-circuit if already verified (re-connect case)
    if (entry.IsVerified) {
      await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('siteUrl', sql.NVarChar(300), entry.Url || siteUrl)
        .input('now', sql.DateTime2, new Date())
        .query(`UPDATE arion.site
                SET bing_api_key = NULL, bing_site_url = @siteUrl, bing_connected = 1, bing_connected_at = @now
                WHERE tenant_id = @tenantId AND site_id = @siteId`);
      return res.json({ connected: true, alreadyVerified: true, siteUrl: entry.Url || siteUrl });
    }

    // Step 3: parse the DNS verification code. Bing returns it as "<hex>.<domain>".
    // We split that into { subdomain, host } so Hostinger's DNS API can add the CNAME.
    const dnsCode = entry.DnsVerificationCode || '';
    const dotIdx = dnsCode.indexOf('.');
    const subdomain = dotIdx > 0 ? dnsCode.slice(0, dotIdx) : dnsCode;
    if (!subdomain) return res.json({ connected: false, stage: 'parse_code', error: 'Bing did not return a DnsVerificationCode' });

    // Step 4: write the CNAME via Hostinger DNS API. Use overwrite=true so a re-click
    // after a previous successful write is idempotent — Hostinger would otherwise
    // reject with 4008 (record already exists).
    const dnsResult = await createDnsRecords(site.domain, [{ type: 'CNAME', name: subdomain, content: 'verify.bing.com.', ttl: 300 }], true);
    if (!dnsResult.ok) {
      return res.json({
        connected: false,
        stage: 'dns_write',
        error: dnsResult.error || 'Hostinger DNS write failed',
        hostingerStatus: dnsResult.status || null,
        dnsRecordNeeded: { type: 'CNAME', name: subdomain, content: 'verify.bing.com.' },
      });
    }

    // Return immediately — we've written the DNS record and Bing will verify
    // async. Client polls /arion/bing/check-verification to detect completion.
    // This avoids the portal's 20s request timeout while Bing takes 30s-5min
    // to propagate DNS and run its verification check.
    res.json({
      connected: false,
      pending: true,
      stage: 'dns_written',
      siteUrl,
      dnsRecord: { type: 'CNAME', name: subdomain, content: 'verify.bing.com.' },
      message: 'DNS verification record written. Bing is checking now — this usually takes 30-90 seconds.',
    });
  } catch (err) {
    console.error('[arion/bing/auto-connect]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/bing/check-verification?siteId= ---
// Single-shot "is Bing done verifying yet?" check. Designed for client-side
// polling. Returns quickly so portal fetches don't time out.
router.post('/bing/check-verification', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId || req.body?.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  const masterKey = process.env.BING_WMT_API_KEY;
  if (!masterKey) return res.status(503).json({ error: { code: 'NOT_CONFIGURED', message: 'Bing master API key not configured', status: 503 } });

  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const siteUrl = 'https://' + site.domain + '/';
    const entry = await bingGetSiteEntry(masterKey, siteUrl);
    if (!entry) return res.json({ connected: false, pending: true, found: false });
    if (!entry.IsVerified) return res.json({ connected: false, pending: true, found: true });
    // Verified — persist and flip the DB flag
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('siteUrl', sql.NVarChar(300), entry.Url || siteUrl)
      .input('now', sql.DateTime2, new Date())
      .query(`UPDATE arion.site
              SET bing_api_key = NULL, bing_site_url = @siteUrl, bing_connected = 1, bing_connected_at = @now
              WHERE tenant_id = @tenantId AND site_id = @siteId`);
    res.json({ connected: true, siteUrl: entry.Url || siteUrl });
  } catch (err) {
    console.error('[arion/bing/check-verification]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/bing/status?siteId= ---
router.get('/bing/status', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    res.json({
      connected: !!site.bing_connected && !!site.bing_api_key,
      siteUrl: site.bing_site_url || null,
      connectedAt: site.bing_connected_at || null,
      usingFallbackKey: !site.bing_api_key && !!process.env.BING_WMT_API_KEY,
    });
  } catch (err) {
    console.error('[arion/bing/status]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/bing/disconnect?siteId= ---
router.post('/bing/disconnect', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId || req.body?.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query(`UPDATE arion.site SET bing_api_key = NULL, bing_site_url = NULL, bing_connected = 0, bing_connected_at = NULL
              WHERE tenant_id = @tenantId AND site_id = @siteId`);
    res.json({ disconnected: true });
  } catch (err) {
    console.error('[arion/bing/disconnect]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/bing/performance?siteId=&period=30|90 ---
// Gates on arion.site.bing_connected — the DB flag flipped by /bing/auto-connect
// when Bing finishes verifying ownership. This keeps the Settings "Not connected"
// state and IA Insights observations in sync: IA Insights will say "Connect Bing"
// until the user connects AND Bing verifies, and will light up automatically the
// next time IAInsightsReports re-fetches after bing_connected=1 is persisted.
router.get('/bing/performance', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const period = [30, 90, 365].includes(parseInt(req.query.period, 10)) ? parseInt(req.query.period, 10) : 30;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.bing_connected) return res.json({ connected: false, period, summary: null, dailyBreakdown: [] });
    const key = getBingKeyForSite(site);
    if (!key) return res.json({ connected: false, period, summary: null, dailyBreakdown: [] });
    const bingSiteUrl = site.bing_site_url || ('https://' + site.domain);
    const data = await bingGetRankAndTrafficStats(key, bingSiteUrl, period);
    if (!data) return res.json({ connected: true, period, error: 'no_data', summary: null, dailyBreakdown: [] });
    res.json({ connected: true, period, summary: data.summary, dailyBreakdown: data.dailyBreakdown });
  } catch (err) {
    console.error('[arion/bing/performance]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/bing/queries?siteId=&period=30|90 ---
router.get('/bing/queries', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.bing_connected) return res.json({ connected: false, queries: [] });
    const key = getBingKeyForSite(site);
    if (!key) return res.json({ connected: false, queries: [] });
    const bingSiteUrl = site.bing_site_url || ('https://' + site.domain);
    // The searches the site already shows up for (GetQueryStats). Keyword
    // research for a new phrase is GetKeywordStats, called with that phrase by
    // POST /seo/keywords/research (lib/seoOwn/keywordResearchFree.js).
    const queries = await bingGetTopQueries(key, bingSiteUrl, 25);
    res.json({ connected: true, queries: queries || [] });
  } catch (err) {
    console.error('[arion/bing/queries]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/search/bing/stats?siteId= — crawl stats + submission quota ---
// Surfaces the meaningful Bing data that Google doesn't expose publicly:
// crawl activity (200s/301s/404s/500s/robots.txt hits) and URL submission quota.
router.get('/search/bing/stats', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const bingKey = getBingKeyForSite(site);
    if (!bingKey) return res.json({ connected: false, error: 'Bing Webmaster Tools not connected' });
    const siteUrl = site.bing_site_url || ('https://' + site.domain);
    const [crawl, quota] = await Promise.all([
      bingGetCrawlStats(bingKey, siteUrl).catch(() => null),
      bingGetUrlSubmissionQuota(bingKey, siteUrl).catch(() => null),
    ]);

    // Crawl stats: Bing returns an array of daily rows. Sum recent activity for summary.
    let crawlSummary = null;
    const crawlRows = crawl?.d || crawl || [];
    if (Array.isArray(crawlRows) && crawlRows.length > 0) {
      const recent = crawlRows.slice(0, 30);
      crawlSummary = {
        days: recent.length,
        totalCrawled: recent.reduce((s, r) => s + (r.CrawledPages || r.Total || 0), 0),
        http2xx: recent.reduce((s, r) => s + (r.Http2xx || 0), 0),
        http301: recent.reduce((s, r) => s + (r.Http301 || 0), 0),
        http404: recent.reduce((s, r) => s + (r.Http404 || 0), 0),
        http5xx: recent.reduce((s, r) => s + (r.Http5xx || 0), 0),
        robotsDenied: recent.reduce((s, r) => s + (r.RobotsTxtHits || 0), 0),
        malwareDetected: recent.reduce((s, r) => s + (r.Malware || 0), 0),
        dailySeries: recent.map(r => ({
          date: r.Date || r.date || null,
          crawled: r.CrawledPages || r.Total || 0,
          http2xx: r.Http2xx || 0,
          http404: r.Http404 || 0,
          http5xx: r.Http5xx || 0,
        })),
      };
    }

    // Quota: Bing returns counts of remaining daily/monthly URL submissions
    let quotaSummary = null;
    const quotaData = quota?.d || quota || null;
    if (quotaData && typeof quotaData === 'object') {
      quotaSummary = {
        dailyRemaining: quotaData.DailyQuota ?? null,
        monthlyRemaining: quotaData.MonthlyQuota ?? null,
      };
    }

    res.json({ connected: true, crawl: crawlSummary, quota: quotaSummary });
  } catch (err) {
    console.error('[arion/search/bing/stats]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/search/core-web-vitals?siteId= ---
// Feature arion_search_core_web_vitals (middleware/arionRouteFeatures.js).
// Reads the stored PageSpeed results (real-visitor field data first, the lab
// test when Google has too few visitors): lib/seoOwn/coreWebVitals.js. The live
// Chrome UX Report call it replaces needed a key that was never configured,
// so the page printed "--" for every site (scope section 6, item 2).
router.get('/search/core-web-vitals', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const { readCoreWebVitals } = await import('../lib/seoOwn/coreWebVitals.js');
    const out = await readCoreWebVitals(pool, { tenantId, siteId });
    res.json({ ...out, domain: site.domain || null });
  } catch (err) {
    console.error('[arion/search/core-web-vitals]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ---------------------------------------------------------------------------
// Business Routes — Google Business Profile (Phase 1)
// ---------------------------------------------------------------------------

// Helper: get the site row + resolved GBP location name. Persists the resolved
// name to arion.site.gbp_location_name on first resolution so subsequent calls skip
// the accounts→locations discovery round-trip.
// v2.0.13 — SECURITY: Removed unsafe auto-resolution that picked the
// first location from accounts[0].locations[0]. If no location has been
// explicitly selected for this site, return 'gbp_location_not_selected'
// so the Portal renders the location-picker instead of pulling random data.
async function getGbpContext(pool, tenantId, siteId) {
  const site = await getSiteForTenant(pool, tenantId, siteId);
  if (!site) return { error: 'site_not_found', status: 404 };
  if (!site.gbp_connected) return { error: 'not_connected', site };
  const refreshToken = siteRefreshToken(site);
  if (!refreshToken) return { error: 'not_connected', site };
  const locationName = site.gbp_location_name || null;
  if (!locationName) return { error: 'gbp_location_not_selected', site };
  return { site, refreshToken, locationName };
}

// A brand-new listing is CONNECTED but has no reviews/posts/performance
// until Google verifies it — reporting that state as an error made every
// sub-page claim "Not Connected" minutes after a successful create
// (walkthrough catch 2026-07-22). Reads the is_verified flag the sync
// keeps current (T5).
async function gbpListingUnverified(pool, tenantId, locationName) {
  try {
    const locId = String(locationName || '').split('/').pop();
    if (!locId) return false;
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('locId', sql.NVarChar(80), locId)
      .query('SELECT is_verified FROM arion.business_location WHERE tenant_id=@tenantId AND gbp_location_id=@locId');
    return r.recordset.length > 0 && r.recordset[0].is_verified === false;
  } catch { return false; }
}

// --- GET /arion/business?siteId= ---
// Live GBP profile + 30-day performance metrics.
router.get('/business', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    // This used to ENUMERATE three specific errors:
    //     not_connected / gbp_auth_expired / location_not_found
    // and missed the fourth that getGbpContext:5078 can return —
    // 'gbp_location_not_selected'. When a site has no gbp_location_name the
    // enumeration matched nothing, execution fell through, and
    // gbpFetchInfo(undefined, undefined) threw a TypeError -> HTTP 500.
    //
    // That is Rolling In It's live state today: their site has no selected GBP
    // location, so this endpoint 500s every time their Business tab loads.
    //
    // Every one of the other ten getGbpContext call sites already uses the
    // generic `if (ctx.error)` guard (see :5153, :5172, :5204, ...). This was
    // the lone outlier, and enumerating a set that a helper can grow is exactly
    // how that outlier became a 500. Match the established pattern so a new
    // error value can never fall through again.
    if (true) {
      // DEV ONLY (ARION_DEMO_DATA) — see /search/performance for the rationale.
      if (demoDataEnabled()) {
        const site = await getSiteForTenant(pool, tenantId, siteId);
        if (site && demoShouldServe(site)) {
          const demo = await demoGbp(pool, site);
          if (demo) return res.json(demo);
        }
      }
    }
    if (ctx.error) {
      return res.json({
        connected: !['not_connected', 'site_not_found'].includes(ctx.error),
        error: ctx.error,
      });
    }

    // Parallel: fetch business info + performance metrics
    const [infoRes, perfRes] = await Promise.all([
      gbpFetchInfo(ctx.refreshToken, ctx.locationName),
      gbpFetchPerformance(ctx.refreshToken, ctx.locationName, 30),
    ]);

    if (infoRes?.error) {
      return res.json({ connected: true, error: infoRes.error });
    }

    const loc = infoRes.location;
    const business = {
      name: loc.title || null,
      phone: loc.phoneNumbers?.primaryPhone || null,
      address: gbpFormatAddress(loc.storefrontAddress), // null-or-string, never "null" text
      website: loc.websiteUri || null,
      primaryCategory: loc.categories?.primaryCategory?.displayName || null,
      description: loc.profile?.description || null,
      regularHours: loc.regularHours || null,
      specialHours: loc.specialHours || null,
      locationName: infoRes.locationName,
    };

    let metrics = null, dailyBreakdown = [];
    if (perfRes && !perfRes.error && perfRes.data) {
      const sum = gbpSummarizePerf(perfRes.data);
      metrics = {
        impressions: sum.impressions,
        impressionsDesktopMaps: sum.impressionsDesktopMaps,
        impressionsDesktopSearch: sum.impressionsDesktopSearch,
        impressionsMobileMaps: sum.impressionsMobileMaps,
        impressionsMobileSearch: sum.impressionsMobileSearch,
        calls: sum.calls,
        websiteClicks: sum.websiteClicks,
        directionsRequests: sum.directionsRequests,
        conversations: sum.conversations,
        bookings: sum.bookings,
      };
      dailyBreakdown = sum.dailyBreakdown;
    }

    res.json({ connected: true, business, metrics, dailyBreakdown });
  } catch (err) {
    console.error('[arion/business]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/business/reviews?siteId= ---
router.get('/business/reviews', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    // DEV ONLY (ARION_DEMO_DATA) — see /search/performance for the rationale.
    if (demoDataEnabled()) {
      const siteForDemo = await getSiteForTenant(pool, tenantId, siteId);
      if (siteForDemo && demoShouldServe(siteForDemo)) {
        const demo = await demoGbpReviews(pool, siteForDemo);
        if (demo) return res.json(demo);
      }
    }
    if (ctx.error) {
      return res.json({ connected: !['not_connected','site_not_found'].includes(ctx.error), error: ctx.error });
    }
    const r = await gbpFetchReviews(ctx.refreshToken, ctx.locationName);
    if (r?.error) {
      if (await gbpListingUnverified(pool, tenantId, ctx.locationName)) {
        return res.json({ connected: true, pendingVerification: true, totalReviewCount: 0, averageRating: 0, reviews: [] });
      }
      return res.json({ connected: true, error: r.error, totalReviewCount: 0, averageRating: 0, reviews: [] });
    }
    res.json({ connected: true, totalReviewCount: r.totalReviewCount, averageRating: r.averageRating, reviews: r.reviews });
  } catch (err) {
    console.error('[arion/business/reviews]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/business/insights?siteId=&period=30|90 ---
router.get('/business/insights', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const period = [30, 90].includes(parseInt(req.query.period, 10)) ? parseInt(req.query.period, 10) : 30;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.json({ connected: !['not_connected','site_not_found'].includes(ctx.error), error: ctx.error });
    const perf = await gbpFetchPerformance(ctx.refreshToken, ctx.locationName, period);
    if (perf?.error) {
      if (await gbpListingUnverified(pool, tenantId, ctx.locationName)) {
        return res.json({ connected: true, pendingVerification: true, period });
      }
      return res.json({ connected: true, error: perf.error, period });
    }
    const sum = gbpSummarizePerf(perf.data);
    res.json({
      connected: true,
      period,
      totals: {
        impressions: sum.impressions,
        calls: sum.calls,
        websiteClicks: sum.websiteClicks,
        directionsRequests: sum.directionsRequests,
        conversations: sum.conversations,
        bookings: sum.bookings,
      },
      dailyBreakdown: sum.dailyBreakdown,
    });
  } catch (err) {
    console.error('[arion/business/insights]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/business/qanda?siteId= ---
router.get('/business/qanda', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.json({ connected: !['not_connected','site_not_found'].includes(ctx.error), error: ctx.error, questions: [] });
    const q = await gbpFetchQuestions(ctx.refreshToken, ctx.locationName);
    if (q?.error) return res.json({ connected: true, error: q.error, questions: [] });
    res.json({ connected: true, questions: q.questions });
  } catch (err) {
    console.error('[arion/business/qanda]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- PATCH /arion/business/update?siteId= ---
// Body: { name?, phone?, website?, description?, regularHours?, specialHours? }
router.patch('/business/update', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.status(400).json({ error: { code: ctx.error.toUpperCase(), message: ctx.error, status: 400 } });

    const { name, phone, website, description, regularHours, specialHours } = req.body || {};
    const updates = {};
    const maskParts = [];
    if (name !== undefined) { updates.title = name; maskParts.push('title'); }
    if (phone !== undefined) { updates.phoneNumbers = { primaryPhone: phone }; maskParts.push('phoneNumbers.primaryPhone'); }
    if (website !== undefined) {
      // Auto-UTM on the profile's website link — see the note on
      // /gbp/create-listing above. SPARK-owning tenants only; never
      // double-tagged; a link the client tagged themselves is untouched.
      const ownsSpark = await tenantOwnsService(tenantId, 'spark');
      updates.websiteUri = maybeTagGbpWebsite(website, { ownsSpark });
      maskParts.push('websiteUri');
    }
    if (description !== undefined) { updates.profile = { description }; maskParts.push('profile.description'); }
    if (regularHours !== undefined) { updates.regularHours = regularHours; maskParts.push('regularHours'); }
    if (specialHours !== undefined) { updates.specialHours = specialHours; maskParts.push('specialHours'); }
    if (maskParts.length === 0) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'No fields to update', status: 400 } });

    const r = await gbpPatchInfo(ctx.refreshToken, ctx.locationName, maskParts.join(','), updates);
    if (r.error) return res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: r.error, status: 502 } });
    res.json({ ok: true, location: r.location });
  } catch (err) {
    console.error('[arion/business/update]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/business/reviews/:reviewId/reply?siteId= ---
router.post('/business/reviews/:reviewId/reply', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const reviewId = req.params.reviewId;
  const { comment } = req.body || {};
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  if (!comment || !comment.trim()) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'comment required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.status(400).json({ error: { code: ctx.error.toUpperCase(), message: ctx.error, status: 400 } });
    const r = await gbpReplyToReview(ctx.refreshToken, ctx.locationName, reviewId, comment.trim());
    if (r.error) return res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: r.error, status: 502 } });
    res.json({ ok: true, reply: r.reply });
  } catch (err) {
    console.error('[arion/business/reviews/reply]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/business/reviews/:reviewId/draft-reply?siteId= ---
// AI-drafts a brand-voice reply, metered on the tenant wallet
// (my_brand.review_reply, 1cr). Review text comes from the body so we don't
// re-fetch the whole list. Does NOT post to Google — returns a draft the
// owner edits and submits via the existing reply route.
router.post('/business/reviews/:reviewId/draft-reply', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const reviewId = req.params.reviewId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  const { reviewerName, starRating, comment } = req.body || {};
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const out = await draftReviewReply({
      pool, tenantId, userId: req.platformUser?.userId || null,
      review: { reviewId, reviewerName, starRating, comment },
      // The owner's own button keeps the pre-flip fallback; the job does not.
      unmeteredFallback: true,
    });
    if (out.ok) return res.json({ draft: out.draft, credits_charged: out.creditsCharged });
    if (out.code === 'insufficient_credits') {
      return res.status(402).json({ error: { code: 'insufficient_credits', message: out.message, balance: out.balance, required: out.required, status: 402 } });
    }
    if (out.code === 'not_configured') {
      return res.status(503).json({ error: { code: 'NOT_CONFIGURED', message: 'AI drafting is not configured', status: 503 } });
    }
    return res.status(502).json({ error: { code: 'DRAFT_FAILED', message: out.message || out.code, status: 502 } });
  } catch (err) {
    console.error('[arion/business/reviews/draft-reply]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// GET/PUT /arion/business/reviews/auto-reply were deleted (ARGUS employees
// phase 1, §G.2). The switch, the mode and "answer N stars and up by itself"
// are ARION's Reviews role now, written only through
// platform-api PUT /me/team/jobs/arion.reviews. The replies themselves
// wait in Needs you: routes/arion/reviewReplies.js.

// --- GET /arion/business/media?siteId=  (photos) ---
router.get('/business/media', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.json({ connected: !['not_connected','site_not_found'].includes(ctx.error), error: ctx.error, media: [] });
    const r = await gbpFetchMedia(ctx.refreshToken, ctx.locationName);
    if (r?.error) {
      if (await gbpListingUnverified(pool, tenantId, ctx.locationName)) return res.json({ connected: true, pendingVerification: true, media: [] });
      return res.json({ connected: true, error: r.error, media: [] });
    }
    res.json({ connected: true, media: r.media });
  } catch (err) {
    console.error('[arion/business/media:get]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/business/media?siteId=  { sourceUrl, category? } ---
router.post('/business/media', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  const sourceUrl = String(req.body?.sourceUrl || '').trim();
  const category = String(req.body?.category || 'ADDITIONAL').toUpperCase();
  if (!/^https?:\/\//.test(sourceUrl)) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'sourceUrl (public https URL) required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.status(409).json({ error: { code: 'NOT_CONNECTED', message: ctx.error, status: 409 } });
    const r = await gbpCreateMedia(ctx.refreshToken, ctx.locationName, sourceUrl, category);
    if (r?.error) {
      if (/Google API 404/.test(String(r.error))) return res.status(409).json({ error: { code: 'LISTING_PROPAGATING', message: 'Google is still activating your new listing — photos unlock within a few hours (and after verification).', status: 409 } });
      return res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: r.error, status: 502 } });
    }
    res.json({ ok: true, media: r.media });
  } catch (err) {
    console.error('[arion/business/media:post]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- DELETE /arion/business/media/:mediaId?siteId= ---
router.delete('/business/media/:mediaId', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const mediaId = req.params.mediaId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.status(409).json({ error: { code: 'NOT_CONNECTED', message: ctx.error, status: 409 } });
    const r = await gbpDeleteMedia(ctx.refreshToken, ctx.locationName, mediaId);
    if (r?.error) return res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: r.error, status: 502 } });
    res.status(204).end();
  } catch (err) {
    console.error('[arion/business/media:delete]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- DELETE /arion/business/reviews/:reviewId/reply?siteId= ---
router.delete('/business/reviews/:reviewId/reply', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const reviewId = req.params.reviewId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.status(400).json({ error: { code: ctx.error.toUpperCase(), message: ctx.error, status: 400 } });
    const r = await gbpDeleteReviewReply(ctx.refreshToken, ctx.locationName, reviewId);
    if (r.error) return res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: r.error, status: 502 } });
    res.json({ ok: true });
  } catch (err) {
    console.error('[arion/business/reviews/reply:delete]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/business/posts/create?siteId= ---
router.post('/business/posts/create', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.status(400).json({ error: { code: ctx.error.toUpperCase(), message: ctx.error, status: 400 } });
    // Convenience: an `imageUrl` (Design Studio export / Media Library asset,
    // publicly reachable) becomes a PHOTO media entry. Explicit `media` wins.
    const body = { ...(req.body || {}) };
    const imageUrl = String(body.imageUrl || '').trim();
    delete body.imageUrl;
    if (!body.media && /^https?:\/\//.test(imageUrl)) {
      body.media = [{ mediaFormat: 'PHOTO', sourceUrl: imageUrl }];
    }
    const r = await gbpCreateLocalPost(ctx.refreshToken, ctx.locationName, body);
    if (r.error) {
      if (/Google API 404/.test(String(r.error))) return res.status(409).json({ error: { code: 'LISTING_PROPAGATING', message: 'Google is still activating your new listing — posting unlocks within a few hours (and after verification).', status: 409 } });
      return res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: r.error, status: 502 } });
    }
    res.json({ ok: true, post: r.post });
  } catch (err) {
    console.error('[arion/business/posts/create]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- DELETE /arion/business/posts/:postId?siteId= ---
router.delete('/business/posts/:postId', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const postId = req.params.postId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.status(400).json({ error: { code: ctx.error.toUpperCase(), message: ctx.error, status: 400 } });
    const r = await gbpDeleteLocalPost(ctx.refreshToken, ctx.locationName, postId);
    if (r.error) return res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: r.error, status: 502 } });
    res.json({ ok: true });
  } catch (err) {
    console.error('[arion/business/posts/delete]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/business/qanda/:questionId/answer?siteId= ---
router.post('/business/qanda/:questionId/answer', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const questionId = req.params.questionId;
  const { text } = req.body || {};
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  if (!text || !text.trim()) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'text required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.status(400).json({ error: { code: ctx.error.toUpperCase(), message: ctx.error, status: 400 } });
    const r = await gbpAnswerQuestion(ctx.refreshToken, ctx.locationName, questionId, text.trim());
    if (r.error) return res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: r.error, status: 502 } });
    res.json({ ok: true, answer: r.answer });
  } catch (err) {
    console.error('[arion/business/qanda/answer]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/business/overview?siteId=&provider=google|bing|apple ---
router.get('/business/overview', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const provider = (req.query.provider || 'google').toLowerCase();
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    let connected = false;
    if (provider === 'google') connected = site.gbp_connected ? true : false;
    else if (provider === 'apple') connected = site.apple_claimed ? true : false;

    let profile = nullProfile(connected);

    if (provider === 'google' && connected) {
      try {
        const gbpRes = await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, siteId)
          .query('SELECT * FROM arion.gbp_profile WHERE tenant_id = @tenantId AND site_id = @siteId');
        const row = gbpRes.recordset[0];
        if (row) {
          profile = { connected: true, editable: true, displayName: row.business_name || null, primaryCategory: row.categories || null, websiteUrl: row.website || null, mapsUrl: null, phone: row.phone || null, address: row.address || null, hours: row.hours || null, resourceUrl: null, integration: null };
        }
      } catch (e) { console.warn('[arion/business/overview] gbp_profile query failed:', e.message); }
    }

    res.json({ site: toSiteSummary(site), provider, profile });
  } catch (err) {
    console.error('[arion/business/overview]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/business/posts?siteId= ---  (Phase 1: live API)
router.get('/business/posts', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.json({ connected: !['not_connected','site_not_found'].includes(ctx.error), error: ctx.error, posts: [] });
    const r = await gbpFetchLocalPosts(ctx.refreshToken, ctx.locationName);
    if (r?.error) {
      if (await gbpListingUnverified(pool, tenantId, ctx.locationName)) {
        return res.json({ connected: true, pendingVerification: true, posts: [] });
      }
      return res.json({ connected: true, error: r.error, posts: [] });
    }
    res.json({ connected: true, posts: r.posts });
  } catch (err) {
    console.error('[arion/business/posts]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/business/posts?siteId= ---  (alias for /business/posts/create — kept for backward compat)
router.post('/business/posts', async (req, res) => {
  // Forward to the /create handler via direct call so we don't duplicate logic
  req.url = req.url.replace('/business/posts', '/business/posts/create');
  router.handle(req, res);
});

// --- GET /arion/business/services?siteId= ---
router.get('/business/services', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.json({ connected: !['not_connected','site_not_found'].includes(ctx.error), error: ctx.error, services: [], suggested: [] });
    const r = await gbpFetchServices(ctx.refreshToken, ctx.locationName);
    if (r?.error) return res.json({ connected: true, error: r.error, services: [], suggested: [] });
    // Normalize for the UI: one flat list with type + display fields; keep
    // the raw item so PUT can round-trip without loss.
    const services = (r.serviceItems || []).map((item) => {
      if (item.structuredServiceItem) {
        const sid = item.structuredServiceItem.serviceTypeId;
        const match = (r.suggested || []).find((s) => s.serviceTypeId === sid);
        return { type: 'structured', serviceTypeId: sid, displayName: match?.displayName || sid, description: item.structuredServiceItem.description || null };
      }
      return {
        type: 'free',
        displayName: item.freeFormServiceItem?.label?.displayName || '',
        description: item.freeFormServiceItem?.label?.description || null,
      };
    });
    res.json({ connected: true, services, suggested: r.suggested || [], categoryName: r.categoryName });
  } catch (err) {
    console.error('[arion/business/services]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- PUT /arion/business/services?siteId= ---
// Body: { services: [ { type:'structured', serviceTypeId, description? }
//                   | { type:'free', displayName, description? } ] }
// Replaces the location's serviceItems wholesale (Google's model — the
// field is a full list, not a delta). Editable pre-verification.
router.put('/business/services', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  const list = Array.isArray(req.body?.services) ? req.body.services : null;
  if (!list) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'services array required', status: 400 } });
  if (list.length > 100) return res.status(400).json({ error: { code: 'TOO_MANY', message: 'At most 100 services', status: 400 } });
  try {
    const pool = await getServicesPool();
    const ctx = await getGbpContext(pool, tenantId, siteId);
    if (ctx.status === 404) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (ctx.error) return res.status(409).json({ error: { code: 'NOT_CONNECTED', message: ctx.error, status: 409 } });
    // Need the primary category id — free-form services must be filed under it.
    const info = await gbpFetchServices(ctx.refreshToken, ctx.locationName);
    if (info?.error) return res.status(502).json({ error: { code: 'GBP_ERROR', message: info.error, status: 502 } });
    const infoFull = await gbpFetchInfo(ctx.refreshToken, ctx.locationName);
    const categoryName = infoFull?.location?.categories?.primaryCategory?.name || null;
    const serviceItems = [];
    for (const s of list) {
      if (s?.type === 'structured' && s.serviceTypeId) {
        serviceItems.push({ structuredServiceItem: { serviceTypeId: String(s.serviceTypeId), ...(s.description ? { description: String(s.description).slice(0, 300) } : {}) } });
      } else if (s?.type === 'free' && String(s.displayName || '').trim()) {
        if (!categoryName) return res.status(409).json({ error: { code: 'NO_CATEGORY', message: 'The listing needs a primary category before adding custom services.', status: 409 } });
        serviceItems.push({
          freeFormServiceItem: {
            category: categoryName,
            label: {
              displayName: String(s.displayName).trim().slice(0, 120),
              ...(s.description ? { description: String(s.description).slice(0, 300) } : {}),
            },
          },
        });
      }
    }
    const out = await gbpPatchInfo(ctx.refreshToken, ctx.locationName, 'serviceItems', { serviceItems });
    if (out?.error) {
      // A location that READS fine but 404s on writes is Google still
      // propagating a just-created listing (same window in which
      // verification options are empty). Say so instead of a raw 502.
      if (/Google API 404/.test(String(out.error))) {
        return res.status(409).json({ error: { code: 'LISTING_PROPAGATING', message: 'Google is still activating your new listing — edits usually unlock within a few hours (and always after verification). Please try again later.', status: 409 } });
      }
      return res.status(502).json({ error: { code: 'GBP_ERROR', message: out.error, status: 502 } });
    }
    res.json({ ok: true, count: serviceItems.length });
  } catch (err) {
    console.error('[arion/business/services PUT]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ---------------------------------------------------------------------------
// Analytics Route
// ---------------------------------------------------------------------------

// --- GET /arion/analytics/report?siteId=&type=monthly_summary ---
router.get('/analytics/report', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const type = req.query.type || 'monthly_summary';
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const safeQuery = (promise) => promise.catch(e => { console.warn('[arion/analytics/report] sub-query failed:', e.message); return null; });

    const now = new Date();
    const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
    const priorMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString().split('T')[0];
    const priorMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0).toISOString().split('T')[0];

    const [currentForms, currentBookings, priorForms, priorBookings] = await Promise.all([
      safeQuery(pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, site.site_id)
        .input('start', sql.Date, currentMonthStart)
        .query('SELECT COUNT(*) AS cnt FROM arion.site_form_submission WHERE tenant_id = @tenantId AND site_id = @siteId AND submitted_at >= @start')),
      safeQuery(pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, site.site_id)
        .input('start', sql.Date, currentMonthStart)
        .query('SELECT COUNT(*) AS cnt FROM arion.site_booking_request WHERE tenant_id = @tenantId AND site_id = @siteId AND submitted_at >= @start')),
      safeQuery(pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, site.site_id)
        .input('start', sql.Date, priorMonthStart)
        .input('end', sql.Date, priorMonthEnd)
        .query('SELECT COUNT(*) AS cnt FROM arion.site_form_submission WHERE tenant_id = @tenantId AND site_id = @siteId AND submitted_at >= @start AND submitted_at <= @end')),
      safeQuery(pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, site.site_id)
        .input('start', sql.Date, priorMonthStart)
        .input('end', sql.Date, priorMonthEnd)
        .query('SELECT COUNT(*) AS cnt FROM arion.site_booking_request WHERE tenant_id = @tenantId AND site_id = @siteId AND submitted_at >= @start AND submitted_at <= @end')),
    ]);

    res.json({
      type,
      current: {
        forms: currentForms?.recordset?.[0]?.cnt ?? 0,
        bookings: currentBookings?.recordset?.[0]?.cnt ?? 0,
        period: { start: currentMonthStart, end: now.toISOString().split('T')[0] },
      },
      prior: {
        forms: priorForms?.recordset?.[0]?.cnt ?? 0,
        bookings: priorBookings?.recordset?.[0]?.cnt ?? 0,
        period: { start: priorMonthStart, end: priorMonthEnd },
      },
    });
  } catch (err) {
    console.error('[arion/analytics/report]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/search/generate-sitemap ---
// Best-effort sitemap (re)submission. Strategy:
//   1. Ask GSC which sitemaps it already knows about for the verified property.
//   2. Auto-detect standard WP sitemap locations (sitemap_index.xml, sitemap.xml,
//      wp-sitemap.xml) with HEAD-then-GET fallback (Cloudflare blocks HEAD).
//   3. Union the two lists. Submit every URL in the union to Google (if connected)
//      and Bing (if key configured). Each per-URL result is returned so the UI can
//      show exactly what happened for each sitemap.
router.post('/search/generate-sitemap', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId || req.body?.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const domain = site.domain;
    if (!domain) return res.status(400).json({ error: { code: 'NO_DOMAIN', message: 'Site has no domain configured', status: 400 } });

    const refreshToken = siteSearchToken(site);
    let tokenData = null;
    if (refreshToken) tokenData = await getAccessToken(refreshToken).catch(() => null);

    // Resolve the exact verified property (sc-domain: or https://.../) so submit-sitemap
    // doesn't fail with "not part of this property"
    const siteUrl = tokenData?.access_token
      ? await resolveGscProperty(tokenData.access_token, domain, site.gsc_site_url)
      : 'https://' + domain;

    // 1. Existing GSC-registered sitemaps (authoritative — these are the URLs the client already submitted)
    let gscSitemapUrls = [];
    if (tokenData?.access_token) {
      const existing = await listGoogleSitemaps(tokenData.access_token, siteUrl);
      gscSitemapUrls = existing.map(s => s.path).filter(Boolean);
    }

    // 2. Auto-detect standard locations
    const detectedUrl = await detectSitemapUrl(domain);

    // 3. Union + dedupe
    const allSitemaps = [...new Set([...(gscSitemapUrls || []), ...(detectedUrl ? [detectedUrl] : [])])];

    // 4. WP URL count (informational)
    let wpUrls = [];
    try {
      wpUrls = await fetchWordPressPages(domain);
    } catch (err) {
      console.warn('[arion/search/generate-sitemap] WP REST API crawl failed:', err.message);
    }

    // 5. Submit each sitemap to Google and Bing (Bing: per-site key -> env fallback)
    const bingKey = getBingKeyForSite(site);
    const results = [];
    const submittedTo = new Set();

    // Helper: humanize a raw submitToGoogle error message
    const humanizeGoogleError = (raw) => {
      if (!raw) return 'Google sitemap submission failed';
      if (/insufficient authentication scopes|insufficient permission/i.test(raw)) {
        return 'Google is connected with read-only scope. Reconnect Google Search Console in Settings → Connected Accounts to grant sitemap-write permission.';
      }
      if (/not part of this property|do not own this site/i.test(raw)) {
        return `The sitemap URL is not inside the verified Search Console property (${siteUrl}). Add the correct property in GSC or use the matching sitemap URL.`;
      }
      // Strip the long stack prefix ("HTTP 403: {...}") down to the core message
      const cleaned = raw.replace(/^HTTP \d+:\s*/, '');
      try {
        const parsed = JSON.parse(cleaned);
        return parsed?.error?.message || cleaned.slice(0, 240);
      } catch {
        return cleaned.slice(0, 240);
      }
    };

    for (const sm of allSitemaps) {
      const perMap = { sitemapUrl: sm, google: null, bing: null };
      if (tokenData?.access_token) {
        const g = await submitToGoogle(tokenData.access_token, siteUrl, sm);
        perMap.google = g.submitted ? g : { submitted: false, error: humanizeGoogleError(g.error) };
        if (perMap.google.submitted) submittedTo.add('google');
      } else {
        perMap.google = { submitted: false, error: 'Google Search Console not connected for this site' };
      }
      if (bingKey) {
        const b = await submitToBing(bingKey, siteUrl, sm);
        if (b.submitted) {
          perMap.bing = b;
          submittedTo.add('bing');
        } else {
          // Translate common Bing WMT errors (incl. HTML error pages) to plain English
          const raw = (b.error || '').replace(/^HTTP \d+:\s*/, '').trim();
          let friendly;
          if (raw.startsWith('<')) friendly = 'Bing returned an HTML error page — the site may not be registered in Bing Webmaster Tools for this API key, or the endpoint is refusing the request from this IP.';
          else if (/InvalidApiKey/i.test(raw)) friendly = 'Bing Webmaster Tools API key is invalid. Update BING_WMT_API_KEY in Azure App Service and restart, or reconnect Bing in Settings → Connected Accounts once the Bing connection flow ships.';
          else if (/NotFound|SiteNotFound/i.test(raw)) friendly = 'Site is not registered in Bing Webmaster Tools. Add the site in the Bing Webmaster dashboard first.';
          else if (/Unauthorized/i.test(raw)) friendly = 'Bing rejected the request as unauthorized. Verify the API key has permission for this site.';
          else {
            try { friendly = JSON.parse(raw)?.Message || raw.slice(0, 240); } catch { friendly = raw.slice(0, 240); }
          }
          perMap.bing = { submitted: false, error: friendly || 'Bing sitemap submission failed' };
        }
      } else {
        perMap.bing = { submitted: false, error: 'Bing Webmaster Tools not connected' };
      }
      results.push(perMap);
    }

    res.json({
      urls: wpUrls.length,
      sitemapUrl: detectedUrl || null,
      sitemapDetected: !!detectedUrl,
      sitemaps: allSitemaps,
      results,
      submittedTo: Array.from(submittedTo),
      googleConnected: !!tokenData?.access_token,
      bingConnected: !!bingKey,
    });
  } catch (err) {
    console.error('[arion/search/generate-sitemap]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/hosting/dns?siteId= — Create/update DNS records (feature arion_hosting_domain_dns, middleware/arionRouteFeatures.js) ---
router.post('/hosting/dns', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId query param required', status: 400 } });
  const { records, overwrite } = req.body;
  if (!records || !Array.isArray(records) || records.length === 0) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'records array is required', status: 400 } });
  }
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.domain) return res.status(400).json({ error: { code: 'NO_DOMAIN', message: 'Site has no domain configured', status: 400 } });
    // A record we manage (the website's A/www, SPF, DKIM, DMARC) is locked:
    // adding a second one or changing it could take the website or mail down.
    if (records.some((r) => isManagedRecord(r, site.domain))) {
      return res.status(409).json({ error: { code: 'MANAGED_RECORD', message: managedRecordWords(await agencyNameFor(req.tenant?.tenantId)), status: 409 } });
    }

    const result = await createDnsRecords(site.domain, records, !!overwrite);
    if (!result.ok) {
      return res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: result.error || 'Failed to create DNS records', status: 502, hostingerStatus: result.status || null, hostingerBody: result.body || null } });
    }
    res.json({ domain: site.domain, result: result.data });
  } catch (err) {
    console.error('[arion/hosting/dns POST]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- DELETE /arion/hosting/dns?siteId= — Delete DNS records (feature arion_hosting_domain_dns, middleware/arionRouteFeatures.js) ---
router.delete('/hosting/dns', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId query param required', status: 400 } });
  const { records } = req.body;
  if (!records || !Array.isArray(records) || records.length === 0) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'records array is required', status: 400 } });
  }
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.domain) return res.status(400).json({ error: { code: 'NO_DOMAIN', message: 'Site has no domain configured', status: 400 } });
    if (records.some((r) => isManagedRecord(r, site.domain))) {
      return res.status(409).json({ error: { code: 'MANAGED_RECORD', message: managedRecordWords(await agencyNameFor(req.tenant?.tenantId)), status: 409 } });
    }

    const result = await deleteDnsRecords(site.domain, records);
    if (!result.ok) {
      return res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: result.error || 'Failed to delete DNS records', status: 502, hostingerStatus: result.status || null, hostingerBody: result.body || null } });
    }
    res.json({ domain: site.domain, result: result.data });
  } catch (err) {
    console.error('[arion/hosting/dns DELETE]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/hosting/pagespeed?siteId= — Run PageSpeed test + persist ---
// Fire-and-forget: responds immediately with { queued: true, strategies: [...] }
// so the Portal doesn't hit its 20s HTTP timeout (PSI takes 30-45s per strategy).
// The runs complete in the background and save to site_pagespeed_snapshot.
// Portal polls /pagespeed-history to detect when new rows land.
router.post('/hosting/pagespeed', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId query param required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.domain) return res.status(400).json({ error: { code: 'NO_DOMAIN', message: 'Site has no domain configured', status: 400 } });

    const testUrl = 'https://' + site.domain;
    const { strategy } = req.body || {};
    const triggeredBy = req.body?.triggered_by || 'manual';

    // Determine which strategies to run. Default = BOTH so a single click
    // gives the user mobile + desktop as they requested.
    const strategies = strategy && (strategy === 'mobile' || strategy === 'desktop')
      ? [strategy]
      : ['mobile', 'desktop'];

    // Respond immediately so the Portal doesn't time out
    res.json({ queued: true, strategies, testUrl, estimated_wait_seconds: strategies.length * 45 });

    // Run in background (after response sent). Azure Functions keeps the
    // process alive long enough to complete. For safety, we serialize mobile
    // then desktop so we don't hit PSI rate limits.
    (async () => {
      for (const s of strategies) {
        try {
          const result = await runPageSpeedTest(testUrl, s);
          if (result) await savePageSpeedSnapshot(pool, tenantId, siteId, result, triggeredBy);
          console.log(`[psi:${s}] ${site.domain} saved: perf=${result?.scores?.performance ?? 'null'}`);
        } catch (err) {
          console.error(`[psi:${s}] ${site.domain} failed:`, err.message);
        }
      }
    })().catch((err) => console.error('[psi-background]', err));
  } catch (err) {
    console.error('[arion/hosting/pagespeed POST]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// Auto-trigger on site provisioning — called from provision flow
export async function triggerOnboardingPageSpeed(pool, tenantId, siteId, domain) {
  if (!domain) return { queued: false, reason: 'no_domain' };
  const testUrl = 'https://' + String(domain).replace(/^https?:\/\//, '').replace(/\/$/, '');
  (async () => {
    for (const s of ['mobile', 'desktop']) {
      try {
        const result = await runPageSpeedTest(testUrl, s);
        if (result) await savePageSpeedSnapshot(pool, tenantId, siteId, result, 'onboarding');
        console.log(`[psi:onboarding:${s}] ${domain} saved`);
      } catch (err) {
        console.error(`[psi:onboarding:${s}] ${domain} failed:`, err.message);
      }
    }
  })().catch((err) => console.error('[psi-onboarding]', err));
  return { queued: true, strategies: ['mobile', 'desktop'] };
}

// Upsert a PSI snapshot by (tenant_id, site_id, run_date, strategy).
async function savePageSpeedSnapshot(pool, tenantId, siteId, result, triggeredBy = 'manual') {
  if (!result) return;
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const m = result.metrics || {};
  try {
    // Delete any existing snapshot for today+strategy so we store the latest
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('runDate', sql.Date, today)
      .input('strategy', sql.NVarChar(10), result.strategy || 'desktop')
      .query(`DELETE FROM arion.site_pagespeed_snapshot
              WHERE tenant_id=@tenantId AND site_id=@siteId AND run_date=@runDate AND strategy=@strategy`);

    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('runDate', sql.Date, today)
      .input('strategy', sql.NVarChar(10), result.strategy || 'desktop')
      .input('performanceScore', sql.Int, result.scores?.performance ?? null)
      .input('accessibilityScore', sql.Int, result.scores?.accessibility ?? null)
      .input('seoScore', sql.Int, result.scores?.seo ?? null)
      .input('bestPracticesScore', sql.Int, result.scores?.bestPractices ?? null)
      .input('mobilePerformance', sql.Int, result.strategy === 'mobile' ? (result.scores?.performance ?? null) : null)
      .input('desktopPerformance', sql.Int, result.strategy === 'desktop' ? (result.scores?.performance ?? null) : null)
      .input('lcpMs', sql.Int, Math.round(m.lcp?.value ?? 0) || null)
      .input('inpMs', sql.Int, Math.round(m.inp?.value ?? 0) || null)
      .input('clsScore', sql.Decimal(6, 4), m.cls?.value != null ? Number(m.cls.value).toFixed(4) : null)
      .input('fcpMs', sql.Int, Math.round(m.fcp?.value ?? 0) || null)
      .input('tbtMs', sql.Int, Math.round(m.tbt?.value ?? 0) || null)
      .input('opportunities', sql.NVarChar(sql.MAX), JSON.stringify(result.opportunities || []))
      .input('cruxUrl', sql.NVarChar(sql.MAX), result.field_url ? JSON.stringify(result.field_url) : null)
      .input('cruxOrigin', sql.NVarChar(sql.MAX), result.field_origin ? JSON.stringify(result.field_origin) : null)
      .input('triggeredBy', sql.NVarChar(50), triggeredBy)
      .query(`
        INSERT INTO arion.site_pagespeed_snapshot
          (tenant_id, site_id, run_date, strategy,
           performance_score, accessibility_score, seo_score, best_practices_score,
           mobile_performance, desktop_performance,
           lcp_ms, inp_ms, cls_score, fcp_ms, tbt_ms,
           opportunities, crux_url_json, crux_origin_json, triggered_by)
        VALUES (@tenantId, @siteId, @runDate, @strategy,
                @performanceScore, @accessibilityScore, @seoScore, @bestPracticesScore,
                @mobilePerformance, @desktopPerformance,
                @lcpMs, @inpMs, @clsScore, @fcpMs, @tbtMs,
                @opportunities, @cruxUrl, @cruxOrigin, @triggeredBy)
      `);
  } catch (err) {
    console.error('[savePageSpeedSnapshot]', err.message);
  }
}

// --- GET /arion/hosting/pagespeed?siteId= — Get PageSpeed results (runs live for now) ---
router.get('/hosting/pagespeed', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId query param required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.domain) return res.status(400).json({ error: { code: 'NO_DOMAIN', message: 'Site has no domain configured', status: 400 } });

    const testUrl = 'https://' + site.domain;
    const [desktop, mobile] = await Promise.all([
      runPageSpeedTest(testUrl, 'desktop'),
      runPageSpeedTest(testUrl, 'mobile'),
    ]);

    res.json({ desktop, mobile });
  } catch (err) {
    console.error('[arion/hosting/pagespeed GET]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/sites/:siteId/consulting-inquiry ---
router.post('/sites/:siteId/consulting-inquiry', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const { service_type, description, contact_pref, trigger_page } = req.body;
  if (!service_type) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'service_type required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const inquiryId = crypto.randomUUID();
    await pool.request()
      .input('inquiryId', sql.UniqueIdentifier, inquiryId)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('serviceType', sql.NVarChar(100), service_type)
      .input('description', sql.NVarChar(sql.MAX), description || null)
      .input('contactPref', sql.NVarChar(30), contact_pref || 'email')
      .input('arionTier', sql.NVarChar(20), site.arion_tier)
      .input('seoAddon', sql.NVarChar(20), site.seo_addon_tier || null)
      .input('triggerPage', sql.NVarChar(200), trigger_page || null)
      .query(`INSERT INTO arion.consulting_inquiry
        (inquiry_id,tenant_id,site_id,service_type,description,contact_pref,arion_tier,seo_addon,trigger_page)
        VALUES(@inquiryId,@tenantId,@siteId,@serviceType,@description,@contactPref,@arionTier,@seoAddon,@triggerPage)`);
    await firePlatformEvent(pool, { tenantId, eventType: 'arion.consulting.inquiry_created',
      eventRefId: inquiryId, payload: { inquiry_id: inquiryId, site_id: siteId, service_type, arion_tier: site.arion_tier } });
    res.json({ data: { inquiry_id: inquiryId }, meta: { tenant_id: tenantId, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[consulting-inquiry]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/sites/:siteId/content-seo ---
router.get('/sites/:siteId/content-seo', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.wp_admin_url) return res.status(409).json({ error: { code: 'NOT_READY', message: 'Site not provisioned', status: 409 } });

    const domain = site.domain || site.wp_admin_url.replace(/https?:\/\//, '').replace(/\/$/, '');
    const appPwBasic = wpBasicAuth(site);

    const wpBase = `https://${domain}/wp-json/wp/v2`;
    const headers = appPwBasic
      ? { Authorization: appPwBasic }
      : {};

    const [pagesRes, postsRes] = await Promise.all([
      fetch(`${wpBase}/pages?per_page=50&_fields=id,slug,link,title,modified`, { headers }).then(r => r.json()).catch(() => []),
      fetch(`${wpBase}/posts?per_page=50&_fields=id,slug,link,title,modified,status`, { headers }).then(r => r.json()).catch(() => []),
    ]);

    const enrichItem = async (item, type) => {
      try {
        const url = item.link || `https://${domain}/${item.slug}`;
        const head = await fetch(`https://${domain}/wp-json/rankmath/v1/getHead?url=${encodeURIComponent(url)}`)
          .then(r => r.json()).catch(() => null);
        const score = head?.head ? parseInt((head.head.match(/content="(\d+)\/100"/) || [])[1] || '0') : null;
        const metaTitle = head?.head?.match(/<title>([^<]*)<\/title>/)?.[1] || null;
        const metaDesc = head?.head?.match(/name="description" content="([^"]*)"/)?.[1] || null;
        return {
          id: item.id, type, title: item.title?.rendered || item.title || '--',
          url: item.link, slug: item.slug, modified: item.modified,
          seo_score: score, meta_title: metaTitle, meta_title_length: metaTitle?.length || 0,
          meta_desc: metaDesc, meta_desc_length: metaDesc?.length || 0,
          focus_keyword: null, robots: 'index,follow', schema_type: null,
        };
      } catch { return { id: item.id, type, title: item.title?.rendered || '--', seo_score: null }; }
    };

    const [pages, posts] = await Promise.all([
      Promise.all((Array.isArray(pagesRes) ? pagesRes : []).map(p => enrichItem(p, 'page'))),
      Promise.all((Array.isArray(postsRes) ? postsRes : []).map(p => enrichItem(p, 'post'))),
    ]);

    const all = [...pages, ...posts];
    const scored = all.filter(i => i.seo_score != null);
    const avgScore = scored.length ? Math.round(scored.reduce((s, i) => s + i.seo_score, 0) / scored.length) : 0;
    res.json({ data: { pages, posts, summary: { avg_score: avgScore,
      missing_meta: all.filter(i => !i.meta_desc).length,
      no_focus_keyword: all.filter(i => !i.focus_keyword).length,
      total: all.length } }, meta: { tenant_id: tenantId, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[content-seo]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// PUT /arion/sites/:siteId/content-seo/:postId is DELETED (2026-09-08, ARION
// pack 1). It wrote the three Rank Math meta keys through CORE WordPress REST
// with a WP application password from `arion.site.wp_app_password_ref` — a
// column that is NULL on all five production sites and has ZERO writers
// anywhere in the platform — and it was gated at Pro. It therefore never ran
// once on a client site, and no Portal component ever called it.
//
// Its replacement is `POST /arion/sites/:siteId/pages/:pageId/seo`
// (routes/arion/pages.js), which goes through the IA plugin on the site token
// like every other write to a client's WordPress, reads the values back before
// it answers, and is on EVERY tier — depth is what a plan gates, not existence.
// One mechanism per concern, and the replaced one goes
// (memory: feedback_replace_means_delete).
//
// The GET sibling above stays: it is the content-SEO aggregate the read-only
// overview page renders, and it does not need the app password.

// --- GET /arion/sites/:siteId/vulnerabilities ---
// v2.0.11 — Pivoted away from the broken Wordfence public feed
// (www.wordfence.com/api/intelligence/v2/vulnerabilities/production/ now
// returns HTTP 410 Gone — they retired unauthenticated access).
//
// New data sources:
//   1. Wordfence scan findings from the installed plugin — these are real
//      CVE matches found on the site by Wordfence's own scanner, which
//      keeps its DB updated automatically via the plugin.
//   2. Outdated active plugins — proxy for patch urgency, always available.
//
// This removes all external API dependencies — the data comes from
// Wordfence running locally on the site.

function semverLTE(a, b) {
  // Returns true if version a <= version b (naive). "a.b.c" compared left-to-right.
  if (!a || !b) return false;
  const pa = String(a).split(/[.+-]/).map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(/[.+-]/).map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x < y) return true;
    if (x > y) return false;
  }
  return true; // equal counts as <=
}

// _deprecated — was used for matching against the retired Wordfence public feed.
// Kept for semver helper reuse; new vulnerability source is the local Wordfence
// scan-issues endpoint which already does the matching.
function _deprecated_matchVulnerability(vuln, installedVersion) {
  const software = Array.isArray(vuln.software) ? vuln.software : [];
  for (const s of software) {
    const affected = s.affected_versions || {};
    for (const range of Object.keys(affected)) {
      const leq = range.match(/^<=\s*([\d.\w-]+)$/);
      if (leq && semverLTE(installedVersion, leq[1])) return true;
    }
  }
  return false;
}

router.get('/sites/:siteId/vulnerabilities', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    // Pull plugin inventory via IA Plugin (site_token auth)
    let plugins = [];
    let pluginErr = null;
    const pluginInv = await pluginApi.plugins(site);
    if (pluginInv.ok && Array.isArray(pluginInv.data)) {
      plugins = pluginInv.data.map((p) => ({
        slug: p.slug || (p.file || '').split('/')[0] || p.name,
        name: p.name,
        version: p.version || '',
        file: p.file,
        active: !!p.active,
        update_available: !!p.update_available,
        new_version: p.new_version || null,
      }));
    } else {
      pluginErr = pluginInv.errorText || `plugin_status=${pluginInv.pluginStatus}`;
    }

    // Pull Shield Security scan findings from the installed plugin.
    // Shield keeps its vulnerability data locally and flags known-vuln
    // plugins during its scans. Those findings come through
    // /security/scan-issues with type indicating vulnerable-plugin.
    const scanRes = await pluginApi.securityScanIssues(site);
    const scanIssues = (scanRes?.data?.issues || []);
    const securityInstalled = scanRes?.data?.installed !== false;

    // Build CVE-style vulnerability list from Shield Security scan findings
    // that reference plugins.
    const pluginLookup = new Map();
    for (const p of plugins) {
      pluginLookup.set((p.slug || '').toLowerCase(), p);
      if (p.name) pluginLookup.set(p.name.toLowerCase(), p);
    }

    const vulns = [];
    for (const iss of scanIssues) {
      const type = (iss.type || '').toLowerCase();
      const title = iss.short_msg || iss.long_msg || '';
      // Only items that look like plugin-vuln findings
      const isVulnType = type.includes('vulnerab') || type.includes('pluginsecu') || /CVE-\d/i.test(title);
      if (!isVulnType) continue;
      // Try to identify which plugin
      let matched = null;
      for (const [key, p] of pluginLookup) {
        if (title.toLowerCase().includes(key) || (iss.file || '').toLowerCase().includes(key)) {
          matched = p; break;
        }
      }
      const cveMatch = title.match(/CVE-\d{4}-\d+/i);
      vulns.push({
        plugin: matched?.name || 'Unknown',
        slug: matched?.slug || null,
        installed_version: matched?.version || '--',
        plugin_file: matched?.file || null,
        plugin_active: matched?.active ?? null,
        severity: iss.severity || 'medium',
        cve: cveMatch ? cveMatch[0] : null,
        title,
        detected_at: iss.detected_at,
        recommendation: matched?.update_available ? `Update to ${matched.new_version || 'latest'}` : 'Review in Shield Security and patch',
      });
    }

    const outdatedCount = plugins.filter((p) => p.update_available && p.active).length;

    res.json({
      data: {
        vulnerabilities: vulns,
        plugins_checked: plugins.length,
        outdated_active_plugins: outdatedCount,
        critical: vulns.filter((v) => v.severity === 'critical').length,
        high: vulns.filter((v) => v.severity === 'high').length,
        medium: vulns.filter((v) => v.severity === 'medium').length,
        low: vulns.filter((v) => v.severity === 'low').length,
        security_status: securityInstalled ? 'installed' : 'not_installed',
        security_scan_findings_total: scanIssues.length,
        security_provider: 'shield',
        plugin_source: pluginErr ? 'failed' : 'plugin',
        plugin_list_error: pluginErr,
        data_source: 'shield_local_scan',
        data_source_note: 'CVE matches come from Shield Security scan findings on the site (local DB, auto-updated). Outdated plugins are the primary actionable signal.',
        checked_at: new Date().toISOString(),
      },
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[vulnerabilities]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/sites/:siteId/pagespeed-history ---
// Returns snapshots in a shape that groups mobile + desktop per run_date so
// the Portal can draw a single chart with both lines.
router.get('/sites/:siteId/pagespeed-history', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const result = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query(`SELECT TOP 60 * FROM arion.site_pagespeed_snapshot
        WHERE tenant_id = @tenantId AND site_id = @siteId
        ORDER BY run_date DESC, created_at DESC`);

    // Group snapshots by run_date so each date has {mobile: {...}, desktop: {...}}
    const byDate = new Map();
    for (const row of result.recordset) {
      const dateKey = row.run_date instanceof Date ? row.run_date.toISOString().slice(0, 10) : String(row.run_date).slice(0, 10);
      if (!byDate.has(dateKey)) byDate.set(dateKey, { timestamp: dateKey, mobile: null, desktop: null });
      const bucket = byDate.get(dateKey);
      const snapshot = {
        performance: row.performance_score ?? (row.strategy === 'mobile' ? row.mobile_performance : row.desktop_performance),
        accessibility: row.accessibility_score ?? null,
        seo: row.seo_score ?? null,
        best_practices: row.best_practices_score ?? null,
        metrics: {
          lcp: row.lcp_ms,
          inp: row.inp_ms,
          cls: row.cls_score != null ? Number(row.cls_score) : null,
          fcp: row.fcp_ms,
          tbt: row.tbt_ms,
        },
        opportunities: row.opportunities ? (() => { try { return JSON.parse(row.opportunities); } catch { return []; } })() : [],
        crux_url: row.crux_url_json ? (() => { try { return JSON.parse(row.crux_url_json); } catch { return null; } })() : null,
        crux_origin: row.crux_origin_json ? (() => { try { return JSON.parse(row.crux_origin_json); } catch { return null; } })() : null,
        triggered_by: row.triggered_by ?? null,
      };
      // Back-compat: support old rows without strategy column
      const strat = row.strategy || (row.mobile_performance != null ? 'mobile' : 'desktop');
      bucket[strat] = snapshot;
      // Convenience shorthand fields the old Portal chart reads
      if (strat === 'mobile') bucket.mobileScore = snapshot.performance;
      if (strat === 'desktop') bucket.desktopScore = snapshot.performance;
    }

    const snapshots = Array.from(byDate.values()).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    res.json({ data: { snapshots }, meta: { tenant_id: tenantId, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[pagespeed-history]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ════════════════════════════════════════════════════════════════════════
// IA PLUGIN DATA PROXY ROUTES (2026-04-20)
// All routes call the plugin's REST API via WP app password Basic auth.
// Every response carries pluginStatus so the UI can surface connectivity
// issues gracefully. Snapshot-cache upsert happens for endpoints that feed
// daily trend data; live fetch falls back to a DB-cached snapshot if the
// site is unreachable.
// ════════════════════════════════════════════════════════════════════════

function pluginResponseFallback(pool, tenantId, siteId) {
  // Fetch the most recent snapshot so the UI has something to render even
  // when the live site is unreachable.
  return pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`
      SELECT TOP 1 snapshot_date, payload_json, captured_at
      FROM arion.site_plugin_snapshot
      WHERE site_id = @siteId AND tenant_id = @tenantId
      ORDER BY snapshot_date DESC
    `)
    .then((r) => {
      if (r.recordset.length === 0) return null;
      let payload;
      try { payload = JSON.parse(r.recordset[0].payload_json || '{}'); }
      catch { return null; }

      // payload_json is { snapshot_date, raw }, where raw is keyed by the
      // snapshot puller's endpoint names — each entry either { data } when that
      // pull succeeded or { error, status } when it failed. Reshape into the
      // same payloads the live security/performance routes below return.
      const raw = payload.raw || {};
      const dataOf = (entry) => entry?.data || null;

      return {
        fallback: true,
        security: {
          // raw.shield is the current key; rows written before the Shield
          // relabel carry raw.wordfence.
          wordfence: dataOf(raw.shield ?? raw.wordfence),
          core_health: dataOf(raw.coreHealth),
          users: dataOf(raw.users),
        },
        performance: {
          litespeed: dataOf(raw.litespeed),
          server: dataOf(raw.server),
          cron: dataOf(raw.cron),
        },
        snapshot_date: r.recordset[0].snapshot_date,
        captured_at: r.recordset[0].captured_at,
      };
    })
    .catch(() => null);
}

async function runPluginProxy(req, res, fn, label) {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!site.domain) return res.status(409).json({ error: { code: 'NOT_READY', message: 'Site has no domain configured', status: 409 } });

    const result = await fn(site, pool);
    res.json({
      data: result.data || null,
      plugin_status: result.pluginStatus || 'connected',
      errors: result.errors || [],
      fallback: Boolean(result.fallback),
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error(`[plugin:${label}]`, err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
}

// GET /arion/sites/:siteId/plugin/status — quick connection check
router.get('/sites/:siteId/plugin/status', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.status(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'status'));

// GET /arion/sites/:siteId/plugin/health — plugin health + WP env
router.get('/sites/:siteId/plugin/health', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.health(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'health'));

// GET /arion/sites/:siteId/plugin/security — aggregated security pull
router.get('/sites/:siteId/plugin/security', (req, res) => runPluginProxy(req, res, async (site, pool) => {
  const [wf, ch, users] = await Promise.all([
    pluginApi.securityWordfence(site),
    pluginApi.securityCoreHealth(site),
    pluginApi.securityUsers(site),
  ]);

  // If everything failed, pull the last snapshot
  if (!wf.ok && !ch.ok && !users.ok) {
    const fallback = await pluginResponseFallback(pool, req.tenant.tenantId, req.params.siteId);
    if (fallback) return { data: fallback.security || null, pluginStatus: wf.pluginStatus || 'unreachable', errors: [wf.errorText, ch.errorText, users.errorText].filter(Boolean), fallback: true };
  }

  return {
    data: {
      wordfence: wf.data || null,
      core_health: ch.data || null,
      users: users.data || null,
    },
    pluginStatus: wf.ok ? wf.pluginStatus : (ch.ok ? ch.pluginStatus : users.pluginStatus) || 'unreachable',
    errors: [
      !wf.ok && `wordfence: ${wf.errorText}`,
      !ch.ok && `core_health: ${ch.errorText}`,
      !users.ok && `users: ${users.errorText}`,
    ].filter(Boolean),
  };
}, 'security'));

// GET /arion/sites/:siteId/plugin/performance — aggregated performance pull
router.get('/sites/:siteId/plugin/performance', (req, res) => runPluginProxy(req, res, async (site, pool) => {
  const [ls, srv, cron] = await Promise.all([
    pluginApi.perfLitespeed(site),
    pluginApi.perfServer(site),
    pluginApi.perfCron(site),
  ]);

  if (!ls.ok && !srv.ok && !cron.ok) {
    const fallback = await pluginResponseFallback(pool, req.tenant.tenantId, req.params.siteId);
    if (fallback) return { data: fallback.performance || null, pluginStatus: 'unreachable', errors: [], fallback: true };
  }

  return {
    data: {
      litespeed: ls.data || null,
      server: srv.data || null,
      cron: cron.data || null,
    },
    pluginStatus: [ls, srv, cron].find((r) => r.ok)?.pluginStatus || 'unreachable',
    errors: [
      !ls.ok && `litespeed: ${ls.errorText}`,
      !srv.ok && `server: ${srv.errorText}`,
      !cron.ok && `cron: ${cron.errorText}`,
    ].filter(Boolean),
  };
}, 'performance'));

// GET /arion/sites/:siteId/plugin/content-aggregate — content summary + RankMath
router.get('/sites/:siteId/plugin/content-aggregate', (req, res) => runPluginProxy(req, res, async (site) => {
  const [summary, rm] = await Promise.all([
    pluginApi.contentSummary(site),
    pluginApi.contentSeoAgg(site),
  ]);
  return {
    data: { summary: summary.data || null, seo: rm.data || null },
    pluginStatus: summary.ok ? summary.pluginStatus : rm.pluginStatus,
    errors: [!summary.ok && `summary: ${summary.errorText}`, !rm.ok && `seo: ${rm.errorText}`].filter(Boolean),
  };
}, 'content-aggregate'));

// GET /arion/sites/:siteId/plugin/theme
router.get('/sites/:siteId/plugin/theme', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.theme(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'theme'));

// ─────────────────────────────────────────────────────────────────────────
// v2.0.7 analytics proxy routes — new Portal visual-first data endpoints
// ─────────────────────────────────────────────────────────────────────────

router.get('/sites/:siteId/plugin/security/wordfence-full', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.securityWordfenceFull(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'wordfence-full'));

router.get('/sites/:siteId/plugin/security/scan-issues', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.securityScanIssues(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'scan-issues'));

router.post('/sites/:siteId/plugin/security/wordfence-config', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.securityWfConfig(site, req.body || {});
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'wordfence-config'));

router.post('/sites/:siteId/plugin/cache/purge', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.purgeCache(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'purge-cache'));

// v2.0.10 — LiteSpeed config GET + POST (full settings)
router.get('/sites/:siteId/plugin/litespeed/config', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.litespeedConfigGet(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'litespeed-config-get'));

router.post('/sites/:siteId/plugin/litespeed/config', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.litespeedConfigSet(site, req.body || {});
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'litespeed-config-set'));

// v2.0.10 — One-click "Apply IA Defaults" across every managed plugin.
// Also fires a PageSpeed run automatically since the performance config
// just changed and we want a fresh baseline.
router.post('/sites/:siteId/plugin/onboarding/apply-defaults', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const r = await pluginApi.applyIADefaults(site);

    // Kick off a fresh PSI run — fire-and-forget, results land in snapshot table
    if (site.domain) {
      triggerOnboardingPageSpeed(pool, tenantId, siteId, site.domain);
    }

    res.json({
      data: r.data || { applied_at: new Date().toISOString(), results: {} },
      plugin_status: r.pluginStatus,
      errors: r.errors || [],
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString(), psi_triggered: !!site.domain },
    });
  } catch (err) {
    console.error('[apply-ia-defaults]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

router.get('/sites/:siteId/plugin/content/publishing-pace', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.contentPace(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'content-pace'));

router.get('/sites/:siteId/plugin/content/age-distribution', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.contentAgeDist(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'content-age'));

router.get('/sites/:siteId/plugin/content/authors', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.contentAuthors(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'content-authors'));

router.get('/sites/:siteId/plugin/content/categories', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.contentCategories(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'content-categories'));

router.get('/sites/:siteId/plugin/content/word-count-distribution', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.contentWordCountDist(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'content-wordcount'));

router.get('/sites/:siteId/plugin/content/activity-calendar', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.contentActivityCal(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'content-activity'));

router.get('/sites/:siteId/plugin/content/seo-detail', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.contentSeoDetail(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'content-seo-detail'));

router.get('/sites/:siteId/plugin/plugins/risk-analysis', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.pluginsRiskAnalysis(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'plugins-risk'));

// GET /arion/sites/:siteId/plugin/forms-summary
router.get('/sites/:siteId/plugin/forms-summary', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.formsSummary(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'forms-summary'));

// GET /arion/sites/:siteId/plugin/updates — all available updates
router.get('/sites/:siteId/plugin/updates', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.updatesAvailable(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'updates'));

// GET /arion/sites/:siteId/plugin/plugins — plugin inventory (live)
router.get('/sites/:siteId/plugin/plugins', (req, res) => runPluginProxy(req, res, async (site, pool) => {
  const r = await pluginApi.plugins(site);
  if (r.ok && Array.isArray(r.data)) {
    // Update inventory table (replace)
    try {
      await pool.request()
        .input('siteId', sql.UniqueIdentifier, req.params.siteId)
        .query('DELETE FROM arion.site_plugin_inventory WHERE site_id = @siteId AND captured_at < DATEADD(hour, -1, SYSDATETIMEOFFSET())');
      for (const p of r.data) {
        await pool.request()
          .input('tenantId', sql.UniqueIdentifier, req.tenant.tenantId)
          .input('siteId', sql.UniqueIdentifier, req.params.siteId)
          .input('pluginFile', sql.NVarChar(300), String(p.file || ''))
          .input('pluginSlug', sql.NVarChar(200), p.slug || null)
          .input('pluginName', sql.NVarChar(300), p.name || null)
          .input('currentVersion', sql.NVarChar(40), p.version || null)
          .input('newVersion', sql.NVarChar(40), null)
          .input('updateAvailable', sql.Bit, p.update_available ? 1 : 0)
          .input('isActive', sql.Bit, p.active ? 1 : 0)
          .input('author', sql.NVarChar(200), p.author || null)
          .query(`
            INSERT INTO arion.site_plugin_inventory
              (tenant_id, site_id, plugin_file, plugin_slug, plugin_name,
               current_version, new_version, update_available, is_active, author)
            VALUES (@tenantId, @siteId, @pluginFile, @pluginSlug, @pluginName,
                    @currentVersion, @newVersion, @updateAvailable, @isActive, @author)
          `);
      }
    } catch (e) { console.warn('[plugin:plugins:inventory-write]', e.message); }
  }
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'plugins'));

// POST /arion/sites/:siteId/plugin/updates/plugin — trigger plugin update
router.post('/sites/:siteId/plugin/updates/plugin', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const pluginFile = req.body?.plugin;
  const userEmail = actorEmail(req) || req.user?.userId || null;

  if (!pluginFile) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'plugin is required', status: 400 } });

  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    // Log start
    const logResult = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('updateType', sql.NVarChar(20), 'plugin')
      .input('target', sql.NVarChar(300), pluginFile)
      .input('status', sql.NVarChar(20), 'pending')
      .input('triggeredBy', sql.NVarChar(200), userEmail)
      .query(`
        INSERT INTO arion.site_plugin_update_log
          (tenant_id, site_id, update_type, target, status, triggered_by)
        OUTPUT inserted.log_id
        VALUES (@tenantId, @siteId, @updateType, @target, @status, @triggeredBy)
      `);
    const logId = logResult.recordset[0].log_id;

    const r = await pluginApi.updatePlugin(site, pluginFile);

    const finalStatus = r.ok ? 'success' : 'failure';
    // 2026-06-27 (N-05) Tenant filter on UPDATE — same defect class as M-11.
    // log_id is enumerable across tenants; without this filter an attacker
    // could overwrite another tenant's plugin-update audit row.
    await pool.request()
      .input('logId', sql.UniqueIdentifier, logId)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('status', sql.NVarChar(20), finalStatus)
      .input('errorMsg', sql.NVarChar(sql.MAX), r.ok ? null : (r.errorText || 'unknown'))
      .query(`
        UPDATE arion.site_plugin_update_log
        SET status = @status, error_message = @errorMsg, completed_at = SYSDATETIMEOFFSET()
        WHERE log_id = @logId AND tenant_id = @tenantId
      `);

    res.json({
      data: { success: r.ok, plugin: pluginFile, log_id: logId, detail: r.data || null },
      plugin_status: r.pluginStatus,
      errors: r.ok ? [] : [r.errorText || 'update failed'],
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[plugin:updates:plugin]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// POST /arion/sites/:siteId/plugin/updates/theme — trigger theme update
router.post('/sites/:siteId/plugin/updates/theme', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const stylesheet = req.body?.stylesheet;
  const userEmail = actorEmail(req) || req.user?.userId || null;

  if (!stylesheet) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'stylesheet is required', status: 400 } });

  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const logResult = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('updateType', sql.NVarChar(20), 'theme')
      .input('target', sql.NVarChar(300), stylesheet)
      .input('status', sql.NVarChar(20), 'pending')
      .input('triggeredBy', sql.NVarChar(200), userEmail)
      .query(`INSERT INTO arion.site_plugin_update_log (tenant_id, site_id, update_type, target, status, triggered_by) OUTPUT inserted.log_id VALUES (@tenantId, @siteId, @updateType, @target, @status, @triggeredBy)`);
    const logId = logResult.recordset[0].log_id;

    const r = await pluginApi.updateTheme(site, stylesheet);

    // 2026-06-27 (M-11 sibling) Tenant filter on update — same defect class
    // as M-11 patched for the plugin endpoint above. Without AND tenant_id=@tenantId
    // an attacker who enumerates log_id could overwrite another tenant's
    // theme update audit row.
    await pool.request()
      .input('logId', sql.UniqueIdentifier, logId)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('status', sql.NVarChar(20), r.ok ? 'success' : 'failure')
      .input('errorMsg', sql.NVarChar(sql.MAX), r.ok ? null : (r.errorText || 'unknown'))
      .query(`UPDATE arion.site_plugin_update_log SET status = @status, error_message = @errorMsg, completed_at = SYSDATETIMEOFFSET() WHERE log_id = @logId AND tenant_id = @tenantId`);

    res.json({
      data: { success: r.ok, stylesheet, log_id: logId },
      plugin_status: r.pluginStatus,
      errors: r.ok ? [] : [r.errorText || 'update failed'],
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[plugin:updates:theme]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// POST /arion/sites/:siteId/plugin/updates/core — trigger WP core update
router.post('/sites/:siteId/plugin/updates/core', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const userEmail = actorEmail(req) || req.user?.userId || null;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const logResult = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('updateType', sql.NVarChar(20), 'core')
      .input('target', sql.NVarChar(300), 'wordpress-core')
      .input('status', sql.NVarChar(20), 'pending')
      .input('triggeredBy', sql.NVarChar(200), userEmail)
      .query(`INSERT INTO arion.site_plugin_update_log (tenant_id, site_id, update_type, target, status, triggered_by) OUTPUT inserted.log_id VALUES (@tenantId, @siteId, @updateType, @target, @status, @triggeredBy)`);
    const logId = logResult.recordset[0].log_id;

    const r = await pluginApi.updateCore(site);

    // 2026-06-27 (M-11) scope log-row UPDATE to current tenant to prevent cross-tenant audit corruption
    const updResult = await pool.request()
      .input('logId', sql.UniqueIdentifier, logId)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('status', sql.NVarChar(20), r.ok ? 'success' : 'failure')
      .input('errorMsg', sql.NVarChar(sql.MAX), r.ok ? null : (r.errorText || 'unknown'))
      .query(`UPDATE arion.site_plugin_update_log SET status = @status, error_message = @errorMsg, completed_at = SYSDATETIMEOFFSET() WHERE log_id = @logId AND tenant_id = @tenantId`);
    if (updResult.rowsAffected[0] === 0) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Log entry not found', status: 404 } });
    }

    res.json({
      data: { success: r.ok, log_id: logId, detail: r.data || null },
      plugin_status: r.pluginStatus,
      errors: r.ok ? [] : [r.errorText || 'update failed'],
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[plugin:updates:core]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// POST /arion/sites/:siteId/plugin/performance/image-optimize — trigger LiteSpeed bulk image optim
router.post('/sites/:siteId/plugin/performance/image-optimize', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const r = await pluginApi.imageOptimize(site);

    res.json({
      data: r.data || { success: r.ok },
      plugin_status: r.pluginStatus,
      errors: r.ok ? [] : [r.errorText || 'image optimize failed'],
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[plugin:performance:image-optimize]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// GET /arion/sites/:siteId/plugin/security-events — read stored security events from DB
router.get('/sites/:siteId/plugin/security-events', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
  try {
    const pool = await getServicesPool();
    const result = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('limit', sql.Int, limit)
      .query(`
        SELECT TOP (@limit) event_id, event_type, severity, title, detail_json, source_ip, occurred_at, ack_at
        FROM arion.site_security_event
        WHERE site_id = @siteId AND tenant_id = @tenantId
        ORDER BY occurred_at DESC
      `);
    res.json({ data: { events: result.recordset }, meta: { tenant_id: tenantId, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[plugin:security-events]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// GET /arion/sites/:siteId/plugin/auto-update-config — read WP auto-update settings
router.get('/sites/:siteId/plugin/auto-update-config', (req, res) => runPluginProxy(req, res, async (site) => {
  const r = await pluginApi.autoUpdateConfig(site);
  return { data: r.data, pluginStatus: r.pluginStatus, errors: r.errors };
}, 'auto-update-config'));

// POST /arion/sites/:siteId/plugin/auto-update-config — toggle auto-update
// Body: { plugin?, theme?, enabled?, all_plugins?, all_themes? }
router.post('/sites/:siteId/plugin/auto-update-config', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    const r = await pluginApi.setAutoUpdate(site, req.body || {});
    res.json({
      data: r.data || null,
      plugin_status: r.pluginStatus,
      errors: r.ok ? [] : [r.errorText || 'auto-update toggle failed'],
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[plugin:auto-update-config:post]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// GET /arion/sites/:siteId/plugin/updates-log — history of update actions
router.get('/sites/:siteId/plugin/updates-log', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const result = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query(`
        SELECT TOP 50 log_id, update_type, target, previous_version, new_version,
               status, error_message, triggered_by, triggered_at, completed_at
        FROM arion.site_plugin_update_log
        WHERE site_id = @siteId AND tenant_id = @tenantId
        ORDER BY triggered_at DESC
      `);
    res.json({ data: { entries: result.recordset }, meta: { tenant_id: tenantId, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[plugin:updates-log]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/integrations/google/properties?siteId= ---
router.get('/integrations/google/properties', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    if (!hasSiteToken(site)) return res.status(409).json({ error: { code: 'NOT_CONNECTED', message: 'Google not connected. Complete OAuth first.', status: 409 } });

    const { getAccessToken } = await import('../lib/googleBusiness.js');
    const tokenData = await getAccessToken(siteRefreshToken(site));
    if (!tokenData) return res.status(502).json({ error: { code: 'TOKEN_ERROR', message: 'Failed to refresh Google token', status: 502 } });
    const accessToken = tokenData.access_token;

    // Fetch GA4 properties
    let ga4Properties = [];
    try {
      const ga4Res = await fetch('https://analyticsadmin.googleapis.com/v1beta/accountSummaries', {
        headers: { Authorization: 'Bearer ' + accessToken }
      });
      if (ga4Res.ok) {
        const data = await ga4Res.json();
        for (const acct of (data.accountSummaries || [])) {
          for (const prop of (acct.propertySummaries || [])) {
            ga4Properties.push({
              propertyId: prop.property.replace('properties/', ''),
              displayName: prop.displayName,
              account: acct.displayName,
            });
          }
        }
      }
    } catch (e) { console.warn('[google/properties] GA4 list error:', e.message); }

    // Fetch GSC sites
    let gscSites = [];
    try {
      const gscRes = await fetch('https://www.googleapis.com/webmasters/v3/sites', {
        headers: { Authorization: 'Bearer ' + accessToken }
      });
      if (gscRes.ok) {
        const data = await gscRes.json();
        gscSites = (data.siteEntry || []).map(s => ({
          siteUrl: s.siteUrl,
          permissionLevel: s.permissionLevel,
        }));
      }
    } catch (e) { console.warn('[google/properties] GSC list error:', e.message); }

    // v2.0.13 SMART AUTO-SELECT — auto-pick GA4 + GSC when there's no ambiguity.
    // Reduces friction: typical small-biz client has one GA4 property + one
    // GSC site for their domain. The picker only really needs to show when
    // the user manages multiple sites/properties on one Google account.
    const autoSelected = { ga4: null, gsc: null };
    let currentGa4 = site.ga4_property_id || null;
    let currentGsc = site.gsc_site_url || null;

    if (!currentGa4 && ga4Properties.length > 0) {
      // Robust match: strip non-alphanumeric, check both directions
      const siteHost = String(site.domain || '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
      const cleanHost = siteHost.toLowerCase().replace(/[^a-z0-9]/g, '');
      const ga4Match = ga4Properties.find((p) => {
        const cleanDn = (p.displayName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!cleanDn) return false;
        return cleanHost.includes(cleanDn) || cleanDn.includes(cleanHost);
      });
      const ga4Pick = ga4Match || (ga4Properties.length === 1 ? ga4Properties[0] : null);
      if (ga4Pick) {
        await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, siteId)
          .input('ga4PropertyId', sql.NVarChar(40), ga4Pick.propertyId)
          .query('UPDATE arion.site SET ga4_property_id = @ga4PropertyId WHERE tenant_id = @tenantId AND site_id = @siteId');
        currentGa4 = ga4Pick.propertyId;
        autoSelected.ga4 = { propertyId: ga4Pick.propertyId, displayName: ga4Pick.displayName, reason: ga4Match ? 'domain_match' : 'only_property' };
      }
    }

    if (!currentGsc && gscSites.length > 0) {
      const siteHost = String(site.domain || '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
      const gscMatch = gscSites.find((s) => {
        const sHost = String(s.siteUrl || '').replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
        return sHost === siteHost;
      });
      const gscPick = gscMatch || (gscSites.length === 1 ? gscSites[0] : null);
      if (gscPick) {
        await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, siteId)
          .input('gscSiteUrl', sql.NVarChar(500), gscPick.siteUrl)
          .query('UPDATE arion.site SET gsc_site_url = @gscSiteUrl WHERE tenant_id = @tenantId AND site_id = @siteId');
        currentGsc = gscPick.siteUrl;
        autoSelected.gsc = { siteUrl: gscPick.siteUrl, reason: gscMatch ? 'domain_match' : 'only_site' };
      }
    }

    // 2026-06-28 — P0 cross-tenant fix. Previously returned EVERY GA4/GSC
    // the user's Google account could see — operator picking one for the
    // wrong tenant would link e.g. Briarwood's GA4 into RII's arion.site
    // row (real cross-business data leak). Now we filter the returned
    // lists to only properties whose name/URL matches THIS site's domain.
    // When zero match found AND GOOGLE-MASTER-SERVICE-ACCOUNT-JSON is in
    // KV, the response flags can_auto_provision so the Portal can offer
    // the master-service-account path. "showAll=1" query param lets the
    // operator opt into the unfiltered list (legacy escape hatch — should
    // be rare).
    const siteHost = String(site.domain || '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '').toLowerCase();
    const cleanHost = siteHost.replace(/[^a-z0-9]/g, '');
    const matchesDomain = (haystack) => {
      const s = String(haystack || '').replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '').toLowerCase();
      const clean = s.replace(/[^a-z0-9]/g, '');
      if (!clean) return false;
      return clean === cleanHost || clean.includes(cleanHost) || cleanHost.includes(clean);
    };
    const showAll = String(req.query.showAll || '') === '1';
    const filteredGa4 = showAll ? ga4Properties : ga4Properties.filter((p) => matchesDomain(p.displayName));
    const filteredGsc = showAll ? gscSites : gscSites.filter((s) => matchesDomain(s.siteUrl));

    // If filter dropped everything, check whether master auto-provision is
    // available so the UI can offer it.
    let canAutoProvision = false;
    if (filteredGa4.length === 0 && filteredGsc.length === 0) {
      try {
        const { isIaMasterConfigured } = await import('../lib/iaMasterGoogle.js');
        canAutoProvision = await isIaMasterConfigured();
      } catch (e) { /* keep false */ }
    }

    // Resolve display name + match-state for the currently saved selection so
    // the UI tile can show "Connected to: <name>" without re-opening the picker.
    // Note: ga4Properties below is the FULL unfiltered list, so the lookup
    // succeeds even when the saved property is from a different domain.
    const normalizedGa4 = currentGa4 ? String(currentGa4).replace(/^properties\//, '') : null;
    const currentGa4Property = normalizedGa4
      ? ga4Properties.find((p) => String(p.propertyId) === normalizedGa4)
      : null;
    const currentGa4PropertyName = currentGa4Property ? currentGa4Property.displayName : null;
    const currentGa4MatchesDomain = currentGa4Property ? matchesDomain(currentGa4Property.displayName) : false;
    const currentGscMatchesDomain = currentGsc ? matchesDomain(currentGsc) : false;

    res.json({
      data: {
        ga4Properties: filteredGa4,
        gscSites: filteredGsc,
        ga4Properties_total: ga4Properties.length,
        gscSites_total: gscSites.length,
        domain_filter_active: !showAll,
        site_domain: site.domain || null,
        no_matching_properties: filteredGa4.length === 0 && filteredGsc.length === 0,
        can_auto_provision: canAutoProvision,
        currentGa4PropertyId: currentGa4,
        currentGa4PropertyName,
        currentGa4MatchesDomain,
        currentGscSiteUrl: currentGsc,
        currentGscMatchesDomain,
        auto_selected: autoSelected,
      },
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() }
    });
  } catch (err) {
    console.error('[google/properties]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- POST /arion/integrations/google/select ---
router.post('/integrations/google/select', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId, ga4PropertyId, gscSiteUrl } = req.body;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const updates = [];
    const request = pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId);

    if (ga4PropertyId !== undefined) {
      request.input('ga4PropertyId', sql.NVarChar(100), ga4PropertyId || null);
      updates.push('ga4_property_id = @ga4PropertyId');
    }
    if (gscSiteUrl !== undefined) {
      request.input('gscSiteUrl', sql.NVarChar(500), gscSiteUrl || null);
      updates.push('gsc_site_url = @gscSiteUrl');
      updates.push('gsc_connected = 1');
    }
    updates.push('updated_at = GETUTCDATE()');

    await request.query(`UPDATE arion.site SET ${updates.join(', ')} WHERE tenant_id = @tenantId AND site_id = @siteId`);

    res.json({ data: { ok: true, ga4PropertyId, gscSiteUrl }, meta: { tenant_id: tenantId, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[google/select]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// --- GET /arion/analytics?siteId=&period=&compare= ---
// GA4 analytics data pipeline — returns sessions, users, channels, devices, top pages
const analyticsCache = new Map();
const ANALYTICS_CACHE_TTL = 60 * 60 * 1000; // 60 minutes

router.get('/analytics', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  const period = parseInt(req.query.period) || 30;
  const compare = req.query.compare || 'none';
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });

  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    // DEV ONLY (ARION_DEMO_DATA) — see /search/performance for the rationale.
    if (demoShouldServe(site)) {
      const demo = await demoAnalytics(pool, site, period);
      if (demo) return res.json(demo);
    }
    if (!hasSiteToken(site) || !site.ga4_property_id) {
      return res.json({ connected: false, error: 'not_connected' });
    }

    // Cache check
    const cacheKey = `${siteId}:${period}:${compare}`;
    const cached = analyticsCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < ANALYTICS_CACHE_TTL) {
      return res.json(cached.data);
    }

    // Get access token
    const { getAccessToken } = await import('../lib/googleBusiness.js');
    const tokenData = await getAccessToken(siteRefreshToken(site));
    if (!tokenData || !tokenData.access_token) {
      return res.json({ connected: true, error: 'ga4_auth_expired' });
    }
    const accessToken = tokenData.access_token;
    const propertyId = site.ga4_property_id;
    const propPath = `properties/${propertyId}`;
    const ga4Url = `https://analyticsdata.googleapis.com/v1beta/${propPath}:runReport`;

    // Date ranges
    const endDate = 'yesterday';
    const startDate = `${period}daysAgo`;
    const dateRanges = [{ startDate, endDate }];

    // Comparison date range
    if (compare !== 'none') {
      let compStart, compEnd;
      if (compare === 'previous_period') {
        compStart = `${period * 2}daysAgo`;
        compEnd = `${period + 1}daysAgo`;
      } else if (compare === 'previous_30d') {
        compStart = `${period + 30}daysAgo`;
        compEnd = `${period + 1}daysAgo`;
      } else if (compare === 'previous_90d') {
        compStart = `${period + 90}daysAgo`;
        compEnd = `${period + 1}daysAgo`;
      }
      if (compStart) dateRanges.push({ startDate: compStart, endDate: compEnd });
    }

    // Visits are ENGAGED sessions (Brandon, 20 Nov 2026: "Yes, engaged only"): bots and drive-bys are not counted.
    // Every request for `sessions` in this handler asks GA4 for engagedSessions in the same place, so each total,
    // day, source, device and page below counts people who stayed or clicked.
    const asEngaged = (body) => ({ ...body, metrics: (body.metrics || []).map((m) => (m.name === 'sessions' ? { ...m, name: 'engagedSessions' } : m)), ...(body.orderBys ? { orderBys: body.orderBys.map((o) => (o.metric?.metricName === 'sessions' ? { ...o, metric: { ...o.metric, metricName: 'engagedSessions' } } : o)) } : {}) });
    async function ga4Fetch(body) {
      const r = await fetch(ga4Url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(asEngaged(body)),
      });
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        throw new Error(`GA4 ${r.status}: ${t.slice(0, 300)}`);
      }
      return r.json();
    }

    // 1. Summary metrics
    const summaryRes = await ga4Fetch({
      dateRanges: [dateRanges[0]],
      metrics: [
        { name: 'sessions' }, { name: 'activeUsers' }, { name: 'screenPageViews' },
        { name: 'bounceRate' }, { name: 'averageSessionDuration' },
      ],
    });
    const smv = summaryRes.rows?.[0]?.metricValues || [];
    const summary = {
      totalSessions: parseInt(smv[0]?.value || '0'),
      totalUsers: parseInt(smv[1]?.value || '0'),
      totalPageviews: parseInt(smv[2]?.value || '0'),
      bounceRate: parseFloat(smv[3]?.value || '0'),
      avgSessionDuration: parseFloat(smv[4]?.value || '0'),
    };

    // 2. Sessions by day
    const dailyRes = await ga4Fetch({
      dateRanges: [dateRanges[0]],
      dimensions: [{ name: 'date' }],
      metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
      orderBys: [{ dimension: { dimensionName: 'date' } }],
      limit: '366',
    });
    const sessionsByDay = (dailyRes.rows || []).map(r => ({
      date: r.dimensionValues[0].value.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'),
      sessions: parseInt(r.metricValues[0].value),
    }));
    const usersByDay = (dailyRes.rows || []).map(r => ({
      date: r.dimensionValues[0].value.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'),
      users: parseInt(r.metricValues[1].value),
    }));

    // 3. Channel breakdown
    const channelRes = await ga4Fetch({
      dateRanges: [dateRanges[0]],
      dimensions: [{ name: 'sessionDefaultChannelGroup' }],
      metrics: [{ name: 'sessions' }],
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: '10',
    });
    const totalForChannels = summary.totalSessions || 1;
    const channelBreakdown = (channelRes.rows || []).map(r => ({
      channel: r.dimensionValues[0].value,
      sessions: parseInt(r.metricValues[0].value),
      pct: Math.round((parseInt(r.metricValues[0].value) / totalForChannels) * 100),
    }));

    // 4. Device split
    const deviceRes = await ga4Fetch({
      dateRanges: [dateRanges[0]],
      dimensions: [{ name: 'deviceCategory' }],
      metrics: [{ name: 'sessions' }],
    });
    const deviceMap = {};
    let deviceTotal = 0;
    for (const r of (deviceRes.rows || [])) {
      const cat = r.dimensionValues[0].value.toLowerCase();
      const count = parseInt(r.metricValues[0].value);
      deviceMap[cat] = count;
      deviceTotal += count;
    }
    const deviceSplit = {
      mobile: deviceTotal ? Math.round((deviceMap.mobile || 0) / deviceTotal * 100) : 0,
      desktop: deviceTotal ? Math.round((deviceMap.desktop || 0) / deviceTotal * 100) : 0,
      tablet: deviceTotal ? Math.round((deviceMap.tablet || 0) / deviceTotal * 100) : 0,
    };
    // Ensure sums to 100
    const dSum = deviceSplit.mobile + deviceSplit.desktop + deviceSplit.tablet;
    if (dSum > 0 && dSum !== 100) deviceSplit.desktop += (100 - dSum);

    // 5. Top pages
    const pagesRes = await ga4Fetch({
      dateRanges: [dateRanges[0]],
      dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }],
      metrics: [{ name: 'screenPageViews' }, { name: 'sessions' }, { name: 'bounceRate' }, { name: 'averageSessionDuration' }],
      orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
      limit: '10',
    });
    const topPages = (pagesRes.rows || []).map(r => ({
      path: r.dimensionValues[0].value,
      title: r.dimensionValues[1].value,
      views: parseInt(r.metricValues[0].value),
      sessions: parseInt(r.metricValues[1].value),
      bounceRate: parseFloat(r.metricValues[2].value),
      avgDuration: parseFloat(r.metricValues[3].value),
    }));

    // 6. Traffic sources (source/medium)
    let trafficSources = [];
    try {
      const srcRes = await ga4Fetch({
        dateRanges: [dateRanges[0]],
        dimensions: [{ name: 'sessionSource' }, { name: 'sessionMedium' }],
        metrics: [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'bounceRate' }, { name: 'averageSessionDuration' }, { name: 'keyEvents' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: '15',
      });
      trafficSources = (srcRes.rows || []).map(r => ({
        source: r.dimensionValues[0].value,
        medium: r.dimensionValues[1].value,
        sessions: parseInt(r.metricValues[0].value),
        users: parseInt(r.metricValues[1].value),
        bounceRate: parseFloat(r.metricValues[2].value),
        avgDuration: parseFloat(r.metricValues[3].value),
        conversions: parseInt(r.metricValues[4].value),
      }));
    } catch (e) { console.warn('[analytics] trafficSources failed:', e.message); }

    // 7. Landing pages
    let landingPages = [];
    try {
      const lpRes = await ga4Fetch({
        dateRanges: [dateRanges[0]],
        dimensions: [{ name: 'landingPagePlusQueryString' }],
        metrics: [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'bounceRate' }, { name: 'averageSessionDuration' }, { name: 'keyEvents' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: '10',
      });
      landingPages = (lpRes.rows || []).map(r => ({
        page: r.dimensionValues[0].value,
        sessions: parseInt(r.metricValues[0].value),
        users: parseInt(r.metricValues[1].value),
        bounceRate: parseFloat(r.metricValues[2].value),
        avgDuration: parseFloat(r.metricValues[3].value),
        conversions: parseInt(r.metricValues[4].value),
      }));
    } catch (e) { console.warn('[analytics] landingPages failed:', e.message); }

    // 8. Geography (countries)
    let countries = [];
    try {
      const geoRes = await ga4Fetch({
        dateRanges: [dateRanges[0]],
        dimensions: [{ name: 'country' }],
        metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: '10',
      });
      countries = (geoRes.rows || []).map(r => ({
        country: r.dimensionValues[0].value,
        sessions: parseInt(r.metricValues[0].value),
        users: parseInt(r.metricValues[1].value),
      }));
    } catch (e) { console.warn('[analytics] countries failed:', e.message); }

    // 9. Cities
    let cities = [];
    try {
      const cityRes = await ga4Fetch({
        dateRanges: [dateRanges[0]],
        dimensions: [{ name: 'city' }],
        metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: '10',
      });
      cities = (cityRes.rows || []).map(r => ({
        city: r.dimensionValues[0].value,
        sessions: parseInt(r.metricValues[0].value),
        users: parseInt(r.metricValues[1].value),
      }));
    } catch (e) { console.warn('[analytics] cities failed:', e.message); }

    // 10. Browser breakdown
    let browsers = [];
    try {
      const brRes = await ga4Fetch({
        dateRanges: [dateRanges[0]],
        dimensions: [{ name: 'browser' }],
        metrics: [{ name: 'sessions' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: '8',
      });
      browsers = (brRes.rows || []).map(r => ({
        browser: r.dimensionValues[0].value,
        sessions: parseInt(r.metricValues[0].value),
      }));
    } catch (e) { console.warn('[analytics] browsers failed:', e.message); }

    // 11. New vs returning users
    let newVsReturning = [];
    try {
      const nvrRes = await ga4Fetch({
        dateRanges: [dateRanges[0]],
        dimensions: [{ name: 'newVsReturning' }],
        metrics: [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'engagementRate' }],
      });
      newVsReturning = (nvrRes.rows || []).map(r => ({
        type: r.dimensionValues[0].value,
        sessions: parseInt(r.metricValues[0].value),
        users: parseInt(r.metricValues[1].value),
        engagementRate: parseFloat(r.metricValues[2].value),
      }));
    } catch (e) { console.warn('[analytics] newVsReturning failed:', e.message); }

    // 12. Engagement metrics
    let engagement = {};
    try {
      const engRes = await ga4Fetch({
        dateRanges: [dateRanges[0]],
        metrics: [
          { name: 'engagedSessions' }, { name: 'engagementRate' },
          { name: 'eventsPerSession' }, { name: 'screenPageViewsPerSession' },
          { name: 'sessionsPerUser' }, { name: 'newUsers' },
          { name: 'eventCount' }, { name: 'keyEvents' },
          { name: 'scrolledUsers' },
        ],
      });
      const emv = engRes.rows?.[0]?.metricValues || [];
      engagement = {
        engagedSessions: parseInt(emv[0]?.value || '0'),
        engagementRate: parseFloat(emv[1]?.value || '0'),
        eventsPerSession: parseFloat(emv[2]?.value || '0'),
        pageviewsPerSession: parseFloat(emv[3]?.value || '0'),
        sessionsPerUser: parseFloat(emv[4]?.value || '0'),
        newUsers: parseInt(emv[5]?.value || '0'),
        totalEvents: parseInt(emv[6]?.value || '0'),
        keyEvents: parseInt(emv[7]?.value || '0'),
        scrolledUsers: parseInt(emv[8]?.value || '0'),
      };
    } catch (e) { console.warn('[analytics] engagement failed:', e.message); }

    // 13. Pageviews by day (for content trend)
    let pageviewsByDay = [];
    try {
      const pvRes = await ga4Fetch({
        dateRanges: [dateRanges[0]],
        dimensions: [{ name: 'date' }],
        metrics: [{ name: 'screenPageViews' }],
        orderBys: [{ dimension: { dimensionName: 'date' } }],
        limit: '366',
      });
      pageviewsByDay = (pvRes.rows || []).map(r => ({
        date: r.dimensionValues[0].value.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'),
        pageviews: parseInt(r.metricValues[0].value),
      }));
    } catch (e) { console.warn('[analytics] pageviewsByDay failed:', e.message); }

    // 14. Hours of day (best time to post)
    let hourlyBreakdown = [];
    try {
      const hourRes = await ga4Fetch({
        dateRanges: [dateRanges[0]],
        dimensions: [{ name: 'hour' }],
        metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
        orderBys: [{ dimension: { dimensionName: 'hour' } }],
      });
      hourlyBreakdown = (hourRes.rows || []).map(r => ({
        hour: parseInt(r.dimensionValues[0].value),
        sessions: parseInt(r.metricValues[0].value),
        users: parseInt(r.metricValues[1].value),
      }));
    } catch (e) { console.warn('[analytics] hourlyBreakdown failed:', e.message); }

    // 15. Day of week
    let dayOfWeekBreakdown = [];
    try {
      const dowRes = await ga4Fetch({
        dateRanges: [dateRanges[0]],
        dimensions: [{ name: 'dayOfWeekName' }],
        metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
      });
      dayOfWeekBreakdown = (dowRes.rows || []).map(r => ({
        day: r.dimensionValues[0].value,
        sessions: parseInt(r.metricValues[0].value),
        users: parseInt(r.metricValues[1].value),
      }));
    } catch (e) { console.warn('[analytics] dayOfWeekBreakdown failed:', e.message); }

    // 6. Comparison (if requested) — full breakdowns for comparison period
    let comparison = null;
    if (dateRanges.length > 1) {
      try {
        // Comparison summary
        const compRes = await ga4Fetch({
          dateRanges: [dateRanges[1]],
          metrics: [
            { name: 'sessions' }, { name: 'activeUsers' }, { name: 'screenPageViews' },
            { name: 'bounceRate' }, { name: 'averageSessionDuration' },
            { name: 'engagementRate' },
            { name: 'eventsPerSession' }, { name: 'screenPageViewsPerSession' },
          ],
        });
        const cmv = compRes.rows?.[0]?.metricValues || [];
        const compSummary = {
          totalSessions: parseInt(cmv[0]?.value || '0'),
          totalUsers: parseInt(cmv[1]?.value || '0'),
          totalPageviews: parseInt(cmv[2]?.value || '0'),
          bounceRate: parseFloat(cmv[3]?.value || '0'),
          avgSessionDuration: parseFloat(cmv[4]?.value || '0'),
          engagedSessions: parseInt(cmv[0]?.value || '0'),
          engagementRate: parseFloat(cmv[5]?.value || '0'),
          eventsPerSession: parseFloat(cmv[6]?.value || '0'),
          pageviewsPerSession: parseFloat(cmv[7]?.value || '0'),
        };

        // Comparison daily sessions (for chart overlay)
        let compSessionsByDay = [];
        try {
          const compDaily = await ga4Fetch({
            dateRanges: [dateRanges[1]],
            dimensions: [{ name: 'date' }],
            metrics: [{ name: 'sessions' }],
            orderBys: [{ dimension: { dimensionName: 'date' } }],
            limit: '366',
          });
          compSessionsByDay = (compDaily.rows || []).map(r => ({
            date: r.dimensionValues[0].value.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'),
            sessions: parseInt(r.metricValues[0].value),
          }));
        } catch (e) { /* ignore */ }

        // Comparison channels
        let compChannels = [];
        try {
          const compCh = await ga4Fetch({
            dateRanges: [dateRanges[1]],
            dimensions: [{ name: 'sessionDefaultChannelGroup' }],
            metrics: [{ name: 'sessions' }],
            orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
            limit: '10',
          });
          compChannels = (compCh.rows || []).map(r => ({
            channel: r.dimensionValues[0].value,
            sessions: parseInt(r.metricValues[0].value),
          }));
        } catch (e) { /* ignore */ }

        // Comparison devices
        let compDevices = {};
        try {
          const compDev = await ga4Fetch({
            dateRanges: [dateRanges[1]],
            dimensions: [{ name: 'deviceCategory' }],
            metrics: [{ name: 'sessions' }],
          });
          let devTotal = 0;
          const devMap = {};
          for (const r of (compDev.rows || [])) {
            const c = parseInt(r.metricValues[0].value);
            devMap[r.dimensionValues[0].value.toLowerCase()] = c;
            devTotal += c;
          }
          compDevices = {
            mobile: devTotal ? Math.round((devMap.mobile || 0) / devTotal * 100) : 0,
            desktop: devTotal ? Math.round((devMap.desktop || 0) / devTotal * 100) : 0,
            tablet: devTotal ? Math.round((devMap.tablet || 0) / devTotal * 100) : 0,
          };
        } catch (e) { /* ignore */ }

        // Comparison new vs returning
        let compNewVsReturning = [];
        try {
          const compNvr = await ga4Fetch({
            dateRanges: [dateRanges[1]],
            dimensions: [{ name: 'newVsReturning' }],
            metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
          });
          compNewVsReturning = (compNvr.rows || []).map(r => ({
            type: r.dimensionValues[0].value,
            sessions: parseInt(r.metricValues[0].value),
            users: parseInt(r.metricValues[1].value),
          }));
        } catch (e) { /* ignore */ }

        comparison = {
          summary: compSummary,
          sessionsByDay: compSessionsByDay,
          channelBreakdown: compChannels,
          deviceSplit: compDevices,
          newVsReturning: compNewVsReturning,
          deltas: {
            sessions: summary.totalSessions - compSummary.totalSessions,
            sessionsPct: compSummary.totalSessions ? Math.round(((summary.totalSessions - compSummary.totalSessions) / compSummary.totalSessions) * 100) : null,
            users: summary.totalUsers - compSummary.totalUsers,
            usersPct: compSummary.totalUsers ? Math.round(((summary.totalUsers - compSummary.totalUsers) / compSummary.totalUsers) * 100) : null,
            pageviews: summary.totalPageviews - compSummary.totalPageviews,
          },
        };
      } catch (e) { console.warn('[analytics] comparison query failed:', e.message); }
    }

    // Calculate date range strings
    const now = new Date();
    const end = new Date(now);
    end.setDate(end.getDate() - 1);
    const start = new Date(now);
    start.setDate(start.getDate() - period);

    const result = {
      connected: true,
      period,
      dateRange: { start: start.toISOString().split('T')[0], end: end.toISOString().split('T')[0] },
      summary,
      engagement,
      sessionsByDay,
      usersByDay,
      pageviewsByDay,
      channelBreakdown,
      deviceSplit,
      topPages,
      landingPages,
      trafficSources,
      countries,
      cities,
      browsers,
      newVsReturning,
      hourlyBreakdown,
      dayOfWeekBreakdown,
      comparison,
    };

    // Cache
    analyticsCache.set(cacheKey, { data: result, ts: Date.now() });

    res.json(result);
  } catch (err) {
    console.error('[arion/analytics]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ── Monthly metric series — the storage foundation for the Trends model ──
// GET /arion/insights/metrics?siteId=&months=12
// Returns 12 months of every ARION data point so the client builds all six
// Trends dashboards from one fetch. Demo-generated in dev, arion.metric_monthly
// in prod. See lib/arionMetrics.js + INSIGHTS_MODEL_SPEC.md.
router.get('/insights/metrics', async (req, res) => {
  try {
    const tenantId = req.tenant.tenantId;
    const siteId = req.query.siteId;
    const months = Math.min(24, Math.max(3, parseInt(req.query.months) || 12));
    if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required' } });
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found' } });
    // Kept a few minutes per business, site and window (D-ARION-INSIGHTS-TIMEOUT, lib/insightsMetricsCache.js).
    const out = await insightsMetricsCache.get(insightsMetricsKey(tenantId, site.site_id, months), () => getArionMetrics(pool, site, months));
    res.json(out);
  } catch (err) {
    console.error('[arion/insights/metrics]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// ── IA Insights v5.x — score history + prior-period lookup ───────────
//
// Frontend trend engines run client-side. The endpoints below let the
// Trends page persist the resulting scores per period and look up the
// prior period's scores for ghost-bar comparison.

// ── Monthly period normalization (Brandon, 2026-07-24) ───────────────
//
// These are MONTHLY reports. The underlying feeds can be daily or weekly,
// but a score belongs to a calendar month and there must be exactly ONE
// row per (site, report, month).
//
// Before this, period_end was whatever date the browser happened to post,
// so the page writing a row on every visit produced several rows inside a
// single month (prod IA tenant: 2026-06-17, 06-21, 06-22, 06-26 — four
// "periods" in June). That made the MoM comparison meaningless and made
// the sparkline read as noise.
//
// Normalizing to month boundaries makes the MERGE key collapse naturally:
// repeated visits inside a month UPDATE the same row, so the current
// month is a running score and closed months are final.
function monthBounds(dateStr) {
  const d = new Date(`${String(dateStr).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const start = new Date(Date.UTC(y, m, 1));
  const end = new Date(Date.UTC(y, m + 1, 0)); // day 0 of next month = last day of this one
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

// POST /arion/ia-insights/scores — upsert current-period scores
router.post('/ia-insights/scores', async (req, res) => {
  try {
    const tenantId = req.tenant.tenantId;
    const { siteId, periodEnd, scores, sections } = req.body || {};
    if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required' } });
    if (!scores || typeof scores !== 'object') return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'scores object required' } });
    if (!periodEnd) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'periodEnd required (YYYY-MM-DD)' } });

    // Snap whatever the caller sent to the calendar month it falls in. The
    // client no longer controls the period boundary — one row per month.
    const bounds = monthBounds(periodEnd);
    if (!bounds) return res.status(400).json({ error: { code: 'BAD_PARAM', message: 'periodEnd must be YYYY-MM-DD' } });

    const pool = await getServicesPool();
    let written = 0;
    for (const [reportKey, scoreVal] of Object.entries(scores)) {
      const intScore = Math.max(0, Math.min(100, Math.round(Number(scoreVal) || 0)));
      // Per-SECTION values for this report. `sections` is the engine's
      // scoreInputs array — the major contributors to the report score.
      // Persisting them is what makes month-over-month movement available
      // PER SECTION instead of only for the report as a whole; without it a
      // client can see the score fell but not which part of the business
      // caused it. Column existed since the original schema and was never
      // written (prod: 88 rows, 88 NULL).
      let sectionsJson = null;
      const raw = sections && sections[reportKey];
      if (Array.isArray(raw) && raw.length) {
        try {
          const trimmed = raw.slice(0, 12).map((si) => ({
            key: String(si.key ?? '').slice(0, 60),
            value: si.value === null || si.value === undefined ? null : si.value,
            weight: Number(si.weight) || 0,
            note: si.note ? String(si.note).slice(0, 240) : undefined,
          }));
          const j = JSON.stringify(trimmed);
          // Guard the column against a runaway payload.
          if (j.length <= 8000) sectionsJson = j;
        } catch { /* leave null — a bad payload must never block the score */ }
      }
      try {
        await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, siteId)
          .input('reportKey', sql.NVarChar(40), reportKey)
          .input('periodEnd', sql.Date, bounds.end)
          .input('periodStart', sql.Date, bounds.start)
          .input('score', sql.Int, intScore)
          .input('sections', sql.NVarChar(sql.MAX), sectionsJson)
          .query(`MERGE arion.ia_insights_score_history AS tgt
                  USING (SELECT @tenantId AS tenant_id, @siteId AS site_id, @reportKey AS report_key, @periodEnd AS period_end) AS src
                  ON tgt.tenant_id=src.tenant_id AND tgt.site_id=src.site_id AND tgt.report_key=src.report_key AND tgt.period_end=src.period_end
                  WHEN MATCHED THEN UPDATE SET score=@score, period_start=@periodStart,
                    score_inputs_json=COALESCE(@sections, tgt.score_inputs_json), updated_at=SYSUTCDATETIME()
                  WHEN NOT MATCHED THEN INSERT (tenant_id, site_id, report_key, period_end, period_start, score, score_inputs_json)
                    VALUES (@tenantId, @siteId, @reportKey, @periodEnd, @periodStart, @score, @sections);`);
        written++;
      } catch (e) { console.warn('[ia-insights/scores] upsert failed', reportKey, e.message); }
    }
    res.json({ ok: true, written });
  } catch (err) {
    console.error('[ia-insights/scores POST]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// GET /arion/ia-insights/prior-scores?siteId=&beforeDate=YYYY-MM-DD
// Returns the most recent score history row per report_key whose period_end
// is strictly before the supplied date — i.e. the "prior period" comparison.
router.get('/ia-insights/prior-scores', async (req, res) => {
  try {
    const tenantId = req.tenant.tenantId;
    const siteId = req.query.siteId;
    const beforeDate = req.query.beforeDate || new Date().toISOString().slice(0, 10);
    if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required' } });
    const pool = await getServicesPool();
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('beforeDate', sql.Date, beforeDate)
      .query(`WITH ranked AS (
                SELECT report_key, score, period_end,
                       ROW_NUMBER() OVER (PARTITION BY report_key ORDER BY period_end DESC) AS rn
                FROM arion.ia_insights_score_history
                WHERE tenant_id=@tenantId AND site_id=@siteId AND period_end < @beforeDate
              )
              SELECT report_key, score, period_end FROM ranked WHERE rn = 1`);
    const scores = {};
    for (const row of r.recordset) scores[row.report_key] = { score: row.score, periodEnd: row.period_end };
    res.json({ data: scores });
  } catch (err) {
    console.error('[ia-insights/prior-scores]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// GET /arion/ia-insights/score-history?siteId=&reportKey=&limit=12
// Returns the last N periods of scores for a single report — used for
// sparkline trend within an expanded report card.
router.get('/ia-insights/score-history', async (req, res) => {
  try {
    const tenantId = req.tenant.tenantId;
    const siteId = req.query.siteId;
    const reportKey = req.query.reportKey;
    const limit = Math.min(60, parseInt(req.query.limit) || 12);
    if (!siteId || !reportKey) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId and reportKey required' } });
    const pool = await getServicesPool();
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('reportKey', sql.NVarChar(40), reportKey)
      .input('limit', sql.Int, limit)
      .query(`SELECT TOP (@limit) period_end, score
              FROM arion.ia_insights_score_history
              WHERE tenant_id=@tenantId AND site_id=@siteId AND report_key=@reportKey
              ORDER BY period_end DESC`);
    res.json({ data: r.recordset.reverse() });
  } catch (err) {
    console.error('[ia-insights/score-history]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// GET /arion/ia-insights/service-area?siteId=  — read tenant service area config
// PUT /arion/ia-insights/service-area — update
router.get('/ia-insights/service-area', async (req, res) => {
  try {
    const tenantId = req.tenant.tenantId;
    const siteId = req.query.siteId;
    if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required' } });
    const pool = await getServicesPool();
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId).input('siteId', sql.UniqueIdentifier, siteId)
      .query(`SELECT service_area_json, service_category FROM arion.site WHERE site_id=@siteId AND tenant_id=@tenantId`);
    const raw = r.recordset[0]?.service_area_json || null;
    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch { /* ignore */ }
    const serviceCategory = r.recordset[0]?.service_category || null;
    res.json({ data, service_category: serviceCategory });
  } catch (err) {
    console.error('[ia-insights/service-area GET]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

router.put('/ia-insights/service-area', async (req, res) => {
  try {
    const tenantId = req.tenant.tenantId;
    const { siteId, serviceArea, serviceCategory } = req.body || {};
    if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required' } });
    const pool = await getServicesPool();
    const sets = [];
    const r = pool.request().input('tenantId', sql.UniqueIdentifier, tenantId).input('siteId', sql.UniqueIdentifier, siteId);
    // Only touch keys the caller passed (so partial updates don't blank fields).
    if ('serviceArea' in (req.body || {})) {
      r.input('json', sql.NVarChar(sql.MAX), serviceArea ? JSON.stringify(serviceArea) : null);
      sets.push('service_area_json=@json');
    }
    if ('serviceCategory' in (req.body || {})) {
      r.input('cat', sql.NVarChar(60), serviceCategory || null);
      sets.push('service_category=@cat');
    }
    if (!sets.length) return res.status(400).json({ error: { code: 'MISSING_FIELDS', message: 'serviceArea or serviceCategory required' } });
    await r.query(`UPDATE arion.site SET ${sets.join(', ')} WHERE site_id=@siteId AND tenant_id=@tenantId`);
    res.json({ ok: true });
  } catch (err) {
    console.error('[ia-insights/service-area PUT]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// GET /arion/ia-insights/benchmarks?category=  — list industry benchmarks
router.get('/ia-insights/benchmarks', async (req, res) => {
  try {
    const category = req.query.category;
    const pool = await getServicesPool();
    const r = pool.request();
    let q = `SELECT service_category, metric_key, benchmark_value, units, notes FROM arion.ia_insights_benchmark`;
    if (category) { r.input('cat', sql.NVarChar(60), category); q += ' WHERE service_category=@cat'; }
    q += ' ORDER BY service_category, metric_key';
    const rs = await r.query(q);
    res.json({ data: rs.recordset });
  } catch (err) {
    console.error('[ia-insights/benchmarks]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// --- GET /arion/analytics/insights?siteId= ---
router.get('/analytics/insights', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId;
  if (!siteId) return res.status(400).json({ error: { code: 'MISSING_PARAM', message: 'siteId required', status: 400 } });
  try {
    const pool = await getServicesPool();
    const result = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query(`SELECT report_type, period_start, period_end, generated_at, argus_insights, tier_generated
        FROM arion.insight_reports WHERE tenant_id = @tenantId AND site_id = @siteId
        ORDER BY generated_at DESC`);
    const reports = result.recordset.map(r => ({
      reportType: r.report_type,
      periodStart: r.period_start,
      periodEnd: r.period_end,
      generatedAt: r.generated_at,
      tierGenerated: r.tier_generated,
      argusInsights: r.argus_insights ? JSON.parse(r.argus_insights) : null,
    }));
    res.json({ data: reports, meta: { tenant_id: tenantId, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[analytics/insights]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ============================================================
// Multi-location Google Business Profile (Onboarding V3 Phase 3)
// ============================================================
//
// Tenants with more than one GBP listing (regional plumbing chains,
// multi-location dental practices, etc.) need every location auto-imported
// rather than picking just one. arion.business_location is the canonical
// row-per-location store; gbpSync.syncAllLocations populates it on every
// OAuth completion + on-demand via POST /sync below.
//
// The legacy single-location flow (arion.site.gbp_location_name +
// /sites/:siteId/gbp/select-location) keeps working; that picks which
// location a given SITE is anchored to. This new layer is tenant-scoped
// because a tenant's locations are a property of the tenant, not a site.

// GET /arion/business-locations
// List all GBP locations for this business.
router.get('/business-locations', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  try {
    const pool = await getServicesPool();
    const result = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .query(`
        SELECT location_id, tenant_id, site_id, gbp_account_id, gbp_location_id,
               location_name, display_name, address_line1, city, region,
               postal_code, country, latitude, longitude, phone, website,
               primary_category, place_id, review_uri, is_primary, is_verified,
               last_synced_at, created_at, updated_at
        FROM arion.business_location
        WHERE tenant_id = @tenantId
        ORDER BY is_primary DESC, display_name ASC
      `);
    res.json({
      data: result.recordset,
      meta: {
        tenant_id: tenantId,
        count: result.recordset.length,
        primary: result.recordset.find((r) => r.is_primary === true || r.is_primary === 1)?.location_id || null,
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.error('[business-locations:list]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// POST /arion/business-locations/:id/set-primary
// Promote one location to primary (and demote the previous primary).
router.post('/business-locations/:id/set-primary', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { id } = req.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'id must be a UUID', status: 400 } });
  }
  try {
    const { setPrimaryLocation } = await import('../lib/integrations/gbpSync.js');
    const result = await setPrimaryLocation(tenantId, id);
    if (!result) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Location not found for this business', status: 404 } });
    }
    res.json({
      data: { primary_location_id: result.primary_location_id, updated: true },
      meta: { tenant_id: tenantId, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error('[business-locations:set-primary]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// POST /arion/business-locations/sync?siteId=...
// Trigger a fresh sync against Google. Uses the gbp_oauth_token_ref on the
// given site (or, if no siteId provided, the first site for the tenant).
// Returns { added, updated, removed, total, primary }.
router.post('/business-locations/sync', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.query.siteId || req.body?.siteId || null;
  try {
    const pool = await getServicesPool();
    let siteRow;
    if (siteId) {
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .query(`SELECT site_id, domain, ${tokenColumnsSql()} FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId`);
      siteRow = r.recordset[0];
    } else {
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .query(`SELECT TOP 1 site_id, domain, ${tokenColumnsSql()} FROM arion.site WHERE tenant_id = @tenantId AND ${hasSiteTokenSql()} ORDER BY created_at`);
      siteRow = r.recordset[0];
    }
    if (!siteRow || !hasSiteToken(siteRow)) {
      return res.status(400).json({ error: { code: 'NOT_CONNECTED', message: 'No Google-connected site for this business', status: 400 } });
    }
    const access = await googleAccessForSite(siteRow);
    if (access.refusal) return res.status(409).json(refusalBody(access.refusal));
    const { tokenData } = access;
    if (!tokenData) {
      return res.status(401).json({ error: { code: 'AUTH_EXPIRED', message: 'Google authorization expired — reconnect', status: 401 } });
    }
    const { syncAllLocations } = await import('../lib/integrations/gbpSync.js');
    const result = await syncAllLocations(tenantId, tokenData.access_token, {
      siteId: siteRow.site_id,
      siteDomain: siteRow.domain,
    });
    res.json({ data: result, meta: { tenant_id: tenantId, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[business-locations:sync]', err);
    if (err.code === 'gbp_quota_exceeded') {
      return res.status(429).json({ error: { code: 'GBP_QUOTA_EXCEEDED', message: 'Google Business Profile API has no quota allocated', status: 429 } });
    }
    if (err.code === 'gbp_api_disabled') {
      return res.status(503).json({ error: { code: 'GBP_API_DISABLED', message: 'Google Business Profile API is not enabled on the project', status: 503 } });
    }
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

/**
 * Is this a WordPress admin screen we are willing to send somebody to?
 *
 * A PRESENCE check on an allowed shape — one admin file, optionally with a
 * query string — never the absence of a bad one
 * (memory: reference_absence_based_guards_fail_open). Everything that is not
 * exactly that shape (an absolute URL, a protocol, a `..`, a leading slash, a
 * path with directories in it) simply does not match, so the caller lands on
 * the dashboard instead of somewhere it was talked into.
 *
 * The plugin checks it again at redeem time and runs it through admin_url(),
 * so neither end alone is load-bearing.
 */
export function isSafeAdminDest(dest) {
  const d = String(dest == null ? '' : dest).trim();
  if (!d || d.length > 200) return false;
  return /^[a-z0-9_-]+\.php(\?[A-Za-z0-9_\-=&%.,+]*)?$/.test(d);
}

export default router;

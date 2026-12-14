import 'dotenv/config';
import { errorLogObserver } from './middleware/errorLogObserver.js';
import cors from 'cors';
import { createFreeSitesPublicRouter, createFreeSiteSignupRouter, createFreeSitesAdminRouter, createFreeSitesInternalRouter, freeSiteOwnerSeen } from './routes/freeSites.js';
import { PUBLIC_BEACON_PATH, publicBeaconCors, skipForPublicBeacon } from './lib/publicCors.js';
import express from 'express';

import { requireAuth } from './middleware/requireAuth.js';
import { tenantResolution } from './middleware/tenantResolution.js';
import { requireArionAccess } from './middleware/requireArionAccess.js';
import { requireTenantMember } from './middleware/requireTenantMember.js';
// ARION feature gate — "is this feature in your plan?" (11 Oct 2026). Each
// tiered path names a catalog feature key (middleware/arionRouteFeatures.js
// ROUTE_FEATURES); platform-api's payload.features[key] answers it. Replaces
// the old per-path tier table (deleted 11 Oct 2026).
import { arionRouteFeatures } from './middleware/arionRouteFeatures.js';
import { checkFeatureKeysAtStartup } from './lib/featureKeys.js';
// The signed-in ARION setup routes stop when ARION is not in the business's
// subscription (11 Oct 2026); see the middleware's header.
import { requireArionSubscription } from './middleware/requireArionSubscription.js';
import { enforceEmergencyReadOnly } from './middleware/enforceEmergencyReadOnly.js';
import { enforceViewAsReadOnly } from './middleware/enforceViewAsReadOnly.js';

import { logConfigHealthAtStartup } from './lib/configHealth.js';
import healthRouter from './routes/health.js';
import arionRouter from './routes/arion.js';
import ssoRouter from './routes/sso.js';
import internalRouter from './routes/internal.js';
// Flow engine phase 3: ARION's steps, called by platform-api's flow engine with
// PLATFORM_INTERNAL_TOKEN (not ARION_INGEST_KEY). Mounted before /internal.
import flowActionsRouter from './routes/internal/flowActions.js';
// The AI answer runner's door (x-arion-ingest-key), rung by arion-func's timer.
import { createSeoAiTickRouter } from './routes/internal/seoAiTick.js';
// The link checks' and the keyword data's doors (x-arion-ingest-key), rung by arion-func's timers.
import { createSeoLinksTickRouter } from './routes/internal/seoLinksTick.js';
import { createSeoGridTickRouter } from './routes/internal/seoGridTick.js';
import { createSeoMentionsTickRouter } from './routes/internal/seoMentionsTick.js';
import { createHostingTickRouter } from './routes/internal/hostingTick.js';
import publicFormsRouter from './routes/publicForms.js';
import publicSiteMediaRouter from './routes/publicSiteMedia.js';
import publicSite404Router from './routes/publicSite404.js';
import publicContentImageRouter from './routes/publicContentImage.js';
import { createContentPlanTickRouter } from './routes/internal/contentPlanTick.js';
import contentAgentReviseRouter from './routes/internal/contentAgentRevise.js';
import argusActionsRouter from './routes/internal/argusActions.js';
import adminSpamMonitorRouter from './routes/admin/spamMonitor.js';
import { createSpamMonitorTickRouter } from './routes/internal/spamMonitorTick.js';
import { createConfigWatchRouter } from './routes/internal/configWatchTick.js';
import { createSeoKeywordDataTickRouter } from './routes/internal/seoKeywordDataTick.js';
// The scheduled SEO reports' door (x-arion-ingest-key), rung daily by arion-func's timer.
import { createSeoReportTickRouter } from './routes/internal/seoReportTick.js';
// The nightly copy of the earlier tracker's readings for sites already moved
// (x-arion-ingest-key), rung by arion-func's timer at 03:40 UTC.
import { createSeoHistorySyncRouter } from './routes/internal/seoHistorySync.js';
// Paid ads (HH2, 10 Nov 2026): the nightly Google Ads results copy, rung by arion-func adsNightlySync.
import { createAdsTickRouter } from './routes/internal/adsTick.js';
// The cold-email sending domain + mailboxes per Lead Gen business (27 Oct 2026).
import { createColdSenderRouter } from './routes/internal/coldSender.js';
import { createNewsletterPostRouter } from './routes/internal/newsletterPost.js';
import oauthRouter from './routes/oauth.js';
import submitRouter from './routes/submit.js';
import onboardingDomainsRouter from './routes/onboarding/domains.js';
import onboardingCheckoutRouter from './routes/onboarding/checkout.js';
import onboardingWebhookRouter from './routes/onboarding/webhook.js';
import onboardingSubmitRouter from './routes/onboarding/submit.js';
import onboardingStatusRouter from './routes/onboarding/status.js';
import onboardingSessionInfoRouter from './routes/onboarding/session-info.js';
import onboardingActivateRouter from './routes/onboarding/activate.js';
import onboardingActivateResendRouter from './routes/onboarding/activateResend.js';
import onboardingRunnerRouter from './routes/onboarding/runner.js';
import { createWebsiteBuildRouter, createWebsiteBuildInternalRouter } from './routes/websiteBuild.js';
import onboardingGoogleOauthRouter from './routes/onboarding/google-oauth.js';
import onboardingBingOauthRouter from './routes/onboarding/bing-oauth.js';
import adminOnboardExistingRouter from './routes/admin/onboardExisting.js';
import adminSiteRequestsRouter from './routes/admin/siteRequests.js';
import { createMailboxesAdminRouter } from './routes/arion/mailboxes.js';
import provisioningRouter from './routes/provisioning.js';
import pluginRouter from './routes/plugin.js';
import argusRouter from './routes/argus.js';
import intelligenceRouter from './routes/intelligence.js';
import auditRouter, { startAuditSweep } from './routes/audit.js';
import { startColdSenderCarryOn } from './lib/coldSenderCarryOn.js';
import { startScheduledPostsPublisher } from './lib/sitePublish/scheduledPosts.js';
import { startSearchConsoleDailySync } from './lib/searchConsoleSync.js';
import { makeBrandPortalOriginTest } from './lib/brandCors.js';
import { seRankingRetired } from './lib/seRankingRetired.js';

const app = express();
const port = process.env.PORT || 3000;

process.on('unhandledRejection', (err) => console.error('[fatal] unhandledRejection', err));
process.on('uncaughtException', (err) => console.error('[fatal] uncaughtException', err));

function getCorsOrigins() {
  const raw = (process.env.CORS_ORIGINS || '').trim();
  if (!raw) return ['http://localhost:5173', 'http://127.0.0.1:5173'];
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

function isAllowedScmOrigin(origin) {
  return typeof origin === "string" && /^https:\/\/.+\.scm\..+\.azurewebsites\.net$/i.test(origin);
}

const allowedOrigins = getCorsOrigins();
const isBrandPortalOrigin = makeBrandPortalOriginTest();
const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    if (isAllowedScmOrigin(origin)) return callback(null, true);
    // The two Portal addresses (IA's and IDA's app.getida.ai), whatever CORS_ORIGINS says (lib/brandCors.js).
    if (isBrandPortalOrigin(origin)) return callback(null, true);
    return callback(new Error('CORS blocked for origin: ' + origin));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  // x-actas-mode: the Portal attaches it to EVERY request during a founder
  // emergency act-as session (emergencyActAs.ts). Missing from this list it
  // fails preflight and the browser blocks every ARION call for the whole
  // 30-minute session (found 2026-07-26 walking Briarwood in dev).
  allowedHeaders: ['Authorization', 'Content-Type', 'x-tenant-key', 'x-tenant-id', 'x-site-id', 'x-arion-ingest-key', 'x-portal-context', 'x-dev-tenant', 'x-dev-tier', 'x-actas-mode'],
  credentials: false
};

// A website's own pages (any domain) call these: the robot check's challenge,
// a fresh form stamp and a static site's form post. Before the Portal's CORS
// rule on purpose; see routes/publicForms.js.
app.use('/public/forms', publicFormsRouter);
// A website's kept pictures (routes/publicSiteMedia.js): the post editor shows them.
app.use('/public/site-media', publicSiteMediaRouter);
// A published website's 404 page tells us what was not found (routes/publicSite404.js).
app.use('/public/site-404', publicSite404Router);
// A planned blog draft's featured image, by its signed address (routes/publicContentImage.js).
app.use('/public/content-image', publicContentImageRouter);
// Free websites on idasites.com (routes/freeSites.js): their visit ping and "Report this site".
app.use('/public/free-sites', createFreeSitesPublicRouter());

// A published website (any domain) sends its page views to /webhooks/beacon
// (routes/submit.js). It is public like /public/forms: any origin may POST it,
// and the Portal-only rule below must not refuse it first (6 Nov 2026: client
// sites' beacons answered 500 "CORS blocked for origin", so no page view was
// stored). See lib/publicCors.js.
app.use(PUBLIC_BEACON_PATH, cors(publicBeaconCors));
app.use(skipForPublicBeacon(cors(corsOptions)));
app.options(/.*/, skipForPublicBeacon(cors(corsOptions)));
app.use((req, res, next) => (req.method === 'OPTIONS' ? res.sendStatus(204) : next()));

// Mount the Stripe webhook BEFORE express.json so the router can apply raw-body
// parsing internally (signature verification needs the byte-exact request body).
app.use('/onboarding/webhook', onboardingWebhookRouter);

// The website check (any agency's custom action, routes/audit.js). Also BEFORE
// express.json: POST /audit/runs verifies a signature over the raw bytes, and
// the router applies express.raw itself. GET /audit/files/:runId is keyed.
app.use('/audit', auditRouter);

// A publish carries the files of a whole site (routes/arion/publish.js), and a
// design the whole Design Builder site (routes/arion/siteDesign.js); they are
// parsed here, before the 2 MB parser below, which then leaves it alone.
app.use(/^\/arion\/sites\/[^/]+\/(publish|design)$/, express.json({ limit: '40mb' }));
// The AI website build's first preview carries the whole compiled site (AI website in minutes, 6 Nov 2026).
app.use(/^\/(onboarding\/build|arion\/website-build)\/publish-preview$/, express.json({ limit: '40mb' }));
// Setup step B's logo (6 Nov 2026) and, on a template build, its photos (16 Nov 2026): a file up to 15 MB, as base64 in JSON.
app.use(/^\/(onboarding\/build|arion\/website-build)\/(logo|photo)$/, express.json({ limit: '21mb' }));
// A post's body built in Website Studio (routes/arion/sitePosts.js PUT /posts/:id/design, 6 Nov 2026): up to 2 MB of design, so a little more than the parser below.
app.use(/^\/arion\/sites\/[^/]+\/site-posts\/posts\/[^/]+\/design$/, express.json({ limit: '4mb' }));
app.use(express.json({ limit: '2mb' }));

// Sept-A F7: passive >=400 observer -> core.error_log.
app.use(errorLogObserver('arion'));

const startedAt = new Date().toISOString();
app.get('/__meta', (req, res) => {
  res.json({
    service: 'arion-api',
    startedAt,
    node: process.version,
    env: process.env.NODE_ENV || 'unknown',
    config: {
      authMode: process.env.AUTH_MODE || 'unset',
      hasPlatformSqlServer: Boolean((process.env.PLATFORM_SQL_SERVER || process.env.SQL_SERVER || '').trim()),
      hasServicesSqlServer: Boolean((process.env.SERVICES_SQL_SERVER || process.env.SQL_SERVER || '').trim()),
      hasAuthMetadata: Boolean((process.env.AUTH_METADATA_ADDRESS || '').trim()),
      hasAuthAudience: Boolean((process.env.AUTH_API_AUDIENCE || '').trim()),
      hasProviderKey: Boolean((process.env.AUTH_PROVIDER_KEY || '').trim()),
      hasAllowedClients: Boolean((process.env.AUTH_ALLOWED_CLIENT_IDS || '').trim()),
      arionServiceKey: (process.env.ARION_SERVICE_KEY || 'arion').trim(),
      hasGoogleOAuth: Boolean((process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim()),
      // SE Ranking is retired (lib/seRankingRetired.js): a key alone is not "has SE Ranking".
      hasSeRanking: !seRankingRetired() && Boolean((process.env.SERANKING_API_SYSTEM_KEY || process.env.SE_RANKING_API_SYSTEM_KEY || '').trim()),
      hasIngestKey: Boolean((process.env.ARION_INGEST_KEY || '').trim())
    }
  });
});

app.use('/health', healthRouter);
app.use('/internal/flow-actions', flowActionsRouter);
app.use('/internal/seo-ai', createSeoAiTickRouter());
app.use('/internal/seo-links', createSeoLinksTickRouter());
app.use('/internal/seo-grid', createSeoGridTickRouter());
app.use('/internal/seo-mentions', createSeoMentionsTickRouter());
app.use('/internal/hosting', createHostingTickRouter());
app.use('/internal/spam-monitor', createSpamMonitorTickRouter());
// The config watch (23 Oct 2026): every app's /health config block, hourly.
app.use('/internal/config-watch', createConfigWatchRouter());
app.use('/internal/seo-keyword-data', createSeoKeywordDataTickRouter());
app.use('/internal/seo-reports', createSeoReportTickRouter());
app.use('/internal/seo-history-sync', createSeoHistorySyncRouter());
app.use('/internal/ads', createAdsTickRouter());
// The month plan's timed publisher and the weekly learning review (arion-func timers).
app.use('/internal/content-plan', createContentPlanTickRouter());
// "No, change this" from the ARGUS AI chat: the same draft changed (platform internal token).
app.use('/internal/content-agent', contentAgentReviseRouter);
// ARGUS does it: ARION's door (HH5, website changes PROPOSED by asking ARGUS; platform internal token).
app.use('/internal/argus', argusActionsRouter);
// A Lead Gen business's cold sending domain and mailboxes (platform internal token; dry run unless confirm).
app.use('/internal/cold-sender', createColdSenderRouter());
app.use('/internal/newsletter-post', createNewsletterPostRouter());
app.use('/internal', internalRouter);
app.use('/oauth', oauthRouter);
app.use('/', submitRouter);
// Onboarding routes are public (no auth) — used during signup before a tenant exists.
// Each route does its own validation; sensitive paths require a signup session token.
app.use('/onboarding/domains', onboardingDomainsRouter);
app.use('/onboarding/checkout', onboardingCheckoutRouter);
app.use('/onboarding/submit', onboardingSubmitRouter);
app.use('/onboarding/status', onboardingStatusRouter);
app.use('/onboarding/session-info', onboardingSessionInfoRouter);
// AI website in minutes (approved mockup 6 Nov 2026): steps A-E, the build,
// Building and Ready for a business that just bought ARION (the signup session
// is the key). The signed-in door is /arion/website-build (routes/arion.js).
app.use('/onboarding/build', createWebsiteBuildRouter({ mode: 'session' }));
app.use('/internal/website-build', createWebsiteBuildInternalRouter());
// ARION Free sign-up (robot check, one free website per email; routes/freeSites.js).
app.use('/onboarding/free-site', createFreeSiteSignupRouter());
// The free websites' daily check: quiet sites rest, returning businesses wake.
app.use('/internal/free-sites', createFreeSitesInternalRouter());
// 2026-06-27 — Resend route mounted BEFORE /onboarding/activate so the
// `/resend` sub-path doesn't get swallowed by activate.js' `POST /` handler.
app.use('/onboarding/activate/resend', onboardingActivateResendRouter);
app.use('/onboarding/activate', onboardingActivateRouter);

// OnboardingRunner orchestrator — drives the Portal-side engine in
// Portal/src/lib/onboardingRunner/. Each route maps 1:1 to a Step in
// arionSteps.ts. Authenticated (JWT + tenant) since the Runner only
// runs post-checkout when the customer is logged in.
app.use(
  '/onboarding/runner',
  requireAuth,
  enforceEmergencyReadOnly(),
  enforceViewAsReadOnly(),
  tenantResolution,
  requireTenantMember,
  requireArionSubscription(),
  onboardingRunnerRouter,
);

// Google + Bing dual-path onboarding orchestrators (Brandon-locked 2026-06-23).
// Same auth chain as the runner — only the post-checkout authenticated wizard
// hits these. See routes/onboarding/google-oauth.js + bing-oauth.js for the
// YES / NO / NOT_SURE answer routing and the IA-master auto-provision flow.
app.use(
  '/onboarding/google-oauth',
  requireAuth,
  enforceEmergencyReadOnly(),
  enforceViewAsReadOnly(),
  tenantResolution,
  requireTenantMember,
  requireArionSubscription(),
  onboardingGoogleOauthRouter,
);
app.use(
  '/onboarding/bing-oauth',
  requireAuth,
  enforceEmergencyReadOnly(),
  enforceViewAsReadOnly(),
  tenantResolution,
  requireTenantMember,
  requireArionSubscription(),
  onboardingBingOauthRouter,
);

// Founder admin — onboard a client whose site was built outside the system
// (e.g. via Hostinger Kodee manually). Auth via Bearer FOUNDER_ADMIN_TOKEN.
app.use('/admin', adminOnboardExistingRouter);
// Founder queue for ARION change requests (Foundation §3A3). Gated by
// requireFounder: the same static token OR a founder-role Portal sign-in, so
// the Portal admin page can reach it without shipping the secret to a browser.
app.use('/admin', adminSiteRequestsRouter);
// IA's spam monitor (founder only; routes/admin/spamMonitor.js).
app.use('/admin', adminSpamMonitorRouter);
// IDA staff: reported free websites, take down and put back (founder only; routes/freeSites.js).
app.use('/admin', createFreeSitesAdminRouter());
// IDA staff: business mailboxes waiting for a Hostinger step (founder only; routes/arion/mailboxes.js).
app.use('/admin', createMailboxesAdminRouter());
// Provisioning endpoints (no JWT auth — authenticated via single-use provisioning code in body
// or the PROVISIONER_SHARED_SECRET header for worker callbacks).
// Called by the IA Plugin's bootstrap class on a freshly-provisioned client site.
app.use('/provisioning', provisioningRouter);

// F-139 — IA Plugin distribution gateway. /plugin/manifest (site-token auth)
// + /plugin/download (provision_code OR site-token auth). Streams the plugin
// .zip from PRIVATE blob storage (stiadmprod/plugins/) via arion-api's
// managed identity. Mounted at root so install-time WP-CLI calls don't need
// an auth header — just the ?token=<provision_code> query string.
app.use('/plugin', pluginRouter);

// Founder super-user "Emergency act-as" read-only enforcement.
//
// enforceEmergencyReadOnly is inserted right after requireAuth so it has the
// JWT claims to identify the founder, but BEFORE tenantResolution +
// requireArionAccess so non-GET requests are 403'd before any tenant-scope
// logic runs. It is a NO-OP when no x-actas-mode header is sent — normal
// traffic and "switch" mode are unaffected. Mirrors oliver-api's chain.
// /arion/sso/* uses X-Arion-Site-Token auth (plugin webhook), NOT Bearer.
// Must mount BEFORE the requireAuth-protected /arion namespace so first-match
// routes /arion/sso/verify to ssoRouter instead of falling into requireAuth.
app.use('/arion/sso', express.json(), ssoRouter);
app.use('/arion', requireAuth, enforceEmergencyReadOnly(), enforceViewAsReadOnly(), tenantResolution, requireArionAccess, arionRouteFeatures(), freeSiteOwnerSeen(), arionRouter);
// ARGUS AI credit endpoints — gated by standard tenant resolution, not
// product-access (every tenant can see their balance even without ARION).
app.use('/argus', requireAuth, enforceEmergencyReadOnly(), enforceViewAsReadOnly(), tenantResolution, requireTenantMember, argusRouter);

// Brandon 2026-06-21 — ARION Platform Pulse (Trend+Intel)/2 per the canonical
// equal-weight architecture. Read by platform-api to compose Business Pulse.
// Requires ARION access since the cache lives in arion.platform_pulse_cache.
app.use('/intelligence', requireAuth, enforceEmergencyReadOnly(), enforceViewAsReadOnly(), tenantResolution, requireArionAccess, arionRouteFeatures(), intelligenceRouter);

app.use((req, res) => res.status(404).json({ error: 'not_found', method: req.method, path: req.path }));

// FINAL JSON ERROR RESPONDER.
//
// Without a 4-arity handler here, Express's own finalhandler answers every
// unhandled error -- with text/html, and (finalhandler/index.js:176)
// `if (env !== "production") msg = err.stack` puts the STACK IN THE RESPONSE
// BODY. express/lib/application.js:78 reads `process.env.NODE_ENV ||
// "development"`, so an app with NODE_ENV merely UNSET runs in development
// mode and leaks.
//
// That is not hypothetical: api-platform-iadm-prod had no NODE_ENV and was
// publishing stack traces and its entire CORS allowlist to anonymous callers
// until 2026-07-17. This app currently sets NODE_ENV=production, so the leak is
// MASKED -- but that makes safety depend on an app setting staying correct,
// which is the bug that bit the hub. This handler does not depend on it.
//
// 4-arity is load-bearing: Express only treats a middleware as an error handler
// if fn.length === 4. Do not drop the unused `next` -- doing so silently
// un-registers this and restores the leak with no error anywhere.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = Number(err?.status || err?.statusCode) || 500;
  console.error(`[error] ${req.method} ${req.originalUrl} -> ${status}:`, err?.stack || err);
  if (res.headersSent) return;
  res.status(status).json({
    error: status === 400 ? "bad_request" : status < 500 ? "request_failed" : "internal_error",
    status,
  });
});

app.listen(port, () => {
  console.log('ARION API listening on http://localhost:' + port);
  // Config health (23 Oct 2026): one [config-health] error line per required
  // setting that is missing or still an unresolved Key Vault reference.
  logConfigHealthAtStartup();
  console.log('[CORS] allowedOrigins: ' + allowedOrigins.join(', '));
  startAuditSweep(); // website checks a restart dropped are started again
  // A bought cold sending domain carries on to 'active' by itself (2 Nov 2026):
  // 1 min after start, then every 10 min; one instance at a time (sp_getapplock).
  startColdSenderCarryOn();
  // A Website Studio site publishes itself when a scheduled post's date comes (20 Nov 2026,
  // lib/sitePublish/scheduledPosts.js): every minute, only sites with Scheduled posts on; claims make a second instance harmless.
  startScheduledPostsPublisher();
  // Search Console data every day, not only on the 1st (14 Dec 2026, D-PROD-1120-INSIGHTS-SYNC-MONTHLY-ONLY,
  // lib/searchConsoleSync.js): hourly check, one run after 06:00 UTC when nothing was fetched since.
  startSearchConsoleDailySync();
  // Once: every feature key this app gates on must be in the catalog.
  checkFeatureKeysAtStartup().catch((e) => console.warn('[featureKeys] startup check failed:', e.message));
});
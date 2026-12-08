/**
 * routes/websiteBuild.js — "AI website in minutes" (Brandon's approved
 * mockup, 6 Nov 2026): steps A to E, the build, Building and Ready. ONE set
 * of routes for both paths, mounted twice:
 *
 *   /onboarding/build      a business that just bought ARION (no sign-in yet):
 *                          the signup session is the key (?session_id=cs_...).
 *   /arion/website-build   signed in (the owner, or IA's consultant building it
 *                          for a client in the consulting wizard): the business
 *                          is the resolved tenant, the site ?siteId= (else its
 *                          first site); writes need a business admin.
 *
 *   GET  /verified           (signup-session door only) { verified }: has the
 *                            owner made their sign-in yet (6 Nov 2026)
 *   GET  /prefill            the Business Profile (step A) and Brand kit (step B),
 *                            the looks (C), the pages (D; the Shop locked below Pro),
 *                            the plan's domain rule in words and the free address (E),
 *                            the latest build, the domain the website already has
 *   POST /interview          { business, pages, messages, skip? } -> ARGUS's next question
 *                            or the summary (SCOPE_AI_WEBSITE_INTERVIEW_2026-11-06)
 *   POST /looks              { colors } -> the four looks in those colors (Bold's accents)
 *   GET  /address/free       ?label= -> is the free address free
 *   POST /domains/check      { query } -> each domain with what THIS client pays (one total)
 *   POST /domains/buy        { domain } -> bought through IA's Hostinger account (stand-in on dev)
 *   POST /start              steps A-E (+ interview, shop) -> a build (it runs here, in the background);
 *                            a website that already has a build and a design is built again the same way
 *                            (its design is kept as a version first, its own domain is kept)
 *   GET  /status             ?buildId= -> progress (the Building screen)
 *   GET  /design             the design the build saved (the Portal compiles it)
 *   POST /publish-preview    { buildId, files } -> the preview goes live; the build's last step done
 *   POST /tour-seen          { buildId } -> the Website Tour was shown
 *   POST /sent-to-client     { buildId } -> (consulting) the client was sent the preview
 *   GET  /logo/plan          step B: may this business make its logo here? (Creative Studio, re-asked)
 *   POST /logo               { data, filename, made } -> the logo kept in the Media Library and set
 *                            as the business logo in the Brand kit (made: Creative Studio only)
 *   POST /logo/ask           { action: write | picture, prompt, current } -> Ask ARGUS in setup's
 *                            logo editor (Creative Studio only; each one a spend on its own key)
 *   GET  /brand-kit          step B's Brand kit card: { state: included | purchased | for_sale | coming_soon,
 *                            priceCents, kit: { status: making | ready, logos, pickedLogo } | null }
 *                            (lib/websiteBuilder/brandKitSale.js; for sale only with BRAND_KIT_SALE=on)
 *   POST /brand-kit/checkout { returnUrl } -> { checkoutUrl }: the one-time OLIVER checkout (IA's Stripe);
 *                            OLIVER's webhook then POSTs /internal/website-build/brand-kit-paid
 *   POST /logo { kitLogo }   one of the Brand kit's picture logos as the business logo (kit included or ready)
 *   GET  /brand-status       Brand kit's "Not picked yet": { notPickedYet, presetName } from the latest build
 *   POST /brand-status       { picked: true } "Keep this as my brand": the mark is cleared
 */

import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../db/servicesPool.js';
import * as Store from '../lib/websiteBuilder/buildStore.js';
import { runBuild, stepsFor } from '../lib/websiteBuilder/studioBuild.js';
import { pagePlan, PAGE_CHOICES } from '../lib/websiteBuilder/studioAdapter.js';
import { looksFor, suggestedLook, LOOK_IDS, normHex } from '../lib/websiteBuilder/looks.js';
import * as Prefill from '../lib/websiteBuilder/buildPrefill.js';
import { setUpFreeAddress, freeLabelFor, labelProblem, labelTaken, freeDomain } from '../lib/websiteBuilder/staticHost.js';
import { setUpWordpressHost } from '../lib/websiteBuilder/wordpressHost.js';
import { siteTypeOf } from '../lib/siteType.js';
import { settingsFrom, money } from '../lib/websiteBuilder/domainPlan.js';
import * as Domains from '../lib/websiteBuilder/domainBuy.js';
import { callEmitter } from '../lib/websiteBuilder/callEmitter.js';
import { maybeDevEmitterModel } from '../lib/websiteBuilder/aiDevStub.js';
import { putDesign, getDesign } from '../lib/siteDesign/store.js';
import { getTarget } from '../lib/sitePublish/store.js';
import { turnOnForNewStatic } from '../lib/sitePublish/scheduledDefault.js';
import { runInterview, cleanInterviewBody, cleanStartInterview, cleanShopProducts, maybeDevInterviewModel, SUB_KIND as INTERVIEW_SUB_KIND } from '../lib/websiteBuilder/interview.js';
import { pagesFor, shopAllowed } from '../lib/websiteBuilder/studioAdapter.js';
import { buildCost, interviewCost, interviewSince } from '../lib/websiteBuilder/siteBuildMeter.js';
import { createShopProducts } from '../lib/websiteBuilder/oliverShop.js';
import { logUsage, SURFACE } from '../lib/websiteBuilder/callEmitter.js';
import { publishSite, PublishError } from '../lib/sitePublish/publisher.js';
import { toBuffers } from '../lib/sitePublish/manifest.js';
import { incomingProblem } from '../lib/sitePublish/fileGuard.js';
import { requireArionTenantAdmin } from '../middleware/requireArionTenantAdmin.js';
import { flowActionGuard } from './internal/flowActions.js';
import { finishSelfServe } from '../lib/websiteBuilder/buildReady.js';
import { isArionSignup } from '../lib/arionSignup.js';
import { getEntitlements, clearEntitlementCache } from '../lib/entitlements.js';
import * as Logo from '../lib/websiteBuilder/buildLogo.js';
import { freePolicy, isFreeSite } from '../lib/freeSites/policy.js';
import { capPagePlan } from '../lib/freeSites/gates.js';
import { optOutFrom, stampSignupModelLearning } from '../lib/modelLearning.js';
import { getAddChoice } from '../lib/addWebsite/store.js';
import { settingFrom as templateSettingFrom, pictureCapFrom as templatePictureCapFrom, templatePathOn, interviewModelFor, nextSeed } from '../lib/templateLibrary/index.js';
import { actorOf, actorEmail } from '../lib/actorOf.js';
import * as BrandKitSale from '../lib/websiteBuilder/brandKitSale.js';
import * as BrandKitStore from '../lib/websiteBuilder/brandKitStore.js';

/** Test seam: production never changes these. */
export const buildDeps = {
  getPool: () => getServicesPool(),
  store: Store,
  prefill: Prefill,
  runBuild,
  callEmitter,
  devModel: (kind, emitter, brand) => maybeDevEmitterModel(kind, emitter, brand),
  setUpFreeAddress,
  setUpWordpressHost,
  putDesign,
  getDesign,
  publishSite,
  domains: Domains,
  finishSelfServe,
  /** The plan answer (platform-api's catalog, per business); null = undecided. */
  entitlements: (tenantId, opts) => getEntitlements(tenantId, opts),
  clearEntitlements: (tenantId) => clearEntitlementCache(tenantId),
  /** Step B's logo: LUMEN's Media Library, writer and image maker. */
  logo: Logo,
  /** The interview's model: the dev stand-in on a local database with ARION_AI_DEV_STUB, else null (the real client). */
  interviewModel: () => maybeDevInterviewModel(),
  logUsage,
  interviewCost,
  buildCost,
  createShopProducts: (a) => createShopProducts(a),
  getTarget,
  /** Add a website's choice row for a site (lib/addWebsite/store.js), or null. */
  getAddChoice: (pool, siteId) => getAddChoice(pool, siteId),
  /** Has the owner made their sign-in for this business yet (lib/tenantInvitations.js). */
  ownerSignInMade: async (a) => {
    const { ownerSignInMade } = await import('../lib/tenantInvitations.js');
    const { getPlatformPool } = await import('../db/platformPool.js');
    return ownerSignInMade(await getPlatformPool(), a);
  },
  /**
   * The business name the business itself gave (core.tenants.business_name), or '' when none was given.
   * Payment seeds core.tenants.name/full_name with the CHECKOUT PERSON's name, and the profile falls back
   * to it, so step A showed the person's own name as the business name (Brandon's walk, 6 Nov 2026).
   */
  givenBusinessName: async (tenantId) => {
    const { getPlatformPool } = await import('../db/platformPool.js');
    const sql = (await import('mssql')).default;
    const r = await (await getPlatformPool()).request().input('t', sql.UniqueIdentifier, tenantId)
      .query('SELECT TOP 1 business_name FROM core.tenants WHERE tenant_id = @t');
    return String(r.recordset?.[0]?.business_name || '').trim();
  },
  /**
   * Step A's unchecked box "Opt out: don't use my data to make IDA smarter." (Brandon, 13 Nov 2026;
   * lib/modelLearning.js, platform-api migration 174). Never throws.
   */
  stampModelLearning: async (tenantId, optOut) => {
    const { getPlatformPool } = await import('../db/platformPool.js');
    return stampSignupModelLearning(() => getPlatformPool(), tenantId, optOut);
  },
  /** The template path's setting (ARION_TEMPLATE_CONTENT, default off) and its AI picture cap (ARION_TEMPLATE_PICTURE_CAP, default 0). */
  templateSetting: () => templateSettingFrom(process.env),
  templatePictureCap: () => templatePictureCapFrom(process.env),
  /** Step B's Brand kit card: the offer and the one-time checkout (lib/websiteBuilder/brandKitSale.js). */
  brandKit: BrandKitSale,
  /** The website's Brand kit purchase and its delivery (lib/websiteBuilder/brandKitStore.js, arion.site_brand_kit). */
  brandKitStore: BrandKitStore,
  /** Start the build without holding the request (a test awaits it). */
  background: (fn) => setImmediate(() => { fn().catch((e) => console.error('[websiteBuild] build crashed', e)); }),
};

const err = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });
const who = (req) => actorOf(req);
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ARION Free (lib/freeSites): a free website is built and goes live only once
 * the owner's email is verified (the Microsoft sign-up's code; SCOPE_ARION_CATALOG
 * 10 Nov: "verified email plus the ALTCHA check at sign-up"). On the signed-in
 * door the person is signed in already; on the signup door the sign-in is read.
 * Answers and returns true when it refused.
 */
export const FREE_NOT_VERIFIED = 'Confirm your email first: open the email we sent you, make your sign-in, then come back here.';
async function refuseUnverifiedFree(res, c, mode) {
  if (mode !== 'session' || !isFreeSite(c.site)) return false;
  const verified = c.email ? await buildDeps.ownerSignInMade({ tenantId: c.tenantId, email: c.email }).catch(() => false) : false;
  if (verified === true) return false;
  err(res, 403, 'EMAIL_NOT_VERIFIED', FREE_NOT_VERIFIED);
  return true;
}

/**
 * The Free plan's build rules, applied to the clean inputs (pure): a static
 * website on the free address (WordPress and a domain need a paid plan or the
 * custom domain add-on), and no more pages than the plan has.
 */
export function freeBuildInputs(inputs, policy) {
  if (!policy) return inputs;
  const out = { ...inputs, siteType: 'static', pageLimit: policy.pageLimit };
  if (policy.badge && out.address.kind !== 'free') out.address = { ...out.address, kind: 'free', domain: '' };
  return out;
}

async function siteRow(pool, tenantId, siteId) {
  const r = await pool.request().input('tid', sql.UniqueIdentifier, tenantId).input('sid', sql.UniqueIdentifier, siteId)
    .query('SELECT * FROM arion.site WHERE tenant_id = @tid AND site_id = @sid');
  return r.recordset[0] || null;
}

/** Who and which site, by the mode. Answers itself and returns null when it cannot. */
function resolver(mode) {
  if (mode === 'session') {
    return async (req, res, pool) => {
      const sessionId = String(req.query.session_id || req.body?.session_id || '').trim();
      if (!sessionId) { err(res, 400, 'VALIDATION_ERROR', 'session_id required'); return null; }
      const r = await pool.request().input('s', sql.NVarChar(200), sessionId)
        .query('SELECT TOP 1 tenant_id, site_id, email FROM arion.signup_session WHERE stripe_session_id = @s');
      const s = r.recordset[0];
      if (!s || !s.site_id) { err(res, 404, 'SESSION_NOT_FOUND', 'We could not find your signup. Open the link from your payment again.'); return null; }
      const site = await siteRow(pool, s.tenant_id, s.site_id);
      if (!site) { err(res, 404, 'SITE_NOT_FOUND', 'Your website is not set up yet. Wait a moment and try again.'); return null; }
      return { tenantId: s.tenant_id, site, email: s.email || null, path: 'self_serve', by: s.email || 'signup' };
    };
  }
  return async (req, res, pool) => {
    const tenantId = req.tenant?.tenantId;
    if (!tenantId) { err(res, 401, 'NO_TENANT', 'No business resolved'); return null; }
    let siteId = String(req.query.siteId || req.body?.siteId || '').trim();
    if (siteId && !GUID.test(siteId)) { err(res, 400, 'VALIDATION_ERROR', 'siteId is not an id'); return null; }
    if (!siteId) {
      const r = await pool.request().input('tid', sql.UniqueIdentifier, tenantId).query('SELECT TOP 1 site_id FROM arion.site WHERE tenant_id = @tid ORDER BY created_at');
      siteId = r.recordset[0]?.site_id || '';
    }
    const site = siteId ? await siteRow(pool, tenantId, siteId) : null;
    if (!site) { err(res, 404, 'SITE_NOT_FOUND', 'This business has no website to build yet.'); return null; }
    const path = req.query.path === 'consulting' || req.body?.path === 'consulting' ? 'consulting' : 'self_serve';
    return { tenantId, site, email: actorEmail(req), path, by: who(req) || 'portal' };
  };
}

/** Where the payment page comes back to: the step the buyer was on (a Portal address), else OLIVER's default. */
export function safeReturnUrl(u) {
  const v = String(u || '').trim();
  return /^https?:\/\/[^\s]+$/.test(v) && v.length <= 600 ? v : null;
}

/** What the screen says when something broke: the error's own words only when they were written for people. */
export function plainError(e) {
  const m = String(e?.message || '');
  if (!m || /duplicate key|constraint|syntax|column|object|Invalid|ECONN|ETIMEDOUT|ENOTFOUND|socket|TypeError|undefined|null|RequestError|ConnectionError|mssql|SQL|\bat \w+ \(/i.test(m) || m.length > 240) {
    return 'Something went wrong on our side. Try again in a minute; if it keeps happening, tell us and we will sort it out.';
  }
  return m;
}

const PHOTO_DATA_URL = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const PHOTO_MAX_BASE64 = 15 * 1024 * 1024 * 4 / 3 + 64;

/** The first problem with a photo uploaded in step B, or null. Pure. */
export function photoProblem(data) {
  const s = String(data || '');
  if (!s) return 'Pick your photo first.';
  if (!PHOTO_DATA_URL.test(s)) return 'Use a PNG, JPG, WEBP or GIF file.';
  if (s.length > PHOTO_MAX_BASE64) return 'That file is too big (15 MB at most).';
  return null;
}

/** The plan rule, in the words step E shows (never a vendor price). */
export function domainRuleWords(tier, settings = settingsFrom()) {
  const t = String(tier || '').toLowerCase();
  if (settings.includedTiers.includes(t)) return `Included with your plan: we buy it and renew it for you (domains up to ${money(settings.includedMaxYearlyCents)} a year; a premium domain is its yearly price plus ${money(settings.upkeepYearlyCents)} upkeep).`;
  return `Your plan pays for its domain: the domain's yearly price plus ${money(settings.upkeepYearlyCents)} a year upkeep, added to your bill. We set it all up.`;
}

const BRAND_STARTS = ['have', 'decide', 'skip'];
const BRAND_VOICES = ['friendly', 'expert', 'bold'];
const ICON_STYLES = ['none', 'line', 'filled', 'hand'];
const FONT_NAME = /^[A-Za-z0-9 ]{1,60}$/;

/**
 * The Brand step's choices (MOCKUP_BRAND_STEP_2026-12-08, approved 8 Dec 2026) as the build keeps them: where the
 * owner started, IDA's pick, the voice, the icon style, the word logo in capitals, "Not picked yet", and the two
 * font names (letters, digits and spaces only). Anything else is dropped. Pure.
 */
export function cleanBrandChoices(brand) {
  const b = brand && typeof brand === 'object' ? brand : {};
  const out = {};
  if (BRAND_STARTS.includes(b.start)) out.start = b.start;
  if (typeof b.presetId === 'string' && /^[a-z0-9-]{1,40}$/.test(b.presetId)) out.presetId = b.presetId;
  else out.presetId = null;
  if (BRAND_VOICES.includes(b.voice)) out.voice = b.voice;
  if (ICON_STYLES.includes(b.iconStyle)) out.iconStyle = b.iconStyle;
  out.wordLogoUpper = b.wordLogoUpper === true;
  // Skip for now (or IDA's first option never picked): Brand kit says "Not picked yet".
  out.notPickedYet = b.notPickedYet === true || out.start === 'skip' || (out.start === 'decide' && !out.presetId);
  // The fonts as names only (a font the step did not send is left out, so the Brand kit keeps its own).
  if (b.fonts && typeof b.fonts === 'object') {
    const fonts = {};
    for (const k of ['heading', 'body']) { const v = String(b.fonts[k] || '').trim(); if (FONT_NAME.test(v)) fonts[k] = v; }
    out.fonts = fonts;
  }
  return out;
}

/** Steps A-E as the build takes them. Pure; the first problem or the clean inputs. */
export function cleanInputs(body, site) {
  const b = body && typeof body === 'object' ? body : {};
  const business = b.business && typeof b.business === 'object' ? b.business : {};
  const name = String(business.name || '').trim();
  if (name.length < 2) return { problem: 'Your business name is needed (step A).' };
  const brand = b.brand && typeof b.brand === 'object' ? b.brand : {};
  const primary = normHex(brand.colors?.primary);
  if (!primary) return { problem: 'Pick a main color (step B).' };
  const look = LOOK_IDS.includes(b.look) ? b.look : null;
  if (!look) return { problem: 'Pick a look (step C).' };
  const siteType = siteTypeOf(b.siteType);
  const kind = ['free', 'buy', 'byod'].includes(b.address?.kind) ? b.address.kind : 'free';
  const accents = (Array.isArray(b.accents) ? b.accents : []).map(normHex).filter(Boolean).slice(0, 3);
  const tier = site.arion_tier || 'lite';
  // The Shop only on a plan that has it (Pro and up): the server decides, never the screen.
  const pages = (Array.isArray(b.pages) ? b.pages : []).filter((p) => PAGE_CHOICES.some((c) => c.id === p) && (p !== 'shop' || shopAllowed(tier)));
  const interview = cleanStartInterview(b.interview, { business: { ...business, name }, tier });
  let shop = null;
  if (pages.includes('shop') && b.shop) {
    const s = cleanShopProducts(b.shop);
    if (s.problem) return { problem: s.problem };
    shop = { products: s.products };
  }
  return {
    inputs: {
      business: {
        ...business, name,
        // Step A's "Show my phone / email on my website" ticks: true unless the owner unticked (old inputs = shown).
        showPhone: business.showPhone !== false, showEmail: business.showEmail !== false,
        // Year you started: a real year (1800 to this year) or nothing, never the typed text.
        foundedYear: Prefill.foundedYearOf(business.foundedYear) ?? undefined,
        services: (Array.isArray(business.services) ? business.services : []).map((s) => String(s).trim()).filter(Boolean).slice(0, 12),
        hoursLine: Prefill.hoursLine(business.hours),
        address: typeof business.address === 'string' ? business.address : Prefill.addressLine(business.address),
        addressParts: typeof business.address === 'object' ? business.address : null,
      },
      brand: { ...brand, colors: { primary, secondary: normHex(brand.colors?.secondary), accent: normHex(brand.colors?.accent) }, ...cleanBrandChoices(brand) },
      look, accents, pages, siteType,
      address: { kind, label: String(b.address?.label || '').toLowerCase().trim(), domain: String(b.address?.domain || '').toLowerCase().trim() },
      tier,
      ...(interview ? { interview } : {}),
      ...(shop ? { shop } : {}),
    },
  };
}

/**
 * Is the website already at its own domain? Then a build keeps it: nothing is
 * bought or set up again (6 Nov 2026: "no second purchase, ever"). Its domain
 * is on the site row AND it publishes there now: a production target that is
 * its WordPress, or whose address is the domain (or www.), or a domain order
 * for it that was set up. Pure.
 */
export function connectedDomain({ site, target, order, choice = null }) {
  const domain = String(site?.domain || '').toLowerCase().trim().replace(/^www\./, '');
  if (!domain || !target) return null;
  let host = '';
  try { host = new URL(String(target.public_url || '')).hostname.toLowerCase().replace(/^www\./, ''); } catch { host = ''; }
  // Add a website set its domain up already (an owned domain in our account, or one pointed to us: lib/addWebsite).
  const addedHere = choice?.domain_state === 'set_up' && String(choice.domain || '').toLowerCase() === domain;
  const live = target.kind === 'wordpress' || host === domain || order?.status === 'set_up' || addedHere;
  if (!live) return null;
  return { domain, url: target.public_url || (target.kind === 'wordpress' ? `https://${domain}/` : null), siteType: site.publish_mode === 'wordpress' || target.kind === 'wordpress' ? 'wordpress' : 'static' };
}

/**
 * "Update my whole site with AI" on a website that has a domain but is not
 * live at it (13 Nov 2026, demo recording: the wizard said "Your website
 * stays at goldenhour.example.com" and Build answered 409 "Buy the domain
 * first (step E)", a step the update does not have). The update keeps the
 * address the website has and buys nothing: where it publishes now, if it
 * publishes anywhere; else its free address is set up, as for a first build.
 * The domain on the site is never changed. Pure.
 */
export function updateAddress({ site, target, businessName }) {
  const domain = String(site?.domain || '').toLowerCase().trim().replace(/^www\./, '');
  if (!domain) return null;
  if (target) {
    return {
      address: { kind: 'connected', label: '', domain, url: target.public_url || null },
      siteType: site.publish_mode === 'wordpress' || target.kind === 'wordpress' ? 'wordpress' : 'static',
    };
  }
  return { address: { kind: 'free', label: site.free_address || freeLabelFor(businessName || domain), domain: '' }, siteType: null };
}

/** Does a build of this website leave the Business Profile and Brand kit alone? An added website of this business does. PURE. */
export function keepsProfile(choice) {
  return !!choice && choice.setup !== 'sister';
}

async function readConnected(pool, site) {
  if (!site?.domain) return null;
  const target = await buildDeps.getTarget(pool, site.site_id, 'production');
  if (!target) return null;
  const order = await buildDeps.domains.orderFor(pool, site.site_id, String(site.domain).toLowerCase().replace(/^www\./, ''));
  const choice = await buildDeps.getAddChoice(pool, site.site_id).catch(() => null);
  return connectedDomain({ site, target, order, choice });
}

export function createWebsiteBuildRouter({ mode }) {
  const resolve = resolver(mode);
  const router = Router({ mergeParams: true });
  if (mode === 'tenant') router.use(requireArionTenantAdmin);

  const withCtx = (fn) => async (req, res) => {
    try {
      const pool = await buildDeps.getPool();
      const ctx = await resolve(req, res, pool);
      if (!ctx) return;
      await fn(req, res, { ...ctx, pool });
    } catch (e) {
      if (e instanceof PublishError) return err(res, e.status || 400, e.code, e.message);
      // Step B's logo: LUMEN's words were written for people (buildLogo.js); its status stands.
      if (e && /^(LUMEN_|NO_PICTURE|bad_upload|too_large|insufficient_credits|feature_not_in_plan|subscription_undecided|logo_failed|write_assist)/.test(String(e.code || ''))) return err(res, e.status >= 400 && e.status !== 401 && e.status !== 403 ? e.status : 502, e.code, plainError(e));
      // Never the database's or a driver's words on screen (6 Nov 2026, found in the pane): a plain sentence; the detail stays in the log.
      console.error('[websiteBuild]', req.method, req.path, e);
      return err(res, 500, 'INTERNAL_ERROR', plainError(e));
    }
  };

  // Sign-in first (Brandon, 6 Nov 2026: "it should be payment send the verify
  // your account then it should wait until the account is verified before
  // proceeding"). Only on the signup-session door: the page after payment asks
  // this every few seconds and starts the website steps once it says yes.
  // The answer is { verified } and nothing else; the signup session is the key,
  // as on every other route here.
  if (mode === 'session') {
    router.get('/verified', withCtx(async (req, res, c) => {
      const verified = c.email ? await buildDeps.ownerSignInMade({ tenantId: c.tenantId, email: c.email }) : false;
      res.json({ data: { verified: verified === true } });
    }));
  }

  router.get('/prefill', withCtx(async (req, res, c) => {
    const fallbackName = c.site.business_name || '';
    const pre = await buildDeps.prefill.readPrefill(c.tenantId, { fallbackName });
    // Only a name the business gave is filled in; never the checkout person's own name (6 Nov 2026 walk).
    // A read that fails keeps what the profile said rather than blanking a real name.
    try {
      const given = await buildDeps.givenBusinessName(c.tenantId);
      if (!given) pre.business = { ...pre.business, name: fallbackName };
    } catch (e) { console.warn(`[websiteBuild] business name for ${c.tenantId} not checked: ${e.message}`); }
    const foundBuild = await buildDeps.store.latestBuild(c.pool, c.site.site_id, c.tenantId);
    // The setup page opens on the latest build: one a stopped process left "running" reads as stopped.
    const latest = foundBuild ? await (buildDeps.store.settleAbandoned || Store.settleAbandoned)(c.pool, foundBuild) : foundBuild;
    const plan = await buildDeps.entitlements(c.tenantId).catch(() => null);
    const label = c.site.free_address || freeLabelFor(pre.business.name || c.site.domain || 'site');
    const connected = await readConnected(c.pool, c.site);
    res.json({
      data: {
        site: { siteId: c.site.site_id, tier: c.site.arion_tier || 'lite', siteType: c.site.publish_mode === 'wordpress' ? 'wordpress' : 'static', domain: c.site.domain || '', connectedDomain: connected ? connected.domain : null },
        business: pre.business,
        brand: pre.brand,
        readProblems: pre.readProblems,
        looks: looksFor(pre.brand.colors),
        suggestedLook: suggestedLook({ businessKind: pre.business.kind, industry: pre.business.industry }),
        pages: pagesFor(c.site.arion_tier || 'lite'),
        address: { label, freeDomain: freeDomain(), domainRule: domainRuleWords(c.site.arion_tier) },
        latestBuild: Store.viewOf(latest),
        path: c.path,
        logo: buildDeps.logo.logoAnswers(plan),
        // The template path's screens (MOCKUP_TEMPLATE_LIBRARY_SCREENS 16 Nov 2026: Year you started, Upload your photos,
        // Try another style, what was left out) show only when ARION_TEMPLATE_CONTENT is on for this website (default off).
        templatePath: { on: templatePathOn({ setting: buildDeps.templateSetting(), site: c.site, tier: c.site.arion_tier || 'lite' }), pictureCap: buildDeps.templatePictureCap() },
      },
    });
  }));

  // Step B, "Your logo": the plan answer again (the owner came back from changing the plan).
  router.get('/logo/plan', withCtx(async (req, res, c) => {
    buildDeps.clearEntitlements(c.tenantId);
    const plan = await buildDeps.entitlements(c.tenantId, { force: true }).catch(() => null);
    res.json({ data: buildDeps.logo.logoAnswers(plan) });
  }));

  // Step B's Brand kit card (decision 4): included with ARION Standard and up, bought (making / ready), for sale while
  // BRAND_KIT_SALE=on, else coming soon.
  const kitOffer = async (c) => buildDeps.brandKit.offerFor({
    tier: c.site.arion_tier || 'lite',
    purchase: await buildDeps.brandKitStore.readPurchase(c.pool, c.site.site_id, c.tenantId),
  });
  router.get('/brand-kit', withCtx(async (req, res, c) => {
    res.json({ data: await kitOffer(c) });
  }));

  // Add Brand kit: the one-time OLIVER checkout (IA's Stripe); the step comes back where it was.
  router.post('/brand-kit/checkout', withCtx(async (req, res, c) => {
    const offer = await kitOffer(c);
    if (offer.state === 'included') return err(res, 409, 'INCLUDED', 'The Brand kit is included with your plan. Nothing to buy.');
    if (offer.state === 'purchased') return err(res, 409, 'ALREADY_BOUGHT', 'You have the Brand kit already. Nothing was charged.');
    if (offer.state !== 'for_sale') return err(res, 409, 'COMING_SOON', 'The Brand kit is coming soon. Nothing was charged.');
    const r = await buildDeps.brandKit.checkout({ tenantId: c.tenantId, siteId: c.site.site_id, returnUrl: safeReturnUrl(req.body?.returnUrl) });
    if (!r.ok) return err(res, 502, 'CHECKOUT_FAILED', r.error);
    res.json({ data: { checkoutUrl: r.checkoutUrl } });
  }));

  // Brand kit's "Not picked yet" (decision 8): from the latest build's own answers; Keep this as my brand clears it.
  router.get('/brand-status', withCtx(async (req, res, c) => {
    const latest = await buildDeps.store.latestBuild(c.pool, c.site.site_id, c.tenantId);
    res.json({ data: latest && latest.status === 'ready' ? Store.brandNotPickedYet(latest) : { notPickedYet: false, presetName: null } });
  }));
  router.post('/brand-status', withCtx(async (req, res, c) => {
    if (req.body?.picked !== true) return err(res, 400, 'VALIDATION_ERROR', 'Say picked: true to keep this brand.');
    const latest = await buildDeps.store.latestBuild(c.pool, c.site.site_id, c.tenantId);
    if (latest) await (buildDeps.store.markBrandPicked || Store.markBrandPicked)(c.pool, latest.build_id, c.tenantId);
    res.json({ data: { notPickedYet: false } });
  }));

  // Upload my logo (every plan) | Use this logo (made here: Creative Studio only).
  // Kept in the Media Library, then the Brand kit's logo (core.tenants.logo_url).
  router.post('/logo', withCtx(async (req, res, c) => {
    const data = String(req.body?.data || '');
    const problem = buildDeps.logo.logoProblem(data);
    if (problem) return err(res, 400, 'VALIDATION_ERROR', problem);
    const made = req.body?.made === true;
    // One of the Brand kit's picture logos (included, or bought and ready): no Creative Studio needed.
    const kitLogo = typeof req.body?.kitLogo === 'string' ? req.body.kitLogo : null;
    if (kitLogo) {
      if (!buildDeps.brandKit.KIT_LOGO_IDS.includes(kitLogo)) return err(res, 400, 'VALIDATION_ERROR', 'That is not one of the Brand kit logos.');
      if (!buildDeps.brandKit.kitOpen(await kitOffer(c))) return err(res, 402, 'BRAND_KIT_NOT_READY', 'Your Brand kit is not ready yet. Nothing was changed.');
    } else if (made) {
      const cs = buildDeps.logo.creativeStudioAnswer(await buildDeps.entitlements(c.tenantId).catch(() => null));
      if (!buildDeps.logo.opens(cs)) {
        return err(res, cs.allowed === false ? 402 : 503, cs.allowed === false ? 'FEATURE_NOT_IN_PLAN' : 'PLAN_UNDECIDED',
          cs.allowed === false ? `Making a logo here comes with ${cs.needs}. Upload yours, or skip for now.` : 'Your plan is still being checked. Try again in a moment, or upload your logo.');
      }
    }
    const filename = String(req.body?.filename || (made ? 'logo.svg' : 'logo')).slice(0, 120);
    const kept = await buildDeps.logo.keepLogo(c.tenantId, { data, filename });
    if (!kept?.url) return err(res, 502, 'LOGO_NOT_KEPT', 'The logo could not be kept. Try again.');
    await buildDeps.prefill.saveBrand(c.tenantId, { logoUrl: kept.url });
    if (kitLogo) await buildDeps.brandKitStore.pickLogo(c.pool, { siteId: c.site.site_id, tenantId: c.tenantId, logoId: kitLogo });
    res.json({ data: { logoUrl: kept.url, assetId: kept.assetId || null, previewUrl: kept.previewUrl || kept.url, made, kitLogo } });
  }));

  // Ask ARGUS in setup's logo editor: Creative Studio, and each action a spend on its own key.
  router.post('/logo/ask', withCtx(async (req, res, c) => {
    const action = req.body?.action === 'picture' ? 'picture' : req.body?.action === 'write' ? 'write' : null;
    if (!action) return err(res, 400, 'VALIDATION_ERROR', 'action is write or picture');
    const prompt = String(req.body?.prompt || '').trim();
    if (!prompt) return err(res, 400, 'VALIDATION_ERROR', 'Say what you want first.');
    const plan = await buildDeps.entitlements(c.tenantId).catch(() => null);
    const cs = buildDeps.logo.creativeStudioAnswer(plan);
    const ask = buildDeps.logo.featureAnswer(plan, buildDeps.logo.ASK_KEYS[action]);
    for (const a of [cs, ask]) {
      if (!buildDeps.logo.opens(a)) {
        return err(res, a.allowed === false ? 402 : 503, a.allowed === false ? 'FEATURE_NOT_IN_PLAN' : 'PLAN_UNDECIDED',
          a.allowed === false ? `This comes with ${a.needs || cs.needs}. Nothing was charged.` : 'Your plan is still being checked. Nothing was charged; try again in a moment.');
      }
    }
    if (action === 'write') {
      const options = await buildDeps.logo.writeWords(c.tenantId, { prompt, current: req.body?.current || null });
      return res.json({ data: { options } });
    }
    const picture = await buildDeps.logo.makePicture(c.tenantId, { prompt });
    res.json({ data: { picture } });
  }));

  /**
   * POST /interview (SCOPE_AI_WEBSITE_INTERVIEW_2026-11-06): ARGUS's next
   * question, or the summary. The model is on IA (lumen.ai_usage, surface
   * arion.website_builder, sub_kind interview), never the client's AI usage;
   * the cost so far is read here, never taken from the browser.
   */
  router.post('/interview', withCtx(async (req, res, c) => {
    const body = cleanInterviewBody(req.body, PAGE_CHOICES.map((p) => p.id));
    if (body.problem) return err(res, 400, 'VALIDATION_ERROR', body.problem);
    const tier = c.site.arion_tier || 'lite';
    let costUsd = 0;
    try {
      const latest = await buildDeps.store.latestBuild(c.pool, c.site.site_id, c.tenantId);
      costUsd = (await buildDeps.interviewCost(c.pool, { tenantId: c.tenantId, siteId: c.site.site_id, since: interviewSince(latest) })).costUsd;
    } catch (e) { console.warn('[websiteBuild/interview] the cost so far was not read:', e.message); }
    const callModel = buildDeps.interviewModel();
    // A business the template library writes for (the setting on for this website): the small model (question 3, Recommended).
    const model = interviewModelFor({ setting: buildDeps.templateSetting(), site: c.site, tier, business: body.business });
    const out = await runInterview({ business: body.business, pages: body.pages.filter((p) => p !== 'shop' || shopAllowed(tier)), messages: body.messages, skip: body.skip, tier, costUsd }, {
      ...(callModel ? { callModel } : {}),
      ...(model ? { model } : {}),
      logUsage: (u) => buildDeps.logUsage(c.pool, {
        tenantId: c.tenantId, surface: SURFACE, subKind: INTERVIEW_SUB_KIND, model: u.model, inputTokens: u.inputTokens, outputTokens: u.outputTokens,
        latencyMs: u.latencyMs, costUsd: u.costUsd, ok: u.ok, errorCode: u.errorCode, meta: { site_id: c.site.site_id, stage: 'interview', path: c.path },
      }),
    });
    res.json({ data: { turn: out.turn, asked: out.asked, max: out.max } });
  }));

  /**
   * POST /photo { data, filename } (MOCKUP_TEMPLATE_LIBRARY_SCREENS 16 Nov 2026, step B "Use my own job photos" on a
   * template build): the photo goes into the business's Media Library through LUMEN's website-build door (the same
   * one the logo uses) and its lasting address comes back; step B puts it in the place the owner picked. Only when
   * the template path is on for this website.
   */
  router.post('/photo', withCtx(async (req, res, c) => {
    if (!templatePathOn({ setting: buildDeps.templateSetting(), site: c.site, tier: c.site.arion_tier || 'lite' })) {
      return err(res, 409, 'TEMPLATE_PATH_OFF', 'Uploading photos here is not switched on yet. Paste the photo address instead.');
    }
    const data = String(req.body?.data || '');
    const problem = photoProblem(data);
    if (problem) return err(res, 400, 'VALIDATION_ERROR', problem);
    const filename = String(req.body?.filename || 'photo').replace(/[^\w. -]/g, '').slice(0, 120) || 'photo';
    let kept;
    try {
      kept = await buildDeps.logo.keepLogo(c.tenantId, { data, filename });
    } catch (e) {
      if (e?.code === 'logo_failed') return err(res, 502, 'PHOTO_NOT_KEPT', 'The photo could not be kept. Try again.');
      throw e;
    }
    if (!kept?.url) return err(res, 502, 'PHOTO_NOT_KEPT', 'The photo could not be kept. Try again.');
    res.json({ data: { url: kept.url, assetId: kept.assetId || null, previewUrl: kept.previewUrl || kept.url } });
  }));

  router.post('/looks', withCtx(async (req, res) => {
    const colors = req.body?.colors || {};
    if (!normHex(colors.primary)) return err(res, 400, 'VALIDATION_ERROR', 'A main color is needed.');
    res.json({ data: { looks: looksFor(colors) } });
  }));

  router.get('/address/free', withCtx(async (req, res, c) => {
    const label = String(req.query.label || '').toLowerCase().trim();
    const problem = labelProblem(label);
    if (problem) return res.json({ data: { label, available: false, problem } });
    const taken = await labelTaken(c.pool, label, c.site.site_id);
    res.json({ data: { label, address: `${label}.${freeDomain()}`, available: !taken, problem: taken ? 'Another website has that address. Try another.' : null } });
  }));

  router.post('/domains/check', withCtx(async (req, res, c) => {
    const out = await buildDeps.domains.checkDomains({ query: req.body?.query, tier: c.site.arion_tier || 'lite' });
    if (out.problem) return err(res, 400, 'VALIDATION_ERROR', out.problem);
    res.json({ data: out });
  }));

  router.post('/domains/buy', withCtx(async (req, res, c) => {
    const connected = await readConnected(c.pool, c.site);
    if (connected) return err(res, 409, 'ALREADY_CONNECTED', `Your website is already at ${connected.domain}. Nothing was bought.`);
    const out = await buildDeps.domains.buyDomain(c.pool, { site: c.site, domain: req.body?.domain, by: c.by, email: c.email, confirmTotal: req.body?.confirmTotal, registrant: req.body?.registrant || null, returnUrl: safeReturnUrl(req.body?.returnUrl) });
    if (out.problem) return err(res, out.status || 400, out.code || 'VALIDATION_ERROR', out.problem);
    res.json({ data: out });
  }));

  router.post('/start', withCtx(async (req, res, c) => {
    const found = await buildDeps.store.latestBuild(c.pool, c.site.site_id, c.tenantId);
    // A build left behind by a stopped process is closed as failed, so this start makes a new one.
    const latest = found ? await (buildDeps.store.settleAbandoned || Store.settleAbandoned)(c.pool, found) : found;
    if (latest && ['queued', 'running'].includes(latest.status)) return res.json({ data: { build: Store.viewOf(latest), reused: true } });
    // The business that just bought ARION answers the learning box on step A (self-serve only;
    // IA building for a client never shows it). Stamped before the inputs are checked, so a refused build still keeps the answer.
    if (mode === 'session' && c.path === 'self_serve' && req.body && 'modelLearningOptOut' in req.body) {
      await buildDeps.stampModelLearning(c.tenantId, optOutFrom(req.body.modelLearningOptOut));
    }
    const clean = cleanInputs(req.body, c.site);
    if (clean.problem) return err(res, 400, 'VALIDATION_ERROR', clean.problem);
    if (await refuseUnverifiedFree(res, c, mode)) return;
    const free = isFreeSite(c.site) ? freePolicy(c.site, await buildDeps.entitlements(c.tenantId).catch(() => null)) : null;
    const inputs = freeBuildInputs(clean.inputs, free);
    await launch(req, res, c, inputs, { latest, free, update: req.body?.mode === 'update' });
  }));

  /**
   * POST /restyle (MOCKUP_TEMPLATE_LIBRARY_SCREENS 16 Nov 2026, G. Ready "Try another style"): the latest build
   * again with another style number: the same answers, photos, pages and address, other words and another layout
   * from the template library. $0 (no AI). Only for a website built from the library while the setting is on for
   * it; the version there now is kept in Versions (keepCurrentDesign, as every build does).
   */
  router.post('/restyle', withCtx(async (req, res, c) => {
    const found = await buildDeps.store.latestBuild(c.pool, c.site.site_id, c.tenantId);
    const latest = found ? await (buildDeps.store.settleAbandoned || Store.settleAbandoned)(c.pool, found) : found;
    if (latest && ['queued', 'running'].includes(latest.status)) return res.json({ data: { build: Store.viewOf(latest), reused: true } });
    const view = Store.viewOf(latest);
    if (!view || view.status !== 'ready' || view.result?.content?.source !== 'template') {
      return err(res, 409, 'NOT_A_TEMPLATE_BUILD', 'Try another style works on a website built from your answers. Build your website first.');
    }
    if (!templatePathOn({ setting: buildDeps.templateSetting(), site: c.site, tier: c.site.arion_tier || 'lite' })) {
      return err(res, 409, 'TEMPLATE_PATH_OFF', 'Try another style is not switched on for this website.');
    }
    let inputs;
    try { inputs = JSON.parse(latest.inputs_json || '{}'); } catch { inputs = null; }
    if (!inputs?.business?.name) return err(res, 409, 'NO_ANSWERS', 'The answers of your last build could not be read. Use Update my whole site with AI instead.');
    if (await refuseUnverifiedFree(res, c, mode)) return;
    inputs.templateSeed = nextSeed(view.result.content.seed);
    const free = isFreeSite(c.site) ? freePolicy(c.site, await buildDeps.entitlements(c.tenantId).catch(() => null)) : null;
    await launch(req, res, c, inputs, { latest, free, update: false, restyle: true });
  }));

  /**
   * Start a build from clean inputs (POST /start and POST /restyle). Answers itself. A restyle saves nothing back
   * (the answers did not change), reads no new interview cost and sends no second "ready" email.
   */
  async function launch(req, res, c, inputs, { latest, free, update, restyle = false }) {
    // A website already at its own domain keeps it, and its type: no purchase, no new host, no new WordPress.
    const connected = await readConnected(c.pool, c.site);
    const kept = !connected && update
      ? updateAddress({ site: c.site, target: await buildDeps.getTarget(c.pool, c.site.site_id, 'production'), businessName: inputs.business.name })
      : null;
    if (connected) {
      inputs.address = { kind: 'connected', label: '', domain: connected.domain, url: connected.url };
      inputs.siteType = connected.siteType;
    } else if (kept) {
      inputs.address = kept.address;
      if (kept.siteType) inputs.siteType = kept.siteType;
    } else if (inputs.address.kind === 'buy') {
      const order = await buildDeps.domains.orderFor(c.pool, c.site.site_id, inputs.address.domain);
      if (!order) return err(res, 409, 'DOMAIN_NOT_BOUGHT', 'Buy the domain first (step E), or pick the free address.');
    }
    // What the interview cost (read here, never from the browser) counts toward the build's $5 cap.
    if (inputs.interview && !restyle) {
      try { inputs.interview.costUsd = (await buildDeps.interviewCost(c.pool, { tenantId: c.tenantId, siteId: c.site.site_id, since: interviewSince(latest) })).costUsd; } catch (e) { inputs.interview.costUsd = 0; console.warn('[websiteBuild/start] the interview cost was not read:', e.message); }
    }
    const fullPlan = pagePlan({ picked: inputs.pages, services: inputs.business.services, reviewsUrl: inputs.business.reviewsUrl || '', tier: inputs.tier });
    // Free: up to the plan's pages (5); the required ones first.
    const plan = free ? capPagePlan(fullPlan, inputs.pageLimit) : fullPlan;
    const keeping = connected || inputs.address.kind === 'connected';
    const addressLabel = keeping ? inputs.address.domain : inputs.address.kind === 'buy' && inputs.address.domain ? inputs.address.domain : `${inputs.address.label || freeLabelFor(inputs.business.name)}.${freeDomain()}`;
    const steps = stepsFor({ siteType: inputs.siteType, plan, addressLabel, connected: !!keeping });
    const row = await buildDeps.store.createBuild(c.pool, { siteId: c.site.site_id, tenantId: c.tenantId, path: c.path, siteType: inputs.siteType, look: inputs.look, inputs, steps, by: c.by });
    const build = { ...row, steps };
    // A website added through Add a website for THIS business (a location, another brand) never rewrites the
    // business's profile or Brand kit: those belong to the first website. A sister business's own first website does.
    const added = await buildDeps.getAddChoice(c.pool, c.site.site_id).catch(() => null);
    const keepProfile = keepsProfile(added);
    const deps = {
      store: buildDeps.store,
      callEmitter: buildDeps.callEmitter,
      devModel: buildDeps.devModel,
      saveBusiness: keepProfile || restyle ? null : (t, b) => buildDeps.prefill.saveBusiness(t, { ...b, address: b.addressParts || null }),
      saveBrand: keepProfile || restyle ? null : (t, b) => buildDeps.prefill.saveBrand(t, b),
      setUpAddress: async (pool, site, inp) => {
        const buying = inp.address.kind === 'buy' && !!inp.address.domain;
        let free;
        try {
          free = await buildDeps.setUpFreeAddress(pool, site, { wanted: inp.address.label || freeLabelFor(inp.business.name), siteType: inp.siteType });
        } catch (e) {
          // A server without the free address's host can still build on a bought domain.
          if (!buying || e.code !== 'FREE_HOST_NOT_SET') throw e;
          free = { label: null, address: null, url: null, note: 'the free address is not set up on this server' };
        }
        let note = free.note;
        if (buying) {
          const set = await buildDeps.domains.connectDomain(pool, { site, domain: inp.address.domain, siteType: inp.siteType });
          note = free.label ? `${free.note}; ${set.note}` : set.note;
          if (set.url) return { ...free, url: set.url, address: inp.address.domain, note };
        }
        if (inp.address.kind === 'byod' && inp.address.domain) note = `${free.note}; ${inp.address.domain} joins when its nameservers point to us`;
        return { ...free, note };
      },
      setUpWordpress: (pool, site, inp) => buildDeps.setUpWordpressHost(pool, site, { domain: inp.address.kind === 'buy' ? inp.address.domain : `${inp.address.label || freeLabelFor(inp.business.name)}.${freeDomain()}`, businessName: inp.business.name, ownerEmail: c.email }),
      putDesign: buildDeps.putDesign,
      // The $5 cap reads what the build's calls cost (lumen.ai_usage), the pictures included.
      buildCost: buildDeps.buildCost,
      // The Shop's products into OLIVER's shop catalog (POST /internal/shop/products).
      createShopProducts: buildDeps.createShopProducts,
      // The template library (lib/templateLibrary): off unless the setting says so.
      templateSetting: buildDeps.templateSetting(),
      templatePictureCap: buildDeps.templatePictureCap(),
      // A business that bought ARION gets its way into the portal and the ready email; IA's client is sent theirs from Ready.
      afterReady: c.path === 'self_serve' && mode === 'session' && !restyle
        ? async ({ site, previewUrl, businessName }) => {
          const h = await buildDeps.finishSelfServe(c.pool, { site, email: c.email, businessName, previewUrl });
          return { emailSent: !!h.email && h.email.ok !== false, problems: h.problems };
        }
        : null,
    };
    const site = { ...c.site, publish_mode: inputs.siteType };
    // The type is saved on the site now, so Publish, Pages and Settings agree from the first screen.
    await c.pool.request().input('sid', sql.UniqueIdentifier, c.site.site_id).input('m', sql.NVarChar(20), inputs.siteType)
      .query('UPDATE arion.site SET publish_mode = @m, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @sid');
    // A site that becomes a Website Studio site starts with Scheduled posts on; one already static keeps the owner's choice.
    if (inputs.siteType === 'static') await turnOnForNewStatic(c.pool, c.site.site_id, c.site.publish_mode).catch(() => {});
    buildDeps.background(() => buildDeps.runBuild({ pool: c.pool, build, site, inputs }, deps));
    res.status(202).json({ data: { build: Store.viewOf(build) } });
  }

  router.get('/status', withCtx(async (req, res, c) => {
    const id = String(req.query.buildId || '');
    const read = GUID.test(id) ? await buildDeps.store.getBuild(c.pool, id, c.tenantId) : await buildDeps.store.latestBuild(c.pool, c.site.site_id, c.tenantId);
    if (!read || String(read.site_id).toLowerCase() !== String(c.site.site_id).toLowerCase()) return err(res, 404, 'NOT_FOUND', 'No build for this website yet.');
    // A build no process is running any more reads as stopped, with the way back to the answers, never "running" forever.
    const row = await (buildDeps.store.settleAbandoned || Store.settleAbandoned)(c.pool, read);
    res.json({ data: { build: Store.viewOf(row) } });
  }));

  router.get('/design', withCtx(async (req, res, c) => {
    const row = await buildDeps.getDesign(c.pool, c.site.site_id, 'production');
    if (!row) return err(res, 404, 'NOT_FOUND', 'The website has no design yet.');
    let design = null;
    try { design = JSON.parse(row.design_json); } catch { design = null; }
    res.json({ data: { design, hash: row.content_hash, updatedAt: row.updated_at } });
  }));

  router.post('/publish-preview', withCtx(async (req, res, c) => {
    const id = String(req.body?.buildId || '');
    const row = GUID.test(id) ? await buildDeps.store.getBuild(c.pool, id, c.tenantId) : null;
    if (!row || String(row.site_id).toLowerCase() !== String(c.site.site_id).toLowerCase()) return err(res, 404, 'NOT_FOUND', 'No build for this website.');
    if (row.status !== 'ready') return err(res, 409, 'NOT_READY', 'The website is still being built.');
    if (await refuseUnverifiedFree(res, c, mode)) return;
    let files;
    try { files = toBuffers(req.body?.files); } catch (e) { return err(res, 400, 'BAD_FILES', e.message); }
    // Server code and host settings files never go on a website we host (lib/sitePublish/fileGuard.js; the publisher checks again).
    const bad = incomingProblem(files);
    if (bad) return err(res, 400, 'FILE_NOT_ALLOWED', bad.message);
    const out = await buildDeps.publishSite({ pool: c.pool, site: c.site, env: 'production', files, note: 'First preview (AI website builder)', by: c.by });
    const steps = Store.viewOf(row).steps.map((s) => (s.id === 'publish' ? { ...s, state: 'done', note: out.url || null } : s));
    await buildDeps.store.saveProgress(c.pool, row.build_id, { steps, previewUrl: out.url || null });
    const stamped = await buildDeps.store.stamp(c.pool, row.build_id, c.tenantId, 'preview', { previewUrl: out.url || null });
    res.json({ data: { publish: out, build: Store.viewOf(stamped) } });
  }));

  for (const [path, which] of [['/tour-seen', 'tour'], ['/sent-to-client', 'sent']]) {
    router.post(path, withCtx(async (req, res, c) => {
      const id = String(req.body?.buildId || '');
      if (!GUID.test(id)) return err(res, 400, 'VALIDATION_ERROR', 'buildId required');
      const row = await buildDeps.store.stamp(c.pool, id, c.tenantId, which);
      if (!row) return err(res, 404, 'NOT_FOUND', 'No such build.');
      res.json({ data: { build: Store.viewOf(row) } });
    }));
  }

  return router;
}

/**
 * POST /internal/website-build/domain-paid { orderId, billingRef }: OLIVER says
 * the client paid for their domain (its checkout webhook); the domain is
 * bought now. Platform internal token.
 */
export const signupDeps = {
  handleCheckoutCompleted: async (pool, session) => (await import('./onboarding/webhook.js')).handleCheckoutCompleted(pool, session),
};

export const renewalsDeps = {
  run: async (pool) => (await import('../lib/websiteBuilder/domainRenewals.js')).runDomainRenewals(pool),
};

export function createWebsiteBuildInternalRouter() {
  const router = Router();
  /** POST /internal/website-build/domain-renewals: the daily renewal check of bought domains (lib/websiteBuilder/domainRenewals.js). */
  router.post('/domain-renewals', flowActionGuard(), async (req, res) => {
    try {
      const pool = await buildDeps.getPool();
      res.json({ data: await renewalsDeps.run(pool) });
    } catch (e) {
      console.error('[websiteBuild/domain-renewals]', e);
      err(res, 500, 'INTERNAL_ERROR', 'The renewal check did not run.');
    }
  });
  /**
   * POST /internal/website-build/signup { session } (6 Nov 2026): OLIVER's
   * Stripe webhook (the one registered on IA's Stripe account) hands a paid
   * self-serve checkout that has ARION in it, and ARION sets up the business,
   * its website row and the signup session steps A to G need: the same
   * handleCheckoutCompleted the arion webhook runs. Idempotent on the
   * session id. A checkout without ARION is answered ignored.
   */
  router.post('/signup', flowActionGuard(), async (req, res) => {
    const s = req.body?.session;
    if (!s || typeof s !== 'object' || !/^cs_/.test(String(s.id || ''))) return err(res, 400, 'VALIDATION_ERROR', 'session (a Stripe checkout session) required');
    if (!isArionSignup(s.metadata)) return res.json({ data: { ignored: true } });
    try {
      const pool = await buildDeps.getPool();
      await signupDeps.handleCheckoutCompleted(pool, {
        id: String(s.id), metadata: s.metadata || {}, customer: s.customer || null, subscription: s.subscription || null,
        customer_email: s.customer_email || null, customer_details: s.customer_details || null,
      });
      const r = await pool.request().input('s', sql.NVarChar(200), String(s.id)).query('SELECT TOP 1 tenant_id, site_id FROM arion.signup_session WHERE stripe_session_id = @s');
      res.json({ data: { ok: true, tenantId: r.recordset[0]?.tenant_id || null, siteId: r.recordset[0]?.site_id || null } });
    } catch (e) {
      console.error('[websiteBuild/signup]', e);
      err(res, 500, 'INTERNAL_ERROR', 'The ARION signup could not be set up.');
    }
  });
  /**
   * POST /internal/website-build/brand-kit-paid { sessionId, siteId, tenantId, paidCents } (8 Dec 2026): OLIVER's
   * webhook says the Brand kit Checkout is paid. The purchase is kept on the website and the kit is made, once
   * (idempotent on the session id: Stripe's retry and a second hand-off answer what is there).
   */
  router.post('/brand-kit-paid', flowActionGuard(), async (req, res) => {
    const b = req.body || {};
    const sessionId = String(b.sessionId || '');
    if (!/^cs_[A-Za-z0-9_]{6,190}$/.test(sessionId)) return err(res, 400, 'VALIDATION_ERROR', 'sessionId (a Stripe checkout session) required');
    if (!GUID.test(String(b.siteId || '')) || !GUID.test(String(b.tenantId || ''))) return err(res, 400, 'VALIDATION_ERROR', 'siteId and tenantId required');
    try {
      const pool = await buildDeps.getPool();
      const out = await buildDeps.brandKitStore.recordPaid(pool, {
        siteId: b.siteId, tenantId: b.tenantId, sessionId, paidCents: Number.isInteger(b.paidCents) ? b.paidCents : null,
      });
      if (out.notFound) return err(res, 404, 'NOT_FOUND', 'No such website for that business.');
      res.json({ data: out });
    } catch (e) {
      console.error('[websiteBuild/brand-kit-paid]', e);
      err(res, 500, 'INTERNAL_ERROR', 'The Brand kit could not be recorded yet.');
    }
  });
  router.post('/domain-paid', flowActionGuard(), async (req, res) => {
    const orderId = String(req.body?.orderId || '');
    if (!GUID.test(orderId)) return err(res, 400, 'VALIDATION_ERROR', 'orderId required');
    try {
      const pool = await buildDeps.getPool();
      const out = await buildDeps.domains.markPaid(pool, { orderId, billingRef: req.body?.billingRef ? String(req.body.billingRef).slice(0, 200) : null });
      if (out.problem) return err(res, out.status || 400, out.code || 'FAILED', out.problem);
      res.json({ data: out });
    } catch (e) {
      console.error('[websiteBuild/domain-paid]', e);
      err(res, 500, 'INTERNAL_ERROR', e.message);
    }
  });
  return router;
}

export default createWebsiteBuildRouter;

/**
 * routes/arion/addWebsite.js - Add a website (MOCKUP_ADD_A_WEBSITE_2026-11-11, approved by Brandon
 * 15 Nov 2026 14:30Z "Approve as shown"). Mounted by routes/arion/sites.js at /arion/sites/add-website,
 * ahead of its /:siteId routes. It replaces POST /arion/sites/provision for the Portal's Add a website:
 * that route made the OLD WordPress kind of site (publish_mode 'wordpress', the AI WordPress worker),
 * against the 12 Nov decision (Website Studio is THE builder). Every website made here is a Website
 * Studio site (publish_mode 'static'), and its first version is the AI website build
 * (routes/websiteBuild.js /start, which the Portal calls next with the answers from these steps).
 *
 *   GET  /                    the plan check (Free cannot add one; Standard / Pro charge; Business 3
 *                             included then charges; Intelligent Analytics never charged) and the
 *                             first website's answers for step 4 (About), the brand for step 2
 *   POST /domain              step 3: { mode: 'new', query } -> the domains with what this business
 *                             pays (the AI build's own check), or { mode: 'own', domain } -> is it in
 *                             our account (set up at once) or elsewhere (the nameserver steps)
 *   POST /quote               step 5: the lines (another website, the domain's first year, today
 *                             prorated to the billing day) and OLIVER's quote when it charges
 *   POST /                    "Pay and build my website": the plan checked again, the charge (OLIVER's
 *                             add-on purchase, card on file), then the website (static), its address
 *                             (the domain bought and connected, the owned domain set up, or the free
 *                             address while an owned domain waits for its nameservers), its choice row
 *   POST /:siteId/check-domain an owned domain waiting for its nameservers: set up once it points to us
 *   GET  /followups           IDA Basic's card on SPARK Contacts, for an added website that is live
 *   POST /followups/:siteId   its answer (the tag and list, auto-tag, copy, start empty, not now)
 *
 * Writes need a business admin (requireArionTenantAdmin). Money fails closed (lib/addWebsite/plan.js,
 * lib/addWebsite/billing.js): an unread plan, price or exemption refuses with a plain sentence.
 */
import { Router } from 'express';
import sql from 'mssql';
import crypto from 'node:crypto';
import { getServicesPool } from '../../db/servicesPool.js';
import { requireArionTenantAdmin } from '../../middleware/requireArionTenantAdmin.js';
import { highestBaseTier } from '../../lib/tierCheck.js';
import { getEntitlements } from '../../lib/entitlements.js';
import { isHouseAgencyTenantId, isPlatformOwnerTenantId } from '../../lib/agency.js';
import { addWebsiteOffer, fromPriceLine, PLAN_WORDS, dollars } from '../../lib/addWebsite/plan.js';
import { checkOwnedDomain, cleanDomain } from '../../lib/addWebsite/ownedDomain.js';
import * as Billing from '../../lib/addWebsite/billing.js';
import * as Choice from '../../lib/addWebsite/store.js';
import * as Domains from '../../lib/websiteBuilder/domainBuy.js';
import { registrantProblems } from '../../lib/websiteBuilder/domainBuy.js';
import { setUpDomainHost } from '../../lib/websiteBuilder/staticHost.js';
import { hostingerStubActive } from '../../lib/hostingerStub.js';
import { readPrefill } from '../../lib/websiteBuilder/buildPrefill.js';
import { generateSiteToken, hashSiteToken } from '../../lib/siteToken.js';
import { forStore as sealSiteSecret } from '../../lib/siteSecretsAtRest.js';
import { firePlatformEvent } from '../../lib/platformEvents.js';
import { actorOf } from '../../lib/actorOf.js';

const router = Router();
router.use(requireArionTenantAdmin);

/** Test seam: production never changes these. */
export const addDeps = {
  getPool: () => getServicesPool(),
  entitlements: (tenantId) => getEntitlements(tenantId, { force: true }).catch(() => null),
  prefill: (tenantId) => readPrefill(tenantId),
  billing: Billing,
  domains: Domains,
  checkOwnedDomain,
  setUpDomainHost,
  stubbed: () => hostingerStubActive(),
  firePlatformEvent,
  /** A request on a transaction (a test hands in its own). */
  request: (tx) => new sql.Request(tx),
  env: () => process.env,
};

const err = (res, status, code, message, extra = {}) => res.status(status).json({ error: { code, message, status }, ...extra });
const who = (req) => actorOf(req);
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOMETHING_WRONG = 'Something went wrong on our side. Nothing was charged. Try again in a minute; if it keeps happening, tell us and we will sort it out.';

/** Is this business Intelligent Analytics' own (the house agency or the platform owner)? Never charged. PURE. */
export function isExempt(tenantId, env = process.env) {
  return isHouseAgencyTenantId(tenantId, env) || isPlatformOwnerTenantId(tenantId, env);
}

/**
 * The business's ARION plan: the subscription first (the entitlement answer, when it is decided), else the
 * plan rows ARION keeps (arion.tenant.plan and each site's arion_tier, the highest, as POST /provision
 * reads them). PURE.
 * @returns {{ tier: string|null, owned: boolean|null }}
 */
export function planTier({ ent, tenantPlan, siteTiers }) {
  const node = ent?.products?.arion;
  if (node && node.decided === true) {
    if (node.owned !== true) return { tier: null, owned: false };
    const t = String(node.tier || '').toLowerCase();
    if (t) return { tier: t, owned: true };
  }
  return { tier: highestBaseTier([tenantPlan, ...(siteTiers || [])]), owned: null };
}

/** Extra websites the business already pays for, or null when that cannot be read. PURE. */
export function heldUnitsOf(ent) {
  const u = ent?.addon_units;
  if (!u || u.decided !== true) return null;
  const n = u.units?.arion_extra_website;
  return n === undefined || n === null ? 0 : (Number.isInteger(n) && n >= 0 ? n : null);
}

/** Read everything the plan check needs. */
async function readPlan(pool, tenantId) {
  const env = addDeps.env();
  const t = await pool.request().input('tid', sql.UniqueIdentifier, tenantId)
    .query('SELECT TOP 1 [plan], primary_email FROM arion.tenant WHERE tenant_id = @tid');
  const sites = await pool.request().input('tid', sql.UniqueIdentifier, tenantId)
    .query('SELECT site_id, domain, arion_tier, publish_mode, created_at FROM arion.site WHERE tenant_id = @tid ORDER BY created_at');
  const ent = await addDeps.entitlements(tenantId);
  const { tier, owned } = planTier({ ent, tenantPlan: t.recordset[0]?.plan, siteTiers: sites.recordset.map((s) => s.arion_tier) });
  const exempt = isExempt(tenantId, env);
  const offer = owned === false && !exempt
    ? { canAdd: false, code: 'NO_ARION', words: 'Add a website needs ARION. Add ARION in Plan & Pricing first.', line: '', charge: false, monthlyCents: 0, tier: null, tierName: null, siteCount: sites.recordset.length }
    : addWebsiteOffer({ tier, siteCount: sites.recordset.length, exempt, heldUnits: heldUnitsOf(ent) });
  return { offer, sites: sites.recordset, tier, exempt };
}

/** The first website's answers for step 4, and the brand for step 2. Never throws. */
async function firstWebsiteAnswers(tenantId) {
  try {
    const p = await addDeps.prefill(tenantId);
    const b = p?.business || {};
    const area = b.serviceArea;
    const areaText = !area ? '' : Array.isArray(area.cities) && area.cities.length ? area.cities.join(', ') : (area.note || '');
    const addr = b.address || {};
    return {
      business: {
        name: b.name || '',
        industry: b.industry || '',
        address: [addr.line1, addr.city, [addr.state, addr.postal].filter(Boolean).join(' ')].filter(Boolean).join(', '),
        serviceArea: areaText,
        services: Array.isArray(b.services) ? b.services : [],
        audience: b.targetAudience || '',
      },
      brand: { hasBrand: !!p?.brand?.hasBrand, logoUrl: p?.brand?.logoUrl || null, colors: p?.brand?.colors || null, fonts: p?.brand?.fonts || null },
      registrant: p?.business || null,
    };
  } catch (e) {
    console.warn('[addWebsite] the first website\'s answers were not read:', e.message);
    return { business: { name: '', industry: '', address: '', serviceArea: '', services: [], audience: '' }, brand: { hasBrand: false, logoUrl: null, colors: null, fonts: null }, registrant: null };
  }
}

/** The domain's registrant: the business (its profile) with the signed-in person as the contact. PURE. */
export function registrantFor(profile, user = {}) {
  const b = profile || {};
  const a = b.address || {};
  const full = String(user.name || '').trim();
  const first = String(user.given_name || full.split(/\s+/)[0] || '').trim();
  const last = String(user.family_name || full.split(/\s+/).slice(1).join(' ') || '').trim();
  return {
    businessName: b.name || '', firstName: first, lastName: last,
    email: b.email || user.email || user.preferred_username || '', phone: b.phone || '',
    address1: a.line1 || '', city: a.city || '', state: a.state || '', zip: a.postal || '', country: 'US',
  };
}

/** The steps' answers, checked. PURE. The first problem, or the clean body. */
export function cleanAddBody(body) {
  const b = body && typeof body === 'object' ? body : {};
  const whoIs = Choice.WHO.includes(b.who) ? b.who : null;
  if (!whoIs) return { problem: 'Pick who this website is for (step 1).' };
  const setup = whoIs === 'business' ? (Choice.SETUP.includes(b.setup) ? b.setup : null) : 'here';
  if (!setup) return { problem: 'Pick how the new business is set up (step 1).' };
  const brand = b.brand && typeof b.brand === 'object' ? b.brand : {};
  const choice = Choice.BRAND_CHOICE.includes(brand.choice) ? brand.choice : null;
  if (!choice) return { problem: 'Pick a brand (step 2).' };
  const name = String(brand.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (choice !== 'same' && name.length < 2) return { problem: 'Type the new name (step 2).' };
  const d = b.domain && typeof b.domain === 'object' ? b.domain : {};
  const mode = d.mode === 'own' ? 'own' : d.mode === 'new' ? 'new' : null;
  if (!mode) return { problem: 'Choose your domain (step 3).' };
  const domain = cleanDomain(d.domain);
  if (!domain) return { problem: 'Type the domain (step 3).' };
  const about = b.about && typeof b.about === 'object' ? b.about : {};
  const services = (Array.isArray(about.services) ? about.services : String(about.services || '').split(/[\n,]/))
    .map((s) => String(s).trim()).filter(Boolean).slice(0, 12);
  const sisterOf = b.sisterOf && GUID.test(String(b.sisterOf)) ? String(b.sisterOf) : null;
  return {
    clean: {
      who: whoIs, setup, brand: { choice, name, feel: String(brand.feel || '').slice(0, 60) },
      domain: { mode, domain },
      about: { industry: String(about.industry || '').trim().slice(0, 200), area: String(about.area || '').trim().slice(0, 300), services, audience: String(about.audience || '').trim().slice(0, 300) },
      sisterOf,
    },
  };
}

/** Is this domain already one of our websites (any business)? */
async function domainInUse(pool, domain) {
  const r = await pool.request().input('d', sql.NVarChar(253), domain)
    .query(`SELECT TOP 1 tenant_id FROM arion.site WHERE LOWER(domain) = @d OR LOWER(domain) = N'www.' + @d`);
  return r.recordset[0] || null;
}

/** The domain line of step 5 for a new domain: the AI build's own price rule (lib/websiteBuilder/domainPlan.js). */
async function newDomainLine(domain, tier) {
  const out = await addDeps.domains.checkDomains({ query: domain, tier: tier || 'lite' });
  if (out.problem) return { problem: out.problem };
  const row = (out.results || []).find((r) => r.domain === domain);
  if (!row || !row.available) return { problem: `${domain} is not available any more. Pick another.`, code: 'TAKEN' };
  if (!row.canBuy) return { problem: `${domain}: ${row.price || 'ask us'}. Pick another, or bring one you own.`, code: 'ASK_US' };
  // Add a website charges one card for one thing at a time: a premium domain (not included) is bought on its
  // own bill today (the AI website build's step E), so it is not offered here. Nothing is guessed.
  if (!row.included) return { problem: `${domain} is a premium domain (${row.price} a year). Pick another, or bring one you own.`, code: 'PREMIUM' };
  return { line: { label: `${domain}, first year`, amount: 'Included with your plan', cents: 0 } };
}

router.get('/', async (req, res) => {
  const tenantId = req.tenant?.tenantId;
  if (!tenantId) return err(res, 401, 'NO_TENANT', 'No business resolved');
  try {
    const pool = await addDeps.getPool();
    const { offer, sites } = await readPlan(pool, tenantId);
    const first = await firstWebsiteAnswers(tenantId);
    res.json({
      data: {
        offer,
        free: offer.code === 'FREE_PLAN' ? { title: PLAN_WORDS.freeTitle, body: PLAN_WORDS.freeBody, standardLine: fromPriceLine() } : null,
        sites: sites.map((s) => ({ siteId: s.site_id, domain: s.domain })),
        first: { business: first.business, brand: first.brand },
        registrantProblems: registrantProblems(registrantFor(first.registrant, req.user || {})),
      },
    });
  } catch (e) {
    console.error('[addWebsite] plan', e);
    err(res, 500, 'INTERNAL_ERROR', SOMETHING_WRONG);
  }
});

router.post('/domain', async (req, res) => {
  const tenantId = req.tenant?.tenantId;
  if (!tenantId) return err(res, 401, 'NO_TENANT', 'No business resolved');
  try {
    const pool = await addDeps.getPool();
    const mode = req.body?.mode === 'own' ? 'own' : 'new';
    if (mode === 'own') {
      const out = await addDeps.checkOwnedDomain(req.body?.domain, { env: addDeps.env() });
      if (out.problem) return err(res, 400, 'VALIDATION_ERROR', out.problem);
      if (await domainInUse(pool, out.domain)) return err(res, 409, 'ALREADY_A_WEBSITE', `${out.domain} is already a website with us. Pick another, or open that website.`);
      return res.json({ data: { mode, ...out } });
    }
    const { tier } = await readPlan(pool, tenantId);
    const out = await addDeps.domains.checkDomains({ query: req.body?.query, tier: tier || 'lite' });
    if (out.problem) return err(res, 400, 'VALIDATION_ERROR', out.problem);
    res.json({ data: { mode, results: out.results } });
  } catch (e) {
    console.error('[addWebsite] domain', e);
    err(res, 500, 'INTERNAL_ERROR', SOMETHING_WRONG);
  }
});

/** Everything step 5 shows, and what the purchase must match. */
async function checkout(req, pool, tenantId, clean) {
  const { offer, tier } = await readPlan(pool, tenantId);
  if (!offer.canAdd) return { status: offer.code === 'FREE_PLAN' ? 402 : offer.code === 'NO_ARION' ? 403 : 503, code: offer.code, problem: offer.words, offer };
  const used = await domainInUse(pool, clean.domain.domain);
  if (used) return { status: 409, code: 'ALREADY_A_WEBSITE', problem: `${clean.domain.domain} is already a website with us. Pick another, or open that website.` };
  let domainLine;
  let owned = null;
  if (clean.domain.mode === 'new') {
    const d = await newDomainLine(clean.domain.domain, tier);
    if (d.problem) return { status: 409, code: d.code || 'DOMAIN', problem: d.problem };
    domainLine = d.line;
  } else {
    owned = await addDeps.checkOwnedDomain(clean.domain.domain, { env: addDeps.env() });
    if (owned.problem) return { status: 400, code: 'VALIDATION_ERROR', problem: owned.problem };
    domainLine = { label: `${owned.domain}, yours`, amount: 'No charge', cents: 0 };
  }
  const planName = offer.tierName || (offer.exempt ? 'your plan' : '');
  const lines = [{ label: `Another website (${planName})`, amount: offer.line, cents: offer.charge ? offer.monthlyCents : 0, monthly: offer.charge }, domainLine];
  let quote = null;
  if (offer.charge) {
    const q = await addDeps.billing.quoteExtraWebsite(req);
    if (!q.ok) return { status: q.status || 503, code: q.code, problem: q.message };
    // The price OLIVER will charge must be the plan's catalog price, to the cent, or nothing is sold.
    if (q.quote.price_cents !== offer.monthlyCents) {
      console.error(`[addWebsite] ${tenantId}: OLIVER's price ${q.quote.price_cents} is not the catalog's ${offer.monthlyCents} for ${offer.tier}`);
      return { status: 503, code: 'PRICE_MISMATCH', problem: PLAN_WORDS.priceUnread };
    }
    quote = q.quote;
  }
  const todayCents = (quote ? quote.due_now_cents : 0) + (domainLine.cents || 0);
  return {
    offer, owned, lines, quote,
    today: { cents: todayCents, amount: dollars(todayCents), words: 'Today (prorated to your billing day)' },
    note: 'Charged to the card on file. The site build starts when payment clears.',
    expected: quote ? { proration_date: quote.proration_date, due_now_cents: quote.due_now_cents, monthly_after_cents: quote.monthly_after_cents } : null,
    dryRun: quote ? quote.mode !== 'apply' : false,
  };
}

router.post('/quote', async (req, res) => {
  const tenantId = req.tenant?.tenantId;
  if (!tenantId) return err(res, 401, 'NO_TENANT', 'No business resolved');
  const c = cleanAddBody(req.body);
  if (c.problem) return err(res, 400, 'VALIDATION_ERROR', c.problem);
  try {
    const pool = await addDeps.getPool();
    const out = await checkout(req, pool, tenantId, c.clean);
    if (out.problem) return err(res, out.status, out.code, out.problem);
    const { owned, ...view } = out;
    res.json({ data: { ...view, domain: owned ? { inOurAccount: owned.inOurAccount, plan: owned.plan, steps: owned.steps, words: owned.words } : null } });
  } catch (e) {
    console.error('[addWebsite] quote', e);
    err(res, 500, 'INTERNAL_ERROR', SOMETHING_WRONG);
  }
});

/** The website row (Website Studio, static) and its choice row, in one transaction. */
async function makeSite(pool, { tenantId, clean, offer, billingRef, by, siteName }) {
  const siteId = crypto.randomUUID();
  const raw = generateSiteToken();
  const tx = pool.transaction();
  await tx.begin();
  try {
    await addDeps.request(tx)
      .input('siteId', sql.UniqueIdentifier, siteId).input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('domain', sql.NVarChar(253), clean.domain.domain)
      .input('mode', sql.NVarChar(20), clean.domain.mode === 'new' ? 'purchase' : 'byod')
      .input('tier', sql.NVarChar(20), offer.tier && offer.tier !== 'enterprise' ? offer.tier : (offer.tier || 'lite'))
      .input('tokenHash', sql.NVarChar(64), hashSiteToken(raw)).input('raw', sql.NVarChar(512), sealSiteSecret(raw))
      .query(`INSERT INTO arion.site
                (site_id, tenant_id, domain, domain_mode, hosting_plan, arion_tier, site_token_hash, site_token_raw,
                 site_token_last_rotated, status, gbp_connected, gsc_connected, google_ads_linked, apple_claimed,
                 publish_mode, created_at, updated_at)
              VALUES
                (@siteId, @tenantId, @domain, @mode, N'static', @tier, @tokenHash, @raw,
                 SYSDATETIMEOFFSET(), N'active', 0, 0, 0, 0, N'static', SYSDATETIMEOFFSET(), SYSDATETIMEOFFSET())`);
    await Choice.insertAddChoice(addDeps.request(tx), {
      siteId, tenantId, who: clean.who, setup: clean.setup, brandChoice: clean.brand.choice, siteName,
      fromTenantId: clean.setup === 'sister' ? clean.sisterOf : null,
      domainMode: clean.domain.mode, domain: clean.domain.domain, domainState: 'none',
      charged: offer.charge, monthlyCents: offer.charge ? offer.monthlyCents : 0, billingRef, by,
    });
    await addDeps.firePlatformEvent(tx, { tenantId, eventType: 'arion.site.provisioned', eventRefId: siteId, payload: { site_id: siteId, domain: clean.domain.domain, arion_tier: offer.tier || 'lite', source: 'add_website', publish_mode: 'static' } });
    await tx.commit();
  } catch (e) {
    await tx.rollback();
    throw e;
  }
  return { site_id: siteId, tenant_id: tenantId, domain: clean.domain.domain, arion_tier: offer.tier || 'lite', publish_mode: 'static' };
}

/** The website's address: the bought domain, the owned one, or (while an owned one waits) the free address. */
async function setUpAddress(pool, site, clean, owned, registrant, by) {
  const env = addDeps.env();
  if (clean.domain.mode === 'new') {
    const bought = await addDeps.domains.buyDomain(pool, { site, domain: clean.domain.domain, by, confirmTotal: 0, registrant, env });
    if (bought.problem) return { state: 'none', note: `The website is made, but ${clean.domain.domain} was not bought: ${bought.problem} It shows on a free address until a domain is connected.` };
    const set = await addDeps.domains.connectDomain(pool, { site, domain: clean.domain.domain, siteType: 'static', env });
    const done = /connected/.test(String(set.note || ''));
    return { state: done ? 'set_up' : 'none', note: set.note };
  }
  if (owned?.plan === 'set_up_now') {
    const r = await addDeps.setUpDomainHost(pool, site, clean.domain.domain, { env, stubbed: addDeps.stubbed() });
    return { state: 'set_up', note: r.note, url: r.url };
  }
  return { state: 'waiting_nameservers', note: `${clean.domain.domain} joins when its nameservers point to us`, steps: owned?.steps || [] };
}

router.post('/', async (req, res) => {
  const tenantId = req.tenant?.tenantId;
  if (!tenantId) return err(res, 401, 'NO_TENANT', 'No business resolved');
  const c = cleanAddBody(req.body);
  if (c.problem) return err(res, 400, 'VALIDATION_ERROR', c.problem);
  const clean = c.clean;
  let paid = null;
  try {
    const pool = await addDeps.getPool();
    // Everything checked again here (never taken from the browser): the plan, the price, the domain.
    const out = await checkout(req, pool, tenantId, clean);
    if (out.problem) return err(res, out.status, out.code, out.problem);
    const first = await firstWebsiteAnswers(tenantId);
    const registrant = registrantFor(first.registrant, req.user || {});
    if (clean.domain.mode === 'new') {
      const rp = registrantProblems(registrant);
      if (rp.length) return err(res, 400, 'REGISTRANT_INCOMPLETE', `${rp.join(' ').replace('Add them in step 1 (Your business).', 'Add them in Settings > Business Profile.').replace('Add it in step 1 (Your business).', 'Add it in Settings > Business Profile.')} Nothing was charged.`);
    }
    // The charge, before anything is made: the site build starts when payment clears.
    if (out.offer.charge) {
      paid = await addDeps.billing.buyExtraWebsite(req, req.body?.expected);
      if (!paid.ok) return err(res, paid.status || 402, paid.code || 'payment_failed', paid.message, paid.quote ? { quote: paid.quote } : {});
    }
    const siteName = clean.brand.choice === 'same' ? (first.business.name || clean.domain.domain) : clean.brand.name;
    const site = await makeSite(pool, {
      tenantId, clean, offer: out.offer, by: who(req), siteName,
      billingRef: paid ? (paid.dryRun ? 'dry_run' : paid.subscriptionId) : null,
    });
    let address;
    try {
      address = await setUpAddress(pool, site, clean, out.owned, registrant, who(req));
    } catch (e) {
      console.error('[addWebsite] address', e);
      address = { state: 'none', note: `The website is made; its domain is not set up yet (${e.code === 'DEV_NO_REAL_HOST' ? 'a development copy never makes a real host' : 'we will finish it'}). It shows on a free address until then.` };
    }
    await Choice.setDomainState(pool, site.site_id, address.state);
    res.status(201).json({
      data: {
        siteId: site.site_id, siteName, domain: clean.domain.domain, domainState: address.state, domainNote: address.note,
        steps: address.steps || [], charged: !!paid, dryRun: !!paid?.dryRun, monthlyCents: out.offer.charge ? out.offer.monthlyCents : 0,
        line: out.offer.line,
      },
    });
  } catch (e) {
    console.error('[addWebsite] add', e);
    // Paid but not made: say so plainly; the purchase is kept, so trying again uses it (ALREADY_PAID).
    err(res, 500, 'INTERNAL_ERROR', paid ? 'Your payment went through, but the website was not made. Try again: you will not be charged twice.' : SOMETHING_WRONG);
  }
});

router.post('/:siteId/check-domain', async (req, res) => {
  const tenantId = req.tenant?.tenantId;
  const { siteId } = req.params;
  if (!tenantId) return err(res, 401, 'NO_TENANT', 'No business resolved');
  if (!GUID.test(siteId)) return err(res, 400, 'VALIDATION_ERROR', 'siteId is not an id');
  try {
    const pool = await addDeps.getPool();
    const choice = await Choice.getAddChoice(pool, siteId);
    if (!choice || String(choice.tenant_id).toLowerCase() !== String(tenantId).toLowerCase()) return err(res, 404, 'NOT_FOUND', 'No such website.');
    if (choice.domain_state === 'set_up') return res.json({ data: { domainState: 'set_up', domain: choice.domain, words: `${choice.domain} is set up.` } });
    if (choice.domain_mode !== 'own') return err(res, 409, 'NOT_OWN', 'This website\'s domain is not one you bring.');
    const owned = await addDeps.checkOwnedDomain(choice.domain, { env: addDeps.env() });
    if (owned.problem) return err(res, 400, 'VALIDATION_ERROR', owned.problem);
    if (owned.plan !== 'set_up_now') return res.json({ data: { domainState: 'waiting_nameservers', domain: owned.domain, steps: owned.steps, words: `${owned.domain} does not point to us yet. ${owned.steps[1] || ''}`.trim() } });
    const site = { site_id: siteId, tenant_id: tenantId, domain: choice.domain };
    const r = await addDeps.setUpDomainHost(pool, site, choice.domain, { env: addDeps.env(), stubbed: addDeps.stubbed() });
    await Choice.setDomainState(pool, siteId, 'set_up');
    res.json({ data: { domainState: 'set_up', domain: choice.domain, url: r.url, words: `${choice.domain} points to us. Your website moves to it on its next publish.` } });
  } catch (e) {
    console.error('[addWebsite] check-domain', e);
    err(res, 500, 'INTERNAL_ERROR', 'The domain was not checked just now. Try again in a minute.');
  }
});

/**
 * IDA Basic's card (rule based, no AI), for each added website that is live (its build is ready) and not
 * answered. Same company: "Create tag <name> and a list for it" / "Tag new website sign-ups automatically"
 * / Not now. Its own business (the sister's website): "Copy contacts tagged <tag> to <name>" / "Start <name>
 * empty" / Not now. PURE.
 */
export function followupCard(row) {
  const name = row.site_name;
  const sister = row.setup === 'sister' && row.from_tenant_id;
  return {
    siteId: row.site_id, name, kind: sister ? 'sister' : 'tag', fromTenantId: sister ? row.from_tenant_id : null,
    sentence: sister
      ? `I saw you set up a second website, ${name}, as its own business. Do you want to keep its contacts separate?`
      : row.who === 'business'
        ? `I saw you set up a second website, ${name}, as a separate brand. Do you want to keep its contacts separate?`
        : 'I saw you set up a second website for this business. Do you want to keep its contacts separate?',
    actions: sister
      ? [{ id: 'copy', label: `Copy contacts tagged "{tag}" to ${name}` }, { id: 'empty', label: `Start ${name} empty` }, { id: 'not_now', label: 'Not now' }]
      : [{ id: 'tag_and_list', label: `Create tag "${name}" and a list for it` }, { id: 'auto_tag', label: 'Tag new website sign-ups automatically' }, { id: 'not_now', label: 'Not now' }],
    state: row.followup_state,
  };
}

/** NOT_NOW_DAYS after "Not now" the card comes back once. */
export const NOT_NOW_DAYS = 30;
/** Does the card show for this row now? Open and live, or "Not now" more than NOT_NOW_DAYS ago. PURE. */
export function cardShows(row, now = new Date()) {
  if (!row || row.build_status !== 'ready') return false;
  if (row.followup_state === 'open') return true;
  if (row.followup_state !== 'not_now' || !row.followup_at) return false;
  return now.getTime() - new Date(row.followup_at).getTime() > NOT_NOW_DAYS * 86400000;
}

router.get('/followups', async (req, res) => {
  const tenantId = req.tenant?.tenantId;
  if (!tenantId) return err(res, 401, 'NO_TENANT', 'No business resolved');
  try {
    const pool = await addDeps.getPool();
    const rows = await Choice.openFollowups(pool, tenantId);
    // After the site is live: its first version is built (the mockup's "Later, on the SPARK Contacts page").
    const live = rows.filter((r) => cardShows(r));
    res.json({ data: { cards: live.map(followupCard) } });
  } catch (e) {
    console.error('[addWebsite] followups', e);
    res.json({ data: { cards: [] } });
  }
});

router.post('/followups/:siteId', async (req, res) => {
  const tenantId = req.tenant?.tenantId;
  const { siteId } = req.params;
  if (!tenantId) return err(res, 401, 'NO_TENANT', 'No business resolved');
  if (!GUID.test(siteId)) return err(res, 400, 'VALIDATION_ERROR', 'siteId is not an id');
  const answer = Choice.FOLLOWUP_ANSWERS.includes(req.body?.answer) ? req.body.answer : null;
  if (!answer) return err(res, 400, 'VALIDATION_ERROR', 'answer is one of tag_and_list, auto_tag, copy, empty, not_now');
  try {
    const pool = await addDeps.getPool();
    const choice = await Choice.getAddChoice(pool, siteId);
    if (!choice || String(choice.tenant_id).toLowerCase() !== String(tenantId).toLowerCase()) return err(res, 404, 'NOT_FOUND', 'No such website.');
    const sister = choice.setup === 'sister';
    if (sister ? !['copy', 'empty', 'not_now'].includes(answer) : !['tag_and_list', 'auto_tag', 'not_now'].includes(answer)) return err(res, 400, 'VALIDATION_ERROR', 'That answer is not one this card offers.');
    // The tag is the website's name (the card's words); the list is the one SPARK made for it (LUMEN POST /lists).
    const tag = answer === 'tag_and_list' || answer === 'auto_tag' ? String(choice.site_name).slice(0, 120) : null;
    const listId = answer === 'tag_and_list' && Number.isInteger(req.body?.listId) && req.body.listId > 0 ? req.body.listId : null;
    if (answer === 'tag_and_list' && !listId) return err(res, 400, 'VALIDATION_ERROR', 'The list was not made. Try again.');
    const state = answer === 'not_now' ? 'not_now' : answer === 'empty' ? 'declined' : 'done';
    const row = await Choice.answerFollowup(pool, { tenantId, siteId, state, answer, tag, listId, by: who(req) });
    res.json({ data: { state: row?.followup_state || state, signupTag: row?.signup_tag || null, signupListId: row?.signup_list_id || null } });
  } catch (e) {
    console.error('[addWebsite] followup answer', e);
    err(res, 500, 'INTERNAL_ERROR', 'That was not saved just now. Try again in a minute.');
  }
});

export default router;

/**
 * coreTenants.js — platform-DB (iadm_platform) core.tenants lookup-or-mint.
 *
 * WHY THIS EXISTS
 * --------------------------------------------------------------------------
 * The ARION self-serve Stripe webhook used to mint a brand new
 * `crypto.randomUUID()` for the buyer and INSERT it into `arion.tenant` +
 * `arion.site` only — never touching `core.tenants` in the platform DB.
 *
 * When the same buyer later signed into the Portal, `oliver-api`'s
 * `/signup/complete` would call `core.sp_create_tenant` which mints a
 * DIFFERENT tenant_id and writes it to `core.tenants`. The Portal/middleware
 * resolves `req.tenant.tenantId` from `core.tenants` (see
 * `arion-api/middleware/tenantResolution.js`). The dashboard then queries
 * `arion.site WHERE tenant_id = @core.tenants.tenant_id` and gets 0 rows.
 * The buyer sees "no site connected" while the orphaned `arion.site` row
 * sits unreachable. Diagnosed in a multi-agent workflow 2026-06-20.
 *
 * THE FIX (this module)
 * --------------------------------------------------------------------------
 * Before stamping anything into arion.*, the webhook calls
 * `resolveTenantForBuyer({email, name})` which:
 *   1. Looks up an existing core.tenants row by buyer email — via direct
 *      `primary_contact_email` match OR via `core.users.email → core.tenant_users`
 *      join (mirrors `routes/admin/onboardExisting.js` which is the working
 *      founder-side analog of the same lookup).
 *   2. If a row exists, returns THAT tenant_id (binds arion.* to the
 *      canonical core.tenants record — fixes the orphan immediately).
 *   3. If no row exists, mints a fresh GUID AND inserts a minimal
 *      `core.tenants` row with that same GUID so any future call to
 *      `core.sp_create_tenant` / `oliver-api /signup/complete` etc. that
 *      tries to create a duplicate is a no-op (or, more importantly,
 *      `sp_create_tenant` is never called for this buyer — they use the
 *      ARION-specific signup path through `arion.signup_session`).
 *
 * Schema note: `core.tenants` lives in `iadm_platform`, NOT `iadm_services`
 * where the rest of `arion.*` lives. We use `getPlatformPool()` for it.
 * The required NOT NULL columns are `name` (varchar 100) and `slug`
 * (NVARCHAR 63 UNIQUE — added by platform-api migration 010). Slug
 * generation matches the helper in `routes/admin/onboardExisting.js`.
 */

import sql from 'mssql';
import crypto from 'node:crypto';
import { getPlatformPool } from '../db/platformPool.js';
import { repairDerivedSlug } from './reservedSlugs.js';
import { resolveHouseAgencyForSignup, selfServeKindFor } from './houseAgency.js';
import { clearAgencyCache } from './agency.js';
import { stampSignupBrand } from './brand.js';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Seam for test/core-tenants-buyer-match.test.mjs. */
export const buyerTenantDeps = { getPlatformPool };

/**
 * Find an existing core.tenants row for this buyer, or create one.
 *
 * @param {object} opts
 * @param {string} opts.email - buyer email (required)
 * @param {string} [opts.name] - business name candidate (falls back to email)
 * @param {string} [opts.tier] - subscription tier slug (default 'starter')
 * @param {string} [opts.product] - signup_product (default 'arion')
 * @param {string} [opts.billingCycle] - 'monthly' | 'annual' (default 'monthly')
 * @param {string} [opts.stripeCustomerId]
 * @param {string} [opts.stripeSubscriptionId]
 *
 * @returns {Promise<{tenantId:string, source:'existing'|'created'}>}
 */
export async function resolveTenantForBuyer({
  email,
  name,
  tier = 'starter',
  product = 'arion',
  billingCycle = 'monthly',
  stripeCustomerId = null,
  stripeSubscriptionId = null,
  tenantId: buyerTenantId = null,
  signupBrand = 'ia',
} = {}) {
  if (!email) throw new Error('resolveTenantForBuyer: email is required');
  const safeEmail = String(email).trim().toLowerCase();
  const safeName = String(name || '').trim() || safeEmail;

  const platformPool = await buyerTenantDeps.getPlatformPool();

  // 0) The checkout names the buyer's business (code sweep 1210 S3): a
  //    checkout made by a signed-in person carries metadata.tenant_id, set by
  //    our own server when the session was created. That business wins over
  //    any email guess. (oliver's guest /signup/checkout-cart sends none, so
  //    today every ARION signup takes the email path below.)
  if (buyerTenantId && GUID_RE.test(String(buyerTenantId))) {
    const named = await platformPool.request()
      .input('tid', sql.UniqueIdentifier, String(buyerTenantId))
      .query(`SELECT TOP 1 tenant_id FROM core.tenants WHERE tenant_id = @tid`);
    if (named.recordset.length > 0) {
      return { tenantId: named.recordset[0].tenant_id, source: 'existing' };
    }
  }

  // 1) Look for an existing tenant via either path:
  //    (a) core.tenants.primary_contact_email direct match, OR
  //    (b) core.users.email → core.tenant_users → core.tenants join
  //   (mirrors onboardExisting.js domain-or-user lookup; we use email
  //    instead of domain because at Stripe-webhook time the buyer hasn't
  //    confirmed a domain yet)
  //
  //    Code sweep 1210 S3: this used to take the OLDEST matching business
  //    (TOP 1 ... ORDER BY created_at), so a person in two businesses who
  //    bought for the newer one got the website on the older one. Now it
  //    never guesses: exactly one match is used; two or more matches make a
  //    new business for this purchase (logged), never someone's existing one.
  //    Only active memberships count.
  const hit = await platformPool.request()
    .input('email', sql.NVarChar(640), safeEmail)
    .query(`
      SELECT DISTINCT TOP 2 t.tenant_id
      FROM core.tenants t
      LEFT JOIN core.users u ON LOWER(u.email) = @email
      LEFT JOIN core.tenant_users tu ON tu.user_id = u.user_id AND tu.tenant_id = t.tenant_id
        AND (tu.status IS NULL OR tu.status = 'active')
      WHERE LOWER(t.primary_contact_email) = @email
         OR tu.tenant_id IS NOT NULL
    `);

  if (hit.recordset.length === 1) {
    return { tenantId: hit.recordset[0].tenant_id, source: 'existing' };
  }
  if (hit.recordset.length > 1) {
    console.warn('[coreTenants] buyer email matches more than one business and the checkout names none; making a new business for this purchase instead of guessing');
  }

  // 2) No existing row — mint a GUID AND seed a minimal core.tenants row
  //    using that same GUID. This is the "structural orphan fix": from the
  //    moment arion.tenant/arion.site are written, the canonical
  //    core.tenants row that any future sign-in (and the
  //    tenantResolution middleware in particular) will use already points
  //    to the same tenant_id.
  const tenantId = crypto.randomUUID();
  const slug = await generateUniqueSlug(platformPool, safeName);

  // 2026-11-10 (RB2) — a public ARION buyer did not come through an agency,
  // so the HOUSE AGENCY (setting HOUSE_AGENCY_TENANT_ID, default
  // Intelligent Analytics) serves them: tenant_kind='agency_client'
  // + provider_tenant_id, the pair oliver-api POST /admin/onboard-client
  // stamps and oliver-api /signup/complete now stamps too. Setting off,
  // malformed or not an agency row → 'direct' + NULL (the old default),
  // never a failed sign-up. lib/houseAgency.js.
  const houseAgencyId = await resolveHouseAgencyForSignup(platformPool);
  const selfServeKind = selfServeKindFor(houseAgencyId);

  await platformPool.request()
    .input('tid', sql.UniqueIdentifier, tenantId)
    .input('name', sql.NVarChar(100), safeName.slice(0, 100))
    .input('fullName', sql.NVarChar(200), safeName.slice(0, 200))
    .input('slug', sql.NVarChar(63), slug)
    .input('status', sql.NVarChar(20), 'pending_onboarding')
    .input('tier', sql.NVarChar(20), String(tier).slice(0, 20))
    .input('email', sql.NVarChar(640), safeEmail)
    .input('product', sql.NVarChar(20), String(product).slice(0, 20))
    .input('billing', sql.NVarChar(20), String(billingCycle).slice(0, 20))
    .input('cust', sql.NVarChar(100), stripeCustomerId || null)
    .input('sub', sql.NVarChar(100), stripeSubscriptionId || null)
    .input('kind', sql.NVarChar(24), selfServeKind.tenantKind)
    .input('provider', sql.UniqueIdentifier, selfServeKind.providerTenantId)
    .query(`
      INSERT INTO core.tenants
        (tenant_id, name, full_name, slug, status, subscription_tier,
         primary_contact_email, signup_product, billing_cycle,
         saas_stripe_customer_id, saas_stripe_subscription_id,
         tenant_kind, provider_tenant_id)
      VALUES
        (@tid, @name, @fullName, @slug, @status, @tier,
         @email, @product, @billing, @cust, @sub,
         @kind, @provider)
    `);
  // Same invariant as the onboard-client claim: drop the 5-minute resolver
  // cache once this tenant has a parent.
  if (houseAgencyId) clearAgencyCache();
  // Brand by host, part 2: the brand of the Portal address the checkout came
  // from (oliver-api metadata signup_brand). 'ia' writes nothing; never throws.
  await stampSignupBrand(platformPool, tenantId, signupBrand);

  return { tenantId, source: 'created' };
}

// ─────────────────────────────────────────────────────────────────────────
// Enable a product service for a tenant in core.tenant_services (platform DB).
//
// Path A self-serve was missing this: the founder path (admin/onboardExisting.js
// step 4) inserts the core.tenant_services (arion, is_enabled=1) row, but the
// Stripe webhook + submit.js did not — so requireArionAccess hard-403'd every
// arion-api call and the buyer signed in but couldn't load site/SEO/analytics.
//
// Looks up service_id by service_key from core.services (never hardcode —
// convention_never_hardcode_service_ids), with the same historical UUID
// fallback onboardExisting.js uses so a missing core.services row still works.
// Idempotent (IF NOT EXISTS). Returns { enabled, reason }.
// ─────────────────────────────────────────────────────────────────────────
const HARDCODED_FALLBACK_SERVICE_IDS = Object.freeze({
  arion: '44444444-4444-4444-4444-444444444444',
});

// 2026-10-07 (migration 041): a paid self-serve grant is billing_source
// 'stripe' — access then follows the subscription (oliver-api
// lib/entitlementSync.js switches it on and off). Both callers (the Stripe
// webhook and onboarding/submit.js) run after payment.
//
// 8 Dec 2026 (ARION Free gating, production walk of an ARION Free business): an ARION Free
// sign-up (lib/freeSites/signup.js, metadata free_site '1') has no subscription, so nothing
// ever stamped core.tenant_services.tier: the row read as "tier not known", platform-api
// answered every plan-gated page as undecided (which opens), and a Free business saw
// Business Profile, Website Analytics and Media Studio with Connect Google buttons and raw
// errors. `tier` stamps the purchased base tier while the column is NULL (never lowers or
// overwrites one Stripe or a founder set), and `free` writes the row 'manual' (set by us,
// no subscription behind it), so oliver-api's entitlement sync never switches a $0 plan off
// for "no live subscription covers it".
export async function enableServiceForTenant(tenantId, serviceKey = 'arion', { platformPool: poolArg = null, tier = null, free = false } = {}) {
  if (!tenantId) return { enabled: false, reason: 'no_tenant_id' };
  const key = String(serviceKey).trim().toLowerCase();
  const platformPool = poolArg || await getPlatformPool();

  let serviceId = null;
  try {
    const r = await platformPool.request()
      .input('key', sql.NVarChar(50), key)
      .query('SELECT TOP 1 service_id FROM core.services WHERE LOWER(service_key) = @key');
    serviceId = r.recordset[0]?.service_id || null;
  } catch (err) {
    console.warn(`[coreTenants] core.services lookup failed for '${key}':`, err.message);
  }
  if (!serviceId) {
    serviceId = HARDCODED_FALLBACK_SERVICE_IDS[key] || null;
    if (serviceId) {
      console.warn(`[coreTenants] core.services has no row for service_key='${key}' — falling back to hardcoded ${serviceId}`);
    } else {
      console.warn(`[coreTenants] no service_id for '${key}' and no fallback — cannot enable service for tenant ${tenantId}`);
      return { enabled: false, reason: 'no_service_id' };
    }
  }

  await insertPaidServiceRow(platformPool, tenantId, serviceId, { free });
  const stamped = await stampServiceTierIfNull(platformPool, tenantId, serviceId, tier);
  return { enabled: true, reason: 'ok', serviceId, tierStamped: stamped };
}

/** The base tiers a core.tenant_services row may carry (oliver-api lib/productTier.js TIER_BY_PRODUCT.arion). */
export const SERVICE_TIERS = Object.freeze(['lite', 'standard', 'pro', 'business']);

/** An ARION Free grant: on, 'manual' (no subscription behind it) and on the Free plan from the start. */
export const FREE_SERVICE_INSERT_SQL = `
      IF NOT EXISTS (SELECT 1 FROM core.tenant_services WHERE tenant_id = @tid AND service_id = @sid)
      INSERT INTO core.tenant_services (tenant_id, service_id, is_enabled, billing_source, tier) VALUES (@tid, @sid, 1, 'manual', 'lite')
    `;

/** The purchased tier, only while the row has none (never lowers or overwrites a tier). */
export const SERVICE_TIER_STAMP_SQL = `
      UPDATE core.tenant_services SET tier = @tier
       WHERE tenant_id = @tid AND service_id = @sid AND tier IS NULL
    `;

/**
 * Stamp the row's tier while it is NULL. Never throws: a sign-up must not fail
 * over it (the business then reads as "tier not known", as before). Returns
 * true when a row was stamped.
 */
export async function stampServiceTierIfNull(platformPool, tenantId, serviceId, tier) {
  const t = String(tier || '').trim().toLowerCase();
  if (!SERVICE_TIERS.includes(t)) return false;
  try {
    const r = await platformPool.request()
      .input('tid', sql.UniqueIdentifier, tenantId)
      .input('sid', sql.UniqueIdentifier, serviceId)
      .input('tier', sql.NVarChar(20), t)
      .query(SERVICE_TIER_STAMP_SQL);
    return (r?.rowsAffected?.[0] || 0) > 0;
  } catch (err) {
    console.warn(`[coreTenants] core.tenant_services.tier not stamped for ${tenantId} (${t}): ${err?.message || err}`);
    return false;
  }
}

export const PAID_SERVICE_INSERT_SQL = `
      IF NOT EXISTS (SELECT 1 FROM core.tenant_services WHERE tenant_id = @tid AND service_id = @sid)
      INSERT INTO core.tenant_services (tenant_id, service_id, is_enabled, billing_source) VALUES (@tid, @sid, 1, 'stripe')
    `;
export const PAID_SERVICE_INSERT_LEGACY_SQL = `
      IF NOT EXISTS (SELECT 1 FROM core.tenant_services WHERE tenant_id = @tid AND service_id = @sid)
      INSERT INTO core.tenant_services (tenant_id, service_id, is_enabled) VALUES (@tid, @sid, 1)
    `;

/**
 * The grant row. A database that does not have migration 041 yet has no
 * billing_source column: then the row goes in without it (the column default
 * once 041 lands is 'manual'), so a paying buyer is never left without
 * access because the code reached a database before its migration did.
 */
export async function insertPaidServiceRow(platformPool, tenantId, serviceId, { free = false } = {}) {
  const run = (text) => platformPool.request()
    .input('tid', sql.UniqueIdentifier, tenantId)
    .input('sid', sql.UniqueIdentifier, serviceId)
    .query(text);
  try {
    return await run(free ? FREE_SERVICE_INSERT_SQL : PAID_SERVICE_INSERT_SQL);
  } catch (err) {
    if (!/invalid column name 'billing_source'/i.test(String(err?.message || ''))) throw err;
    console.error(`[coreTenants] core.tenant_services.billing_source missing (migration 041 not applied) — granted ${tenantId} without it`);
    return run(PAID_SERVICE_INSERT_LEGACY_SQL);
  }
}

/**
 * Does this tenant own a product? Same question requireArionAccess asks for
 * ARION (core.tenant_services x core.services, enabled + active, by
 * service_key), lifted out so any caller can ask it about any product without
 * hardcoding a service_id (convention_never_hardcode_service_ids).
 *
 * FAILS CLOSED. Every caller today uses this to decide whether to ADD
 * something (UTM tagging on a GBP website link); "we could not tell" must
 * mean "do not", never "do it anyway".
 *
 * @param {string} tenantId
 * @param {string} serviceKey  'spark' | 'oliver' | 'arion' | 'stella'
 * @returns {Promise<boolean>}
 */
export async function tenantOwnsService(tenantId, serviceKey) {
  if (!tenantId || !serviceKey) return false;
  const key = String(serviceKey).trim().toLowerCase();
  const answer = await tenantServiceOwnership(tenantId, [key]);
  return answer.known && answer.owned.includes(key);
}

/**
 * THE SAME QUESTION, ASKED ABOUT SEVERAL PRODUCTS, WITH "WE COULD NOT ASK"
 * AS ITS OWN ANSWER.
 *
 * One query, one implementation — `tenantOwnsService` is a wrapper over this,
 * so there is no second copy of the join (D-156 conformance: the widget pane
 * needs ownership for `ia:<product>` widgets, and a second query would be a
 * second answer waiting to disagree).
 *
 * `known` matters as much as `owned`, exactly as it does in
 * `websiteBuilder/siteCapability.js`. A caller that ADDS something reads
 * `known && owned` and so fails closed; a caller that would LOCK a client out
 * of a widget reads `known` first and offers the widget when the answer is
 * unknown, because taking a paid feature away over a failed query is worse
 * than showing one that the publish will refuse with a reason.
 *
 * @param {string} tenantId
 * @param {string[]} serviceKeys  e.g. ['oliver', 'spark']
 * @returns {Promise<{ known: boolean, owned: string[], reason: string|null }>}
 */
export async function tenantServiceOwnership(tenantId, serviceKeys) {
  const keys = [...new Set((Array.isArray(serviceKeys) ? serviceKeys : [serviceKeys])
    .filter(Boolean).map((k) => String(k).trim().toLowerCase()))];
  if (!tenantId || !keys.length) return { known: false, owned: [], reason: 'no_question' };
  try {
    const platformPool = await getPlatformPool();
    const request = platformPool.request().input('tid', sql.UniqueIdentifier, tenantId);
    const names = keys.map((k, i) => {
      request.input(`k${i}`, sql.NVarChar(100), k);
      return `@k${i}`;
    });
    const r = await request.query(`
      SELECT LOWER(s.service_key) AS service_key
        FROM core.tenant_services ts
        JOIN core.services s ON s.service_id = ts.service_id
       WHERE ts.tenant_id = @tid
         AND ts.is_enabled = 1
         AND s.is_active   = 1
         AND LOWER(s.service_key) IN (${names.join(', ')})
    `);
    return {
      known: true,
      owned: r.recordset.map((row) => String(row.service_key)),
      reason: null,
    };
  } catch (err) {
    console.warn(`[coreTenants] tenantServiceOwnership(${keys.join(',')}) failed for ${tenantId}:`, err.message);
    return { known: false, owned: [], reason: `query_failed:${err?.message || 'unknown'}` };
  }
}

/**
 * Lowercase, hyphenated, 3-63 char slug for core.tenants.slug
 * (NOT NULL UNIQUE since platform-api migration 010). Loop on collision.
 * Mirrors `generateUniqueSlug` in routes/admin/onboardExisting.js so the
 * shape of slugs minted from either path is identical.
 */
async function generateUniqueSlug(pool, name) {
  // D-38 — the first path segment on customer.ia-dm.com / crew.ia-dm.com /
  // book.ia-dm.com names the BUSINESS, and some segments are not businesses
  // (`p`, `unsubscribe`, `present`, `confirm`, `cancel`, the static asset
  // directories). A business minted with one of those as its slug is
  // unreachable: its customers land on a public token route instead. Nothing
  // checked that here, and arion mints tenants from two paths.
  //
  // This slug is DERIVED from a business name, never typed by a caller, so it
  // is REPAIRED rather than refused — failing an onboarding over a word the
  // client has never heard of is the worse outcome, and the suffix is the same
  // shape the collision loop below already produces. The list is shared,
  // byte-for-byte, with oliver-api and the three apps.
  let base = repairDerivedSlug(
    String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 56),
    crypto.randomUUID().slice(0, 6),
  );
  if (base.length < 3) base = 'tenant-' + crypto.randomUUID().slice(0, 6);
  let candidate = base;
  let n = 2;
  while (true) {
    const hit = await pool.request()
      .input('slug', sql.NVarChar(63), candidate)
      .query('SELECT 1 AS h FROM core.tenants WHERE slug = @slug');
    if (hit.recordset.length === 0) return candidate;
    candidate = `${base}-${n}`.slice(0, 63);
    n++;
    if (n > 100) return `${base}-${crypto.randomUUID().slice(0, 6)}`.slice(0, 63);
  }
}

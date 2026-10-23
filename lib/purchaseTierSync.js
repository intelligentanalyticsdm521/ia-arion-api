// lib/purchaseTierSync.js
//
// Writes the tier columns on arion.site from what the customer actually
// bought in Stripe:
//
//   arion.site.arion_tier      — BASE plan  (lite | standard | pro | business | enterprise)
//   arion.site.seo_addon_tier  — SEO add-on (starter | essentials | growth | authority)
//   arion.site.tier            — legacy SEO-ladder mirror still read by
//                                lib/integrationKickoff.js + lib/manifestBuilder.js
//
// Until 2026-08-21 NOTHING in the purchase path wrote seo_addon_tier (only
// ad-hoc provisioning scripts did) and routes/onboarding/webhook.js wrote the
// BASE plan key into the SEO-ladder `tier` column while arion_tier kept its
// 'lite' column default. With middleware/requireSeoAddon.js live that meant a
// self-serve buyer of Starter/Essentials/Growth/Authority was 403'd on every
// SEO page after paying, and middleware/requireArionTier.js resolved every
// self-serve tenant as Lite.
//
// Sources, per column, in order:
//   (a) Checkout-session / subscription metadata — `plan` for the base tier;
//       `seo` / `seo_addon` / `seo_addon_tier` for the add-on (oliver-api
//       routes/billing.js carries the SEO selection as `seo`).
//   (b) The subscription's line items — product names 'ARION - <Tier>'
//       (base) and 'ARION SEO - <Tier>' (add-on). This is the ONLY source
//       for carts built by oliver-api /signup/checkout-cart, whose metadata
//       has no per-product keys.
//
// Write rule (this pass): RAISE ONLY. NULL or a lower rung is overwritten; a
// higher rung is never downgraded — cancellations/downgrades are Phase B.
// Every entry point is best-effort and never throws into a Stripe webhook.
//
// OUR OWN SEO CHECKS COME ON WITH THE PLAN (Brandon, 23 Oct 2026; rules in
// lib/seoFeedAuto.js). The same write that raises seo_addon_tier sets
// seo_feed_on = 1, unless the agency paused the site's checks by hand
// (seo_feed_on 0 with seo_feed_switched_at set); a hand-made pause is never
// overridden here. Losing the SEO tier turns the checks off: dropSiteSeoTier.

import sql from 'mssql';
import { getStripeClient } from './stripe.js';
import { notHandMadeOffSql } from './seoFeedAuto.js';

export const SEO_ADDON_LADDER = ['starter', 'essentials', 'growth', 'authority'];
export const BASE_TIER_LADDER = ['lite', 'standard', 'pro', 'business', 'enterprise'];

const norm = (v) => String(v ?? '').trim().toLowerCase();
const ladderWord = (text, ladder) => ladder.find((w) => new RegExp(`\\b${w}\\b`).test(text)) || null;
const rank = (value, ladder) => { const i = ladder.indexOf(norm(value)); return i < 0 ? 0 : i + 1; };
const higher = (a, b, ladder) => (rank(b, ladder) > rank(a, ladder) ? norm(b) : a);

// ── Product-name classification ─────────────────────────────────────────────

/** 'ARION SEO - Growth' | 'Arion SEO Starter' → 'growth' | 'starter'; anything else → null. */
export function seoAddonTierFromProductName(name) {
  const n = norm(name);
  if (!/^arion\s*seo\b/.test(n)) return null;
  return ladderWord(n, SEO_ADDON_LADDER);
}

/** 'ARION - Pro' | 'ARION Business' → 'pro' | 'business'; SEO add-ons and other products → null. */
export function baseTierFromProductName(name) {
  const n = norm(name);
  if (!/^arion\b/.test(n) || /\bseo\b/.test(n)) return null;
  return ladderWord(n, BASE_TIER_LADDER);
}

/** Highest base + SEO tier named by a list of Stripe product names. */
export function tiersFromProductNames(names) {
  let seoAddonTier = null;
  let arionTier = null;
  for (const name of names || []) {
    seoAddonTier = higher(seoAddonTier, seoAddonTierFromProductName(name), SEO_ADDON_LADDER);
    arionTier = higher(arionTier, baseTierFromProductName(name), BASE_TIER_LADDER);
  }
  return { seoAddonTier, arionTier };
}

/** Product names on a subscription retrieved with expand: ['items.data.price.product']. */
export function productNamesFromSubscription(subscription) {
  const items = subscription?.items?.data || (Array.isArray(subscription?.items) ? subscription.items : []);
  return items
    .map((it) => it?.price?.product ?? it?.plan?.product)
    .map((p) => (p && typeof p === 'object' ? p.name : null))
    .filter(Boolean);
}

// ── Metadata classification ─────────────────────────────────────────────────

// Metadata written for another product's checkout (oliver-api single-product
// sessions carry signup_product + plan) must not be read as ARION tiers.
function metadataIsForAnotherProduct(meta) {
  const product = norm(meta?.product || meta?.signup_product);
  return !!product && product !== 'arion';
}

export function seoAddonTierFromMetadata(meta) {
  if (!meta || metadataIsForAnotherProduct(meta)) return null;
  for (const key of ['seo_addon_tier', 'seo_addon', 'seo', 'arion_seo']) {
    const v = norm(meta[key]);
    if (SEO_ADDON_LADDER.includes(v)) return v;
  }
  return null;
}

export function baseTierFromMetadata(meta) {
  if (!meta || metadataIsForAnotherProduct(meta)) return null;
  for (const key of ['arion_plan', 'plan']) {
    const v = norm(meta[key]);
    if (BASE_TIER_LADDER.includes(v)) return v;
  }
  return null;
}

/**
 * Metadata first (session, then subscription), line items as the fallback —
 * per column, so a session that names only the plan still gets its SEO tier
 * from the 'ARION SEO - …' line item.
 */
export function derivePurchaseTiers({ metadata = null, subscription = null } = {}) {
  const fromItems = tiersFromProductNames(productNamesFromSubscription(subscription));
  const seoAddonTier = seoAddonTierFromMetadata(metadata) || seoAddonTierFromMetadata(subscription?.metadata) || fromItems.seoAddonTier;
  const arionTier = baseTierFromMetadata(metadata) || baseTierFromMetadata(subscription?.metadata) || fromItems.arionTier;
  return { seoAddonTier, arionTier };
}

// ── SQL ─────────────────────────────────────────────────────────────────────

// Rank of a ladder word stored in a column (unknown / NULL / a word from the
// other ladder → 0, so it is always overwritten by a known rung).
const rankCase = (col, ladder) =>
  `CASE LOWER(ISNULL(${col}, '')) ${ladder.map((w, i) => `WHEN '${w}' THEN ${i + 1}`).join(' ')} ELSE 0 END`;

// @seoRank / @baseRank are 0 when that tier is unknown, so `0 > rank` is
// never true and the column is left alone. `tier` follows seo_addon_tier
// (same ladder) so the legacy readers see the SEO rung, never a base word.
// seo_feed_on: a new SEO purchase or an SEO upgrade turns the checks on in
// this same write, never over a hand-made pause (notHandMadeOffSql).
export const SITE_TIER_SYNC_SQL = `
UPDATE s SET
  seo_addon_tier = CASE WHEN @seoRank  > r.seo_rank  THEN @seoTier  ELSE s.seo_addon_tier END,
  seo_feed_on    = CASE WHEN @seoRank  > r.seo_rank AND ${notHandMadeOffSql('s')} THEN 1 ELSE s.seo_feed_on END,
  tier           = CASE WHEN @seoRank  > r.tier_rank THEN @seoTier  ELSE s.tier           END,
  arion_tier     = CASE WHEN @baseRank > r.base_rank THEN @baseTier ELSE s.arion_tier     END,
  updated_at     = SYSDATETIMEOFFSET()
FROM arion.site s
CROSS APPLY (SELECT
  seo_rank  = ${rankCase('s.seo_addon_tier', SEO_ADDON_LADDER)},
  tier_rank = ${rankCase('s.tier', SEO_ADDON_LADDER)},
  base_rank = ${rankCase('s.arion_tier', BASE_TIER_LADDER)}) r
WHERE s.tenant_id = @tenantId
  AND (@siteId IS NULL OR s.site_id = @siteId)
  AND (@seoRank > r.seo_rank OR @seoRank > r.tier_rank OR @baseRank > r.base_rank)`;

/**
 * Statement + parameters for one sync. Pure — tests pin the shape here.
 * `noop` is true when neither tier resolved (nothing would be written).
 */
export function buildSiteTierSync({ tenantId, siteId = null, seoAddonTier = null, arionTier = null }) {
  const seoTier = SEO_ADDON_LADDER.includes(norm(seoAddonTier)) ? norm(seoAddonTier) : null;
  const baseTier = BASE_TIER_LADDER.includes(norm(arionTier)) ? norm(arionTier) : null;
  return {
    sql: SITE_TIER_SYNC_SQL,
    params: {
      tenantId,
      siteId: siteId || null,
      seoTier,
      seoRank: seoTier ? rank(seoTier, SEO_ADDON_LADDER) : 0,
      baseTier,
      baseRank: baseTier ? rank(baseTier, BASE_TIER_LADDER) : 0,
    },
    noop: !seoTier && !baseTier,
  };
}

export async function applySiteTierSync(pool, args) {
  const b = buildSiteTierSync(args);
  if (b.noop) return { updated: 0, seoAddonTier: null, arionTier: null };
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, b.params.tenantId)
    .input('siteId', sql.UniqueIdentifier, b.params.siteId)
    .input('seoTier', sql.NVarChar(20), b.params.seoTier)
    .input('seoRank', sql.Int, b.params.seoRank)
    .input('baseTier', sql.NVarChar(20), b.params.baseTier)
    .input('baseRank', sql.Int, b.params.baseRank)
    .query(b.sql);
  return { updated: r?.rowsAffected?.[0] ?? 0, seoAddonTier: b.params.seoTier, arionTier: b.params.baseTier };
}

// ── Losing the SEO tier: the checks go off ──────────────────────────────────

// Clears seo_addon_tier and turns seo_feed_on off in one write. When the site
// was ON, seo_feed_switched_* are cleared too, so this system-made off is never
// read as a hand-made pause (a later purchase then turns the checks back on).
// A site the agency had already paused by hand keeps its pause. (Right-hand
// sides read the row as it was before the UPDATE.)
export const SITE_SEO_TIER_LOSS_SQL = `
UPDATE s SET
  seo_addon_tier               = NULL,
  seo_feed_on                  = 0,
  seo_feed_switched_at         = CASE WHEN s.seo_feed_on = 1 THEN NULL ELSE s.seo_feed_switched_at END,
  seo_feed_switched_by         = CASE WHEN s.seo_feed_on = 1 THEN NULL ELSE s.seo_feed_switched_by END,
  seo_feed_switched_by_user_id = CASE WHEN s.seo_feed_on = 1 THEN NULL ELSE s.seo_feed_switched_by_user_id END,
  updated_at                   = SYSDATETIMEOFFSET()
FROM arion.site s
WHERE s.tenant_id = @tenantId
  AND (@siteId IS NULL OR s.site_id = @siteId)
  AND (s.seo_addon_tier IS NOT NULL OR s.seo_feed_on = 1)`;

/**
 * The site (or every site of the business) lost its SEO add-on: clear the tier
 * and turn the checks off. NEVER throws: returns { ok:false, error }.
 * Nothing in the purchase path calls this yet (the tier sync is raise only;
 * cancellations and downgrades are Phase B); it is the one writer for when
 * the SEO tier goes.
 */
export async function dropSiteSeoTier(pool, { tenantId, siteId = null, source = 'seo_tier_lost' } = {}) {
  const tag = `[purchaseTierSync:${source}]`;
  if (!tenantId) return { ok: false, error: 'tenantId required', updated: 0 };
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId || null)
      .query(SITE_SEO_TIER_LOSS_SQL);
    const updated = r?.rowsAffected?.[0] ?? 0;
    console.log(`${tag} tenant=${tenantId} site=${siteId || '*'} SEO tier cleared, checks off rows=${updated}`);
    return { ok: true, updated };
  } catch (err) {
    console.error(`${tag} failed for tenant=${tenantId}:`, err?.message || err);
    return { ok: false, error: err?.message || String(err), updated: 0 };
  }
}

// ── The SEO tier follows the subscription (coordinator, 23 Oct 2026) ───────
//
// Up AND down: the SEO add-on's tier is whatever the subscription now says.
// The BASE plan is not touched here (it stays raise only, above).
//   - a higher tier: written, and the checks come on in the same write unless
//     the site is paused by hand (the same rule as SITE_TIER_SYNC_SQL);
//   - a lower tier: written; seo_feed_on is left exactly as it is, so checks
//     that are on stay on (at the lower tier's schedule and cap) and a hand
//     pause stays a pause. THE DOWNGRADE GUARD is "@seoRank > r.seo_rank" on
//     seo_feed_on: only a raise may turn checks on;
//   - the add-on cancelled or ended: dropSiteSeoTier.
// Re-run safe: a site already at the tier is not written.
// oliver-api lib/arionSeoTierFollow.js carries a byte-for-byte copy of this
// statement (the Stripe webhooks land in oliver-api); its test compares them.
export const SITE_SEO_TIER_SET_SQL = `
UPDATE s SET
  seo_addon_tier = @seoTier,
  tier           = @seoTier,
  seo_feed_on    = CASE WHEN @seoRank > r.seo_rank AND ${notHandMadeOffSql('s')} THEN 1 ELSE s.seo_feed_on END,
  updated_at     = SYSDATETIMEOFFSET()
FROM arion.site s
CROSS APPLY (SELECT seo_rank = ${rankCase('s.seo_addon_tier', SEO_ADDON_LADDER)}) r
WHERE s.tenant_id = @tenantId
  AND (@siteId IS NULL OR s.site_id = @siteId)
  AND r.seo_rank <> @seoRank`;

/**
 * Set the site's (or every site's of the business) SEO tier to exactly
 * `seoAddonTier`, up or down. NEVER throws: returns { ok:false, error }.
 */
export async function followSiteSeoTier(pool, { tenantId, siteId = null, seoAddonTier, source = 'seo_tier_follow' } = {}) {
  const tag = `[purchaseTierSync:${source}]`;
  const seoTier = SEO_ADDON_LADDER.includes(norm(seoAddonTier)) ? norm(seoAddonTier) : null;
  if (!tenantId) return { ok: false, error: 'tenantId required', updated: 0 };
  if (!seoTier) return { ok: false, error: `not an SEO tier: ${seoAddonTier ?? 'none'}`, updated: 0 };
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId || null)
      .input('seoTier', sql.NVarChar(20), seoTier)
      .input('seoRank', sql.Int, rank(seoTier, SEO_ADDON_LADDER))
      .query(SITE_SEO_TIER_SET_SQL);
    const updated = r?.rowsAffected?.[0] ?? 0;
    console.log(`${tag} tenant=${tenantId} site=${siteId || '*'} seo_addon_tier follows the subscription: ${seoTier} rows=${updated}`);
    return { ok: true, seoAddonTier: seoTier, updated };
  } catch (err) {
    console.error(`${tag} failed for tenant=${tenantId}:`, err?.message || err);
    return { ok: false, error: err?.message || String(err), updated: 0 };
  }
}

/** Stripe statuses after which a subscription no longer pays for anything (past_due is the retry window). */
export const ENDED_STATUSES = Object.freeze(['canceled', 'unpaid', 'incomplete_expired']);

/**
 * What THE ARION subscription now says about the SEO add-on, from its line
 * items only (metadata names what was bought at checkout, not what is on the
 * subscription now). PURE.
 * @returns {{ action: 'set', seoAddonTier } | { action: 'drop' } | { action: 'none', why }}
 */
export function seoFollowFromSubscription(subscription, { ended = false } = {}) {
  const items = subscription?.items?.data || (Array.isArray(subscription?.items) ? subscription.items : []);
  const names = productNamesFromSubscription(subscription);
  if (!items.length) return { action: 'none', why: 'no line items read' };
  if (names.length < items.length) return { action: 'none', why: 'line items without product names (Stripe not read)' };
  const seoNamed = names.filter((n) => /^arion\s*seo\b/.test(norm(n)));
  const tier = tiersFromProductNames(seoNamed).seoAddonTier;
  if (seoNamed.length && !tier) return { action: 'none', why: `an ARION SEO line with no tier word: ${seoNamed.join(', ')}` };
  const isEnded = ended || ENDED_STATUSES.includes(norm(subscription?.status));
  if (isEnded) return tier ? { action: 'drop' } : { action: 'none', why: 'the ended subscription carried no SEO add-on' };
  if (tier) return { action: 'set', seoAddonTier: tier };
  return { action: 'drop' }; // the ARION subscription is paid for and has no SEO line left
}

/**
 * customer.subscription.updated / .deleted on THE ARION subscription
 * (arion.tenant.stripe_subscription_id): the SEO tier follows it, up, down or
 * off. Subscriptions that own no arion.tenant return with no Stripe call; a
 * subscription Stripe cannot be read for leaves the tier as it is.
 * NEVER throws.
 */
export async function followSeoTierFromSubscription(pool, {
  subscriptionId, ended = false, source = 'subscription', fetchSubscription = fetchSubscriptionWithProducts,
} = {}) {
  const tag = `[purchaseTierSync:${source}]`;
  const subId = typeof subscriptionId === 'object' ? subscriptionId?.id : subscriptionId;
  if (!subId) return { ok: true, action: 'none', why: 'no subscription id' };
  try {
    const t = await pool.request()
      .input('subId', sql.NVarChar(200), String(subId))
      .query('SELECT TOP 1 tenant_id FROM arion.tenant WHERE stripe_subscription_id = @subId');
    const tenantId = t.recordset?.[0]?.tenant_id;
    if (!tenantId) return { ok: true, action: 'none', why: 'no arion.tenant on this subscription' };
    let sub = null;
    try { sub = await fetchSubscription(String(subId)); } catch (err) {
      console.error(`${tag} subscription ${subId} fetch failed; the SEO tier is left as it is:`, err?.message || err);
    }
    if (!sub) return { ok: true, action: 'none', why: 'the subscription could not be read from Stripe' };
    const f = seoFollowFromSubscription(sub, { ended });
    if (f.action === 'set') return { ...(await followSiteSeoTier(pool, { tenantId, seoAddonTier: f.seoAddonTier, source })), action: 'set' };
    if (f.action === 'drop') return { ...(await dropSiteSeoTier(pool, { tenantId, source })), action: 'drop' };
    console.log(`${tag} tenant=${tenantId} SEO tier left as it is: ${f.why}`);
    return { ok: true, action: 'none', why: f.why };
  } catch (err) {
    console.error(`${tag} failed for subscription=${subId}:`, err?.message || err);
    return { ok: false, error: err?.message || String(err) };
  }
}

// ── Stripe + entry points ───────────────────────────────────────────────────

/** Subscription with product objects expanded; null when Stripe is not configured. */
export async function fetchSubscriptionWithProducts(subscriptionId) {
  if (!subscriptionId) return null;
  const stripe = getStripeClient();
  if (!stripe) return null;
  return stripe.subscriptions.retrieve(String(subscriptionId), { expand: ['items.data.price.product'] });
}

/**
 * Derive the purchased tiers and raise them on the tenant's site(s) — one
 * site when `siteId` is given, every site of the tenant otherwise.
 * NEVER throws: returns { ok:false, error } so a webhook stays 200.
 *
 * @param {object} args
 * @param {string} args.tenantId
 * @param {string|null} [args.siteId]
 * @param {object|null} [args.metadata]        checkout-session metadata
 * @param {string|null} [args.subscriptionId]  fetched (expanded) when `subscription` is absent
 * @param {object|null} [args.subscription]    already-expanded subscription
 * @param {string} [args.source]               log label
 * @param {Function} [args.fetchSubscription]  injectable for tests
 */
export async function syncSiteTiersFromPurchase(pool, {
  tenantId, siteId = null, metadata = null, subscriptionId = null, subscription = null,
  source = 'purchase', fetchSubscription = fetchSubscriptionWithProducts,
} = {}) {
  const tag = `[purchaseTierSync:${source}]`;
  try {
    if (!tenantId) return { ok: false, error: 'tenantId required', updated: 0 };
    let sub = subscription;
    if (!sub && subscriptionId) {
      try {
        sub = await fetchSubscription(subscriptionId);
      } catch (err) {
        console.error(`${tag} subscription ${subscriptionId} fetch failed (metadata only):`, err?.message || err);
      }
    }
    const derived = derivePurchaseTiers({ metadata, subscription: sub });
    if (!derived.seoAddonTier && !derived.arionTier) {
      console.warn(`${tag} nothing to write for tenant=${tenantId} — no ARION tier in metadata or line items`);
      return { ok: true, updated: 0, ...derived };
    }
    const r = await applySiteTierSync(pool, { tenantId, siteId, ...derived });
    console.log(`${tag} tenant=${tenantId} site=${siteId || '*'} arion_tier=${derived.arionTier || '-'} seo_addon_tier=${derived.seoAddonTier || '-'} rows=${r.updated}`);
    return { ok: true, ...derived, updated: r.updated };
  } catch (err) {
    console.error(`${tag} failed for tenant=${tenantId}:`, err?.message || err);
    return { ok: false, error: err?.message || String(err), updated: 0 };
  }
}

/**
 * Site-provisioning hook (Phase B1, 2026-08-22): a site row was just created
 * for a tenant that may already hold a Stripe subscription — look the
 * subscription up on arion.tenant and raise the new site's tiers from its
 * line items. Tenants with no arion.tenant row or no subscription (founder
 * onboarding, migrated sites) return quickly with no Stripe call. NEVER
 * throws — provisioning must not fail because Stripe or the lookup did.
 */
export async function syncSiteTiersFromTenantSubscription(pool, { tenantId, siteId = null, source = 'provisioning', fetchSubscription } = {}) {
  if (!tenantId) return { ok: false, error: 'tenantId required', updated: 0 };
  let subscriptionId = null;
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .query('SELECT TOP 1 stripe_subscription_id FROM arion.tenant WHERE tenant_id = @tenantId');
    subscriptionId = r.recordset?.[0]?.stripe_subscription_id || null;
  } catch (err) {
    console.error(`[purchaseTierSync:${source}] tenant lookup failed for tenant ${tenantId}:`, err?.message || err);
    return { ok: false, error: err?.message || String(err), updated: 0 };
  }
  if (!subscriptionId) return { ok: true, updated: 0, skipped: 'no stripe subscription on arion.tenant' };
  return syncSiteTiersFromPurchase(pool, {
    tenantId, siteId, subscriptionId: String(subscriptionId), source,
    ...(fetchSubscription ? { fetchSubscription } : {}),
  });
}

/**
 * Subscription-level events (invoice.paid, customer.subscription.updated):
 * find the ARION tenant that owns the subscription, then sync its sites.
 * Subscriptions with no arion.tenant (OLIVER/SPARK/ARGUS renewals) return
 * quickly with no Stripe call. NEVER throws.
 */
export async function syncTenantBySubscription(pool, { subscriptionId, source = 'subscription', fetchSubscription } = {}) {
  const subId = typeof subscriptionId === 'object' ? subscriptionId?.id : subscriptionId;
  if (!subId) return { ok: true, updated: 0, skipped: 'no subscription id' };
  let tenantId;
  try {
    const r = await pool.request()
      .input('subId', sql.NVarChar(200), String(subId))
      .query('SELECT TOP 1 tenant_id FROM arion.tenant WHERE stripe_subscription_id = @subId');
    tenantId = r.recordset?.[0]?.tenant_id;
  } catch (err) {
    console.error(`[purchaseTierSync:${source}] tenant lookup failed for subscription ${subId}:`, err?.message || err);
    return { ok: false, error: err?.message || String(err), updated: 0 };
  }
  if (!tenantId) return { ok: true, updated: 0, skipped: 'no arion.tenant on this subscription' };
  return syncSiteTiersFromPurchase(pool, {
    tenantId, subscriptionId: String(subId), source,
    ...(fetchSubscription ? { fetchSubscription } : {}),
  });
}

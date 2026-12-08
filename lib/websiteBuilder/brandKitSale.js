/**
 * lib/websiteBuilder/brandKitSale.js — the Brand kit card on the website builder's Brand step (Brandon approved
 * MOCKUP_BRAND_STEP_2026-12-08 on 8 Dec 2026, decisions 4, 5 and 11; the price approved 8 Dec 2026).
 *
 * The Brand kit is a one-time purchase: 3 picture logos IDA draws in the business's colors and a one-page brand
 * guide. It is free with ARION Standard and up. It is never needed to finish sign-up (the free word logo is enough).
 *
 *   included     the website's ARION plan is Standard or above: nothing to buy
 *   for_sale     BRAND_KIT_PRICE_ID (the Stripe price IA made for it) is set on this server
 *   coming_soon  not set: the card says Coming soon, and the Portal records "Tell me when it is ready"
 *                (oliver-api POST /api/v1/waitlist, product my_brand)
 *
 * The purchase is a one-time OLIVER checkout in IA's Stripe, the same way a domain is paid for (domainBuy.js:
 * arion-api asks oliver-api's internal checkout; no other system talks to Stripe): POST
 * {OLIVER_API_BASE_URL}/internal/brand-kit-checkout { tenantId, siteId, priceId, returnUrl }. oliver-api answers
 * { data: { checkout_url, session_id } }. Until oliver-api has that route, BRAND_KIT_PRICE_ID stays unset.
 */

/** The plans that include the Brand kit (ARION Standard and up). */
export const INCLUDED_TIERS = Object.freeze(['standard', 'pro', 'business', 'enterprise']);
/** Brandon's price, 8 Dec 2026, in cents (BRAND_KIT_PRICE_CENTS overrides it; it only shows the price, Stripe charges). */
export const DEFAULT_PRICE_CENTS = 999;

const PRICE_ID = /^price_[A-Za-z0-9]{6,}$/;

/** The setting, or null when it is not a Stripe price id. Pure. */
export function priceIdFrom(env = process.env) {
  const v = String(env?.BRAND_KIT_PRICE_ID || '').trim();
  return PRICE_ID.test(v) ? v : null;
}

export function priceCentsFrom(env = process.env) {
  const n = Number(String(env?.BRAND_KIT_PRICE_CENTS || '').trim());
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_PRICE_CENTS;
}

/** What the card offers this website. Pure. */
export function offerFor({ tier, env = process.env } = {}) {
  const t = String(tier || 'lite').toLowerCase();
  if (INCLUDED_TIERS.includes(t)) return { state: 'included', priceCents: null };
  return { state: priceIdFrom(env) ? 'for_sale' : 'coming_soon', priceCents: priceCentsFrom(env) };
}

/** The one-time checkout through OLIVER (IA's Stripe). Never throws: { ok, checkoutUrl } or { ok: false, error }. */
export async function checkout({ tenantId, siteId, returnUrl }, env = process.env, fetchImpl = globalThis.fetch) {
  const priceId = priceIdFrom(env);
  if (!priceId) return { ok: false, error: 'The Brand kit is coming soon. Nothing was charged.' };
  const base = String(env.OLIVER_API_BASE_URL || '').replace(/\/+$/, '');
  const token = String(env.PLATFORM_INTERNAL_TOKEN || '').split(',')[0].trim();
  if (!base || !token) return { ok: false, error: 'Billing is not reachable just now. Nothing was charged.' };
  try {
    const res = await fetchImpl(`${base}/internal/brand-kit-checkout`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': token },
      body: JSON.stringify({ tenantId, siteId, priceId, returnUrl: returnUrl || null }), signal: AbortSignal.timeout(15000),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, error: j?.error?.message || 'The checkout did not open, so nothing was charged. Try again in a minute.' };
    const url = j?.data?.checkout_url || null;
    return url ? { ok: true, checkoutUrl: url } : { ok: false, error: 'The checkout did not open, so nothing was charged. Try again in a minute.' };
  } catch {
    return { ok: false, error: 'The checkout did not open, so nothing was charged. Try again in a minute.' };
  }
}

export default { offerFor, checkout, priceIdFrom, priceCentsFrom, INCLUDED_TIERS, DEFAULT_PRICE_CENTS };

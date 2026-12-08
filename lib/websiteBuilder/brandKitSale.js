/**
 * lib/websiteBuilder/brandKitSale.js — the Brand kit card on the website builder's Brand step (Brandon approved
 * MOCKUP_BRAND_STEP_2026-12-08 on 8 Dec 2026, decisions 4, 5 and 11; B1 "Free basics + $9.99 Brand kit").
 *
 * The Brand kit is a one-time purchase: 3 picture logos in the business's colors and a one-page brand guide. It is
 * free with ARION Standard and up. It is never needed to finish sign-up (the free word logo is enough).
 *
 *   included     the website's ARION plan is Standard or above: nothing to buy, the kit is theirs
 *   purchased    the website bought it (arion.site_brand_kit): its kit is making or ready
 *   for_sale     BRAND_KIT_SALE=on on this server: Add Brand kit opens the checkout
 *   coming_soon  the sale is off: the card says Coming soon, and the Portal records "Tell me when it is ready"
 *                (oliver-api POST /api/v1/waitlist, product my_brand)
 *
 * The purchase is a one-time OLIVER checkout in IA's Stripe, the same way a domain is paid for (domainBuy.js:
 * arion-api asks oliver-api's internal checkout; no other system talks to Stripe): POST
 * {OLIVER_API_BASE_URL}/internal/brand-kit-checkout { tenantId, siteId, priceCents, returnUrl }. oliver-api answers
 * { data: { checkout_url, session_id } } and, once Stripe says it is paid, POSTs /internal/website-build/brand-kit-paid
 * (lib/websiteBuilder/brandKitStore.js records it and makes the kit).
 */

/** The plans that include the Brand kit (ARION Standard and up). */
export const INCLUDED_TIERS = Object.freeze(['standard', 'pro', 'business', 'enterprise']);
/** Brandon's price, 8 Dec 2026, in cents (BRAND_KIT_PRICE_CENTS overrides it). OLIVER charges exactly this. */
export const DEFAULT_PRICE_CENTS = 999;

/**
 * What the kit holds (the mockup's sheet: "3 picture logos", "One-page brand guide"). The logos are drawn by our own
 * logo maker (Portal src/design/logoKit.ts buildTemplate: no AI call, no image uses) in the business's colors and
 * fonts: palette 0 = "Your brand", 1 = "Your brand, accent first"; font pair 0 = "Your brand fonts". The icon comes
 * from the business's trade.
 */
export const KIT_CONTENTS = Object.freeze({
  v: 1,
  logos: Object.freeze([
    Object.freeze({ id: 'badge', kind: 'Badge', palette: 0, fonts: 0 }),
    Object.freeze({ id: 'monogram', kind: 'Monogram', palette: 1, fonts: 0 }),
    Object.freeze({ id: 'emblem', kind: 'Emblem', palette: 0, fonts: 0 }),
  ]),
  guide: Object.freeze({ pages: 1, parts: Object.freeze(['logo', 'colors', 'fonts', 'voice']) }),
});
export const KIT_LOGO_IDS = Object.freeze(KIT_CONTENTS.logos.map((l) => l.id));

/** Is the sale on? A plain on/off setting (BRAND_KIT_SALE=on). Pure. */
export function saleOn(env = process.env) {
  return /^(on|1|true|yes)$/i.test(String(env?.BRAND_KIT_SALE || '').trim());
}

export function priceCentsFrom(env = process.env) {
  const n = Number(String(env?.BRAND_KIT_PRICE_CENTS || '').trim());
  return Number.isInteger(n) && n >= 100 && n <= 10000 ? n : DEFAULT_PRICE_CENTS;
}

/** A purchase row as the card shows it (never the session id). Pure. */
export function kitView(row) {
  if (!row) return null;
  let made = null;
  try { made = row.kit_json ? JSON.parse(row.kit_json) : null; } catch { made = null; }
  const status = ['making', 'ready', 'failed'].includes(row.status) ? row.status : 'making';
  return {
    status,
    logos: status === 'ready' ? (made?.logos || KIT_CONTENTS.logos) : [],
    pickedLogo: row.picked_logo || null,
    paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
    readyAt: row.ready_at ? new Date(row.ready_at).toISOString() : null,
  };
}

/** What the card offers this website. Pure. */
export function offerFor({ tier, purchase = null, env = process.env } = {}) {
  const t = String(tier || 'lite').toLowerCase();
  if (INCLUDED_TIERS.includes(t)) {
    const picked = purchase?.picked_logo || null;
    return { state: 'included', priceCents: null, kit: { status: 'ready', logos: KIT_CONTENTS.logos, pickedLogo: picked, paidAt: null, readyAt: null } };
  }
  if (purchase) return { state: 'purchased', priceCents: null, kit: kitView(purchase) };
  return { state: saleOn(env) ? 'for_sale' : 'coming_soon', priceCents: priceCentsFrom(env), kit: null };
}

/** May this website use a logo from the kit (Use this logo)? Pure. */
export function kitOpen(offer) {
  return !!offer && (offer.state === 'included' || (offer.state === 'purchased' && offer.kit?.status === 'ready'));
}

/** The one-time checkout through OLIVER (IA's Stripe). Never throws: { ok, checkoutUrl } or { ok: false, error }. */
export async function checkout({ tenantId, siteId, returnUrl }, env = process.env, fetchImpl = globalThis.fetch) {
  if (!saleOn(env)) return { ok: false, error: 'The Brand kit is coming soon. Nothing was charged.' };
  const base = String(env.OLIVER_API_BASE_URL || '').replace(/\/+$/, '');
  const token = String(env.PLATFORM_INTERNAL_TOKEN || '').split(',')[0].trim();
  if (!base || !token) return { ok: false, error: 'Billing is not reachable just now. Nothing was charged.' };
  try {
    const res = await fetchImpl(`${base}/internal/brand-kit-checkout`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': token },
      body: JSON.stringify({ tenantId, siteId, priceCents: priceCentsFrom(env), returnUrl: returnUrl || null }), signal: AbortSignal.timeout(15000),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, error: j?.error?.message || 'The checkout did not open, so nothing was charged. Try again in a minute.' };
    const url = j?.data?.checkout_url || null;
    return url ? { ok: true, checkoutUrl: url } : { ok: false, error: 'The checkout did not open, so nothing was charged. Try again in a minute.' };
  } catch {
    return { ok: false, error: 'The checkout did not open, so nothing was charged. Try again in a minute.' };
  }
}

export default { offerFor, kitView, kitOpen, checkout, saleOn, priceCentsFrom, INCLUDED_TIERS, DEFAULT_PRICE_CENTS, KIT_CONTENTS, KIT_LOGO_IDS };

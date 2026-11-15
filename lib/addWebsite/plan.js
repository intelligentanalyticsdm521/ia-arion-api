/**
 * lib/addWebsite/plan.js - may this business add another website, and what does it cost (Add a
 * website, MOCKUP_ADD_A_WEBSITE_2026-11-11, approved by Brandon 15 Nov 2026 "Approve as shown"). PURE.
 *
 * THE RULE, every number from the ONE catalog (platform-api db/seed/feature_catalog.json, exported
 * here as lib/arionCatalog.json; migration 177):
 *   Free (lite)   cannot add one: the card "Another website is on paid plans".
 *   Standard      1 website included; another is $29.99 a month (arion_extra_website price_cents).
 *   Pro           1 included; another is $24.99 (price_cents_pro).
 *   Business      3 included (arion_websites); past 3, $19.99 (price_cents_business).
 *   Enterprise    no cap (included).
 * A website the business already pays for and does not use (an extra website bought earlier, its
 * site since removed) is used before anything new is charged: included = the plan's websites + the
 * units it holds (the entitlement answer's addon_units.units.arion_extra_website).
 *
 * WHO IS NEVER CHARGED: Intelligent Analytics (the house agency) and IDA (the platform owner), the two
 * ids lib/agency.js keeps; routes/arion/addWebsite.js isExempt asks it. Theirs reads "Included".
 *
 * FAIL CLOSED ON MONEY (the brief, 15 Nov 2026): a plan that cannot be read, a price the catalog
 * does not have for the plan, or (past the included websites) units that cannot be read, refuses
 * with a plain sentence. Nothing is charged on a guess, and nothing is made.
 */
import { arionLimit, arionCapability } from '../arionCatalog.js';

export const TIER_NAMES = Object.freeze({ lite: 'Free', standard: 'Standard', pro: 'Pro', business: 'Business', enterprise: 'Enterprise' });

export const PLAN_WORDS = Object.freeze({
  planUnread: "We couldn't read your plan just now, so nothing was started. Try again in a minute.",
  priceUnread: "We couldn't read the price of another website just now, so nothing was started or charged. Try again in a minute.",
  unitsUnread: "We couldn't read what your plan already includes just now, so nothing was started or charged. Try again in a minute.",
  freeTitle: 'Another website is on paid plans',
  freeBody: 'IDA Free includes one website on a free IDA address. Standard and up can add more websites, each with its own domain.',
});

/** The extra website's terms from the catalog copy: { standard, pro, business } in cents (null = not priced). PURE. */
export function extraWebsitePrices(cap = arionCapability('arion_extra_website')) {
  const t = cap?.limit_by_tier || null;
  if (!t) return null;
  const whole = (v) => (Number.isInteger(v) && v > 0 ? v : null);
  const base = whole(t.price_cents);
  // A plan without its own key pays price_cents (platform-api lib/featureCatalogSeed.js ADDON_TERMS).
  const own = (k) => (Object.prototype.hasOwnProperty.call(t, k) ? whole(t[k]) : base);
  return { standard: base, pro: own('price_cents_pro'), business: own('price_cents_business') };
}

/** A tier's monthly price for another website in cents, or null. Enterprise reads Business. PURE. */
export function extraWebsiteCents(tier, prices = extraWebsitePrices()) {
  const t = String(tier || '').toLowerCase() === 'enterprise' ? 'business' : String(tier || '').toLowerCase();
  if (!prices || !['standard', 'pro', 'business'].includes(t)) return null;
  return prices[t] ?? null;
}

/** "$19.99". PURE. */
export function dollars(cents) {
  return `$${(Math.round(cents) / 100).toFixed(2)}`;
}

/**
 * The answer for one business. PURE.
 * @param {{ tier: string|null, siteCount: number, exempt?: boolean, heldUnits?: number|null,
 *           limitFor?: (tier) => number|null|undefined, prices?: object|null }} a
 *   heldUnits  extra websites the business already pays for; null = could not be read.
 * @returns {{ canAdd: boolean, code: string, words: string|null, tier: string|null, tierName: string|null,
 *             siteCount: number, limit: number|null, charge: boolean, monthlyCents: number,
 *             included: boolean, includedOf: { n: number, of: number }|null, line: string, exempt: boolean }}
 */
export function addWebsiteOffer({ tier, siteCount, exempt = false, heldUnits = 0, limitFor = (t) => arionLimit('arion_websites', t), prices = extraWebsitePrices() }) {
  const count = Number.isInteger(siteCount) && siteCount >= 0 ? siteCount : 0;
  const t = tier ? String(tier).toLowerCase() : null;
  const base = { tier: t, tierName: t ? TIER_NAMES[t] || null : null, siteCount: count, exempt: !!exempt };
  const refuse = (code, words, extra = {}) => ({ ...base, canAdd: false, code, words, limit: null, charge: false, monthlyCents: 0, included: false, includedOf: null, line: '', ...extra });

  // Intelligent Analytics (and the platform owner) are never charged, whatever their plan row says.
  if (exempt) {
    const limit = t && t !== 'enterprise' ? limitFor(t) ?? null : null;
    const includedOf = limit != null && count < limit ? { n: count + 1, of: limit } : null;
    return { ...base, canAdd: true, code: 'INCLUDED', words: null, limit, charge: false, monthlyCents: 0, included: true, includedOf, line: includedOf ? `Included (${includedOf.n} of ${includedOf.of})` : 'Included' };
  }
  if (!t || !TIER_NAMES[t]) return refuse('PLAN_UNREAD', PLAN_WORDS.planUnread);
  if (t === 'lite') return refuse('FREE_PLAN', PLAN_WORDS.freeBody, { tierName: 'Free' });
  if (t === 'enterprise') return { ...base, canAdd: true, code: 'INCLUDED', words: null, limit: null, charge: false, monthlyCents: 0, included: true, includedOf: null, line: 'Included' };

  const limit = limitFor(t);
  if (!Number.isInteger(limit) || limit < 0) return refuse('PLAN_UNREAD', PLAN_WORDS.planUnread);
  if (count < limit) {
    return { ...base, canAdd: true, code: 'INCLUDED', words: null, limit, charge: false, monthlyCents: 0, included: true, includedOf: { n: count + 1, of: limit }, line: `Included (${count + 1} of ${limit})` };
  }
  // Past the plan's websites: one the business already pays for comes first. Unread units never guess.
  if (heldUnits === null || heldUnits === undefined || !Number.isInteger(heldUnits) || heldUnits < 0) return refuse('UNITS_UNREAD', PLAN_WORDS.unitsUnread, { limit });
  if (count < limit + heldUnits) {
    return { ...base, canAdd: true, code: 'ALREADY_PAID', words: null, limit, charge: false, monthlyCents: 0, included: true, includedOf: null, line: 'Included (you already pay for it)' };
  }
  const cents = extraWebsiteCents(t, prices);
  if (!Number.isInteger(cents) || cents <= 0) return refuse('PRICE_UNREAD', PLAN_WORDS.priceUnread, { limit });
  return { ...base, canAdd: true, code: 'CHARGE', words: null, limit, charge: true, monthlyCents: cents, included: false, includedOf: null, line: `${dollars(cents)} a month` };
}

/** The Free card's lowest paid price line ("from $29.99 a month per extra site"), from the catalog. PURE. */
export function fromPriceLine(prices = extraWebsitePrices()) {
  const c = extraWebsiteCents('standard', prices);
  return Number.isInteger(c) ? `from ${dollars(c)} a month per extra site` : null;
}

export default { addWebsiteOffer, extraWebsitePrices, extraWebsiteCents, fromPriceLine, dollars, PLAN_WORDS, TIER_NAMES };

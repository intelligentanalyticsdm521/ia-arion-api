/**
 * lib/websiteBuilder/domainPlan.js — who pays for a domain bought through IA
 * (Brandon, 6 Nov 2026, approving "AI website in minutes", then deciding):
 *
 *   "Standard includes the domain"            Standard, Pro and Business: IA
 *                                             buys it and renews it, the client
 *                                             pays nothing for it ...
 *   "only if it's at the regular price ...    ... while its yearly price is at
 *    The 19.99 max for the .com"              or under $19.99 (a setting),
 *                                             checked at purchase and at each
 *                                             renewal. Above that (a premium
 *                                             domain) it is an upcharge.
 *   "lite is whatever the domain price is     Lite (and an upcharge on any plan):
 *    +$5/yr maintenance for us"               the domain's yearly price + $5 a
 *                                             year upkeep (a setting).
 *   "they only ever see our charges not       The client sees ONE yearly total,
 *    what hostinger was charged" (2 Nov)      never the split, never the vendor
 *                                             price (computed here, server side).
 *
 * Every purchase goes through IA's own Hostinger account
 * (feedback_purchases_through_ia_hostinger). Hostinger's availability check
 * returns no price and no premium flag (docs.hostinger.com, Domains >
 * Availability, read 6 Nov 2026): the yearly price is the TLD's catalog price
 * (Billing > Catalog, prices[].price in cents, the regular price it renews
 * at), so a domain the registry prices above its TLD (a premium name) cannot
 * be told apart before buying. A domain the check marks with a restriction,
 * or whose price is unknown, is "ask us": no buy button.
 *
 * PURE. Settings come in; nothing is read from the environment here except
 * through settingsFrom().
 */

export const DEFAULT_DOMAIN_SETTINGS = Object.freeze({
  /** The plans whose domain IA pays for (purchase and renewal). */
  includedTiers: Object.freeze(['standard', 'pro', 'business', 'enterprise']),
  /** Included only up to this yearly price (cents). */
  includedMaxYearlyCents: 1999,
  /** IA's upkeep added to a domain the client pays for (cents a year). */
  upkeepYearlyCents: 500,
});

const int = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));

/** The settings, with an environment override per setting (ARION_DOMAIN_*). */
export function settingsFrom(env = process.env) {
  const tiers = String(env.ARION_DOMAIN_INCLUDED_TIERS || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
  return {
    includedTiers: tiers.length ? tiers : [...DEFAULT_DOMAIN_SETTINGS.includedTiers],
    includedMaxYearlyCents: int(env.ARION_DOMAIN_INCLUDED_MAX_CENTS) ?? DEFAULT_DOMAIN_SETTINGS.includedMaxYearlyCents,
    upkeepYearlyCents: int(env.ARION_DOMAIN_UPKEEP_CENTS) ?? DEFAULT_DOMAIN_SETTINGS.upkeepYearlyCents,
  };
}

export function money(cents) {
  return `$${(Math.round(cents) / 100).toFixed(2)}`;
}

/**
 * What one domain costs this client. The answer carries only what the client
 * may see.
 *
 * @param {object} a
 * @param {string} a.tier                  the site's ARION plan (lite | standard | pro | business | enterprise)
 * @param {boolean} a.available            from the availability check
 * @param {number|null} a.vendorYearlyCents the TLD's regular yearly price at Hostinger (cents); null = unknown
 * @param {string|null} [a.restriction]    the availability check's restriction, if any
 * @param {object} [a.settings]
 * @returns {{ canBuy: boolean, included: boolean, clientYearlyCents: number|null, price: string, reason: string }}
 */
export function domainOffer({ tier, available, vendorYearlyCents, restriction = null, settings = DEFAULT_DOMAIN_SETTINGS }) {
  if (!available) return { canBuy: false, included: false, clientYearlyCents: null, price: '', reason: 'taken' };
  const price = int(vendorYearlyCents);
  if (restriction || price === null || price <= 0) {
    return { canBuy: false, included: false, clientYearlyCents: null, price: 'Premium domain: ask us', reason: restriction ? 'restricted' : 'no_price' };
  }
  const t = String(tier || '').trim().toLowerCase();
  const planIncludes = settings.includedTiers.includes(t);
  if (planIncludes && price <= settings.includedMaxYearlyCents) {
    return { canBuy: true, included: true, clientYearlyCents: 0, price: 'Included with your plan', reason: 'included' };
  }
  const total = price + settings.upkeepYearlyCents;
  return {
    canBuy: true, included: false, clientYearlyCents: total, price: `${money(total)} a year`,
    reason: planIncludes ? 'over_included_price' : 'plan_pays',
  };
}

/**
 * At renewal: the same rule on the price the domain renews at now. A domain
 * that was included and now costs more than the included price becomes the
 * client's to pay (and the other way round).
 */
export function renewalOffer({ tier, vendorYearlyCents, settings = DEFAULT_DOMAIN_SETTINGS }) {
  return domainOffer({ tier, available: true, vendorYearlyCents, settings });
}

export default { domainOffer, renewalOffer, settingsFrom, money, DEFAULT_DOMAIN_SETTINGS };

// lib/mailboxes/allowance.js - how many business mailboxes a business may have,
// from the catalog through platform-api's one entitlement answer
// (PLAN_IDA_WORK_2026-11-10 item 7.7, DECIDED; SCOPE_ARION_CATALOG_2026-11-10 and
// SCOPE_SPARK_CATALOG_2026-11-10, approved 10 Nov 2026).
//
//   included by ARION tier   arion_mailboxes: Free 0, Standard 1, Pro 3, Business 10
//   the first one            comes with the business's own domain: the $9.99
//                            custom-domain add-on on Free ("$9.99 comes with a
//                            mailbox"), included from Standard (ARION's own domain
//                            or SPARK's own sending domain, one purchase covers both)
//   more                     arion_extra_mailbox, $5 a month each (SPARK's "extra
//                            sender / mailbox" is the same item: oliver
//                            lib/addonCatalog.js spark_extra_sender sameAs it);
//                            the units bought ride payload.addon_units (item 3.8,
//                            feat/addon-billing; absent = none bought yet)
//   more space               not sold per mailbox, and nothing is offered for it:
//                            the IT add-on line was dropped 16 Nov 2026 (mockup
//                            question 5, Recommended: no IT add-on is sold)
//
// A mailbox needs the business's own domain, so without one the answer is 0
// whatever else the plan says. PURE: no database, no network.

import { arionLimit, arionCapability } from '../arionCatalog.js';

const TIERS = Object.freeze(['lite', 'standard', 'pro', 'business']);

function tierOf(payload) {
  const a = payload?.products?.arion;
  if (a && a.owned) {
    const t = String(a.tier || '').toLowerCase();
    return t === 'enterprise' ? 'business' : (TIERS.includes(t) ? t : 'lite');
  }
  return null;
}

/** Does the business hold its own domain (bought, or included by its plan)? */
function domainRight(payload) {
  const f = payload?.features || {};
  if (f.arion_own_domain?.allowed === true) return true;
  if (f.spark_sender_domains?.allowed === true) return true;
  return payload?.addons?.custom_domain?.active === true;
}

/** Extra mailboxes bought (payload.addon_units from item 3.8). */
function extrasBought(payload) {
  const n = Number(payload?.addon_units?.units?.arion_extra_mailbox ?? payload?.addon_units?.units?.spark_extra_sender);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

function priceCents(key, fallback) {
  const c = arionCapability(key);
  const v = Number(c?.limit_by_tier?.price_cents);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

/**
 * The allowance. `known` is false when the plan could not be read (the screen
 * says so; nothing is made on "we do not know").
 * @returns {{ known: boolean, tier: string|null, domain_right: boolean, included: number,
 *   with_domain: number, extras: number, total: number, extra_price_cents: number,
 *   domain_addon_price_cents: number, more_space: null }}
 */
export function mailboxAllowance(payload) {
  const known = !!payload && payload.decided === true;
  const tier = tierOf(payload);
  const right = domainRight(payload);
  const fromFeature = Number(payload?.features?.arion_mailboxes?.limit);
  const fromCatalog = tier ? Number(arionLimit('arion_mailboxes', tier)) : 0;
  const included = Number.isFinite(fromFeature) && fromFeature >= 0 && payload?.features?.arion_mailboxes?.limit !== null
    ? fromFeature
    : (Number.isFinite(fromCatalog) ? fromCatalog : 0);
  const withDomain = right && included < 1 ? 1 : 0;
  const extras = extrasBought(payload);
  const total = right ? included + withDomain + extras : 0;
  return {
    known,
    tier,
    domain_right: right,
    included: right ? included : 0,
    with_domain: withDomain,
    extras,
    total,
    extra_price_cents: priceCents('arion_extra_mailbox', 500),
    domain_addon_price_cents: priceCents('arion_custom_domain_addon', 999),
    more_space: null,
  };
}

/**
 * What the Nth live mailbox (0-based) is paid by: the tier's included ones
 * first, then the one that comes with the domain, then bought extras. PURE.
 */
export function paidByFor(index, allowance) {
  if (index < allowance.included) return 'included';
  if (index < allowance.included + allowance.with_domain) return 'custom_domain';
  return 'extra';
}

/**
 * May one more be made? { ok: true, paidBy } or { ok: false, code, message }. PURE.
 * `liveCount` = the business's mailboxes not removed (any status).
 */
export function mayAddMailbox(allowance, liveCount) {
  if (!allowance.known) return { ok: false, code: 'plan_unknown', message: 'Your plan could not be read just now, so no mailbox was made. Try again in a minute.' };
  if (!allowance.domain_right) {
    return { ok: false, code: 'needs_own_domain', message: `A business mailbox needs your own domain. Add your own domain ($${(allowance.domain_addon_price_cents / 100).toFixed(2)} a month); it comes with your first mailbox.` };
  }
  if (liveCount >= allowance.total) {
    return { ok: false, code: 'needs_extra_mailbox', message: `Your plan has ${allowance.total} mailbox${allowance.total === 1 ? '' : 'es'} and all are in use. Add another for $${(allowance.extra_price_cents / 100).toFixed(2)} a month.` };
  }
  return { ok: true, paidBy: paidByFor(liveCount, allowance) };
}

// lib/freeSites/policy.js — is this a free website, and what does that mean
// for it right now (PLAN_IDA_WORK 7.8). Pure.
//
// A FREE WEBSITE is one made by the ARION Free sign-up (arion.site.free_site = 1,
// migration 123) that is still on the Free plan. "lite" is the Free plan's key
// (feature catalog: "ARION: Free (lite) / Standard / Pro / Business"), but a
// business that PAID for the old Lite plan is grandfathered and is not a free
// website: the rules below apply only to sites the free sign-up made. A free
// site whose business moves to Standard or up is no longer free.
//
//   badge       on, unless the custom domain add-on is on (catalog row
//               arion_no_badge, add-on custom_domain, included from Standard).
//               An answer we could not get follows SEAM-3-B ("allow the
//               feature"): no badge rather than a badge somebody paid to remove.
//   pageLimit   the catalog's arion_pages_limit for the business, else 5.
//   customCode  never (Raw HTML block, Tracking & scripts head/body code).
//   downloads   never.
//   sleeps      after 90 days with no visits and no sign-in, unless the custom
//               domain add-on is on (then the site is on the owner's own domain
//               and is paid for). An answer we could not get never puts a site
//               to sleep (the next check asks again).
//   state       active | sleeping | taken_down (arion.site.free_state).

import { rankOf } from '../entitlementsRule.js';
import { featureEntry, featuresOf } from '../featureGate.js';
import { addonOf } from '../entitlements.js';
import { FREE_PAGE_LIMIT_DEFAULT } from './gates.js';

export const STATES = Object.freeze(['active', 'sleeping', 'taken_down']);
export const SLEEP_AFTER_DAYS = 90;

const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true';

/** Made by the free sign-up and still on the Free plan. */
export function isFreeSite(site) {
  if (!site || !truthy(site.free_site)) return false;
  return rankOf(site.arion_tier || 'lite') < rankOf('standard');
}

/** Is the custom domain add-on on? true / false / null (could not tell). */
export function customDomainOn(payload) {
  if (!payload || payload.decided === false) return null;
  const add = addonOf(payload, 'custom_domain');
  if (add && (add.active === true || add.owned === true)) return true;
  const row = featureEntry(payload, 'arion_no_badge');
  if (row && row.allowed === true) return true;
  if (!featuresOf(payload) && !payload.addons) return null;
  return false;
}

/**
 * The rules for one site, or null when it is not a free website.
 * @param {object} site      the arion.site row
 * @param {object|null} payload  the business's entitlements (lib/entitlements.js), null when unread
 */
export function freePolicy(site, payload = null) {
  if (!isFreeSite(site)) return null;
  const domain = customDomainOn(payload);
  const limitRow = featureEntry(payload, 'arion_pages_limit');
  const pageLimit = Number.isInteger(limitRow?.limit) && limitRow.limit > 0 ? limitRow.limit : FREE_PAGE_LIMIT_DEFAULT;
  const state = STATES.includes(site.free_state) ? site.free_state : 'active';
  return {
    free: true,
    badge: domain === false,
    sleeps: domain === false,
    pageLimit,
    customCode: false,
    downloads: false,
    state,
    label: site.free_address || null,
  };
}

export default { isFreeSite, freePolicy, customDomainOn, STATES, SLEEP_AFTER_DAYS };

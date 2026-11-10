// lib/brand.js — THE PLATFORM BRAND, in one place (RB1, Brandon 10 Nov 2026).
//
// The software platform becomes its own brand, sold to agencies. "Intelligent
// Analytics" becomes only Brandon's consulting agency on it (agency #1). The
// platform's new name is not chosen yet, so every PLATFORM-brand string
// (product chrome, sign-in, system email senders, legal text, app names, the
// platform's own domains) reads from here, and the switch is a settings
// change. Today's values are the defaults: with no BRAND_* setting present,
// nothing a person sees or receives changes.
//
// NOT HERE: Intelligent Analytics THE AGENCY (consulting, "Created by
// Intelligent Analytics — <consultant>", IA's own business rows and seeds).
// Those stay as IA and are listed in test/fixtures/brand-allowlist.json.
//
// SAME SHAPE IN EVERY REPO (Portal src/config/brand.ts, LUMEN src/lib/brand.js,
// OLIVER/ARION/platform lib/brand.js, functions src/shared/brand.js). Change
// them together; test/brand.test.mjs pins the field list and the defaults.
// test/brand-strings-guard.test.mjs fails on a new hard-coded platform-brand
// string outside this file.
//
// 10 Nov 2026 (brand by host): BRAND is now the Intelligent Analytics white
// label, fixed at today's values; the web address (or the business) decides
// between it and the IDA platform brand. See "THE WEB ADDRESS DECIDES THE
// BRAND" at the end of this file.

export const BRAND_DEFAULTS = Object.freeze({
  platformName: "Intelligent Analytics",
  platformShortName: "IA",
  legalEntityName: "Intelligent Analytics",
  supportEmail: "support@intelligentanalyticsdm.com",
  contactEmail: "info@intelligentanalyticsdm.com",
  senderName: "Intelligent Analytics",
  senderDomain: "ia-dm.com",
  noReplyAddress: "noreply@ia-dm.com",
  unsubscribeAddress: "unsubscribe@ia-dm.com",
  appDomain: "ia-dm.com",
  customerAppHost: "customer.ia-dm.com",
  crewAppHost: "crew.ia-dm.com",
  bookingHost: "book.ia-dm.com",
  portalUrl: "https://portal.intelligentanalyticsdm.com",
  marketingSiteUrl: "https://intelligentanalyticsdm.com",
  logoHorizontal: "/ia-lockup-horiz-blue.svg",
  logoHorizontalOnDark: "/ia-lockup-horiz-white.svg",
  logoLockup: "/ia-lockup.png",
  logoIcon: "/icon-ia.svg",
});

/** field → setting name. Portal reads the same names with a VITE_ prefix. */
export const BRAND_SETTINGS = Object.freeze({
  platformName: "BRAND_PLATFORM_NAME",
  platformShortName: "BRAND_PLATFORM_SHORT_NAME",
  legalEntityName: "BRAND_LEGAL_ENTITY_NAME",
  supportEmail: "BRAND_SUPPORT_EMAIL",
  contactEmail: "BRAND_CONTACT_EMAIL",
  senderName: "BRAND_SENDER_NAME",
  senderDomain: "BRAND_SENDER_DOMAIN",
  noReplyAddress: "BRAND_NO_REPLY_ADDRESS",
  unsubscribeAddress: "BRAND_UNSUBSCRIBE_ADDRESS",
  appDomain: "BRAND_APP_DOMAIN",
  customerAppHost: "BRAND_CUSTOMER_APP_HOST",
  crewAppHost: "BRAND_CREW_APP_HOST",
  bookingHost: "BRAND_BOOKING_HOST",
  portalUrl: "BRAND_PORTAL_URL",
  marketingSiteUrl: "BRAND_MARKETING_SITE_URL",
  logoHorizontal: "BRAND_LOGO_HORIZONTAL",
  logoHorizontalOnDark: "BRAND_LOGO_HORIZONTAL_ON_DARK",
  logoLockup: "BRAND_LOGO_LOCKUP",
  logoIcon: "BRAND_LOGO_ICON",
});

/** Build a brand from a settings bag. Blank settings fall back to `base` (today's values by default). */
export function brandFrom(env = {}, base = BRAND_DEFAULTS) {
  const out = {};
  for (const field of Object.keys(BRAND_DEFAULTS)) {
    const v = env?.[BRAND_SETTINGS[field]];
    out[field] = typeof v === "string" && v.trim() ? v.trim() : base[field];
  }
  return Object.freeze(out);
}

/** The Intelligent Analytics white label: today's values. No setting changes it (brand by host). */
export const BRAND = BRAND_DEFAULTS;

/** A brand host or domain, escaped for use inside a RegExp. */
export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ── THE WEB ADDRESS DECIDES THE BRAND (Brandon 10 Nov 2026) ─────────────────
// "portal.getida.ai and portal.intelligentanalyticsdm.com are the same app;
// the address decides the brand." The Portal picks its brand from its own
// address (Portal src/config/brand.ts, same registry). Here an API picks the
// brand for a link or a piece of wording:
//   1. a request from a Portal address (its Origin, else its Referer) -> that
//      address's brand (brandKeyForRequest);
//   2. otherwise the business: the agency serving it (lib/agency.js) is the
//      house agency, Intelligent Analytics -> "ia"; any other agency (the
//      platform owner IDA, a future agency) -> "ida" (brandKeyForServingAgency);
//   3. cannot tell -> "ia", today's brand: wording and links only, never access.
// WHAT IS MISSING (10 Nov 2026): nothing records the address a business signed
// up on, and every self-serve sign-up is stamped as the house agency's (IA's)
// client, so step 2 answers "ia" for every business that exists and for a
// self-serve IDA sign-up too. A per-business brand stamp (e.g. a
// core.tenants.signup_brand column written by sign-up from the request's
// Origin) is the data that would let background mail (digests, reminders)
// follow IDA. See RUNBOOK_GETIDA_GO_LIVE_2026-11-10.md.
//
// BRAND (above) is the Intelligent Analytics white label, today's values; no
// setting changes it. The BRAND_* settings now fill the IDA brand's fields
// (the ones still on IA's value, IDA_PENDING_FIELDS, waiting on Brandon).

/** The white-label brand: today's values, never overridden by a setting. */
export const IA_BRAND = BRAND_DEFAULTS;

/** The IDA platform brand. TODO(Brandon) fields keep IA's WORKING value until he decides. */
export const IDA_BRAND = Object.freeze({
  platformName: "IDA",
  platformShortName: "IDA",
  legalEntityName: BRAND_DEFAULTS.legalEntityName, // TODO(Brandon): IDA's legal entity name
  supportEmail: BRAND_DEFAULTS.supportEmail, // TODO(Brandon): IDA support address
  contactEmail: BRAND_DEFAULTS.contactEmail, // TODO(Brandon): IDA contact address
  senderName: BRAND_DEFAULTS.senderName, // TODO(Brandon): IDA sender name (mail still sends as IA)
  senderDomain: BRAND_DEFAULTS.senderDomain, // TODO(Brandon): IDA sending domain
  noReplyAddress: BRAND_DEFAULTS.noReplyAddress, // TODO(Brandon)
  unsubscribeAddress: BRAND_DEFAULTS.unsubscribeAddress, // TODO(Brandon)
  appDomain: BRAND_DEFAULTS.appDomain, // TODO(Brandon): IDA app domain (booking, customer, crew apps)
  customerAppHost: BRAND_DEFAULTS.customerAppHost, // TODO(Brandon)
  crewAppHost: BRAND_DEFAULTS.crewAppHost, // TODO(Brandon)
  bookingHost: BRAND_DEFAULTS.bookingHost, // TODO(Brandon)
  portalUrl: "https://portal.getida.ai",
  marketingSiteUrl: "https://getida.ai",
  logoHorizontal: "/ida-lockup-horiz-on-dark.svg",
  logoHorizontalOnDark: "/ida-lockup-horiz-on-light.svg",
  logoLockup: "/ida-lockup-horiz-on-light.svg",
  logoIcon: "/ida-icon.svg",
});

/** IDA fields still carrying Intelligent Analytics' value, waiting on Brandon. */
export const IDA_PENDING_FIELDS = Object.freeze(
  Object.keys(IDA_BRAND).filter((f) => IDA_BRAND[f] === BRAND_DEFAULTS[f]),
);

/** Portal address -> brand (the Portal's registry, minus nothing). */
export const BRAND_HOSTS = Object.freeze({
  "portal.intelligentanalyticsdm.com": "ia",
  "portal.getida.ai": "ida",
  "ida.localhost": "ida",
});

const BRAND_KEYS = new Set(["ia", "ida"]);

/** "https://Portal.GetIDA.ai:443/x" -> "portal.getida.ai" */
export function normalizeHost(host) {
  return String(host ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
}

/** "a.test=ida, b.test=ia" -> { "a.test": "ida", "b.test": "ia" } (bad pairs dropped). */
export function parseBrandHosts(csv) {
  const out = {};
  for (const pair of String(csv ?? "").split(",")) {
    const [h, k] = pair.split("=");
    const host = normalizeHost(h);
    const key = String(k ?? "").trim().toLowerCase();
    if (host && BRAND_KEYS.has(key)) out[host] = key;
  }
  return out;
}

/** The brand of a Portal address, or null when it is not a Portal address. BRAND_HOSTS (setting) adds UAT / preview hosts. */
export function brandKeyForHost(host, env = process.env) {
  const h = normalizeHost(host);
  if (!h) return null;
  return parseBrandHosts(env?.BRAND_HOSTS)[h] ?? BRAND_HOSTS[h] ?? null;
}

/** The brand of the Portal address a request came from (Origin, else Referer), or null. */
export function brandKeyForRequest(req, env = process.env) {
  const headers = req?.headers || {};
  const origin = headers.origin ?? headers.Origin;
  const referer = headers.referer ?? headers.referrer ?? headers.Referer;
  return brandKeyForHost(origin, env) ?? brandKeyForHost(referer, env);
}

/**
 * The brand of a business from the agency serving it (lib/agency.js
 * resolveAgencyTenantId). The house agency (Intelligent Analytics) -> "ia";
 * any other agency -> "ida"; unknown (null) -> "ia", today's brand.
 */
export function brandKeyForServingAgency(servingAgencyId, houseAgencyId) {
  const serving = String(servingAgencyId ?? "").trim().toUpperCase();
  const house = String(houseAgencyId ?? "").trim().toUpperCase();
  if (!serving || !house || serving === house) return "ia";
  return "ida";
}

/** The brand for a key. IA is fixed; the BRAND_* settings fill IDA's fields. */
export function brandForKey(key, env = process.env) {
  return key === "ida" ? brandFrom(env, IDA_BRAND) : IA_BRAND;
}

/**
 * The Portal origin (no trailing slash) for a brand. For IA it is exactly the
 * caller's existing expression (`iaPortalUrl`, e.g. process.env.PORTAL_URL ||
 * BRAND.portalUrl), so IA links are unchanged; for IDA it is IDA's address.
 */
export function portalUrlFor(key, iaPortalUrl = IA_BRAND.portalUrl, env = process.env) {
  const url = key === "ida" ? brandForKey("ida", env).portalUrl : (iaPortalUrl || IA_BRAND.portalUrl);
  return String(url).replace(/\/+$/, "");
}

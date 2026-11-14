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
// MAIL WITHOUT A REQUEST (10 Nov 2026, part 2): every self-serve sign-up is
// stamped as the house agency's (IA's) client, so step 2 answers "ia" for an
// IDA sign-up too. Background mail therefore reads the business's own brand,
// core.tenants.signup_brand, written by sign-up from the Portal address it was
// on: businessBrandKey / brandForBusiness / stampSignupBrand at the end of
// this file. See RUNBOOK_GETIDA_GO_LIVE_2026-11-10.md.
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
  // IDA's own address (Brandon 13 Nov 2026: "app.getida.ai is also acceptable and probably more
  // business friendly"; decided app.getida.ai). portal.getida.ai stays listed below as an IDA alias.
  portalUrl: "https://app.getida.ai",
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
  "app.getida.ai": "ida",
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

// ── THE BUSINESS'S OWN BRAND: core.tenants.signup_brand (10 Nov 2026) ───────
// Brandon: "IDA is fully self-serve; its emails are transactional; self-serve
// sign-ups belong to IA's agency record but must SEE IDA." So a business's
// brand is not its agency: it is the Portal address it signed up on, stamped
// once at sign-up on core.tenants.signup_brand ('ia' | 'ida', default 'ia',
// platform-api migration 167_tenant_signup_brand.sql). Every business that
// exists today reads 'ia'. Background mail (digests, reminders, owner alerts,
// system email) has no request to read an address from, so it asks the
// business: businessBrandKey(platformPool, tenantId).
// Until migration 167 is applied the column does not exist: every business
// reads "ia" (today's brand) and sign-up skips the stamp. Nothing fails.

/** A brand key, or null when the value is not one (" IDA " -> "ida"). */
export function parseBrandKey(value) {
  if (typeof value !== "string") return null;
  const k = value.trim().toLowerCase();
  return BRAND_KEYS.has(k) ? k : null;
}

/**
 * The brand a NEW business is stamped with. `sent` is what the Portal sends
 * (its own brand, decided by its address).
 *   - something sent that is not a brand -> refused { ok: false, error: "invalid_signup_brand" }
 *   - the request came from a listed Portal address -> that address's brand
 *     (the address the person is on wins over the body)
 *   - otherwise the sent brand, else "ia" (today's brand).
 */
export function signupBrandFor(sent, req, env = process.env) {
  const given = sent === undefined || sent === null || sent === "" ? null : parseBrandKey(sent);
  if (given === null && !(sent === undefined || sent === null || sent === "")) {
    return { ok: false, error: "invalid_signup_brand" };
  }
  const fromAddress = req ? brandKeyForRequest(req, env) : null;
  return { ok: true, key: fromAddress ?? given ?? "ia" };
}

/** Reads one business's signup_brand; a NULL row when the column is not there yet (migration 167 not applied). */
export const BUSINESS_BRAND_SQL = `IF COL_LENGTH('core.tenants', 'signup_brand') IS NULL
  SELECT CAST(NULL AS NVARCHAR(8)) AS signup_brand;
ELSE
  EXEC sp_executesql
    N'SELECT TOP 1 signup_brand FROM core.tenants WHERE tenant_id = TRY_CONVERT(UNIQUEIDENTIFIER, @tid)',
    N'@tid NVARCHAR(64)', @tid = @tid;`;

/** Stamps a new business's signup_brand; stamped = -1 when the column is not there yet, else the rows written. */
export const STAMP_SIGNUP_BRAND_SQL = `IF COL_LENGTH('core.tenants', 'signup_brand') IS NULL
  SELECT CAST(-1 AS INT) AS stamped;
ELSE
  EXEC sp_executesql
    N'UPDATE core.tenants SET signup_brand = @brand WHERE tenant_id = TRY_CONVERT(UNIQUEIDENTIFIER, @tid); SELECT CAST(@@ROWCOUNT AS INT) AS stamped;',
    N'@brand NVARCHAR(8), @tid NVARCHAR(64)', @brand = @brand, @tid = @tid;`;

const BUSINESS_BRAND_TTL_MS = 5 * 60 * 1000;
const businessBrandCache = new Map();

/** Forget cached business brands (tests; a stamp clears its own entry). */
export function clearBusinessBrandCache() {
  businessBrandCache.clear();
}

/**
 * The brand of a business, for mail sent without a request (digests,
 * reminders, owner alerts, system email): its core.tenants.signup_brand.
 * `pool` is a connected iadm_platform pool (or a function returning one).
 * Any failure, an unknown business, a missing column or a bad value -> "ia",
 * today's brand. Wording and links only, never access. Cached 5 minutes.
 */
export async function businessBrandKey(pool, tenantId, { now = Date.now, log = console } = {}) {
  const id = String(tenantId ?? "").trim().toUpperCase();
  if (!id || !pool) return "ia";
  const hit = businessBrandCache.get(id);
  if (hit && now() - hit.at < BUSINESS_BRAND_TTL_MS) return hit.key;
  let key;
  try {
    const p = typeof pool === "function" ? await pool() : pool;
    const r = await p.request().input("tid", id).query(BUSINESS_BRAND_SQL);
    key = parseBrandKey(r?.recordset?.[0]?.signup_brand) ?? "ia";
  } catch (e) {
    log?.warn?.(`[brand] business brand not read for ${id} (${e?.message || e}); using ia`);
    return "ia";
  }
  businessBrandCache.set(id, { key, at: now() });
  return key;
}

/** The brand of a business (see businessBrandKey). */
export async function brandForBusiness(pool, tenantId, env = process.env, opts = {}) {
  return brandForKey(await businessBrandKey(pool, tenantId, opts), env);
}

/**
 * Write a new business's sign-up brand. "ia" is the column default, so only
 * "ida" is written. Never throws (a paid sign-up must finish):
 * { stamped: true } | { stamped: false, reason }.
 */
export async function stampSignupBrand(pool, tenantId, key, { log = console } = {}) {
  const k = parseBrandKey(key);
  const id = String(tenantId ?? "").trim().toUpperCase();
  if (!k) return { stamped: false, reason: "invalid_signup_brand" };
  if (k === "ia") return { stamped: false, reason: "default_ia" };
  if (!id || !pool) return { stamped: false, reason: "no_business" };
  try {
    const p = typeof pool === "function" ? await pool() : pool;
    const r = await p.request().input("tid", id).input("brand", k).query(STAMP_SIGNUP_BRAND_SQL);
    const n = Number(r?.recordset?.[0]?.stamped ?? 0);
    businessBrandCache.delete(id);
    if (n > 0) return { stamped: true };
    const reason = n < 0 ? "column_missing" : "no_row";
    log?.warn?.(`[brand] sign-up brand ${k} not stamped for ${id}: ${reason}${n < 0 ? " (platform-api migration 167 not applied)" : ""}`);
    return { stamped: false, reason };
  } catch (e) {
    log?.warn?.(`[brand] sign-up brand ${k} not stamped for ${id}: ${e?.message || e}`);
    return { stamped: false, reason: "error" };
  }
}

/**
 * A Portal link for a brand. IA (or anything not under the IA Portal origin)
 * is returned exactly as given; for IDA the IA Portal origin at the front of
 * the link becomes IDA's (`iaPortalUrl` is the caller's existing IA origin).
 */
export function portalLinkFor(key, url, iaPortalUrl = IA_BRAND.portalUrl, env = process.env) {
  if (key !== "ida" || typeof url !== "string" || !url) return url;
  const from = String(iaPortalUrl || IA_BRAND.portalUrl).replace(/\/+$/, "");
  const rest = url.slice(from.length);
  if (!from || !url.startsWith(from) || (rest && !/^[/?#]/.test(rest))) return url;
  return portalUrlFor("ida", from, env) + rest;
}

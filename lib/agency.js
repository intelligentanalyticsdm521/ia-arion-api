// lib/agency.js — "which agency serves THIS tenant?"
//
// WHY THIS EXISTS
// ────────────────────────────────────────────────────────────────────────────
// ~27 files across oliver-api / LUMEN-API / arion-api carried the literal
//
//     (process.env.FOUNDER_TENANT_ID || "8C9527B9-8999-4B31-A306-F3D4CCC39FBD")
//
// as a single global answer to the question "who is the agency?". That is only
// correct while exactly one agency exists (Intelligent Analytics). The platform
// is an AGENCY platform: any agency must be able to run it for its own clients.
// FOUNDER_TENANT_ID is not even set in production app settings, so the inline
// GUID is what actually ran.
//
// The DATA MODEL already supports this (migration 138). core.tenants, in
// **iadm_platform**, carries:
//     tenant_kind      platform_owner | agency | direct | agency_client
//     provider_tenant_id  → the agency that serves an agency_client
//
// Production 10 Nov 2026: IA = platform_owner (agency after migration 283); Briarwood Dental / Midwest Ag /
// MS Moments / Rolling In It = agency_client with provider_tenant_id = IA;
// Brandon Test Business / Cold Start Test Co / Green Check Co = direct.
// So for every tenant that exists right now this resolver returns the IA
// tenant id — byte-identical to the constant it replaces.
//
// CONTRACT
// ────────────────────────────────────────────────────────────────────────────
//   resolveAgencyTenantId(tenantId) -> Promise<string|null>  (UPPERCASE GUID)
//     agency_client                 → its provider_tenant_id
//     platform_owner | agency       → itself (an agency is its own agency)
//     direct (self-serve, no agency) → the HOUSE AGENCY (Intelligent Analytics)
//     unknown tenant / no provider / lookup error → null + log (REFUSED)
//
//   NEVER THROWS. Callers are notification, onboarding and billing paths; a
//   throw here would break sends. Since the owner split (10 Nov 2026) a
//   failure answers null — "cannot tell" — and the caller refuses; it is
//   never defaulted to Intelligent Analytics.
//
// CACHE
// ────────────────────────────────────────────────────────────────────────────
// Per-tenant with a TTL — deliberately NOT a permanent Map. An unbounded
// permanent cache is what caused the iadm-webhooks `senderCache` incident: it
// held a stale ACS sender for the life of the process and outbound mail kept
// using the wrong sender long after the DB was fixed. Here a tenant can be
// re-parented (direct → agency_client) at any time, so a permanent cache would
// route a client's notifications to the wrong agency until the app restarted.
// The map is also bounded so a hostile/odd tenant-id stream cannot grow it.
//
// DATABASE
// ────────────────────────────────────────────────────────────────────────────
// core.tenants lives in iadm_platform; most callers hold an iadm_services
// pool. Querying core.tenants from a services pool is the cross-database trap
// that silently broke loadAdminEmails (returns [] there to this day). This
// module therefore ALWAYS uses getPlatformPool() and never accepts a services
// pool. A caller may inject a pool (tests) via opts.pool.
//
// Kept byte-for-byte in step with oliver-api/lib/agency.js — same contract,
// same cache semantics. Change both together.

import sql from "mssql";
import { getPlatformPool } from "../db/platformPool.js";

// ── SEAMS PACK 4B: THE ONE PLACE IN THIS REPO THAT HOLDS THE GUID ─────────
//
// Seams audit §4 / §0 item 9: the literal was pasted into runtime source in
// six repos, and its damage line is one sentence — nobody can change the
// founder tenant, ever. Migration 138's `tenant_kind` model exists precisely
// so a SECOND agency can run this platform.
//
// In arion-api it lived in four more runtime files: lib/devAuth.js,
// middleware/enforceViewAsReadOnly.js, routes/argus.js and routes/sso.js.
// They import from here now, and test/founder-tenant-one-module.test.mjs
// fails on any new hit in runtime source.
//
// OWNER SPLIT (Brandon, 10 Nov 2026). The one GUID used to mean two things.
// It is now two settings with two defaults, and every caller names the one it
// means (test/owner-split-buckets.test.mjs lists each use and its bucket):
//
//   HOUSE_AGENCY_TENANT_ID  Intelligent Analytics (8C9527B9-...), the agency
//                           that keeps its id, clients, CRM, invoices and
//                           books, serves self-serve sign-ups and 'direct'
//                           businesses, and runs consulting.
//   PLATFORM_OWNER_TENANT_ID  IDA (4715C5DA-...), the platform: its own
//                           business row (migration 281), no customer list.
//
// Founder / super-user access is NEITHER: it is the person's platform role
// (platform-api lib/founder.js, here lib/founderClient.js), never membership
// of a business.
//
// The env names: `FOUNDER_TENANT_ID` (never set in production) is still read
// as the old name of the house agency. `PLATFORM_OWNER_TENANT_ID` used to be
// a second name for the same IA fact (SEAM-11); a value equal to the house
// agency is therefore ignored, so a leftover setting cannot make IA the
// platform owner again.
export const HOUSE_AGENCY_TENANT_ID_DEFAULT = "8C9527B9-8999-4B31-A306-F3D4CCC39FBD";
export const PLATFORM_OWNER_TENANT_ID_DEFAULT = "4715C5DA-1588-4A7A-8751-A55537951AB4";
// devAuth's "a real business is never a dev tenant" guard names IA's id.
export const FOUNDER_TENANT_ID_DEFAULT = HOUSE_AGENCY_TENANT_ID_DEFAULT;

const HOUSE_OFF_VALUES = new Set(["none", "off", "direct"]);

/** The house agency (Intelligent Analytics by default), UPPERCASE. Always a
 *  value: "none" switches off only the sign-up stamp (lib/houseAgency.js). */
export function houseAgencyTenantId(env = process.env) {
  const raw = String(env?.HOUSE_AGENCY_TENANT_ID ?? "").trim();
  const picked = raw && !HOUSE_OFF_VALUES.has(raw.toLowerCase())
    ? raw
    : (env?.FOUNDER_TENANT_ID || HOUSE_AGENCY_TENANT_ID_DEFAULT);
  return String(picked).trim().toUpperCase();
}

/** Case-insensitive "is this the house agency?". */
export function isHouseAgencyTenantId(value, env = process.env) {
  const v = String(value || "").trim().toUpperCase();
  return !!v && v === houseAgencyTenantId(env);
}

/** The platform owner (IDA by default), UPPERCASE. Never the house agency. */
export function platformOwnerTenantId(env = process.env) {
  const raw = String(env?.PLATFORM_OWNER_TENANT_ID ?? "").trim().toUpperCase();
  if (raw && raw !== houseAgencyTenantId(env)) return raw;
  return PLATFORM_OWNER_TENANT_ID_DEFAULT;
}

/** Case-insensitive "is this the platform owner (IDA)?". */
export function isPlatformOwnerTenantId(value, env = process.env) {
  const v = String(value || "").trim().toUpperCase();
  return !!v && v === platformOwnerTenantId(env);
}

/** @deprecated old name of houseAgencyTenantId, kept for the tests that
 *  still import it; runtime code names its bucket (owner-split-buckets test). */
export const founderTenantId = houseAgencyTenantId;
/** @deprecated old name of isHouseAgencyTenantId (tests only). */
export const isFounderTenantId = isHouseAgencyTenantId;

// Kinds that ARE an agency (they serve clients, so they are their own agency).
export const AGENCY_KINDS = new Set(["platform_owner", "agency"]);

const SUCCESS_TTL_MS = Number(process.env.AGENCY_CACHE_TTL_MS || 5 * 60 * 1000);
// Failures get a much shorter TTL: a fallback must not stick around, but we
// also must not hammer the platform DB on every notification while it is down.
const FAILURE_TTL_MS = Number(process.env.AGENCY_CACHE_FAILURE_TTL_MS || 15 * 1000);
const CACHE_MAX_ENTRIES = 1000;

/** @type {Map<string, {value: string, ok: boolean, expiresAt: number}>} */
const _cache = new Map();

function cacheGet(key) {
  const hit = _cache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    _cache.delete(key);
    return null;
  }
  return hit;
}

function cacheSet(key, value, ok) {
  // Bounded: evict the oldest insertion (Map preserves insertion order).
  if (_cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = _cache.keys().next().value;
    if (oldest !== undefined) _cache.delete(oldest);
  }
  _cache.set(key, {
    value,
    ok,
    expiresAt: Date.now() + (ok ? SUCCESS_TTL_MS : FAILURE_TTL_MS),
  });
}

/** Test/ops hook — drop every cached resolution. */
export function clearAgencyCache() {
  _cache.clear();
}

function norm(v) {
  const s = String(v ?? "").trim();
  return s ? s.toUpperCase() : null;
}

// One round trip, one database (iadm_platform). Scalar subqueries so a missing
// tenant row still returns a row of nulls instead of an empty recordset.
export const AGENCY_LOOKUP_SQL = `
  SELECT
    (SELECT TOP 1 t.tenant_kind        FROM core.tenants t WHERE t.tenant_id = @tid) AS tenant_kind,
    (SELECT TOP 1 t.provider_tenant_id FROM core.tenants t WHERE t.tenant_id = @tid) AS provider_tenant_id
`;

/**
 * Resolve the agency tenant that serves `tenantId`.
 *
 *   platform_owner | agency        → itself
 *   agency_client                  → its provider_tenant_id
 *   direct (and any future kind)   → the HOUSE AGENCY (Intelligent Analytics)
 *   no tenant / not found / agency_client without a provider / lookup error
 *                                  → null: the business, or who serves it,
 *                                    cannot be determined, so the caller
 *                                    REFUSES. Never defaulted to IA.
 *
 * @param {string|null|undefined} tenantId
 * @param {{pool?: object, bypassCache?: boolean, env?: object}} [opts]
 * @returns {Promise<string|null>} UPPERCASE tenant GUID, or null. Never rejects.
 */
export async function resolveAgencyTenantId(tenantId, opts = {}) {
  const key = norm(tenantId);
  if (!key) return null;

  if (!opts.bypassCache) {
    const hit = cacheGet(key);
    if (hit) return hit.value;
  }

  try {
    const pool = opts.pool || (await getPlatformPool());
    const r = await pool
      .request()
      .input("tid", sql.UniqueIdentifier, key)
      .query(AGENCY_LOOKUP_SQL);

    const row = r?.recordset?.[0] || {};
    const kind = row.tenant_kind ? String(row.tenant_kind).trim() : null;
    const provider = norm(row.provider_tenant_id);

    if (!kind) {
      console.warn(`[agency] tenant ${key} not found in core.tenants — refused (no agency)`);
      cacheSet(key, null, false);
      return null;
    }

    // An agency is its own agency.
    if (AGENCY_KINDS.has(kind)) {
      cacheSet(key, key, true);
      return key;
    }

    // A client of an agency → that agency.
    if (kind === "agency_client") {
      if (provider) {
        cacheSet(key, provider, true);
        return provider;
      }
      console.warn(`[agency] tenant ${key} is agency_client with NULL provider_tenant_id — refused (no agency)`);
      cacheSet(key, null, false);
      return null;
    }

    // 'direct' (self-serve, no agency) and any future kind: the house agency
    // serves them (Intelligent Analytics unless HOUSE_AGENCY_TENANT_ID says
    // otherwise) — never the platform owner, which has no customers.
    const house = houseAgencyTenantId(opts.env || process.env);
    cacheSet(key, house, true);
    return house;
  } catch (e) {
    // Fire-and-forget contract: never throw out of here.
    console.error(`[agency] lookup failed for ${key}: ${e?.message} — refused (no agency)`);
    cacheSet(key, null, false);
    return null;
  }
}

/**
 * True when `tenantId` IS an agency (platform_owner | agency) — i.e. it is its
 * own provider. This is the generalization of the old
 * `tenantId === FOUNDER_TENANT_ID` provider check.
 */
export async function isAgencyTenant(tenantId, opts = {}) {
  const key = norm(tenantId);
  if (!key) return false;
  return (await resolveAgencyTenantId(key, opts)) === key;
}

/**
 * Express middleware — resolve the agency ONCE per request and stamp it on the
 * request so downstream handlers stay synchronous.
 *
 *   req.agencyTenantId  the agency serving the caller's tenant (UPPERCASE)
 *   req.isAgencyCaller  true when the caller's tenant IS that agency
 *
 * Mount AFTER tenantResolution. Never fails the request: on any error it
 * stamps null (no agency), so every agency-only check refuses.
 */
export function attachAgencyContext() {
  return async function agencyContext(req, _res, next) {
    try {
      const tid = req.tenant?.tenantId || null;
      const agency = await resolveAgencyTenantId(tid);
      req.agencyTenantId = agency;
      req.isAgencyCaller = !!tid && String(tid).toUpperCase() === agency;
    } catch (e) {
      console.error("[agency] attachAgencyContext failed:", e?.message);
      req.agencyTenantId = null;
      req.isAgencyCaller = false;
    }
    next();
  };
}

/**
 * Synchronous read of the agency for the CURRENT request: the value
 * attachAgencyContext stamped, or null when it did not run or could not tell.
 * Null is a refusal, never "Intelligent Analytics".
 */
export function agencyTenantIdOf(req) {
  return req?.agencyTenantId || null;
}

/** Synchronous "is this caller their own agency?" for the current request. */
export function isAgencyCaller(req) {
  const caller = norm(req?.tenant?.tenantId);
  if (!caller) return false;
  return caller === agencyTenantIdOf(req);
}

/**
 * The business's kind (core.tenants.tenant_kind, lower case): platform_owner,
 * agency, agency_client or direct; null when it cannot be read.
 *
 * Google Business Profile (Brandon, 16 Nov 2026): "Intelligent Analytics I'll
 * connect it for them ... IDA Basic can help them get connected". A business an
 * agency serves (agency_client) is connected by its agency; every other kind
 * connects its own. Never throws.
 *
 * @param {string|null|undefined} tenantId
 * @param {{pool?: object}} [opts]
 * @returns {Promise<string|null>}
 */
export async function resolveTenantKind(tenantId, opts = {}) {
  const key = norm(tenantId);
  if (!key) return null;
  try {
    const pool = opts.pool || (await getPlatformPool());
    const r = await pool.request().input("tid", sql.UniqueIdentifier, key).query(AGENCY_LOOKUP_SQL);
    const kind = r?.recordset?.[0]?.tenant_kind;
    return kind ? String(kind).trim().toLowerCase() : null;
  } catch (e) {
    console.error(`[agency] tenant kind lookup failed for ${key}: ${e?.message}`);
    return null;
  }
}

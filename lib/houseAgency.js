// lib/houseAgency.js — the HOUSE AGENCY: the agency that serves a business
// which signed up on its own (public checkout), not through an agency.
//
// WHY (RB2, Brandon 10 Nov 2026): the platform is sold to agencies, and
// "Intelligent Analytics" is agency #1 on it. "For self service clients they
// get sent to Intelligent Analytics because they didn't come through an
// agency, everyone else goes through their agency for tickets and projects."
// So a public sign-up is stamped tenant_kind='agency_client' with
// provider_tenant_id = the house agency, exactly the shape POST
// /admin/onboard-client writes for an agency's own client.
//
// THE SETTING: HOUSE_AGENCY_TENANT_ID (app setting), read by lib/agency.js.
// Unset → Intelligent Analytics (HOUSE_AGENCY_TENANT_ID_DEFAULT), so
// nothing has to be configured for today's behaviour. A different house
// agency is a settings change. "none" (or "off") keeps the pre-RB2 behaviour:
// the sign-up stays 'direct' with no provider.
//
// SAFETY: a paid sign-up must never fail over the parent stamp. If the
// configured id is malformed, is not in core.tenants, or is not an agency
// (tenant_kind platform_owner | agency), the caller gets null and the tenant
// is created 'direct' — which lib/agency.js resolves to the house agency,
// i.e. exactly the behaviour before this change. NEVER THROWS.
//
// Kept identical in oliver-api and arion-api (both create self-serve
// tenants). Change both together.

import sql from "mssql";
import { houseAgencyTenantId as configuredHouseAgencyId, AGENCY_KINDS } from "./agency.js";

const GUID_RE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const OFF_VALUES = new Set(["none", "off", "direct"]);

/** The configured house agency id, UPPERCASE, or null when switched off. */
export function houseAgencyTenantId(env = process.env) {
  const raw = String(env?.HOUSE_AGENCY_TENANT_ID ?? "").trim();
  if (OFF_VALUES.has(raw.toLowerCase())) return null;
  return configuredHouseAgencyId(env);
}

export const HOUSE_AGENCY_KIND_SQL =
  "SELECT TOP 1 tenant_kind FROM core.tenants WHERE tenant_id = @tid";

/**
 * The provider to stamp on a new self-serve tenant, or null to leave it
 * 'direct'. `pool` must be the iadm_platform pool (core.tenants lives there).
 *
 * @returns {Promise<string|null>} UPPERCASE GUID or null. Never rejects.
 */
export async function resolveHouseAgencyForSignup(pool, { env = process.env, log = console } = {}) {
  const id = houseAgencyTenantId(env);
  if (!id) return null;
  if (!GUID_RE.test(id)) {
    log.warn?.(`[house-agency] HOUSE_AGENCY_TENANT_ID is not a GUID — sign-up stays direct`);
    return null;
  }
  try {
    const r = await pool.request()
      .input("tid", sql.UniqueIdentifier, id)
      .query(HOUSE_AGENCY_KIND_SQL);
    const kind = String(r?.recordset?.[0]?.tenant_kind || "").trim().toLowerCase();
    if (!AGENCY_KINDS.has(kind)) {
      log.warn?.(`[house-agency] ${id} is ${kind ? `'${kind}'` : "not in core.tenants"}, not an agency — sign-up stays direct`);
      return null;
    }
    return id;
  } catch (e) {
    log.warn?.(`[house-agency] lookup failed — sign-up stays direct: ${e?.message || e}`);
    return null;
  }
}

/** The tenant_kind / provider pair a self-serve INSERT writes. */
export function selfServeKindFor(houseAgencyId) {
  return houseAgencyId
    ? { tenantKind: "agency_client", providerTenantId: houseAgencyId }
    : { tenantKind: "direct", providerTenantId: null };
}

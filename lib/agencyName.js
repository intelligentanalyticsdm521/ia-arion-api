// lib/agencyName.js — the NAME of the agency serving a business, from data.
//
// WHY (Brandon, 12 Nov 2026; defect 13 Nov 2026): "Intelligent Analytics is an
// AGENCY (agency #1), whose name must come from data, not code." Consulting
// email signatures, the founder's "acting as" attribution, the onboarding
// welcome and the consultant tag on audit rows all printed the words
// "Intelligent Analytics" from code, so a client of any other agency (and the
// fictional house agency on UAT) read IA's name.
//
// THE NAME: the agency that serves the business (lib/agency.js
// resolveAgencyTenantId: an agency is its own, an agency's client is its
// provider's, a self-serve business is the house agency's), named by the ONE
// business identity chain (lib/businessIdentityClient.js -> platform-api GET
// /internal/business-identity/:id). On production the house agency's row is
// Intelligent Analytics, so production reads exactly what it read before.
//
// NEVER THROWS. When the agency cannot be told, or the identity has no
// recorded name, the answer is the neutral "Your Service Provider", the same
// last resort every identity client uses. Never "Intelligent Analytics".
//
// Kept identical in oliver-api and arion-api lib/agencyName.js. Change both together.

import { resolveAgencyTenantId } from "./agency.js";
import { getBusinessIdentity, NEUTRAL_BUSINESS_NAME } from "./businessIdentityClient.js";

export { NEUTRAL_BUSINESS_NAME };

/** A display name, or the neutral one. PURE. */
export function nameOrNeutral(name) {
  const n = String(name ?? "").trim();
  return n || NEUTRAL_BUSINESS_NAME;
}

/**
 * The name of an AGENCY tenant (the id is the agency itself). Never throws.
 * @param {string|null|undefined} agencyTenantId
 * @param {{identityOf?: Function}} [deps] test seam
 */
export async function agencyNameOf(agencyTenantId, deps = {}) {
  if (!agencyTenantId) return NEUTRAL_BUSINESS_NAME;
  try {
    const identity = await (deps.identityOf || getBusinessIdentity)(agencyTenantId);
    return nameOrNeutral(identity?.display_name);
  } catch {
    return NEUTRAL_BUSINESS_NAME;
  }
}

/**
 * The name of the agency SERVING a business (the business may be the agency
 * itself). Never throws.
 * @param {string|null|undefined} tenantId
 * @param {{agencyOf?: Function, identityOf?: Function}} [deps] test seam
 */
export async function agencyNameFor(tenantId, deps = {}) {
  if (!tenantId) return NEUTRAL_BUSINESS_NAME;
  let agencyId = null;
  try {
    agencyId = await (deps.agencyOf || resolveAgencyTenantId)(tenantId);
  } catch {
    agencyId = null;
  }
  return agencyNameOf(agencyId, deps);
}

/** "<agency> — <person>": the attribution an agency member's action carries. PURE. */
export function agencyAttribution(agencyName, person) {
  return `${nameOrNeutral(agencyName)} — ${String(person || "").trim() || "operator"}`;
}

export default { agencyNameOf, agencyNameFor, agencyAttribution, nameOrNeutral, NEUTRAL_BUSINESS_NAME };

/**
 * The consultant tag stamped on rows an agency member writes inside a client's
 * business (req.consultantOrg; columns are NVARCHAR(100)): the name of the
 * agency serving that client, which issued the grant (lib/agencyScope.js
 * GRANT_SERVES_CLIENT_SQL). Never throws.
 */
export async function consultantOrgFor(clientTenantId, deps = {}) {
  return (await agencyNameFor(clientTenantId, deps)).slice(0, 100);
}

// Notes written before 13 Nov 2026 carry the old hard-coded attribution; they
// are still the agency's own notes. An identifier for stored rows, never shown
// by itself.
export const LEGACY_AGENCY_ATTRIBUTION_PREFIX = "Intelligent Analytics —";

/** True when a stored author name is an agency member's attribution ("<agency> — <person>"). PURE. */
export function isAgencyAttribution(displayName, agencyName) {
  const d = String(displayName ?? "");
  if (!d) return false;
  if (d.startsWith(LEGACY_AGENCY_ATTRIBUTION_PREFIX)) return true;
  const a = String(agencyName ?? "").trim();
  return !!a && d.startsWith(`${a} — `);
}

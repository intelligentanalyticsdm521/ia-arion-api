// lib/agencyScope.js — "may THIS agency act on THAT business?" (RB3, 10 Nov 2026)
//
// WHY THIS EXISTS
// ────────────────────────────────────────────────────────────────────────────
// Brandon, 10 Nov 2026: the platform is sold to agencies; Intelligent
// Analytics is agency #1; "everyone else goes through their agency for
// tickets and projects." A second agency must never see, change, cancel or
// enter another agency's clients.
//
// Before this module the onboarding wizard routes (routes/admin/
// onboardClient.js) proved only that the CALLER is an agency
// (isAgencyCaller). Every route that then took a tenant id from the request
// (?tenant_id, body.tenant_id, /:tenantId) acted on it with no check that it
// was the caller's client, the in-progress list read every business created in
// 90 days, and the reuse path of POST /admin/onboard-client carried on with an
// existing business even when its claim was refused because another agency
// owned it. With one agency (Intelligent Analytics) none of this was
// reachable; with two it is the whole security boundary.
//
// THE RULE (mirrors lib/agency.js resolveAgencyTenantId, so "who serves this
// business" has one answer everywhere):
//   serving agency of a business =
//     platform_owner | agency  → itself
//     agency_client            → its provider_tenant_id (NULL → nobody: refused)
//     direct / anything else   → the HOUSE AGENCY (Intelligent Analytics)
//
//   OWNER SPLIT (10 Nov 2026): the parameter is still called platformOwnerId
//   (and @platform_owner in GRANT_SERVES_CLIENT_SQL) but its value is the
//   house agency, lib/agency.js houseAgencyTenantId(): IDA, the platform
//   owner, serves no businesses. A NULL grant provider reads the same way.
//
//   purpose 'manage' (read, save, finish, resend, cancel, enter, list):
//     allowed when the business IS the caller (an agency's own setup), or the
//     caller is the business's serving agency. An agency or the platform owner
//     as a TARGET is never manageable by another agency.
//   purpose 'claim' (the reuse path of POST /admin/onboard-client):
//     everything 'manage' allows. An unclaimed self-serve business
//     (tenant_kind 'direct' with no provider) is claimable by the HOUSE agency
//     only (question 4, 16 Nov 2026); another agency is refused. Never the
//     caller itself.
//
// Byte-identical today: every client is agency_client of Intelligent
// Analytics or direct (served by the platform owner = Intelligent Analytics),
// and Intelligent Analytics is the only agency.
//
// Refusals answer 404 "not one of your clients" — never 403 with the other
// agency's name, so one agency cannot probe for another agency's clients.
//
// Kept identical in oliver-api and arion-api (GRANT_SERVES_CLIENT_SQL is used
// by both repos' access middleware). Change both together.

import sql from "mssql";
import { houseAgencyTenantId, AGENCY_KINDS } from "./agency.js";

function norm(v) {
  const s = String(v ?? "").trim();
  return s ? s.toUpperCase() : null;
}

/**
 * The agency that serves `row` (a core.tenants row with tenant_id,
 * tenant_kind, provider_tenant_id). UPPERCASE GUID, or null when row is empty.
 */
export function servingAgencyOf(row, platformOwnerId = houseAgencyTenantId()) {
  const id = norm(row?.tenant_id);
  if (!id) return null;
  const kind = String(row?.tenant_kind || "").trim().toLowerCase();
  const po = norm(platformOwnerId);
  if (AGENCY_KINDS.has(kind)) return id;
  if (kind === "agency_client") return norm(row?.provider_tenant_id) || null;
  return po;
}

/**
 * The decision, pure. Returns { ok: true, why } or { ok: false, why }.
 *
 * @param {{callerTenantId: string, target: object|null, purpose?: 'manage'|'claim'|'read', platformOwnerId?: string, houseAgencyId?: string}} a
 */
export function clientScopeDecision({ callerTenantId, target, purpose = "manage", platformOwnerId = houseAgencyTenantId(), houseAgencyId = houseAgencyTenantId() }) {
  const caller = norm(callerTenantId);
  if (!caller) return { ok: false, why: "no_caller" };
  const tid = norm(target?.tenant_id);
  if (!tid) return { ok: false, why: "not_found" };
  const kind = String(target?.tenant_kind || "").trim().toLowerCase();
  const provider = norm(target?.provider_tenant_id);

  if (tid === caller) {
    // An agency setting up its own business (the founder self-onboard path).
    // It can never CLAIM itself as its own client.
    return purpose === "claim" ? { ok: false, why: "self_claim" } : { ok: true, why: "own_business" };
  }
  // READ only (D-PROD-1120-SETUP-CARD-IDA-REFUSED, 20 Nov 2026): the platform
  // owner's own business (IDA AI) is read by the house agency's founder, who
  // runs it from the same login (Command Center > Finish setup card asks for the
  // business he has open). Reading only: saving, finishing and cancelling keep
  // the rule below. Any other agency still gets nothing.
  if (purpose === "read" && kind === "platform_owner" && caller === norm(houseAgencyId)) {
    return { ok: true, why: "platform_owner_read" };
  }
  // Another agency (or the platform owner) is never a client of the caller.
  if (AGENCY_KINDS.has(kind)) return { ok: false, why: "target_is_agency" };

  if (servingAgencyOf(target, platformOwnerId) === caller) {
    return { ok: true, why: kind === "agency_client" ? "own_client" : "served_by_platform_owner" };
  }
  // Question 4 of MOCKUP_AGENCY_PLATFORM_2026-11-10 (16 Nov 2026, the Recommended
  // choice built while Brandon has not answered): an older self-serve business
  // with no agency is claimed only by the house agency (Intelligent Analytics),
  // which already serves it (the arm above). Another agency is refused, so no
  // agency can take a business that signed itself up by knowing its email.
  if (purpose === "claim" && kind === "direct" && !provider && caller === norm(platformOwnerId)) {
    return { ok: true, why: "unclaimed_self_serve" };
  }
  return { ok: false, why: "other_agency" };
}

export const CLIENT_SCOPE_ROW_SQL =
  "SELECT TOP 1 tenant_id, tenant_kind, provider_tenant_id FROM core.tenants WHERE tenant_id = @tid";

const GUID_RE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;

/** Read the scope row for one business from iadm_platform. null when absent or not a GUID. */
export async function loadScopeRow(pool, tenantId) {
  const id = norm(tenantId);
  if (!id || !GUID_RE.test(id)) return null;
  const r = await pool.request().input("tid", sql.UniqueIdentifier, id).query(CLIENT_SCOPE_ROW_SQL);
  return r?.recordset?.[0] || null;
}

export const NOT_YOUR_CLIENT_BODY = Object.freeze({
  error: "client_not_found",
  message: "That business isn't one of your clients.",
});

/**
 * Express middleware: the business named by `pick(req)` must be in the
 * caller's scope (purpose 'manage'). Mount after requireFounder (which needs
 * attachAgencyContext). A missing id is left to the handler's own 400.
 *
 * @param {(req) => any} pick       where the target id lives on the request
 * @param {{getPool?: () => Promise<object>, platformOwnerId?: () => string}} [deps]
 */
export function requireClientInScope(pick, deps = {}, purpose = "manage") {
  return async function clientInScope(req, res, next) {
    const raw = String(pick(req) ?? "").trim();
    if (!raw || raw.toLowerCase() === "self") return next();
    try {
      const pool = deps.getPool ? await deps.getPool() : await (await import("../db/platformPool.js")).getPlatformPool();
      const row = await loadScopeRow(pool, raw);
      const d = clientScopeDecision({
        callerTenantId: req.tenant?.tenantId,
        target: row,
        purpose,
        platformOwnerId: deps.platformOwnerId ? deps.platformOwnerId() : houseAgencyTenantId(),
        houseAgencyId: deps.houseAgencyId ? deps.houseAgencyId() : houseAgencyTenantId(),
      });
      if (!d.ok) {
        console.warn(`[agency-scope] refused caller=${req.tenant?.tenantId} target=${raw} why=${d.why} path=${req.path}`);
        return res.status(404).json(NOT_YOUR_CLIENT_BODY);
      }
      req.clientScope = d.why;
      return next();
    } catch (e) {
      // Fail CLOSED: this is a security boundary, not a send. A refused click
      // can be retried; a leaked client cannot be taken back.
      console.error(`[agency-scope] lookup failed for ${raw}: ${e?.message || e}`);
      return res.status(503).json({ error: "scope_unavailable", message: "We couldn't confirm this business right now. Try again in a moment." });
    }
  };
}

/**
 * SQL predicate for "these core.tenants rows (alias t) are served by @agency".
 * Used to filter lists (the onboarding in-progress list). Needs @agency and
 * @platform_owner bound as UNIQUEIDENTIFIER.
 */
export const SERVED_BY_AGENCY_SQL = `(
      CASE WHEN t.tenant_kind IN ('platform_owner','agency') THEN t.tenant_id
           WHEN t.tenant_kind = 'agency_client' THEN COALESCE(t.provider_tenant_id, @platform_owner)
           ELSE @platform_owner END) = @agency
  AND t.tenant_kind NOT IN ('platform_owner','agency')`;

/**
 * SQL predicate appended to a core.consultant_grant lookup (the grant table
 * aliased `g`): the grant counts only when it was issued
 * by the agency that serves the client TODAY. A grant written by agency B on
 * agency A's client, or a grant left over after a client moved agencies, opens
 * nothing. A grant with no provider (hand-written before migration 138's
 * backfill) is read as the platform owner's. Needs @platform_owner bound.
 */
export const GRANT_SERVES_CLIENT_SQL = `
             AND COALESCE(g.provider_tenant_id, @platform_owner) = (
                   SELECT TOP 1 CASE WHEN c.tenant_kind IN ('platform_owner','agency') THEN c.tenant_id
                                     WHEN c.tenant_kind = 'agency_client' THEN COALESCE(c.provider_tenant_id, @platform_owner)
                                     ELSE @platform_owner END
                     FROM core.tenants c WHERE c.tenant_id = g.client_tenant_id)`;

/**
 * Who may be GIVEN a grant (issuance guard; no route writes grants yet, the
 * team screen is waiting on its mockup). Pure.
 *   - the client must be served by the issuing agency (clientScopeDecision,
 *     purpose 'manage', and not the agency itself);
 *   - the consultant must be an active member of the issuing agency.
 */
export function grantIssueDecision({ agencyTenantId, clientRow, consultantIsAgencyMember, platformOwnerId = houseAgencyTenantId() }) {
  const agency = norm(agencyTenantId);
  if (norm(clientRow?.tenant_id) === agency) return { ok: false, why: "own_business" };
  const d = clientScopeDecision({ callerTenantId: agency, target: clientRow, purpose: "manage", platformOwnerId });
  if (!d.ok) return d;
  if (!consultantIsAgencyMember) return { ok: false, why: "consultant_not_in_agency" };
  return { ok: true, why: d.why };
}

// ── Lists: keep only the caller's own clients (16 Nov 2026) ─────────────────
// The consulting Clients list (GET /consulting/projects?clients_nav=1) is read
// from iadm_services, whose rows do not say which agency serves a business.
// Its business ids are checked here against iadm_platform core.tenants with
// the same decision as every wizard route (purpose 'manage'). A row with no
// business id (a CRM contact of the caller's own project) is kept: the query
// already scopes those to the caller.
export const SCOPE_ROWS_SQL =
  "SELECT tenant_id, tenant_kind, provider_tenant_id FROM core.tenants " +
  "WHERE tenant_id IN (SELECT TRY_CAST([value] AS UNIQUEIDENTIFIER) FROM OPENJSON(@ids))";

/**
 * @param {object} pool  iadm_platform pool
 * @param {string} agencyTenantId  the caller (an agency)
 * @param {Array<{tenant_id?: string|null}>} rows
 * @returns {Promise<Array>} the rows the agency may see. Throws when the lookup
 *   fails, so the caller refuses (never a list it could not check).
 */
export async function keepServedClients(pool, agencyTenantId, rows, platformOwnerId = houseAgencyTenantId()) {
  const caller = norm(agencyTenantId);
  if (!caller) return [];
  const list = Array.isArray(rows) ? rows : [];
  const ids = [...new Set(list.map((r) => norm(r?.tenant_id)).filter((id) => id && GUID_RE.test(id)))];
  const byId = new Map();
  if (ids.length) {
    const r = await pool.request().input("ids", sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(SCOPE_ROWS_SQL);
    for (const row of r?.recordset || []) byId.set(norm(row.tenant_id), row);
  }
  return list.filter((row) => {
    const id = norm(row?.tenant_id);
    if (!id) return true;
    if (id === caller) return false;
    return clientScopeDecision({ callerTenantId: caller, target: byId.get(id) || null, purpose: "manage", platformOwnerId }).ok;
  });
}

// middleware/requireTenantMember.js — D-ARION-TENANT-MEMBERSHIP-MISSING (10 Dec 2026).
//
// tenantResolution trusts the caller-chosen x-tenant-key header (GUID or NAME) and never asks
// whether the signed-in person belongs to that business. Routes mounted with only
// requireAuth + tenantResolution (/argus, /onboarding/runner, /onboarding/google-oauth,
// /onboarding/bing-oauth) therefore let any signed-in user act on any business.
//
// This is the MEMBERSHIP half of requireArionAccess WITHOUT the ARION-service entitlement, role
// and product gates, so /argus still works for a business that has no ARION. It admits exactly
// who requireArionAccess admits for membership: a member of the business, the founder platform
// role, or an agency user holding a grant from the agency that serves that client. Everyone else
// gets 403. Mount AFTER tenantResolution. Keep the two SQL arms in step with requireArionAccess.js.
import sql from "mssql";
import { getPlatformPool } from "../db/platformPool.js";
import { houseAgencyTenantId } from "../lib/agency.js";
import { founderRoleExistsSql } from "../lib/founderClient.js";
import { GRANT_SERVES_CLIENT_SQL } from "../lib/agencyScope.js";
import { resolvePlatformUser } from "./requireArionAccess.js";

export function createRequireTenantMember(deps = {}) {
  const getPool = deps.getPool || getPlatformPool;
  const resolveUser = deps.resolveUser || resolvePlatformUser;
  const platformOwner = deps.houseAgencyTenantId || houseAgencyTenantId;

  return async function requireTenantMember(req, res, next) {
    try {
      const tenantId = req.tenant?.tenantId;
      if (!tenantId) {
        return res.status(400).json({ error: "business_not_resolved", details: "We couldn't tell which business you're working in. Reload the page, or sign out and sign in again." });
      }
      const pool = await getPool();
      const user = await resolveUser(pool, req.auth);
      if (!user?.user_id) {
        return res.status(403).json({ error: "Not authorized", details: "We could not find your account. Sign out and sign in again; if this keeps happening, ask an admin on your team to invite you." });
      }

      const membership = await pool
        .request()
        .input("tenant_id", sql.UniqueIdentifier, tenantId)
        .input("user_id", sql.UniqueIdentifier, user.user_id)
        .query(`
          SELECT TOP 1 tu.tenant_user_id, tu.tenant_id AS matched_tenant_id
          FROM core.tenant_users tu
          WHERE tu.user_id = @user_id
            AND (tu.status IS NULL OR tu.status = 'active')
            AND (tu.tenant_id = @tenant_id
                 OR ${founderRoleExistsSql("@user_id")})
          ORDER BY CASE WHEN tu.tenant_id = @tenant_id THEN 0 ELSE 1 END, tu.tenant_id;
        `);
      const row = membership.recordset[0];
      let allowed = !!row;
      let founderOrGrant = !!row && String(row.matched_tenant_id).toUpperCase() !== String(tenantId).toUpperCase();
      let actingAsConsultant = false;

      if (!allowed) {
        const grant = await pool
          .request()
          .input("tenant_id", sql.UniqueIdentifier, tenantId)
          .input("user_id", sql.UniqueIdentifier, user.user_id)
          .input("platform_owner", sql.UniqueIdentifier, platformOwner())
          .query(`
            SELECT TOP 1 g.consultant_grant_id
              FROM core.consultant_grant g
             WHERE g.consultant_user_id = @user_id
               AND g.client_tenant_id   = @tenant_id
               AND g.is_active          = 1
               AND (g.revoked_at IS NULL OR g.revoked_at > SYSUTCDATETIME())${GRANT_SERVES_CLIENT_SQL};
          `);
        if (grant.recordset[0]) { allowed = true; actingAsConsultant = true; founderOrGrant = true; }
      }

      if (!allowed) {
        return res.status(403).json({ error: "Not authorized", details: "You are not a member of this business. Ask an admin on your team to invite you." });
      }
      req.isFounderActingOnClient = founderOrGrant;
      req.actingAsConsultant = actingAsConsultant;
      return next();
    } catch (err) {
      console.error("[requireTenantMember] error:", err);
      return res.status(500).json({ error: "Failed to authorize", details: "We couldn't check your access just now. Please try again in a minute." });
    }
  };
}

export const requireTenantMember = createRequireTenantMember();

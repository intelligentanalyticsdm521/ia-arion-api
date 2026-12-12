import sql from "mssql";
import { getPlatformPool } from "../db/platformPool.js";
import { houseAgencyTenantId } from "../lib/agency.js";
import { founderRoleExistsSql } from "../lib/founderClient.js";
import { GRANT_SERVES_CLIENT_SQL } from "../lib/agencyScope.js";
import { consultantOrgFor } from "../lib/agencyName.js";
import { getEmailFromClaims, getExternalSubject } from "../lib/claims.js";

async function getIdentityProviderId(platformPool, providerKey) {
  const result = await platformPool
    .request()
    .input("provider_key", sql.NVarChar(100), providerKey)
    .query(`
      SELECT TOP 1 identity_provider_id
      FROM core.identity_providers
      WHERE provider_key = @provider_key
        AND is_active = 1;
    `);

  return result.recordset[0]?.identity_provider_id || null;
}

export async function resolvePlatformUser(platformPool, claims) {
  const providerKey = (process.env.AUTH_PROVIDER_KEY || "external_entra").trim();
  const identityProviderId = await getIdentityProviderId(platformPool, providerKey);
  if (!identityProviderId) {
    throw new Error("Identity provider not configured (core.identity_providers missing provider_key)");
  }

  const externalSubject = getExternalSubject(claims);
  const email = getEmailFromClaims(claims);

  const request = platformPool
    .request()
    .input("identity_provider_id", sql.UniqueIdentifier, identityProviderId)
    .input("external_subject", sql.NVarChar(400), externalSubject)
    .input("email", sql.NVarChar(320), email);

  const result = await request.query(`
    SELECT TOP 1 user_id, email, first_name, last_name, full_name
    FROM core.users
    WHERE (
      @external_subject IS NOT NULL
      AND identity_provider_id = @identity_provider_id
      AND external_subject = @external_subject
    )
    OR (
      @email IS NOT NULL
      AND LOWER(email) = LOWER(@email)
    );
  `);

  return result.recordset[0] || null;
}

export async function requireArionAccess(req, res, next) {
  try {
    const tenantId = req.tenant?.tenantId;
    if (!tenantId) {
      return res.status(400).json({ error: "business_not_resolved", details: "We couldn't tell which business you're working in. Reload the page, or sign out and sign in again." });
    }

    const platformPool = await getPlatformPool();
    const user = await resolvePlatformUser(platformPool, req.auth);

    if (!user?.user_id) {
      return res.status(403).json({ error: "Not authorized", details: "We could not find your account. Sign out and sign in again; if this keeps happening, ask an admin on your team to invite you." });
    }

    // Membership check accepts EITHER direct membership in the target tenant
    // OR membership in the founder tenant (iadm). The founder can operate on
    // any client tenant by setting x-tenant-key. Audit columns still stamp
    // the founder's identity.
    // OWNER SPLIT (10 Nov 2026): the "operate on any business" arm is the
    // PERSON's founder platform role (platform-api lib/founder.js; SQL form in
    // lib/founderClient.js founderRoleExistsSql), never membership of
    // Intelligent Analytics or of a platform_owner business. An IA team member
    // without the role reaches only their own businesses and their grants.
    // P1-2 (Agency Foundation) — DUAL-READ window. Accept EITHER the legacy
    // FOUNDER_TENANT_ID arm OR the generalized `tenant_kind='platform_owner'`
    // arm. IA is BOTH today (byte-identical); the platform_owner arm only adds
    // forward-compat. Logs which arm fired before P1-3 removes the GUID arm.
    const membership = await platformPool
      .request()
      .input("tenant_id", sql.UniqueIdentifier, tenantId)
      .input("user_id", sql.UniqueIdentifier, user.user_id)
      .query(`
        SELECT TOP 1 tu.tenant_user_id, tu.tenant_id AS matched_tenant_id,
               t.tenant_kind AS matched_kind, t.provider_tenant_id AS matched_provider
        FROM core.tenant_users tu
        JOIN core.tenants t ON t.tenant_id = tu.tenant_id
        WHERE tu.user_id = @user_id
          AND (tu.status IS NULL OR tu.status = 'active')
          AND (tu.tenant_id = @tenant_id
               OR ${founderRoleExistsSql("@user_id")})
        ORDER BY CASE WHEN tu.tenant_id = @tenant_id THEN 0
                      WHEN t.tenant_kind IN ('platform_owner','agency') THEN 1
                      ELSE 2 END, tu.tenant_id;
      `);

    const row = membership.recordset[0];
    let tenantUserId = row?.tenant_user_id || null;
    const matchedTenantUpper = row ? String(row.matched_tenant_id).toUpperCase() : null;
    const targetUpper = String(tenantId).toUpperCase();
    // A row for a business other than the target can only come from the
    // founder-role arm above.
    let isFounderActingOnClient = !!row && matchedTenantUpper !== targetUpper;
    let actingAsConsultant = false;
    if (isFounderActingOnClient) {
      console.log(`[access-founder:arion] user=${user.user_id} target=${tenantId} arm=founder_role`);
    }

    // 2026-06-27 — consultant_grant fallback. IA team members consulting on
    // client tenants get access via core.consultant_grant. See memory:
    // consultant-grant-model.
    if (!tenantUserId) {
      const grant = await platformPool
        .request()
        .input("tenant_id", sql.UniqueIdentifier, tenantId)
        .input("user_id", sql.UniqueIdentifier, user.user_id)
        // RB3 (10 Nov 2026): a grant opens a business only when the agency
        // that serves the business TODAY issued it (lib/agencyScope.js).
        .input("platform_owner", sql.UniqueIdentifier, houseAgencyTenantId())
        .query(`
          SELECT TOP 1 g.consultant_grant_id, g.role_key, g.access_level
            FROM core.consultant_grant g
           WHERE g.consultant_user_id = @user_id
             AND g.client_tenant_id   = @tenant_id
             AND g.is_active          = 1
             AND (g.revoked_at IS NULL OR g.revoked_at > SYSUTCDATETIME())${GRANT_SERVES_CLIENT_SQL};
        `);
      if (grant.recordset[0]) {
        actingAsConsultant = true;
        isFounderActingOnClient = true;
      }
    }

    if (!tenantUserId && !actingAsConsultant) {
      return res.status(403).json({ error: "Not authorized", details: "You are not a member of this business. Ask an admin on your team to invite you." });
    }
    req.isFounderActingOnClient = isFounderActingOnClient;
    req.actingAsConsultant = actingAsConsultant;
    // The agency serving this business (it issued the grant), named from data
    // (lib/agencyName.js), never a hard-coded agency name (defect 13 Nov 2026).
    req.consultantOrg = actingAsConsultant ? await consultantOrgFor(tenantId) : null;
    // P1-3 (Agency Foundation) — generalized provider context (byte-identical
    // today; forward-compatible for multi-agency).
    req.isProvider = row?.matched_kind === "platform_owner" || row?.matched_kind === "agency";
    req.actorProviderTenantId = row?.matched_provider || null;
    // P1-4 (Agency Foundation) — provider catalog scope (mirror of oliver-api;
    // arion-api has no consulting catalog reads today but keeps the stamp
    // identical to avoid mirror-file drift). See requireOliverAccess.js.
    req.actorProviderScopeTenantId = req.isProvider
      ? (row?.matched_tenant_id || null)
      : (row?.matched_provider || null);

    const serviceKey = (process.env.ARION_SERVICE_KEY || "arion").trim();
    const entitlement = await platformPool
      .request()
      .input("tenant_id", sql.UniqueIdentifier, tenantId)
      .input("service_key", sql.NVarChar(100), serviceKey)
      .query(`
        SELECT TOP 1 s.service_id, s.service_key, s.name
        FROM core.tenant_services ts
        JOIN core.services s
          ON s.service_id = ts.service_id
        WHERE ts.tenant_id = @tenant_id
          AND ts.is_enabled = 1
          AND s.is_active = 1
          AND LOWER(s.service_key) = LOWER(@service_key);
      `);

    const service = entitlement.recordset[0] || null;
    if (!service) {
      // SCOPE_ACCESS_FOLLOWS_SUBSCRIPTION_2026-10-07 F9 — words a business owner
      // reads, never "tenant". `error` stays the sentence (callers show it).
      return res.status(403).json({ error: "ARION isn't part of this business's plan." });
    }

    // ── Tier 3-3a (roles enforcement, 2026-07-04) — BYTE-SAFE primitive ──
    // Mirror of requireOliverAccess.js. Resolve the platform TENANT role
    // (core.tenant_user_role: admin|user|read_only) + the per-user product gate
    // (core.tenant_user_product_access, product_key='arion'). Both default to
    // admin/allow when no row exists → byte-identical for every existing user.
    // Founder/consultant acting on a client has no row → admin + full access.
    // FAIL-OPEN on any error so a transient DB hiccup can never lock a tenant out.
    let tenantRole = "admin";
    let productDenied = false;
    // true = the role could not be read at all, so a refused write is a
    // transient failure of ours and never the owner's own account being
    // read-only. The two say different things on screen.
    let roleUnknown = false;
    try {
      const roleR = await platformPool
        .request()
        .input("tenant_id", sql.UniqueIdentifier, tenantId)
        .input("user_id", sql.UniqueIdentifier, user.user_id)
        .query(`
          SELECT
            (SELECT TOP 1 role FROM core.tenant_user_role
               WHERE tenant_id = @tenant_id AND user_id = @user_id) AS role,
            (SELECT TOP 1 can_access FROM core.tenant_user_product_access
               WHERE tenant_id = @tenant_id AND user_id = @user_id
                 AND product_key = 'arion') AS can_access;
        `);
      const rr = roleR.recordset[0] || {};
      if (rr.role === "user" || rr.role === "read_only") tenantRole = rr.role;
      if (rr.can_access === false || rr.can_access === 0) productDenied = true;
    } catch (e) {
      // FAIL TO READ-ONLY, NOT TO ADMIN (2026-10-08; the same fix FORGE took on
      // 2026-09-30, forge-api middleware/requireForgeAccess.js). This used to
      // grant admin when the role read FAILED, so a transient database error
      // handed whoever was asking the right to write. Reads still work - a
      // hiccup must never lock a paying business out of looking at its own
      // data - but a write waits until we can actually check.
      //
      // This is NOT the same thing as the no-row default above, which is
      // deliberately admin so existing users keep working. Here the question
      // was asked and could not be answered.
      console.warn("[requireArionAccess] role/product read failed; refusing writes until it can be read:", e.message);
      tenantRole = "read_only";
      productDenied = false;
      roleUnknown = true;
    }
    // AN AGENCY IS A USER, NOT AN ADMIN (Brandon 28 Oct 2026: "the consulting should only be able
    // to add work not adjust billing, profile or anything like that. Think of it as a user and not
    // an admin."). The founder or a consultant working in a client's business has no role row, so
    // it read admin; it is capped at user, so ARION's admin-only config (integrations, Google and
    // Bing connect, plugin config, SEO reconfigure) is refused while content work goes through.
    if (isFounderActingOnClient && tenantRole === "admin") tenantRole = "user";
    req.tenantRole = tenantRole;
    if (productDenied && !isFounderActingOnClient) {
      return res.status(403).json({
        error: "product_access_denied",
        details: "Your account has not been granted access to ARION for this business.",
      });
    }
    const isMutation = !["GET", "HEAD", "OPTIONS"].includes((req.method || "GET").toUpperCase());
    if (tenantRole === "read_only" && isMutation && !isFounderActingOnClient) {
      if (roleUnknown) {
        return res.status(503).json({
          error: "access_check_unavailable",
          details: "We couldn't check your access just now, so nothing was changed. Please try again in a minute.",
        });
      }
      return res.status(403).json({
        error: "read_only",
        details: "Your account has read-only access to this business.",
      });
    }

    req.platformUser = {
      userId: user.user_id,
      tenantUserId,
      email: user.email,
      displayName: user.full_name,
    };
    req.service = {
      serviceId: service.service_id,
      serviceKey: service.service_key,
      name: service.name,
    };

    return next();
  } catch (err) {
    console.error("[requireArionAccess] error:", err);
    // A sentence, never the exception: this used to return the SQL driver's
    // own text to the screen.
    return res.status(500).json({
      error: "Failed to authorize ARION access",
      details: "We couldn't check your access just now. Please try again in a minute.",
    });
  }
}

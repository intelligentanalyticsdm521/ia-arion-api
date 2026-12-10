// D-ARION-TENANT-MEMBERSHIP-MISSING (10 Dec 2026). /argus and the three /onboarding runner/oauth
// mounts had requireAuth + tenantResolution but no membership check, so a signed-in user of
// business A could send x-tenant-key = business B (GUID or NAME) and act on B.
// Fake platform pool only; nothing here touches a database.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import express from "express";
import { createRequireTenantMember } from "../middleware/requireTenantMember.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const A = "AAAAAAAA-0000-4000-8000-00000000000A";
const B = "BBBBBBBB-0000-4000-8000-00000000000B";
const BY_KEY = { [B.toLowerCase()]: B, "business b": B, [A.toLowerCase()]: A, "business a": A };

// who: { userId, memberOf:[tenantIds], founder, grants:[clientIds] }
function appFor(who) {
  const pool = {
    request() {
      const inputs = {};
      const r = {
        input(n, _t, v) { inputs[n] = v; return r; },
        async query(q) {
          if (/core\.tenant_users/.test(q)) {
            const t = String(inputs.tenant_id).toUpperCase();
            if (who.memberOf.includes(t)) return { recordset: [{ tenant_user_id: "tu", matched_tenant_id: t }] };
            if (who.founder && /platform_role|founder/i.test(q)) return { recordset: [{ tenant_user_id: "tu", matched_tenant_id: who.memberOf[0] || A }] };
            return { recordset: [] };
          }
          if (/consultant_grant/.test(q)) {
            return { recordset: who.grants.includes(String(inputs.tenant_id).toUpperCase()) ? [{ consultant_grant_id: "g" }] : [] };
          }
          return { recordset: [] };
        },
      };
      return r;
    },
  };
  const mw = createRequireTenantMember({ getPool: async () => pool, resolveUser: async () => ({ user_id: who.userId }), houseAgencyTenantId: () => A });
  const app = express();
  // Stands in for requireAuth + tenantResolution (resolves GUID or name, never checks membership).
  const resolve = (req, _res, next) => {
    const id = BY_KEY[String(req.header("x-tenant-key") || "").trim().toLowerCase()];
    req.tenant = { tenantId: id };
    req.auth = { sub: "x" };
    next();
  };
  for (const p of ["/argus", "/onboarding/runner", "/onboarding/google-oauth", "/onboarding/bing-oauth"]) {
    app.use(p, resolve, mw, (_req, res) => res.json({ reached: true }));
  }
  return app;
}
async function call(app, p, key) {
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, r));
  try {
    return await new Promise((resolve, reject) => {
      const req = http.request({ port: srv.address().port, path: p, headers: { "x-tenant-key": key } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
      req.on("error", reject); req.end();
    });
  } finally { srv.close(); }
}
const PATHS = ["/argus/credits", "/onboarding/runner/x", "/onboarding/google-oauth/x", "/onboarding/bing-oauth/x"];

test("a user of business A is refused business B by GUID and by name on all four mounts", async () => {
  const app = appFor({ userId: "u1", memberOf: [A], founder: false, grants: [] });
  for (const p of PATHS) for (const key of [B, B.toLowerCase(), "Business B"]) {
    assert.equal(await call(app, p, key), 403, `${p} key=${key}`);
  }
});

test("a member of the business gets through (GUID and name)", async () => {
  const app = appFor({ userId: "u2", memberOf: [B], founder: false, grants: [] });
  for (const p of PATHS) for (const key of [B, "Business B"]) assert.equal(await call(app, p, key), 200, `${p} ${key}`);
});

test("the founder platform role gets through to any business", async () => {
  const app = appFor({ userId: "u3", memberOf: [A], founder: true, grants: [] });
  for (const p of PATHS) assert.equal(await call(app, p, B), 200, p);
});

test("an agency user serving the client (grant) gets through; without the grant, 403", async () => {
  const withGrant = appFor({ userId: "u4", memberOf: [A], founder: false, grants: [B] });
  for (const p of PATHS) assert.equal(await call(withGrant, p, B), 200, p);
  const noGrant = appFor({ userId: "u5", memberOf: [A], founder: false, grants: [] });
  for (const p of PATHS) assert.equal(await call(noGrant, p, B), 403, p);
});

test("index.js: every mount with tenantResolution also has requireArionAccess or requireTenantMember", () => {
  const src = fs.readFileSync(path.join(ROOT, "index.js"), "utf8");
  const mounts = src.split(/\napp\.use\(/).slice(1).map((m) => m.split(/\n\);|\);\n/)[0]).filter((m) => /tenantResolution/.test(m));
  assert.ok(mounts.length >= 6, `expected the 6 tenantResolution mounts, saw ${mounts.length}`);
  for (const m of mounts) {
    assert.match(m, /requireArionAccess|requireTenantMember/, `open mount: ${m.slice(0, 80)}`);
    assert.ok(m.search(/tenantResolution/) < m.search(/requireArionAccess|requireTenantMember/), "membership must come after tenantResolution");
  }
  for (const p of ["/argus", "/onboarding/runner", "/onboarding/google-oauth", "/onboarding/bing-oauth"]) {
    assert.ok(mounts.some((m) => m.includes(`'${p}'`) && /requireTenantMember/.test(m)), `${p} lacks requireTenantMember`);
  }
});

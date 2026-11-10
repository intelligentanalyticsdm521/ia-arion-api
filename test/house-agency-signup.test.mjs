// test/house-agency-signup.test.mjs — RB2 (Brandon, 10 Nov 2026), arion-api half.
//
// A public ARION buyer (Stripe webhook → lib/coreTenants.js
// resolveTenantForBuyer) is stamped tenant_kind='agency_client' with
// provider_tenant_id = the HOUSE AGENCY (HOUSE_AGENCY_TENANT_ID, default the
// platform owner = Intelligent Analytics). Existing tenants — IA's own
// included — are matched and returned untouched.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { houseAgencyTenantId, resolveHouseAgencyForSignup, selfServeKindFor } from "../lib/houseAgency.js";
import { FOUNDER_TENANT_ID_DEFAULT } from "../lib/agency.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const IA = FOUNDER_TENANT_ID_DEFAULT;
const quiet = { warn() {} };

test("default house agency is Intelligent Analytics; off keeps direct", async () => {
  assert.equal(houseAgencyTenantId({}), IA);
  assert.equal(houseAgencyTenantId({ HOUSE_AGENCY_TENANT_ID: "none" }), null);
  const pool = { request() { const r = { input() { return r; }, async query() { return { recordset: [{ tenant_kind: "platform_owner" }] }; } }; return r; } };
  assert.equal(await resolveHouseAgencyForSignup(pool, { env: {}, log: quiet }), IA);
  const notAgency = { request() { const r = { input() { return r; }, async query() { return { recordset: [{ tenant_kind: "direct" }] }; } }; return r; } };
  assert.equal(await resolveHouseAgencyForSignup(notAgency, { env: {}, log: quiet }), null);
  assert.deepEqual(selfServeKindFor(null), { tenantKind: "direct", providerTenantId: null });
});

const SRC = read("lib/coreTenants.js");
const FN = SRC.slice(SRC.indexOf("export async function resolveTenantForBuyer"), SRC.indexOf("return { tenantId, source: 'created' };"));

test("the self-serve create stamps the house agency on the NEW tenant only", () => {
  assert.ok(FN.length > 0);
  assert.match(FN, /const houseAgencyId = await resolveHouseAgencyForSignup\(platformPool\);/);
  assert.match(FN, /\.input\('kind', sql\.NVarChar\(24\), selfServeKind\.tenantKind\)/);
  assert.match(FN, /\.input\('provider', sql\.UniqueIdentifier, selfServeKind\.providerTenantId\)/);
  assert.match(FN, /tenant_kind, provider_tenant_id\)\s*VALUES[\s\S]{0,200}?@kind, @provider\)/);
  assert.match(FN, /if \(houseAgencyId\) clearAgencyCache\(\);/);
});

test("an existing tenant (IA's own included) is returned before any stamp or write", () => {
  const existingReturn = FN.indexOf("return { tenantId: hit.recordset[0].tenant_id, source: 'existing' };");
  assert.ok(existingReturn > 0, "existing branch located");
  assert.ok(existingReturn < FN.indexOf("resolveHouseAgencyForSignup"), "the stamp only runs on the create branch");
  const code = FN.split("\n").filter((l) => !/^\s*(\/\/|\*)/.test(l)).join("\n");
  assert.doesNotMatch(code, /UPDATE\s+core\.tenants/i, "no existing tenant is re-parented");
  assert.equal((code.match(/INSERT INTO core\.tenants/g) || []).length, 1);
  assert.match(code, /const tenantId = crypto\.randomUUID\(\);/);
});

test("the house-agency module is identical in arion-api and oliver-api when both are checked out", (t) => {
  const sibling = ["ic-oliver", "rA-oliver", "oliver-api"].map((d) => path.resolve(ROOT, "..", d, "lib", "houseAgency.js"))
    .find((f) => fs.existsSync(f));
  if (!sibling) { t.skip("oliver-api sibling checkout not present"); return; }
  assert.equal(fs.readFileSync(sibling, "utf8"), read("lib/houseAgency.js"));
});

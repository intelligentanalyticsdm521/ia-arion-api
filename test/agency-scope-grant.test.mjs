// test/agency-scope-grant.test.mjs — RB3 (10 Nov 2026): a consultant grant
// opens an ARION business only when the agency that serves the business TODAY
// issued it. A grant agency B wrote on agency A's client, or a grant left over
// after a client moved agencies, opens nothing. lib/agencyScope.js is kept
// identical to oliver-api's copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GRANT_SERVES_CLIENT_SQL, clientScopeDecision } from "../lib/agencyScope.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("requireArionAccess applies the serving-agency predicate to the grant lookup", () => {
  const src = read("middleware/requireArionAccess.js");
  assert.match(src, /import \{ GRANT_SERVES_CLIENT_SQL \} from "\.\.\/lib\/agencyScope\.js";/);
  assert.match(src, /FROM core\.consultant_grant g\s+WHERE g\.consultant_user_id = @user_id[\s\S]{0,300}?\$\{GRANT_SERVES_CLIENT_SQL\};/);
  assert.match(src, /\.input\("platform_owner", sql\.UniqueIdentifier,/);
  assert.match(GRANT_SERVES_CLIENT_SQL, /COALESCE\(g\.provider_tenant_id, @platform_owner\) =/);
  assert.match(GRANT_SERVES_CLIENT_SQL, /c\.tenant_id = g\.client_tenant_id/);
});

test("agency B never reaches agency A's client (same decision as oliver-api)", () => {
  const A = "AAAAAAAA-0000-4000-8000-000000000001";
  const B = "BBBBBBBB-0000-4000-8000-000000000002";
  const A1 = { tenant_id: "AAAAAAAA-1111-4000-8000-000000000011", tenant_kind: "agency_client", provider_tenant_id: A };
  assert.equal(clientScopeDecision({ callerTenantId: A, target: A1, platformOwnerId: "8C9527B9-8999-4B31-A306-F3D4CCC39FBD" }).ok, true);
  assert.equal(clientScopeDecision({ callerTenantId: B, target: A1, platformOwnerId: "8C9527B9-8999-4B31-A306-F3D4CCC39FBD" }).ok, false);
});

test("lib/agencyScope.js is byte-identical to oliver-api's (when oliver-api is beside this repo)", (t) => {
  // The oliver-api worktree made beside this one first (agy-arion -> agy-oliver), so a branch
  // that changes both copies is compared with its own pair, not another line's.
  const pair = path.basename(path.resolve(ROOT)).replace(/arion(-api)?$/, "oliver");
  const sibling = [path.join(ROOT, "..", pair, "lib", "agencyScope.js"), path.join(ROOT, "..", "ic-oliver", "lib", "agencyScope.js"), path.join(ROOT, "..", "rA-oliver", "lib", "agencyScope.js"), path.join(ROOT, "..", "oliver-api", "lib", "agencyScope.js")]
    .find((p) => fs.existsSync(p));
  if (!sibling) return t.skip("oliver-api not beside this repo");
  assert.equal(read("lib/agencyScope.js"), fs.readFileSync(sibling, "utf8"));
});

test("question 4 (16 Nov 2026, Recommended): only the house agency claims an older self-serve business", () => {
  const HOUSE = "8C9527B9-8999-4B31-A306-F3D4CCC39FBD";
  const D = { tenant_id: "DDDDDDDD-0000-4000-8000-000000000004", tenant_kind: "direct", provider_tenant_id: null };
  assert.equal(clientScopeDecision({ callerTenantId: "AAAAAAAA-0000-4000-8000-000000000001", target: D, purpose: "claim", platformOwnerId: HOUSE }).ok, false);
  assert.equal(clientScopeDecision({ callerTenantId: HOUSE, target: D, purpose: "claim", platformOwnerId: HOUSE }).ok, true);
});

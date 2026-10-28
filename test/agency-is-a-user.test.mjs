// An agency working in a client's business is a user, not an admin (Brandon
// 28 Oct 2026: "Think of it as a user and not an admin.").
//
// MUTATION-TESTED: the cap line removed -> first test; the bypass put back -> second.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { requireArionTenantAdmin } from "../middleware/requireArionTenantAdmin.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");

test("requireArionAccess caps an agency in a client's business at user, before req.tenantRole is stamped", () => {
  const src = read("middleware/requireArionAccess.js");
  const cap = src.indexOf('if (isFounderActingOnClient && tenantRole === "admin") tenantRole = "user";');
  assert.ok(cap > 0, "the agency is capped at user");
  assert.ok(cap < src.indexOf("req.tenantRole = tenantRole;"), "before it is stamped");
});

test("requireArionTenantAdmin refuses an agency's change in a client's business", () => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let nexts = 0;
  requireArionTenantAdmin({ method: "POST", tenantRole: "user", isFounderActingOnClient: true }, res, () => nexts++);
  assert.equal(nexts, 0);
  assert.equal(res.statusCode, 403);
  // Reads still pass.
  requireArionTenantAdmin({ method: "GET", tenantRole: "user", isFounderActingOnClient: true }, res, () => nexts++);
  assert.equal(nexts, 1);
});

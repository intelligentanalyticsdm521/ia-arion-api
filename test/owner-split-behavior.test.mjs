// test/owner-split-behavior.test.mjs — OWNER SPLIT (Brandon, 10 Nov 2026).
//
// Founder screens follow the PERSON's founder platform role. An Intelligent
// Analytics team member without the role gets none of them, and a business
// that cannot be determined is refused rather than defaulted to IA.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const IA = "8C9527B9-8999-4B31-A306-F3D4CCC39FBD";

async function withArgus(facts, fn) {
  const mod = await import("../routes/argus.js");
  const saved = mod.argusFounderDeps.resolveFounderFacts;
  const savedPool = mod.marginDeps.getServicesPool;
  let poolAsked = 0;
  mod.marginDeps.getServicesPool = async () => { poolAsked++; throw new Error("must not be reached"); };
  mod.argusFounderDeps.resolveFounderFacts = facts;
  const app = express();
  app.use(express.json());
  // The request is INSIDE Intelligent Analytics — the old gate's only question.
  app.use((req, _res, next) => { req.tenant = { tenantId: IA }; req.auth = { oid: "staff-oid", email: "staff@example.com" }; next(); });
  app.use("/argus", mod.default);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const quiet = console.error; console.error = () => {};
  try { await fn(base, () => poolAsked); } finally {
    console.error = quiet;
    server.close();
    mod.argusFounderDeps.resolveFounderFacts = saved;
    mod.marginDeps.getServicesPool = savedPool;
  }
}

test("an IA team member WITHOUT the founder role gets 403 on every ARGUS founder screen, inside IA", async () => {
  await withArgus(async () => ({ is_founder: false, is_founder_team: true }), async (base, poolAsked) => {
    assert.equal((await fetch(`${base}/argus/margin?days=30`)).status, 403);
    assert.equal((await fetch(`${base}/argus/pricing/x`, { method: "PATCH", headers: { "content-type": "application/json" }, body: "{}" })).status, 403);
    assert.equal((await fetch(`${base}/argus/grant`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 403);
    assert.equal(poolAsked(), 0, "nothing is read for a refused caller");
  });
});

test("a founder check that cannot run is 503, never a guessed yes", async () => {
  await withArgus(async () => { throw new Error("platform-api down"); }, async (base) => {
    assert.equal((await fetch(`${base}/argus/margin`)).status, 503);
  });
});

test("the role holder passes the gate (the margin report itself is covered by argus-margin-real-cost)", async () => {
  await withArgus(async () => ({ is_founder: true }), async (base, poolAsked) => {
    const r = await fetch(`${base}/argus/margin`);
    assert.notEqual(r.status, 403);
    assert.equal(poolAsked(), 1, "past the gate");
  });
});

test("MUTATION: the old tenant gate would have let the IA staffer in — the new one does not ask the tenant", () => {
  const src = read("routes/argus.js");
  assert.ok(!/isFounderTenantId|req\?\.tenant\?\.tenantId\)/.test(src.replace(/\/\/.*$/gm, "")));
});

test("requireArionAccess opens other businesses by founder ROLE, never IA / platform_owner membership", () => {
  const src = read("middleware/requireArionAccess.js");
  assert.match(src, /OR \$\{founderRoleExistsSql\("@user_id"\)\}\)/);
  assert.ok(!/@founder_tenant_id/.test(src));
  assert.ok(!/OR t\.tenant_kind = 'platform_owner'\)/.test(src));
  assert.match(read("middleware/enforceViewAsReadOnly.js"), /isFounder: !!facts\.is_founder \}/);
});

test("a welcome email or a site-request sender with no agency is refused, never sent as IA", () => {
  assert.match(read("lib/welcomeEmail.js"), /if \(!sparkSenderTenantId\) return \{ ok: false, error: "no_agency" \}/);
  assert.match(read("routes/admin/siteRequests.js"), /if \(!out\.senderTenantId\) throw new Error/);
});

// test/ida-portal-client.test.mjs - IDA's own sign-in app on app.getida.ai
// (13 Nov 2026, knowledge-base projects/RUNBOOK_IDA_APP_DOMAIN_2026-11-13.md).
// The Portal on app.getida.ai may sign in through its own app registration in
// the same directory; its tokens must be the Portal surface here, and today's
// Intelligent Analytics sign-in must be exactly what it was.
import { test } from "node:test";
import assert from "node:assert/strict";
import { portalClientIds, allowedClientIds, resolveSurfaceFromClientId } from "../middleware/requireAuth.js";

const IA_PORTAL = "5d836399-27a2-4d2c-99f7-b7d0b4f39ac2";
const IDA_PORTAL = "11111111-2222-4333-8444-555555555555";
const TODAY = {
  IADM_PORTAL_CLIENT_ID: IA_PORTAL,
  AUTH_ALLOWED_CLIENT_IDS: `${IA_PORTAL},aaaaaaaa-0000-4000-8000-000000000001`,
  EMPLOYEE_PORTAL_CLIENT_ID: "bbbbbbbb-0000-4000-8000-000000000002",
  CUSTOMER_PORTAL_CLIENT_ID: "cccccccc-0000-4000-8000-000000000003",
};

test("today (no IDA app set): the lists and surfaces are exactly as before", () => {
  assert.deepEqual(portalClientIds(TODAY), [IA_PORTAL]);
  assert.deepEqual(allowedClientIds(TODAY), [IA_PORTAL, "aaaaaaaa-0000-4000-8000-000000000001"]);
  assert.equal(resolveSurfaceFromClientId(IA_PORTAL, TODAY), "iadm_portal");
  assert.equal(resolveSurfaceFromClientId(IDA_PORTAL, TODAY), "unknown", "an unknown app is refused");
  assert.equal(resolveSurfaceFromClientId("", TODAY), "unknown");
  assert.equal(resolveSurfaceFromClientId(TODAY.CUSTOMER_PORTAL_CLIENT_ID, TODAY), "customer_portal");
});

test("IDA_PORTAL_CLIENT_ID set: a token from IDA's Portal app is the Portal surface and passes the allow-list", () => {
  const env = { ...TODAY, IDA_PORTAL_CLIENT_ID: ` ${IDA_PORTAL} ` };
  assert.deepEqual(portalClientIds(env), [IA_PORTAL, IDA_PORTAL]);
  assert.ok(allowedClientIds(env).includes(IDA_PORTAL), "no second setting to remember");
  assert.ok(allowedClientIds(env).includes(IA_PORTAL));
  assert.equal(resolveSurfaceFromClientId(IDA_PORTAL, env), "iadm_portal");
  assert.equal(resolveSurfaceFromClientId(IA_PORTAL, env), "iadm_portal", "IA's sign-in unchanged");
  assert.equal(resolveSurfaceFromClientId(TODAY.EMPLOYEE_PORTAL_CLIENT_ID, env), "employee_portal");
});

test("an empty allow-list stays 'no extra check' (an IDA id never switches the check on by itself)", () => {
  const env = { IADM_PORTAL_CLIENT_ID: IA_PORTAL, IDA_PORTAL_CLIENT_ID: IDA_PORTAL };
  assert.deepEqual(allowedClientIds(env), []);
});

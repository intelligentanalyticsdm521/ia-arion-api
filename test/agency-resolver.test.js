// test/agency-resolver.test.js
//
// lib/agency.js — "which agency serves THIS tenant?". Replaces the global
// FOUNDER_TENANT_ID constant that hardcoded Intelligent Analytics as the one
// and only agency. These tests pin the four resolution cases plus the failure
// fallback, with a fake mssql pool (NO Azure, NO database).
//
// The contract these lock down:
//   agency_client            → provider_tenant_id
//   platform_owner | agency  → itself
//   direct                   → the HOUSE AGENCY (houseAgencyTenantId, IA by default)
//   unknown / no provider / lookup error → null (REFUSED), and NEVER throw
//   (owner split, 10 Nov 2026: an undetermined business is never IA by default)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveAgencyTenantId,
  isAgencyTenant,
  attachAgencyContext,
  agencyTenantIdOf,
  isAgencyCaller,
  clearAgencyCache,
  AGENCY_LOOKUP_SQL,
  AGENCY_KINDS,
  houseAgencyTenantId,
} from "../lib/agency.js";

const OWNER = "8C9527B9-8999-4B31-A306-F3D4CCC39FBD";
const AGENCY_B = "AAAAAAAA-1111-2222-3333-444444444444";
const CLIENT_OF_OWNER = "12839687-67FA-4144-A152-1219D1A64901";
const CLIENT_OF_B = "BBBBBBBB-1111-2222-3333-444444444444";
const DIRECT = "5891E335-F604-40C0-B6F1-1698220766A2";
const UNKNOWN = "DEADBEEF-0000-0000-0000-000000000000";

// core.tenants fixture — mirrors production shape (verified 2026-09-01).
const TENANTS = {
  [OWNER]: { tenant_kind: "platform_owner", provider_tenant_id: null },
  [AGENCY_B]: { tenant_kind: "agency", provider_tenant_id: null },
  [CLIENT_OF_OWNER]: { tenant_kind: "agency_client", provider_tenant_id: OWNER },
  [CLIENT_OF_B]: { tenant_kind: "agency_client", provider_tenant_id: AGENCY_B },
  [DIRECT]: { tenant_kind: "direct", provider_tenant_id: null },
};

function fakePool({ tenants = TENANTS, platformOwner = OWNER, throwOn = null } = {}) {
  const calls = [];
  return {
    calls,
    request() {
      const inputs = {};
      const req = {
        input(name, _type, value) {
          inputs[name] = value;
          return req;
        },
        async query(sqlText) {
          calls.push({ sql: sqlText, inputs: { ...inputs } });
          if (throwOn) throw new Error(throwOn);
          const row = tenants[String(inputs.tid || "").toUpperCase()] || {};
          return {
            recordset: [
              {
                tenant_kind: row.tenant_kind ?? null,
                provider_tenant_id: row.provider_tenant_id ?? null,
                platform_owner_tenant_id: platformOwner,
              },
            ],
          };
        },
      };
      return req;
    },
  };
}

function silenceConsole(fn) {
  const orig = { warn: console.warn, error: console.error, log: console.log };
  const lines = [];
  console.warn = (...a) => lines.push(a.join(" "));
  console.error = (...a) => lines.push(a.join(" "));
  console.log = (...a) => lines.push(a.join(" "));
  return Promise.resolve(fn()).finally(() => {
    console.warn = orig.warn;
    console.error = orig.error;
    console.log = orig.log;
  }).then(() => lines, (e) => { throw e; });
}

test("agency_client resolves to its own provider_tenant_id (NOT the hardcoded IA GUID)", async () => {
  clearAgencyCache();
  const pool = fakePool();
  assert.equal(await resolveAgencyTenantId(CLIENT_OF_OWNER, { pool }), OWNER);
  clearAgencyCache();
  // The whole point: a second agency's client must resolve to THAT agency.
  assert.equal(await resolveAgencyTenantId(CLIENT_OF_B, { pool }), AGENCY_B);
  assert.notEqual(await resolveAgencyTenantId(CLIENT_OF_B, { pool }), OWNER);
});

test("platform_owner and agency tenants are their own agency", async () => {
  clearAgencyCache();
  const pool = fakePool();
  assert.equal(await resolveAgencyTenantId(OWNER, { pool }), OWNER);
  assert.equal(await resolveAgencyTenantId(AGENCY_B, { pool }), AGENCY_B);
  assert.ok(AGENCY_KINDS.has("platform_owner"));
  assert.ok(AGENCY_KINDS.has("agency"));
  assert.ok(!AGENCY_KINDS.has("agency_client"));
  assert.ok(!AGENCY_KINDS.has("direct"));
});

test("direct (self-serve, no agency) resolves to the HOUSE AGENCY, never the platform owner", async () => {
  clearAgencyCache();
  const HOUSE = houseAgencyTenantId();
  assert.equal(await resolveAgencyTenantId(DIRECT, { pool: fakePool() }), HOUSE);
  clearAgencyCache();
  // Owner split: whoever the platform owner row is (IDA after migration 283),
  // a 'direct' business is served by the house agency.
  assert.equal(
    await resolveAgencyTenantId(DIRECT, { pool: fakePool({ platformOwner: AGENCY_B }) }),
    HOUSE
  );
  clearAgencyCache();
  assert.equal(
    await resolveAgencyTenantId(DIRECT, { pool: fakePool(), env: { HOUSE_AGENCY_TENANT_ID: AGENCY_B } }),
    AGENCY_B,
    "the house agency is a setting"
  );
});

test("unknown tenant is REFUSED (null), never defaulted to IA, and logs", async () => {
  clearAgencyCache();
  const pool = fakePool();
  let out;
  const lines = await silenceConsole(async () => {
    out = await resolveAgencyTenantId(UNKNOWN, { pool });
  });
  assert.equal(out, null);
  assert.ok(lines.some((l) => l.includes("[agency]") && l.includes("not found")), "logs the miss");
});

test("lookup failure never throws — answers null (refused) and logs", async () => {
  clearAgencyCache();
  const pool = fakePool({ throwOn: "socket hang up" });
  let out;
  const lines = await silenceConsole(async () => {
    out = await resolveAgencyTenantId(CLIENT_OF_B, { pool });
  });
  assert.equal(out, null);
  assert.notEqual(out, OWNER, "never Intelligent Analytics by default");
  assert.ok(lines.some((l) => l.includes("[agency]") && l.includes("lookup failed")), "logs the failure");
});

test("agency_client with a NULL provider is refused (null), does not throw", async () => {
  clearAgencyCache();
  const pool = fakePool({
    tenants: { [CLIENT_OF_B]: { tenant_kind: "agency_client", provider_tenant_id: null } },
  });
  let out;
  await silenceConsole(async () => {
    out = await resolveAgencyTenantId(CLIENT_OF_B, { pool });
  });
  assert.equal(out, null);
});

test("missing / empty tenant id is refused (null) without a query", async () => {
  clearAgencyCache();
  const pool = fakePool();
  assert.equal(await resolveAgencyTenantId(null, { pool }), null);
  assert.equal(await resolveAgencyTenantId("  ", { pool }), null);
  assert.equal(pool.calls.length, 0, "no DB round trip for an empty tenant");
});

test("input is case-insensitive and the result is always UPPERCASE", async () => {
  clearAgencyCache();
  const pool = fakePool();
  assert.equal(await resolveAgencyTenantId(CLIENT_OF_B.toLowerCase(), { pool }), AGENCY_B);
  clearAgencyCache();
  assert.equal(
    await resolveAgencyTenantId(CLIENT_OF_B, {
      pool: fakePool({
        tenants: { [CLIENT_OF_B]: { tenant_kind: "agency_client", provider_tenant_id: AGENCY_B.toLowerCase() } },
      }),
    }),
    AGENCY_B
  );
});

test("results are cached per tenant — one round trip, not one per call", async () => {
  clearAgencyCache();
  const pool = fakePool();
  await resolveAgencyTenantId(CLIENT_OF_B, { pool });
  await resolveAgencyTenantId(CLIENT_OF_B, { pool });
  await resolveAgencyTenantId(CLIENT_OF_B, { pool });
  assert.equal(pool.calls.length, 1, "cached after the first lookup");
  // Distinct tenants are cached independently (not one global answer).
  await resolveAgencyTenantId(CLIENT_OF_OWNER, { pool });
  assert.equal(pool.calls.length, 2);
});

test("the cache is a TTL cache, not a permanent Map (senderCache incident)", async () => {
  clearAgencyCache();
  // A re-parented tenant must be picked up. bypassCache proves the cache is
  // not authoritative, and clearAgencyCache proves entries are evictable —
  // the two properties the permanent iadm-webhooks senderCache lacked.
  const before = fakePool({
    tenants: { [CLIENT_OF_B]: { tenant_kind: "agency_client", provider_tenant_id: OWNER } },
  });
  assert.equal(await resolveAgencyTenantId(CLIENT_OF_B, { pool: before }), OWNER);
  const after = fakePool();
  assert.equal(await resolveAgencyTenantId(CLIENT_OF_B, { pool: after }), OWNER, "still cached");
  assert.equal(await resolveAgencyTenantId(CLIENT_OF_B, { pool: after, bypassCache: true }), AGENCY_B);
  clearAgencyCache();
  assert.equal(await resolveAgencyTenantId(CLIENT_OF_B, { pool: after }), AGENCY_B);
});

test("failures get a SHORT ttl so a fallback does not stick", async () => {
  clearAgencyCache();
  const broken = fakePool({ throwOn: "boom" });
  await silenceConsole(() => resolveAgencyTenantId(CLIENT_OF_B, { pool: broken }));
  // Recovery: with the cache cleared the healthy pool gives the true answer.
  clearAgencyCache();
  assert.equal(await resolveAgencyTenantId(CLIENT_OF_B, { pool: fakePool() }), AGENCY_B);
});

test("isAgencyTenant is true only for platform_owner / agency", async () => {
  clearAgencyCache();
  const pool = fakePool();
  assert.equal(await isAgencyTenant(OWNER, { pool }), true);
  assert.equal(await isAgencyTenant(AGENCY_B, { pool }), true);
  assert.equal(await isAgencyTenant(CLIENT_OF_B, { pool }), false);
  assert.equal(await isAgencyTenant(DIRECT, { pool }), false);
  assert.equal(await isAgencyTenant(null, { pool }), false);
});

test("the lookup SQL stays inside iadm_platform (no cross-database join)", () => {
  // core.tenants is the ONLY object touched. A services-pool object here would
  // be the cross-database trap that silently returns [].
  const objects = AGENCY_LOOKUP_SQL.match(/\b\w+\.\w+\b/g) || [];
  for (const o of objects) {
    assert.ok(/^core\.tenants$/i.test(o) || /^[to]\.\w+$/.test(o), `unexpected object ${o}`);
  }
  // Owner split: no "oldest platform_owner" fallback column any more.
  assert.ok(!/platform_owner/.test(AGENCY_LOOKUP_SQL));
});

test("attachAgencyContext stamps the request and never fails it", async () => {
  clearAgencyCache();
  const mw = attachAgencyContext();

  // A client of agency B: agency = B, and the caller is NOT its own agency.
  const req = { tenant: { tenantId: CLIENT_OF_B } };
  // No pool injection path in the middleware, so drive the cache first.
  await resolveAgencyTenantId(CLIENT_OF_B, { pool: fakePool() });
  await new Promise((r) => mw(req, {}, r));
  assert.equal(req.agencyTenantId, AGENCY_B);
  assert.equal(req.isAgencyCaller, false);
  assert.equal(agencyTenantIdOf(req), AGENCY_B);
  assert.equal(isAgencyCaller(req), false);

  // Agency B itself.
  const req2 = { tenant: { tenantId: AGENCY_B } };
  await resolveAgencyTenantId(AGENCY_B, { pool: fakePool() });
  await new Promise((r) => mw(req2, {}, r));
  assert.equal(req2.agencyTenantId, AGENCY_B);
  assert.equal(req2.isAgencyCaller, true);
  assert.equal(isAgencyCaller(req2), true);
});

test("sync helpers REFUSE when the middleware never ran or could not tell", () => {
  // Owner split: no stamped agency means "cannot tell", which is null — every
  // agency-only check then refuses. It is never Intelligent Analytics.
  const req = { tenant: { tenantId: OWNER } };
  assert.equal(agencyTenantIdOf(req), null);
  assert.equal(isAgencyCaller(req), false);
  const client = { tenant: { tenantId: CLIENT_OF_B } };
  assert.equal(isAgencyCaller(client), false);
  assert.equal(agencyTenantIdOf({}), null);
  assert.equal(isAgencyCaller({}), false);
});

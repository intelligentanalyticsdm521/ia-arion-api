// test/business-brand.test.mjs: THE BUSINESS'S OWN BRAND (Brandon, 10 Nov 2026).
// "IDA is fully self-serve; its emails are transactional; self-serve sign-ups
// belong to IA's agency record but must SEE IDA." Mail sent without a request
// reads core.tenants.signup_brand (platform-api migration 167), written once
// at sign-up from the Portal address. Same test in every API (LUMEN, OLIVER,
// ARION, platform, functions): an existing business is IA, a getida.ai
// sign-up is IDA, a bad value is refused, and nothing here can fail a send.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  IA_BRAND, IDA_BRAND, parseBrandKey, signupBrandFor, businessBrandKey, brandForBusiness, stampSignupBrand,
  clearBusinessBrandCache, portalLinkFor, BUSINESS_BRAND_SQL, STAMP_SIGNUP_BRAND_SQL,
} from "../lib/brand.js";

const quiet = { warn() {} };
const BIZ = "0E7A0D52-1F1C-4B8A-9C55-6A2E4C1D9B01";

/** A pool double: answers BUSINESS_BRAND_SQL / STAMP_SIGNUP_BRAND_SQL from `rows`. */
function fakePool({ rows = {}, columnMissing = false, fail = null } = {}) {
  const calls = [];
  return {
    calls,
    request() {
      const inputs = {};
      return {
        input(name, value) { inputs[name] = value; return this; },
        async query(text) {
          calls.push({ text, inputs: { ...inputs } });
          if (fail) throw new Error(fail);
          if (text === BUSINESS_BRAND_SQL) {
            if (columnMissing) return { recordset: [{ signup_brand: null }] };
            const id = String(inputs.tid).toUpperCase();
            return { recordset: id in rows ? [{ signup_brand: rows[id] }] : [] };
          }
          if (text === STAMP_SIGNUP_BRAND_SQL) {
            if (columnMissing) return { recordset: [{ stamped: -1 }] };
            const id = String(inputs.tid).toUpperCase();
            if (!(id in rows)) return { recordset: [{ stamped: 0 }] };
            rows[id] = inputs.brand;
            return { recordset: [{ stamped: 1 }] };
          }
          throw new Error("unexpected SQL");
        },
      };
    },
  };
}

beforeEach(() => clearBusinessBrandCache());

test("an existing business is IA: the column default, a missing column, an unknown business, a bad value, a failed read", async () => {
  assert.equal(await businessBrandKey(fakePool({ rows: { [BIZ]: "ia" } }), BIZ, { log: quiet }), "ia", "the default every existing row gets");
  clearBusinessBrandCache();
  assert.equal(await businessBrandKey(fakePool({ columnMissing: true }), BIZ, { log: quiet }), "ia", "before migration 167 is applied");
  clearBusinessBrandCache();
  assert.equal(await businessBrandKey(fakePool({ rows: {} }), BIZ, { log: quiet }), "ia", "no such business");
  clearBusinessBrandCache();
  assert.equal(await businessBrandKey(fakePool({ rows: { [BIZ]: "acme" } }), BIZ, { log: quiet }), "ia", "a value that is no brand");
  clearBusinessBrandCache();
  assert.equal(await businessBrandKey(fakePool({ fail: "login failed" }), BIZ, { log: quiet }), "ia", "the database could not answer");
  assert.equal(await businessBrandKey(null, BIZ, { log: quiet }), "ia", "no pool");
  assert.equal(await businessBrandKey(fakePool(), "", { log: quiet }), "ia", "no business id");
  assert.deepEqual(await brandForBusiness(fakePool({ rows: { [BIZ]: "ia" } }), BIZ, {}, { log: quiet }), IA_BRAND);
});

test("a business that signed up on portal.getida.ai reads IDA, and brandForBusiness hands back the IDA brand", async () => {
  const pool = fakePool({ rows: { [BIZ]: "ida" } });
  assert.equal(await businessBrandKey(pool, BIZ.toLowerCase(), { log: quiet }), "ida");
  assert.equal(pool.calls[0].inputs.tid, BIZ, "the id is sent upper-case, as core.tenants holds it");
  clearBusinessBrandCache();
  const b = await brandForBusiness(async () => pool, BIZ, {}, { log: quiet });
  assert.equal(b.platformName, IDA_BRAND.platformName);
  assert.equal(b.portalUrl, "https://portal.getida.ai");
});

test("the read is cached for five minutes and a failed read is not cached", async () => {
  let t = 0;
  const pool = fakePool({ rows: { [BIZ]: "ida" } });
  await businessBrandKey(pool, BIZ, { now: () => t, log: quiet });
  await businessBrandKey(pool, BIZ, { now: () => t, log: quiet });
  assert.equal(pool.calls.length, 1, "second read is from the cache");
  t += 5 * 60 * 1000;
  await businessBrandKey(pool, BIZ, { now: () => t, log: quiet });
  assert.equal(pool.calls.length, 2, "read again after five minutes");
  const bad = fakePool({ fail: "timeout" });
  await businessBrandKey(bad, BIZ, { log: quiet });
  await businessBrandKey(bad, BIZ, { log: quiet });
  assert.equal(bad.calls.length, 2, "a failure is asked again, not remembered as ia");
});

test("sign-up: the Portal address decides; a sent brand fills in when the address is not a Portal address; a bad value is refused", () => {
  const from = (origin) => ({ headers: { origin } });
  assert.deepEqual(signupBrandFor("ida", from("https://portal.getida.ai")), { ok: true, key: "ida" });
  assert.deepEqual(signupBrandFor(undefined, from("https://portal.getida.ai")), { ok: true, key: "ida" }, "an older Portal that sends nothing");
  assert.deepEqual(signupBrandFor("ia", from("https://portal.intelligentanalyticsdm.com")), { ok: true, key: "ia" });
  assert.deepEqual(signupBrandFor(undefined, from("https://portal.intelligentanalyticsdm.com")), { ok: true, key: "ia" });
  assert.deepEqual(signupBrandFor("ida", from("https://portal.intelligentanalyticsdm.com")), { ok: true, key: "ia" }, "the address wins over the body");
  assert.deepEqual(signupBrandFor("ida", from("http://localhost:5173"), {}), { ok: true, key: "ida" }, "dev / UAT: not a listed address, the Portal's own brand");
  assert.deepEqual(signupBrandFor(undefined, from("http://localhost:5173"), {}), { ok: true, key: "ia" }, "nothing known: today's brand");
  assert.deepEqual(signupBrandFor(null, null), { ok: true, key: "ia" });
  for (const bad of ["acme", "IA DM", 1, true, {}, ["ida"], "ida;drop"]) {
    assert.deepEqual(signupBrandFor(bad, from("https://portal.getida.ai")), { ok: false, error: "invalid_signup_brand" }, `refuses ${JSON.stringify(bad)}`);
  }
  assert.equal(parseBrandKey(" IDA "), "ida");
  assert.equal(parseBrandKey("ida2"), null);
});

test("the stamp writes IDA only, never fails a sign-up, and says why it did not write", async () => {
  const rows = { [BIZ]: "ia" };
  const pool = fakePool({ rows });
  assert.deepEqual(await stampSignupBrand(pool, BIZ, "ia", { log: quiet }), { stamped: false, reason: "default_ia" });
  assert.equal(pool.calls.length, 0, "IA is the column default: nothing is written, the IA sign-up is unchanged");
  assert.deepEqual(await stampSignupBrand(pool, BIZ, "ida", { log: quiet }), { stamped: true });
  assert.equal(rows[BIZ], "ida");
  assert.equal(pool.calls[0].inputs.brand, "ida");
  assert.equal(await businessBrandKey(pool, BIZ, { log: quiet }), "ida", "the new business now reads IDA");
  assert.deepEqual(await stampSignupBrand(pool, BIZ, "acme", { log: quiet }), { stamped: false, reason: "invalid_signup_brand" });
  assert.deepEqual(await stampSignupBrand(fakePool({ columnMissing: true }), BIZ, "ida", { log: quiet }), { stamped: false, reason: "column_missing" });
  assert.deepEqual(await stampSignupBrand(fakePool({ rows: {} }), BIZ, "ida", { log: quiet }), { stamped: false, reason: "no_row" });
  assert.deepEqual(await stampSignupBrand(fakePool({ fail: "deadlock" }), BIZ, "ida", { log: quiet }), { stamped: false, reason: "error" });
});

test("both statements work before and after migration 167 (the column is only named inside the guarded dynamic SQL)", () => {
  for (const s of [BUSINESS_BRAND_SQL, STAMP_SIGNUP_BRAND_SQL]) {
    assert.match(s, /^IF COL_LENGTH\('core\.tenants', 'signup_brand'\) IS NULL/);
    assert.match(s, /EXEC sp_executesql/);
    assert.match(s, /TRY_CONVERT\(UNIQUEIDENTIFIER, @tid\)/, "a malformed id reads no row instead of failing");
  }
});

test("Portal links in background mail: IA exactly as given, IDA moved to portal.getida.ai", () => {
  const ia = "https://portal.intelligentanalyticsdm.com";
  for (const url of [`${ia}/app/services/spark_leads`, `${ia}`, `${ia}?x=1`, "https://example.com/a", "", null]) {
    assert.equal(portalLinkFor("ia", url, ia, {}), url);
  }
  assert.equal(portalLinkFor("ida", `${ia}/app/services/oliver_schedule`, ia, {}), "https://portal.getida.ai/app/services/oliver_schedule");
  assert.equal(portalLinkFor("ida", `${ia}/`, `${ia}/`, {}), "https://portal.getida.ai/");
  assert.equal(portalLinkFor("ida", "https://example.com/a", ia, {}), "https://example.com/a", "not a Portal link: left alone");
  assert.equal(portalLinkFor("ida", `${ia}.evil.test/x`, ia, {}), `${ia}.evil.test/x`, "a look-alike host is not the Portal");
  assert.equal(portalLinkFor("ida", "https://dev-portal.test/app/x", "https://dev-portal.test", {}), "https://portal.getida.ai/app/x", "the caller's IA origin (PORTAL_URL) is what is swapped");
});

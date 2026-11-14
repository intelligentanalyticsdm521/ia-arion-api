// test/ida-app-domain-cors.test.mjs - IDA's address app.getida.ai can call this
// API whatever production's CORS_ORIGINS says (13 Nov 2026,
// knowledge-base projects/RUNBOOK_IDA_APP_DOMAIN_2026-11-13.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { brandPortalOrigins, makeBrandPortalOriginTest } from "../lib/brandCors.js";
import { IDA_BRAND, brandKeyForHost } from "../lib/brand.js";

test("app.getida.ai is IDA's Portal address and is always admitted; IA's address too", () => {
  assert.equal(IDA_BRAND.portalUrl, "https://app.getida.ai");
  assert.equal(brandKeyForHost("app.getida.ai", {}), "ida");
  const allowed = makeBrandPortalOriginTest({});
  assert.ok(allowed("https://app.getida.ai"));
  assert.ok(allowed("https://portal.intelligentanalyticsdm.com"));
  assert.deepEqual(brandPortalOrigins({}), ["https://portal.intelligentanalyticsdm.com", "https://app.getida.ai"]);
});

test("UAT's BRAND_PORTAL_URL re-points IDA's origin; look-alikes and http are refused", () => {
  assert.deepEqual(brandPortalOrigins({ BRAND_PORTAL_URL: "https://uat-portal.getida.ai" }), ["https://portal.intelligentanalyticsdm.com", "https://uat-portal.getida.ai"]);
  const allowed = makeBrandPortalOriginTest({});
  for (const o of ["http://app.getida.ai", "https://app.getida.ai.evil.example", "https://evil.example", "", null, undefined]) {
    assert.equal(allowed(o), false, String(o));
  }
});

test("index.js admits the brand Portal origins in its CORS check", () => {
  const index = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
  assert.match(index, /from ['"]\.\/lib\/brandCors\.js['"];/);
  assert.match(index, /const isBrandPortalOrigin = makeBrandPortalOriginTest\(\);/);
  assert.match(index, /if \(isBrandPortalOrigin\(origin\)\) return callback\(null, true\);/);
});

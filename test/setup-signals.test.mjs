// Command Center load review (15 Nov 2026): the Get started card asked /arion/sites and then
// /arion/overview for every site (6-7.5 s each on production: seven reads plus three WordPress
// calls) to read four yes/no answers. GET /arion/setup-signals answers them in one read.
// Run: node --test --test-force-exit test/setup-signals.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SETUP_SIGNALS_SQL, setupSignalsFromRow, serviceAreaFromRow } from "../routes/arion.js";

test("one read on the tenant index, the newest five sites (the ones the card asked about), no WordPress", () => {
  assert.match(SETUP_SIGNALS_SQL, /SELECT TOP 5 site_id, ga4_property_id, gsc_connected, gbp_connected, service_area_json/);
  assert.match(SETUP_SIGNALS_SQL, /FROM arion\.site\s+WHERE tenant_id = @tenantId\s+ORDER BY created_at DESC/);
  assert.doesNotMatch(SETUP_SIGNALS_SQL, /SELECT \*/);
});

test("same answers /overview gives: GA4 = a property id, GSC/GBP flags, service area parsed", () => {
  const row = {
    site_id: "S1",
    ga4_property_id: "properties/123",
    gsc_connected: 1,
    gbp_connected: 0,
    service_area_json: '{"city":"Denver","state":"CO"}',
  };
  assert.deepEqual(setupSignalsFromRow(row), {
    siteId: "S1",
    integrations: { googleAnalytics: true, googleSearchConsole: true, googleBusinessProfile: false },
    serviceArea: { city: "Denver", state: "CO" },
  });
  const empty = setupSignalsFromRow({ site_id: "S2", ga4_property_id: null, gsc_connected: null, gbp_connected: true, service_area_json: "not json" });
  assert.deepEqual(empty.integrations, { googleAnalytics: false, googleSearchConsole: false, googleBusinessProfile: true });
  assert.equal(empty.serviceArea, null);
  const gaOnly = setupSignalsFromRow({ site_id: "S3", ga4_property_id: "properties/9", gsc_connected: 0, gbp_connected: 0, service_area_json: null });
  assert.deepEqual(gaOnly.integrations, { googleAnalytics: true, googleSearchConsole: false, googleBusinessProfile: false });
  assert.equal(serviceAreaFromRow(null), null);
  assert.deepEqual(serviceAreaFromRow({ service_area_json: { state: "TX" } }), { state: "TX" });
});

test("/overview and /setup-signals share one service-area reader and the same integration rules", () => {
  const src = readFileSync(new URL("../routes/arion.js", import.meta.url), "utf8");
  const ov = src.slice(src.indexOf("router.get('/overview'"), src.indexOf("// --- GET /arion/hosting?siteId= ---"));
  assert.match(ov, /serviceArea: serviceAreaFromRow\(site\),/);
  assert.match(ov, /googleAnalytics: !!site\?\.ga4_property_id,/);
  assert.match(ov, /const gscConnected = site\?\.gsc_connected \? true : false;/);
  assert.match(ov, /const gbpConnected = site\?\.gbp_connected \? true : false;/);
  assert.match(src, /router\.get\('\/setup-signals', async \(req, res\) => \{[\s\S]{0,300}query\(SETUP_SIGNALS_SQL\)/);
});

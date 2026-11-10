// test/brand.test.mjs — RB1: the one platform-brand definition.
// The field list and today's defaults are pinned here, identically in every
// repo, so "nothing on screen changes with no setting" is a test, and a
// rename is a settings change (BRAND_* app settings).
import { test } from "node:test";
import assert from "node:assert/strict";
import { BRAND, BRAND_DEFAULTS, BRAND_SETTINGS, brandFrom } from "../lib/brand.js";

const FIELDS = [
  "platformName", "platformShortName", "legalEntityName", "supportEmail", "contactEmail",
  "senderName", "senderDomain", "noReplyAddress", "unsubscribeAddress", "appDomain",
  "customerAppHost", "crewAppHost", "bookingHost", "portalUrl", "marketingSiteUrl",
  "logoHorizontal", "logoHorizontalOnDark", "logoLockup", "logoIcon",
];

test("the brand has the shared field list, each with a BRAND_* setting", () => {
  assert.deepEqual(Object.keys(BRAND_DEFAULTS), FIELDS);
  assert.deepEqual(Object.keys(BRAND_SETTINGS), FIELDS);
  for (const f of FIELDS) {
    const snake = f.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase();
    assert.equal(BRAND_SETTINGS[f], `BRAND_${snake}`);
  }
});

test("today's values are the defaults (no setting = nothing changes)", () => {
  assert.deepEqual({ ...brandFrom({}) }, {
    platformName: "Intelligent Analytics",
    platformShortName: "IA",
    legalEntityName: "Intelligent Analytics",
    supportEmail: "support@intelligentanalyticsdm.com",
    contactEmail: "info@intelligentanalyticsdm.com",
    senderName: "Intelligent Analytics",
    senderDomain: "ia-dm.com",
    noReplyAddress: "noreply@ia-dm.com",
    unsubscribeAddress: "unsubscribe@ia-dm.com",
    appDomain: "ia-dm.com",
    customerAppHost: "customer.ia-dm.com",
    crewAppHost: "crew.ia-dm.com",
    bookingHost: "book.ia-dm.com",
    portalUrl: "https://portal.intelligentanalyticsdm.com",
    marketingSiteUrl: "https://intelligentanalyticsdm.com",
    logoHorizontal: "/ia-lockup-horiz-blue.svg",
    logoHorizontalOnDark: "/ia-lockup-horiz-white.svg",
    logoLockup: "/ia-lockup.png",
    logoIcon: "/icon-ia.svg",
  });
  for (const f of FIELDS) {
    if (!process.env[BRAND_SETTINGS[f]]) assert.equal(BRAND[f], BRAND_DEFAULTS[f], f);
  }
});

test("a setting renames the platform; blank settings fall back", () => {
  const b = brandFrom({ BRAND_PLATFORM_NAME: "  Acme Platform ", BRAND_SENDER_DOMAIN: "", BRAND_PORTAL_URL: "https://app.acme.test" });
  assert.equal(b.platformName, "Acme Platform");
  assert.equal(b.senderDomain, "ia-dm.com");
  assert.equal(b.portalUrl, "https://app.acme.test");
  assert.ok(Object.isFrozen(b));
});

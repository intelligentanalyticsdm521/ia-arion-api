// test/brand-by-host.test.mjs: THE WEB ADDRESS DECIDES THE BRAND (Brandon, 10 Nov 2026).
// "portal.getida.ai and portal.intelligentanalyticsdm.com are the same app; the
// address decides the brand." Same test in every API (LUMEN, OLIVER, ARION,
// platform, functions): the IA white label is today's values byte for byte, the
// IDA brand is the approved one, and a link's brand follows the Portal address
// of the request, else the agency serving the business, else today's brand.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BRAND, BRAND_DEFAULTS, IA_BRAND, IDA_BRAND, IDA_PENDING_FIELDS, BRAND_HOSTS, normalizeHost, parseBrandHosts, brandKeyForHost, brandKeyForRequest, brandKeyForServingAgency, brandForKey, portalUrlFor,
} from "../lib/brand.js";

// Today's values, written out (the same literal brand.test.mjs pins).
const TODAY = {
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
};
const IA_ID = "8C9527B9-8999-4B31-A306-F3D4CCC39FBD";
const IDA_ID = "4715C5DA-1588-4A7A-8751-A55537951AB4";

test("the IA white label is today's defaults byte for byte, and no setting changes it", () => {
  assert.deepEqual({ ...IA_BRAND }, TODAY);
  assert.equal(IA_BRAND, BRAND_DEFAULTS);
  assert.equal(BRAND, BRAND_DEFAULTS, "BRAND is the white label");
  assert.deepEqual({ ...brandForKey("ia", { BRAND_PLATFORM_NAME: "Acme" }) }, TODAY);
});

test("the IDA brand: approved name and addresses; IA's working mail and app hosts until Brandon decides", () => {
  assert.deepEqual(Object.keys(IDA_BRAND), Object.keys(BRAND_DEFAULTS));
  assert.equal(IDA_BRAND.platformName, "IDA");
  assert.equal(IDA_BRAND.portalUrl, "https://app.getida.ai");
  assert.equal(IDA_BRAND.marketingSiteUrl, "https://getida.ai");
  assert.deepEqual([...IDA_PENDING_FIELDS], [
    "legalEntityName", "supportEmail", "contactEmail", "senderName", "senderDomain", "noReplyAddress",
    "unsubscribeAddress", "appDomain", "customerAppHost", "crewAppHost", "bookingHost",
  ]);
  for (const f of IDA_PENDING_FIELDS) assert.equal(IDA_BRAND[f], TODAY[f], f);
  const ida = brandForKey("ida", { BRAND_SUPPORT_EMAIL: "help@ida.test" });
  assert.equal(ida.supportEmail, "help@ida.test", "a BRAND_* setting fills an IDA field");
  assert.equal(ida.portalUrl, "https://app.getida.ai");
});

test("each Portal address gets its brand; anything else is not a Portal address", () => {
  assert.equal(brandKeyForHost("portal.intelligentanalyticsdm.com", {}), "ia");
  assert.equal(brandKeyForHost("https://Portal.GetIDA.ai/app/x", {}), "ida");
  assert.equal(brandKeyForHost("portal.getida.ai:443", {}), "ida");
  assert.equal(brandKeyForHost("customer.ia-dm.com", {}), null);
  assert.equal(brandKeyForHost("", {}), null);
  assert.equal(brandKeyForHost("uat-portal.test", { BRAND_HOSTS: "uat-portal.test=ida" }), "ida");
  assert.deepEqual(parseBrandHosts("a.test=IDA, b.test=ia, bad, c.test=acme"), { "a.test": "ida", "b.test": "ia" });
  assert.equal(normalizeHost("HTTPS://Portal.GetIDA.ai.:8443/x"), "portal.getida.ai");
});

test("a request takes the brand of the Portal address it came from (Origin, else Referer)", () => {
  assert.equal(brandKeyForRequest({ headers: { origin: "https://app.getida.ai" } }, {}), "ida");
  assert.equal(brandKeyForRequest({ headers: { origin: "https://portal.intelligentanalyticsdm.com" } }, {}), "ia");
  assert.equal(brandKeyForRequest({ headers: { referer: "https://app.getida.ai/pricing" } }, {}), "ida");
  assert.equal(brandKeyForRequest({ headers: { origin: "https://evil.example", referer: "https://app.getida.ai/" } }, {}), "ida");
  assert.equal(brandKeyForRequest({ headers: { origin: "https://evil.example" } }, {}), null);
  assert.equal(brandKeyForRequest({}, {}), null);
  assert.equal(brandKeyForRequest(undefined, {}), null);
});

test("a business's brand follows the agency serving it; unknown is today's brand", () => {
  assert.equal(brandKeyForServingAgency(IA_ID, IA_ID), "ia", "IA's own clients and self-serve (house agency)");
  assert.equal(brandKeyForServingAgency(IA_ID.toLowerCase(), IA_ID), "ia");
  assert.equal(brandKeyForServingAgency(IDA_ID, IA_ID), "ida", "served by the platform owner");
  assert.equal(brandKeyForServingAgency("11111111-2222-3333-4444-555555555555", IA_ID), "ida", "another agency: platform brand");
  assert.equal(brandKeyForServingAgency(null, IA_ID), "ia", "cannot tell: today's brand");
  assert.equal(brandKeyForServingAgency(IDA_ID, null), "ia");
});

test("portalUrlFor: IA keeps the caller's existing address exactly; IDA is app.getida.ai", () => {
  assert.equal(portalUrlFor("ia", "https://portal.intelligentanalyticsdm.com/", {}), "https://portal.intelligentanalyticsdm.com");
  assert.equal(portalUrlFor("ia", "https://staging-portal.example/", {}), "https://staging-portal.example", "an IA env override is kept");
  assert.equal(portalUrlFor("ia", undefined, {}), "https://portal.intelligentanalyticsdm.com");
  assert.equal(portalUrlFor("ida", "https://portal.intelligentanalyticsdm.com", {}), "https://app.getida.ai");
  assert.equal(portalUrlFor(null, "https://portal.intelligentanalyticsdm.com", {}), "https://portal.intelligentanalyticsdm.com");
});

test("the Portal and this API list the same Portal addresses", () => {
  assert.deepEqual({ ...BRAND_HOSTS }, {
    "portal.intelligentanalyticsdm.com": "ia",
    "app.getida.ai": "ida",
    "portal.getida.ai": "ida",
    "ida.localhost": "ida",
  });
});

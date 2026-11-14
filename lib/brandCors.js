// lib/brandCors.js - the Portal addresses this API always admits (IDA's own
// address, 13 Nov 2026, knowledge-base projects/RUNBOOK_IDA_APP_DOMAIN_2026-11-13.md).
//
// One Portal build serves Intelligent Analytics' white label
// (portal.intelligentanalyticsdm.com) and IDA (app.getida.ai). A CORS_ORIGINS
// setting REPLACES the default list, so an address that lives only in a
// setting is one that can be forgotten (oliver-api's DEFECT 11 Nov 2026: the
// apex app hosts never reached production's setting and every call failed).
// The two Portal addresses come from the one brand definition (lib/brand.js:
// IA's portalUrl, and IDA's, which BRAND_PORTAL_URL re-points on UAT), so they
// are admitted on every deploy whatever CORS_ORIGINS says. https only.
import { IA_BRAND, brandForKey } from "./brand.js";

function httpsOrigin(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === "https:" ? u.origin.toLowerCase() : "";
  } catch {
    return "";
  }
}

/** The brand Portal origins (IA's and IDA's), lower-case, no trailing slash. */
export function brandPortalOrigins(env = process.env) {
  return [...new Set([httpsOrigin(IA_BRAND.portalUrl), httpsOrigin(brandForKey("ida", env).portalUrl)].filter(Boolean))];
}

/** A CORS test for the brand Portal origins (built once, at start). */
export function makeBrandPortalOriginTest(env = process.env) {
  const allowed = new Set(brandPortalOrigins(env));
  return (origin) => typeof origin === "string" && allowed.has(origin);
}

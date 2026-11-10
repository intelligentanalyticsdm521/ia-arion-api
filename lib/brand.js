// lib/brand.js — THE PLATFORM BRAND, in one place (RB1, Brandon 10 Nov 2026).
//
// The software platform becomes its own brand, sold to agencies. "Intelligent
// Analytics" becomes only Brandon's consulting agency on it (agency #1). The
// platform's new name is not chosen yet, so every PLATFORM-brand string
// (product chrome, sign-in, system email senders, legal text, app names, the
// platform's own domains) reads from here, and the switch is a settings
// change. Today's values are the defaults: with no BRAND_* setting present,
// nothing a person sees or receives changes.
//
// NOT HERE: Intelligent Analytics THE AGENCY (consulting, "Created by
// Intelligent Analytics — <consultant>", IA's own business rows and seeds).
// Those stay as IA and are listed in test/fixtures/brand-allowlist.json.
//
// SAME SHAPE IN EVERY REPO (Portal src/config/brand.ts, LUMEN src/lib/brand.js,
// OLIVER/ARION/platform lib/brand.js, functions src/shared/brand.js). Change
// them together; test/brand.test.mjs pins the field list and the defaults.
// test/brand-strings-guard.test.mjs fails on a new hard-coded platform-brand
// string outside this file.

export const BRAND_DEFAULTS = Object.freeze({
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

/** field → setting name. Portal reads the same names with a VITE_ prefix. */
export const BRAND_SETTINGS = Object.freeze({
  platformName: "BRAND_PLATFORM_NAME",
  platformShortName: "BRAND_PLATFORM_SHORT_NAME",
  legalEntityName: "BRAND_LEGAL_ENTITY_NAME",
  supportEmail: "BRAND_SUPPORT_EMAIL",
  contactEmail: "BRAND_CONTACT_EMAIL",
  senderName: "BRAND_SENDER_NAME",
  senderDomain: "BRAND_SENDER_DOMAIN",
  noReplyAddress: "BRAND_NO_REPLY_ADDRESS",
  unsubscribeAddress: "BRAND_UNSUBSCRIBE_ADDRESS",
  appDomain: "BRAND_APP_DOMAIN",
  customerAppHost: "BRAND_CUSTOMER_APP_HOST",
  crewAppHost: "BRAND_CREW_APP_HOST",
  bookingHost: "BRAND_BOOKING_HOST",
  portalUrl: "BRAND_PORTAL_URL",
  marketingSiteUrl: "BRAND_MARKETING_SITE_URL",
  logoHorizontal: "BRAND_LOGO_HORIZONTAL",
  logoHorizontalOnDark: "BRAND_LOGO_HORIZONTAL_ON_DARK",
  logoLockup: "BRAND_LOGO_LOCKUP",
  logoIcon: "BRAND_LOGO_ICON",
});

/** Build the brand from a settings bag. Blank settings fall back to the default. */
export function brandFrom(env = {}) {
  const out = {};
  for (const [field, fallback] of Object.entries(BRAND_DEFAULTS)) {
    const v = env?.[BRAND_SETTINGS[field]];
    out[field] = typeof v === "string" && v.trim() ? v.trim() : fallback;
  }
  return Object.freeze(out);
}

export const BRAND = brandFrom(process.env);

/** A brand host or domain, escaped for use inside a RegExp. */
export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

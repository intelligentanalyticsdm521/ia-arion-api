// test/signup-brand-arion.test.mjs: brand by host, part 2 in arion-api (Brandon, 10 Nov 2026).
// A business keeps the brand of the Portal address it signed up on
// (core.tenants.signup_brand, platform-api migration 167). In arion-api:
//   - the Stripe webhook that creates a business stamps the checkout's brand
//     (oliver-api puts signup_brand in the metadata for IDA only);
//   - the onboarding emails (welcome, site ready, payment failed, portal
//     account, domain reminder), the activation link and the content agent's
//     "Needs you" email read the business's brand: IA exactly as before, IDA
//     with its own name and portal.getida.ai.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as T from "../lib/emailTemplates.js";
import { needsYouUrl } from "../lib/contentAgent/finishedEmail.js";
import { buildActivationUrl, paymentWelcome, brandLinks } from "../lib/welcomeEmail.js";
import { BRAND } from "../lib/brand.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const IA_PORTAL = (process.env.PORTAL_URL || BRAND.portalUrl);

const CASES = [
  ["welcomeEmail", { firstName: "A", planName: "Pro", billingCycle: "annual" }],
  ["siteReadyEmail", { firstName: "", domain: "x.com", wpLoginUrl: "https://x.com/wp-login.php", portalUrl: null, partial: true }],
  ["paymentFailedEmail", { firstName: "", amountUsd: 12.5, updatePaymentUrl: null }],
  ["byodPendingEmail", { firstName: "B", domain: "y.com" }],
  ["portalAccountInviteEmail", { firstName: "", email: "a@b.co", inviteRedeemUrl: "https://signin.test/x" }],
];

test("onboarding emails: IA is today's name and Portal link (with or without a brand named); IDA has its own", () => {
  for (const [fn, args] of CASES) {
    const before = T[fn](args);
    assert.deepEqual(T[fn]({ ...args, brandKey: "ia" }), before, `${fn}: naming IA changes nothing`);
    assert.match(before.subject + before.html, /Intelligent Analytics/, `${fn}: IA name`);
    assert.ok(before.html.includes(IA_PORTAL), `${fn}: IA Portal link`);
    const ida = T[fn]({ ...args, brandKey: "ida" });
    assert.doesNotMatch(ida.subject + ida.html, /Intelligent Analytics/, `${fn}: no IA name for an IDA business`);
    assert.match(ida.subject + ida.html, /\bIDA\b/, `${fn}: IDA name`);
    assert.ok(ida.html.includes("https://portal.getida.ai"), `${fn}: IDA Portal link`);
    assert.ok(!ida.html.includes(IA_PORTAL), `${fn}: no IA Portal link`);
  }
});

test("the content agent's Needs you link and the activation links follow the brand", () => {
  const env = { PORTAL_BASE_URL: "https://portal.intelligentanalyticsdm.com" };
  assert.equal(needsYouUrl(env), "https://portal.intelligentanalyticsdm.com/app/services/argus_agent_arion?tab=needs-you");
  assert.equal(needsYouUrl(env, "ida"), "https://portal.getida.ai/app/services/argus_agent_arion?tab=needs-you");
  const ia = buildActivationUrl({ email: "a@b.co", setupToken: null, tenantId: "T" });
  assert.equal(buildActivationUrl({ email: "a@b.co", setupToken: null, tenantId: "T", brandKey: "ia" }), ia);
  assert.match(buildActivationUrl({ email: "a@b.co", setupToken: null, tenantId: "T", brandKey: "ida" }), /^https:\/\/portal\.getida\.ai\/app\?welcome=1/);
  const pw = paymentWelcome({ email: "a@b.co", tenantId: "T", sessionId: "cs_1", brandKey: "ida" });
  assert.match(pw.onboardingLink, /^https:\/\/portal\.getida\.ai\/pricing\/onboarding\?session_id=cs_1$/);
  assert.match(pw.signInLink, /^https:\/\/portal\.getida\.ai\/app\?/);
  assert.deepEqual(paymentWelcome({ email: "a@b.co", tenantId: "T", sessionId: "cs_1", brandKey: "ia" }), paymentWelcome({ email: "a@b.co", tenantId: "T", sessionId: "cs_1" }));
});

test("brandLinks: IA hands the context back untouched; IDA moves every Portal link, nothing else", () => {
  const ctx = { vars: { welcome_link: `${IA_PORTAL}/app?welcome=1`, other: "https://example.com" }, list: [`${IA_PORTAL}/x`], n: 1 };
  assert.equal(brandLinks(ctx, "ia", IA_PORTAL), ctx, "the same object");
  const ida = brandLinks(ctx, "ida", IA_PORTAL);
  assert.equal(ida.vars.welcome_link, "https://portal.getida.ai/app?welcome=1");
  assert.equal(ida.vars.other, "https://example.com");
  assert.deepEqual(ida.list, ["https://portal.getida.ai/x"]);
  assert.equal(ida.n, 1);
});

test("the welcome email reads the business's brand when the caller names none, and moves its links", () => {
  const src = read("lib/welcomeEmail.js");
  assert.match(src, /const linkBrand = parseBrandKey\(brandKey\) \?\? await welcomeEmailDeps\.brandKeyOf\(tenantId\);/);
  assert.match(src, /\.\.\.brandLinks\(context, linkBrand,/);
});

test("the webhook stamps the checkout's brand on the business it creates; the dunning email reads the business's brand", () => {
  const ct = read("lib/coreTenants.js");
  const insert = ct.indexOf("INSERT INTO core.tenants");
  const stamp = ct.indexOf("await stampSignupBrand(platformPool, tenantId, signupBrand);");
  assert.ok(insert > 0 && stamp > insert, "stamped after the row exists");
  assert.match(ct, /signupBrand = 'ia',\n\} = \{\}\) \{/, "defaults to IA");
  const wh = read("routes/onboarding/webhook.js");
  assert.match(wh, /const signupBrand = parseBrandKey\(meta\.signup_brand\) \?\? 'ia';/);
  assert.match(wh, /stripeSubscriptionId: session\.subscription \|\| null,\n\s+signupBrand,\n/);
  assert.match(wh, /paymentFailedEmail\(\{ firstName: '', amountUsd, updatePaymentUrl: null, brandKey \}\)/);
  const pv = read("routes/provisioning.js");
  assert.match(pv, /const brandKey = await businessBrandKey\(\(\) => getPlatformPool\(\), tenant_id\);/);
});

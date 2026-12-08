// The website builder's Brand step (Brandon approved MOCKUP_BRAND_STEP_2026-12-08 on 8 Dec 2026, "Approved with your
// picks"): arion-api's half. The step's 29 fonts (+ the fonts it had before) as fontChoices; the Brand kit is sent only
// the fonts it carries (platform-api refuses the whole patch otherwise) and the website keeps the others in its own
// settings; the voice, icon style, word logo capitals and "Not picked yet" ride in the build's answers; the Brand kit
// card's offer and its one-time OLIVER checkout (for sale only with BRAND_KIT_SALE=on; was BRAND_KIT_PRICE_ID).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STEP_FONT_NAMES, KIT_FONT_NAMES, kitCarriesFont, stepFontChoices, brandFromKit, brandPatch } from "../lib/websiteBuilder/buildPrefill.js";
import { cleanBrandChoices, cleanInputs } from "../routes/websiteBuild.js";
import { offerFor, checkout, saleOn, priceCentsFrom, DEFAULT_PRICE_CENTS } from "../lib/websiteBuilder/brandKitSale.js";
import { siteFontsFor, voiceFor, VOICE_WORDS, brandForEmitters } from "../lib/websiteBuilder/studioBuild.js";
import { brandNotPickedYet } from "../lib/websiteBuilder/buildStore.js";

const NEW12 = ["Quicksand", "Archivo Black", "Anton", "Fredoka", "Baloo 2", "Bungee", "Lilita One", "Chewy", "Caveat", "Kalam", "Patrick Hand", "Permanent Marker"];
const ROUTES = readFileSync(new URL("../routes/websiteBuild.js", import.meta.url), "utf8");

test("decision 1: the step's list is the mockup's 29 then the fonts it had before; the 12 new ones are in it", () => {
  assert.equal(STEP_FONT_NAMES.length, 35);
  assert.equal(new Set(STEP_FONT_NAMES).size, 35, "no repeats");
  for (const n of NEW12) assert.ok(STEP_FONT_NAMES.includes(n), n);
  // Gate D: every font the step's dropdowns offered before (the kit's 14) is still there.
  for (const n of KIT_FONT_NAMES) assert.ok(STEP_FONT_NAMES.includes(n), `kept: ${n}`);
  assert.deepEqual(STEP_FONT_NAMES.slice(0, 5), ["Inter", "DM Sans", "Manrope", "Work Sans", "Open Sans"]);
});

test("fontChoices from the prefill: the step's list, plus any kit font the step does not list", () => {
  const kit = { colours: { primary: "#112233" }, fonts: { heading: "Inter", body: "Inter", catalog: [{ value: "Inter", label: "Inter (default)" }, { value: "Some Kit Font", label: "x" }] } };
  const b = brandFromKit(kit, {});
  assert.equal(b.fontChoices.length, 36);
  assert.deepEqual(b.fontChoices[0], { value: "Inter", label: "Inter" });
  assert.equal(b.fontChoices.at(-1).value, "Some Kit Font");
  assert.equal(stepFontChoices(null).length, 35);
});

test("the Brand kit is sent only fonts it carries (platform-api refuses a whole patch with any other); colors still go", () => {
  assert.equal(kitCarriesFont("montserrat"), true);
  assert.equal(kitCarriesFont("Fredoka"), false);
  const p = brandPatch({ colors: { primary: "#112233", secondary: "#445566", accent: null }, fonts: { heading: "Fredoka", body: "Inter" } });
  assert.deepEqual(p.fonts, { body: "Inter" });
  assert.equal(p.colours.primary, "#112233");
  const q = brandPatch({ colors: { primary: "#112233" }, fonts: { heading: "Bungee", body: "Caveat" } });
  assert.equal(q.fonts, undefined, "no font the kit carries: no fonts in the patch");
});

test("the website keeps a font the kit cannot carry in its own settings, written like the Portal's font list", () => {
  assert.deepEqual(siteFontsFor({ heading: "Fredoka", body: "Inter" }, kitCarriesFont), { heading: "'Fredoka', sans-serif" });
  assert.deepEqual(siteFontsFor({ heading: "Libre Baskerville", body: "PT Serif" }, kitCarriesFont), { heading: "'Libre Baskerville', serif", body: "'PT Serif', serif" });
  assert.deepEqual(siteFontsFor({ heading: "Montserrat", body: "Lato" }, kitCarriesFont), {});
  assert.deepEqual(siteFontsFor({ heading: "x'); }", body: "" }, kitCarriesFont), {}, "only plain names");
  const SRC = readFileSync(new URL("../lib/websiteBuilder/studioBuild.js", import.meta.url), "utf8");
  assert.match(SRC, /const ownFonts = siteFontsFor\(brand\.fonts, kitCarriesFont\);/);
  assert.match(SRC, /brand: \{ \.\.\.\(site_\.settings\?\.brand \|\| \{\}\), \.\.\.ownFonts \}/);
});

test("decision 6: the voice the pages are written in (Friendly / Expert / Bold), step A's own words kept too", () => {
  assert.deepEqual(Object.keys(VOICE_WORDS), ["friendly", "expert", "bold"]);
  assert.equal(voiceFor("", "bold"), "bold, short and confident");
  assert.equal(voiceFor("Plain and warm", "expert"), "expert, clear and calm; Plain and warm");
  assert.equal(voiceFor("Plain and warm", undefined), "Plain and warm");
  assert.equal(voiceFor("", undefined), "friendly and plain-spoken", "as before when nothing is picked");
  const e = brandForEmitters({ business: { name: "Your Business", brandVoice: "" }, brand: { voice: "friendly", colors: {} }, look: "classic", tier: "lite" });
  assert.equal(e.brand_voice, "friendly, warm and plain-spoken");
});

test("the build keeps the step's choices, cleaned: start, IDA's pick, voice, icon style, capitals, Not picked yet", () => {
  const c = cleanBrandChoices({ start: "decide", presetId: "games-night", voice: "expert", iconStyle: "hand", wordLogoUpper: true, fonts: { heading: "Fredoka", body: "Rubik" } });
  assert.deepEqual(c, { start: "decide", presetId: "games-night", voice: "expert", iconStyle: "hand", wordLogoUpper: true, notPickedYet: false, fonts: { heading: "Fredoka", body: "Rubik" } });
  // Decision 8: Skip for now, or decide-for-me with nothing picked, is "Not picked yet".
  assert.equal(cleanBrandChoices({ start: "skip" }).notPickedYet, true);
  assert.equal(cleanBrandChoices({ start: "decide" }).notPickedYet, true);
  assert.equal(cleanBrandChoices({ start: "have" }).notPickedYet, false);
  // Anything else is dropped.
  const bad = cleanBrandChoices({ start: "x", presetId: "<script>", voice: "loud", iconStyle: "3d", wordLogoUpper: "yes", fonts: { heading: "A<b>", body: "Lato" } });
  assert.equal(bad.start, undefined); assert.equal(bad.presetId, null); assert.equal(bad.voice, undefined); assert.equal(bad.iconStyle, undefined);
  assert.equal(bad.wordLogoUpper, false); assert.deepEqual(bad.fonts, { body: "Lato" });
  assert.equal(cleanBrandChoices({}).fonts, undefined, "no fonts sent: the Brand kit keeps its own");
  const r = cleanInputs({ business: { name: "Your Business", services: ["One"] }, brand: { colors: { primary: "#112233" }, start: "skip", voice: "bold", iconStyle: "line" }, look: "classic", pages: ["home", "contact"], address: { kind: "free", label: "yourbusiness" } }, { arion_tier: "lite" });
  assert.equal(r.inputs.brand.voice, "bold");
  assert.equal(r.inputs.brand.iconStyle, "line");
  assert.equal(r.inputs.brand.notPickedYet, true);
  assert.equal(r.inputs.brand.colors.primary, "#112233");
});

test("decision 4/5/11: the Brand kit card's offer: included with ARION Standard and up, for sale only with the sale on", () => {
  assert.equal(offerFor({ tier: "standard", env: {} }).state, "included");
  assert.equal(offerFor({ tier: "standard", env: {} }).priceCents, null);
  assert.equal(offerFor({ tier: "PRO", env: {} }).state, "included");
  assert.deepEqual(offerFor({ tier: "lite", env: {} }), { state: "coming_soon", priceCents: DEFAULT_PRICE_CENTS, kit: null });
  assert.equal(DEFAULT_PRICE_CENTS, 999);
  assert.deepEqual(offerFor({ tier: "lite", env: { BRAND_KIT_SALE: "on" } }), { state: "for_sale", priceCents: 999, kit: null });
  assert.equal(offerFor({ tier: "lite", env: { BRAND_KIT_SALE: "off" } }).state, "coming_soon");
  assert.equal(offerFor({ tier: "lite", env: { BRAND_KIT_PRICE_ID: "price_1Abcdefgh" } }).state, "coming_soon", "a Stripe price is no longer needed or read");
  assert.equal(saleOn({ BRAND_KIT_SALE: "  ON " }), true);
  assert.equal(priceCentsFrom({ BRAND_KIT_PRICE_CENTS: "1299" }), 1299);
  assert.equal(priceCentsFrom({ BRAND_KIT_PRICE_CENTS: "abc" }), 999);
});

test("Add Brand kit: the one-time OLIVER checkout (IA's Stripe), never a call while the sale is off", async () => {
  let called = 0;
  const no = await checkout({ tenantId: "t", siteId: "s" }, {}, async () => { called++; return {}; });
  assert.equal(no.ok, false); assert.equal(called, 0); assert.match(no.error, /coming soon/i);
  let seen = null;
  const env = { BRAND_KIT_SALE: "on", OLIVER_API_BASE_URL: "https://oliver.example/", PLATFORM_INTERNAL_TOKEN: "tok1,tok2" };
  const ok = await checkout({ tenantId: "t1", siteId: "s1", returnUrl: "https://portal.example/pricing/onboarding?x=1" }, env, async (url, init) => {
    seen = { url, init };
    return { ok: true, json: async () => ({ data: { checkout_url: "https://checkout.stripe.com/c/pay/cs_test_1", session_id: "cs_test_1" } }) };
  });
  assert.deepEqual(ok, { ok: true, checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_1" });
  assert.equal(seen.url, "https://oliver.example/internal/brand-kit-checkout");
  assert.equal(seen.init.headers["x-internal-token"], "tok1");
  assert.deepEqual(JSON.parse(seen.init.body), { tenantId: "t1", siteId: "s1", priceCents: 999, returnUrl: "https://portal.example/pricing/onboarding?x=1" });
  const bad = await checkout({ tenantId: "t1", siteId: "s1" }, env, async () => ({ ok: false, status: 404, json: async () => ({}) }));
  assert.equal(bad.ok, false); assert.match(bad.error, /nothing was charged/);
});

test("the routes: the card's offer, its checkout (refused unless for sale), Not picked yet and Keep this as my brand", () => {
  assert.match(ROUTES, /router\.get\('\/brand-kit', withCtx/);
  assert.match(ROUTES, /router\.post\('\/brand-kit\/checkout', withCtx/);
  assert.match(ROUTES, /if \(offer\.state !== 'for_sale'\) return err\(res, 409, 'COMING_SOON'/);
  assert.match(ROUTES, /if \(offer\.state === 'included'\) return err\(res, 409, 'INCLUDED'/);
  assert.match(ROUTES, /router\.get\('\/brand-status', withCtx/);
  assert.match(ROUTES, /router\.post\('\/brand-status', withCtx/);
  assert.match(ROUTES, /\.\.\.cleanBrandChoices\(brand\)/);
  assert.deepEqual(brandNotPickedYet({ inputs_json: JSON.stringify({ brand: { notPickedYet: true } }) }), { notPickedYet: true, presetName: null });
  assert.deepEqual(brandNotPickedYet({ inputs_json: "{" }), { notPickedYet: false, presetName: null });
  assert.deepEqual(brandNotPickedYet(null), { notPickedYet: false, presetName: null });
});

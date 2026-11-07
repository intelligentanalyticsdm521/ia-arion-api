// test/domain-complete-setup.test.mjs - a paid domain left "pending_setup" at
// Hostinger is registered by "Complete domain setup" right after the purchase
// (6 Nov 2026: iagamelab.com and intelligentanalyticsdm.net were paid but never
// registered, so the internet never found them).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { finishDomainSetup } from "../lib/hostinger.js";

const noSleep = async () => {};

test("awaiting setup: the setup is completed once, with the business as all four contacts", async () => {
  const calls = [];
  const r = await finishDomainSetup("iagamelab.com", 16500131, { deps: {
    status: async () => "pending_setup",
    setup: async (d, w) => { calls.push([d, w]); return { ok: true, data: { message: "Request accepted" } }; },
    sleep: noSleep,
  } });
  assert.deepEqual(calls, [["iagamelab.com", 16500131]]);
  assert.equal(r.status, "setup_requested");
});

test("already active: nothing more is asked", async () => {
  let asked = 0;
  const r = await finishDomainSetup("x.com", 1, { deps: { status: async () => "active", setup: async () => { asked++; return { ok: true }; }, sleep: noSleep } });
  assert.equal(r.registered, true);
  assert.equal(asked, 0);
});

test("not on the list yet: it waits, then completes the setup when it shows as awaiting setup", async () => {
  const seen = [null, null, "pending_setup"];
  let asked = 0;
  const r = await finishDomainSetup("x.com", 1, { deps: { status: async () => seen.shift(), setup: async () => { asked++; return { ok: true }; }, sleep: noSleep } });
  assert.equal(asked, 1);
  assert.equal(r.status, "setup_requested");
});

test("a refused setup is reported, never thrown", async () => {
  const r = await finishDomainSetup("x.com", 1, { deps: { status: async () => "pending_setup", setup: async () => ({ ok: false, error: "HTTP 422: bad" }), sleep: noSleep } });
  assert.equal(r.registered, false);
  assert.match(r.error, /422/);
});

test("purchaseDomain finishes the setup for every caller (website domains, the cold sender, onboarding)", () => {
  const src = fs.readFileSync(new URL("../lib/hostinger.js", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("export async function purchaseDomain"), src.indexOf("export async function domainListStatus"));
  assert.match(body, /await finishDomainSetup\(domain, whoisOwnerId/);
  assert.match(src, /\/api\/domains\/v1\/portfolio\/\$\{encodeURIComponent\(domain\)\}\/setup/);
});

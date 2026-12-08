// test/brand-kit-sale-1208.test.mjs — the Brand kit on the website Brand step, arion-api's half of the purchase
// (Brandon 8 Dec 2026: B1 "Free basics + $9.99 Brand kit", B2 MOCKUP_BRAND_STEP_2026-12-08 approved).
//
//   1. The card's states: included (Standard and up, the kit is theirs), purchased (making / ready), for sale while
//      BRAND_KIT_SALE=on, coming soon while off; the session id is never sent to the Portal.
//   2. recordPaid: the purchase is kept once and the kit is made once (Stripe's retry and a second hand-off answer
//      what is there), a second Checkout for a website that has the kit never makes a second kit, a row left at
//      "making" is made on the next call, and a website that is not the business's is refused.
//   3. The internal route POST /internal/website-build/brand-kit-paid: the platform token, the session id and ids.
//   4. The routes: GET /brand-kit reads the purchase, checkout refuses a website that has it, /logo takes a kit logo.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { readFileSync } from "node:fs";
import { offerFor, kitView, kitOpen, KIT_CONTENTS, KIT_LOGO_IDS } from "../lib/websiteBuilder/brandKitSale.js";
import { recordPaid, pickLogo, READ_SQL } from "../lib/websiteBuilder/brandKitStore.js";
import { createWebsiteBuildInternalRouter, buildDeps } from "../routes/websiteBuild.js";

const ROUTES = readFileSync(new URL("../routes/websiteBuild.js", import.meta.url), "utf8");
const MIGRATION = readFileSync(new URL("../db/migrations/185_site_brand_kit.sql", import.meta.url), "utf8");
const T = "38FB1B5C-D0EE-4401-AAC1-0E5D4A9F3C47";
const S = "4EEAA7AF-9B38-466B-984D-D007F39F2731";

test("1. the card's states", () => {
  const inc = offerFor({ tier: "standard", env: {} });
  assert.equal(inc.state, "included");
  assert.equal(inc.kit.status, "ready", "a plan that includes it has its kit");
  assert.deepEqual(inc.kit.logos.map((l) => l.kind), ["Badge", "Monogram", "Emblem"]);
  assert.deepEqual(offerFor({ tier: "lite", env: {} }), { state: "coming_soon", priceCents: 999, kit: null });
  assert.deepEqual(offerFor({ tier: "lite", env: { BRAND_KIT_SALE: "on" } }), { state: "for_sale", priceCents: 999, kit: null });
  const making = offerFor({ tier: "lite", env: { BRAND_KIT_SALE: "on" }, purchase: { status: "making", stripe_session_id: "cs_test_secretish", paid_at: new Date("2026-12-08T15:00:00Z") } });
  assert.equal(making.state, "purchased");
  assert.deepEqual(making.kit, { status: "making", logos: [], pickedLogo: null, paidAt: "2026-12-08T15:00:00.000Z", readyAt: null });
  assert.doesNotMatch(JSON.stringify(making), /cs_test/, "the session id stays on the server");
  const ready = offerFor({ tier: "lite", env: {}, purchase: { status: "ready", kit_json: JSON.stringify(KIT_CONTENTS), picked_logo: "monogram" } });
  assert.equal(ready.state, "purchased", "bought stays bought even when the sale is switched off");
  assert.equal(ready.kit.status, "ready");
  assert.equal(ready.kit.logos.length, 3);
  assert.equal(ready.kit.pickedLogo, "monogram");
  assert.equal(kitOpen(ready), true);
  assert.equal(kitOpen(making), false);
  assert.equal(kitOpen(inc), true);
  assert.equal(kitOpen(offerFor({ tier: "lite", env: { BRAND_KIT_SALE: "on" } })), false);
  assert.equal(kitView({ status: "weird", kit_json: "{" }).status, "making");
  assert.deepEqual(KIT_LOGO_IDS, ["badge", "monogram", "emblem"]);
});

/** A fake iadm_services pool that keeps arion.site_brand_kit rows. */
function fakePool({ sites = [[S, T]], rows = {} } = {}) {
  const world = { rows, inserts: 0, updates: [] };
  world.pool = {
    request() {
      const inputs = {};
      const rq = {
        input(n, _t, v) { inputs[n] = v; return rq; },
        async query(text) {
          const flat = String(text).replace(/\s+/g, " ").trim();
          if (flat.startsWith("SELECT TOP 1 site_id FROM arion.site WHERE")) {
            return { recordset: sites.some(([s, t]) => s === inputs.site && t === inputs.tenant) ? [{ site_id: inputs.site }] : [] };
          }
          if (text === READ_SQL) {
            const r = world.rows[inputs.site];
            return { recordset: r && r.tenant_id === inputs.tenant ? [{ ...r }] : [] };
          }
          if (flat.startsWith("INSERT INTO arion.site_brand_kit")) {
            if (world.rows[inputs.site]) throw new Error("Violation of PRIMARY KEY constraint 'PK_site_brand_kit'");
            if (Object.values(world.rows).some((r) => r.stripe_session_id === inputs.session)) throw new Error("Cannot insert duplicate key row in object 'arion.site_brand_kit' with unique index 'UX_site_brand_kit_session'");
            world.inserts++;
            world.rows[inputs.site] = { site_id: inputs.site, tenant_id: inputs.tenant, status: "making", stripe_session_id: inputs.session, paid_cents: inputs.cents, kit_json: null, picked_logo: null, paid_at: new Date(), ready_at: null };
            return { rowsAffected: [1] };
          }
          if (flat.startsWith("UPDATE arion.site_brand_kit SET picked_logo")) {
            const r = world.rows[inputs.site];
            if (!r || r.tenant_id !== inputs.tenant) return { rowsAffected: [0] };
            r.picked_logo = inputs.logo;
            return { rowsAffected: [1] };
          }
          if (flat.startsWith("UPDATE arion.site_brand_kit")) { world.updates.push(flat); return { rowsAffected: [1] }; }
          throw new Error(`fake pool: not taught: ${flat.slice(0, 100)}`);
        },
      };
      return rq;
    },
  };
  return world;
}

test("2. recordPaid: kept once, the kit made once; a retry, a second Checkout and another business's website", async () => {
  const w = fakePool();
  let made = 0;
  const deps = { makeKit: async (_p, row) => { made++; w.rows[row.site_id].status = "ready"; w.rows[row.site_id].kit_json = JSON.stringify(KIT_CONTENTS); return { ...row, status: "ready" }; } };
  const first = await recordPaid(w.pool, { siteId: S, tenantId: T, sessionId: "cs_test_kit_1", paidCents: 999 }, deps);
  assert.deepEqual(first, { status: "ready", already: false });
  assert.equal(w.inserts, 1);
  assert.equal(made, 1, "delivery started");
  assert.equal(w.rows[S].paid_cents, 999);

  // Stripe's retry / OLIVER's second hand-off: the same session answers what is there; nothing is made again.
  const again = await recordPaid(w.pool, { siteId: S, tenantId: T, sessionId: "cs_test_kit_1", paidCents: 999 }, deps);
  assert.deepEqual(again, { status: "ready", already: true });
  assert.equal(w.inserts, 1);
  assert.equal(made, 1, "delivery started once");

  // A second paid Checkout for the same website (two tabs): no second kit; logged for a refund by hand.
  const warn = console.warn; const warned = []; console.warn = (m) => warned.push(m);
  try {
    const second = await recordPaid(w.pool, { siteId: S, tenantId: T, sessionId: "cs_test_kit_2" }, deps);
    assert.deepEqual(second, { status: "ready", already: true, otherSession: true });
  } finally { console.warn = warn; }
  assert.equal(made, 1);
  assert.match(warned[0], /Refund the second by hand/);

  // A website that is not this business's.
  assert.deepEqual(await recordPaid(w.pool, { siteId: S, tenantId: "a0000001-0000-0000-0000-000000000001", sessionId: "cs_test_kit_3" }, deps), { notFound: true });
  assert.equal(made, 1);
});

test("2b. a row left at making (a crash after it was kept) is made on the next call; a failed make is kept on the row and thrown", async () => {
  const w = fakePool({ rows: { [S]: { site_id: S, tenant_id: T, status: "making", stripe_session_id: "cs_test_kit_1", kit_json: null } } });
  let made = 0;
  await assert.rejects(recordPaid(w.pool, { siteId: S, tenantId: T, sessionId: "cs_test_kit_1" }, { makeKit: async () => { made++; throw new Error("disk full"); } }), /disk full/);
  assert.match(w.updates.at(-1), /SET error = @err/);
  const out = await recordPaid(w.pool, { siteId: S, tenantId: T, sessionId: "cs_test_kit_1" }, { makeKit: async (_p, row) => { made++; return { ...row, status: "ready" }; } });
  assert.deepEqual(out, { status: "ready", already: true });
  assert.equal(made, 2);
  assert.equal(w.inserts, 0);
});

test("2c. the real makeKit writes the kit's contents and turns the row ready (only a row not ready yet)", async () => {
  const w = fakePool();
  const out = await recordPaid(w.pool, { siteId: S, tenantId: T, sessionId: "cs_test_kit_9" });
  assert.equal(out.status, "ready");
  assert.match(w.updates[0], /^UPDATE arion\.site_brand_kit SET status = N'ready', kit_json = @kit/);
  assert.match(w.updates[0], /WHERE site_id = @site AND status <> N'ready'$/);
  assert.equal(await pickLogo(w.pool, { siteId: S, tenantId: T, logoId: "emblem" }), true);
  assert.equal(w.rows[S].picked_logo, "emblem");
  assert.equal(await pickLogo(w.pool, { siteId: S, tenantId: T, logoId: "not-a-kit-logo" }), false);
});

test("3. POST /internal/website-build/brand-kit-paid: the platform token, the ids, once", async () => {
  const saved = { getPool: buildDeps.getPool, brandKitStore: buildDeps.brandKitStore, tok: process.env.PLATFORM_INTERNAL_TOKEN };
  process.env.PLATFORM_INTERNAL_TOKEN = "tok";
  const calls = [];
  buildDeps.getPool = async () => ({});
  buildDeps.brandKitStore = { recordPaid: async (_p, a) => { calls.push(a); return a.siteId === S ? { status: "ready", already: calls.length > 1 } : { notFound: true }; } };
  const app = express();
  app.use(express.json());
  app.use("/internal/website-build", createWebsiteBuildInternalRouter());
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const post = (body, token = "tok") => fetch(`http://127.0.0.1:${server.address().port}/internal/website-build/brand-kit-paid`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-internal-token": token } : {}) }, body: JSON.stringify(body) });
  try {
    assert.equal((await post({ sessionId: "cs_test_kit_1", siteId: S, tenantId: T }, null)).status, 401);
    assert.equal((await post({ sessionId: "nope", siteId: S, tenantId: T })).status, 400);
    assert.equal((await post({ sessionId: "cs_test_kit_1", siteId: "x", tenantId: T })).status, 400);
    assert.equal(calls.length, 0);
    const ok = await post({ sessionId: "cs_test_kit_1", siteId: S, tenantId: T, paidCents: 999 });
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).data, { status: "ready", already: false });
    assert.deepEqual(calls[0], { siteId: S, tenantId: T, sessionId: "cs_test_kit_1", paidCents: 999 });
    const again = await post({ sessionId: "cs_test_kit_1", siteId: S, tenantId: T, paidCents: 999 });
    assert.deepEqual((await again.json()).data, { status: "ready", already: true });
    const other = await post({ sessionId: "cs_test_kit_1", siteId: "11111111-1111-1111-1111-111111111111", tenantId: T });
    assert.equal(other.status, 404);
  } finally {
    server.close();
    buildDeps.getPool = saved.getPool;
    buildDeps.brandKitStore = saved.brandKitStore;
    if (saved.tok === undefined) delete process.env.PLATFORM_INTERNAL_TOKEN; else process.env.PLATFORM_INTERNAL_TOKEN = saved.tok;
  }
});

test("4. the routes and the migration", () => {
  assert.match(ROUTES, /purchase: await buildDeps\.brandKitStore\.readPurchase\(c\.pool, c\.site\.site_id, c\.tenantId\)/);
  assert.match(ROUTES, /if \(offer\.state === 'purchased'\) return err\(res, 409, 'ALREADY_BOUGHT', 'You have the Brand kit already\. Nothing was charged\.'\)/);
  assert.match(ROUTES, /if \(!buildDeps\.brandKit\.kitOpen\(await kitOffer\(c\)\)\) return err\(res, 402, 'BRAND_KIT_NOT_READY'/);
  assert.match(ROUTES, /if \(kitLogo\) await buildDeps\.brandKitStore\.pickLogo/);
  assert.match(ROUTES, /router\.post\('\/brand-kit-paid', flowActionGuard\(\)/);
  assert.doesNotMatch(ROUTES, /BRAND_KIT_PRICE_ID/, "no Stripe price is needed any more");
  assert.match(MIGRATION, /IF OBJECT_ID\('arion\.site_brand_kit', 'U'\) IS NULL/);
  assert.match(MIGRATION, /CREATE UNIQUE INDEX UX_site_brand_kit_session ON arion\.site_brand_kit \(stripe_session_id\)/);
  assert.match(MIGRATION, /CONSTRAINT PK_site_brand_kit PRIMARY KEY \(site_id\)/);
});

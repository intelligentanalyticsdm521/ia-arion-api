// test/arion-storage-cap.test.mjs
//
// 3.9 (10 Nov 2026). ARION storage 1 / 10 / 50 / 200 GB from the catalog row arion_storage, decided
// by the entitlement answer (features.arion_storage.limit). lib/arionStorage.js measures websites +
// kept site pictures + the Media Library; GET /arion/sites/storage is the meter; a WordPress import
// is refused (402 STORAGE_LIMIT_REACHED) once storage is full. LUMEN refuses new Media Library
// pictures with the same SQL (src/lib/arionStorage.js).
//
// MUTATIONS (each made, red here, restored):
//   M1 storageMeter ignores addingBytes             -> "a picture that does not fit" red
//   M2 the import's storage check removed            -> "the WordPress import asks first" red
//   M3 STORAGE_USED_SQL drops the Media Library line -> "measures all three" red
//   M4 the setting ignored (enforced always true)     -> "OFF: nothing is refused" red
//   M5 extra storage not added                        -> "extra storage bought" red
//   M6 NEAR_SHARE 0.5                                 -> "the near-limit note" red
//
//   M9 the default flipped (not in CAP_DEFAULT_ON)    -> "not set = ON, today's production" red
//
// 16 Nov 2026: CAP_ARION_STORAGE_ENFORCE (lib/planCap.js) is ON when not set (this cap refused on
// production before the setting existed); only an explicit "off" turns it off, and then the check
// measures and logs and the import goes through.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  STORAGE_USED_SQL, STORAGE_CAP_KEY, GB, storageLimitGb, storageMeter, storageMessage, storageRefusal, storageDeps, storageUsed,
  storageCheck, extraStorageGb, EXTRA_STORAGE_KEY, storageCapShape,
} from "../lib/arionStorage.js";
import { CAP_SETTING, CAP_DEFAULT_ON, NEAR_SHARE, capEnforced } from "../lib/planCap.js";
import { arionCapability, arionLimit } from "../lib/arionCatalog.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const saved = { ...storageDeps };
afterEach(() => Object.assign(storageDeps, saved));

const payload = (limit, allowed = true, more = {}) => ({ sources: { catalog: "ok" }, addon_units: { decided: true, units: {} }, ...more, features: { [STORAGE_CAP_KEY]: { allowed, limit }, ...(more.features || {}) } });
const ON = { CAP_ARION_STORAGE_ENFORCE: "on" };
const used = (bytes) => ({ bytes, parts: { websites: bytes, site_pictures: 0, media_library: 0 } });

test("the numbers are the catalog's: 1 / 10 / 50 / 200 GB, nothing typed in the module", () => {
  assert.equal(arionCapability(STORAGE_CAP_KEY).kind, "usage");
  assert.deepEqual(["lite", "standard", "pro", "business"].map((t) => arionLimit(STORAGE_CAP_KEY, t)), [1, 10, 50, 200]);
  const src = fs.readFileSync(path.join(ROOT, "lib/arionStorage.js"), "utf8");
  assert.ok(!/\b(10|50|200)\s*\*\s*GB\b|limitGb\s*=\s*\d/.test(src), "no plan number in the module");
});

test("measures all three stores for one business", async () => {
  for (const t of ["arion.site", "arion.site_media", "lumen.brand_asset"]) assert.ok(STORAGE_USED_SQL.includes(`OBJECT_ID('${t}', 'U')`), t);
  assert.match(STORAGE_USED_SQL, /storage_used_mb/);
  assert.match(STORAGE_USED_SQL, /deleted_at IS NULL/);
  const asked = [];
  const pool = { request() { const r = { input(n, _t, v) { asked.push([n, v]); return r; }, async query() { return { recordset: [{ websites: 3 * 1048576, site_pictures: 500, media_library: 1000 }] }; } }; return r; } };
  const u = await storageUsed(pool, "11111111-2222-3333-4444-555555555555");
  assert.deepEqual(u, { bytes: 3 * 1048576 + 1500, parts: { websites: 3 * 1048576, site_pictures: 500, media_library: 1000 } });
  assert.deepEqual(asked, [["tenantId", "11111111-2222-3333-4444-555555555555"]]);
});

test("the limit is read from the answer; no answer, not allowed or no number = no limit", () => {
  assert.equal(storageLimitGb(payload(10)), 10);
  assert.equal(storageLimitGb(payload(null)), null);
  assert.equal(storageLimitGb(payload(10, false)), null);
  assert.equal(storageLimitGb(null), null);
  assert.equal(storageLimitGb({ sources: { catalog: "unreadable" }, features: { [STORAGE_CAP_KEY]: { allowed: true, limit: 1 } } }), null);
});

test("the meter: at the cap is full; a picture that does not fit is full; under it is not", () => {
  assert.equal(storageMeter(used(GB), 1).full, true);
  assert.equal(storageMeter(used(GB - 10), 1, 100).full, true);
  assert.equal(storageMeter(used(GB - 100), 1, 100).full, false);
  assert.deepEqual(storageMeter(used(5), null), { usedBytes: 5, limitBytes: null, limitGb: null, full: false, parts: used(5).parts });
  assert.equal(storageMessage(1), "Your plan includes 1 GB of storage and it is full. Delete files you no longer need, or upgrade for more.");
});

test("the setting: CAP_ARION_STORAGE_ENFORCE, ON by default; only an explicit off turns it off", () => {
  assert.equal(CAP_SETTING.arion_storage, "CAP_ARION_STORAGE_ENFORCE");
  assert.ok(CAP_DEFAULT_ON.includes("CAP_ARION_STORAGE_ENFORCE"));
  for (const env of [{}, { CAP_ARION_STORAGE_ENFORCE: "" }, { CAP_ARION_STORAGE_ENFORCE: "x" }, ON]) assert.equal(capEnforced("CAP_ARION_STORAGE_ENFORCE", env), true, JSON.stringify(env));
  for (const v of ["off", "false", "0", "no"]) assert.equal(capEnforced("CAP_ARION_STORAGE_ENFORCE", { CAP_ARION_STORAGE_ENFORCE: v }), false, v);
});

test("not set = ON, today's production: full storage refuses the import", async () => {
  storageDeps.env = () => ({});
  storageDeps.getEntitlements = async () => payload(1);
  storageDeps.storageUsed = async () => used(GB + 1);
  assert.equal((await storageRefusal({}, "t"))?.error, "storage_limit_reached");
});

test("OFF (an explicit off): a full business is not refused and gets no note", async () => {
  for (const env of [{ CAP_ARION_STORAGE_ENFORCE: "off" }, { CAP_ARION_STORAGE_ENFORCE: "false" }]) {
    storageDeps.env = () => env;
    storageDeps.getEntitlements = async () => payload(1);
    storageDeps.storageUsed = async () => used(GB + 1);
    assert.equal(await storageRefusal({}, "t"), null);
    storageDeps.storageUsed = async () => used(GB * 0.9);
    assert.deepEqual(await storageCheck({}, "t"), { refusal: null, note: null, cap: null });
  }
});

test("extra storage bought adds its blocks (catalog block size); unreadable extra never refuses", async () => {
  const withBlocks = (n, size = 100, decided = true) => payload(10, true, {
    addon_units: { decided, units: { [EXTRA_STORAGE_KEY]: n } },
    features: { [EXTRA_STORAGE_KEY]: { allowed: true, availability: "coming_soon", terms: size == null ? {} : { units: size, price_cents: 499 } } },
  });
  assert.deepEqual(extraStorageGb(withBlocks(2)), { gb: 200, known: true });
  assert.equal(storageLimitGb(withBlocks(2)), 210);
  assert.equal(storageLimitGb(withBlocks(0)), 10);
  assert.deepEqual(extraStorageGb(withBlocks(2, null)), { gb: 0, known: false });
  storageDeps.env = () => ON;
  storageDeps.storageUsed = async () => used(GB * 50);
  storageDeps.getEntitlements = async () => withBlocks(1);
  assert.equal(await storageRefusal({}, "t"), null, "10 + 100 GB holds 50 GB");
  storageDeps.getEntitlements = async () => withBlocks(0, 100, false);
  assert.equal(await storageRefusal({}, "t"), null, "extra storage undecided: never refused");
});

test("the way up names the extra storage add-on only when it is sold", () => {
  const sold = payload(1, true, { features: { [EXTRA_STORAGE_KEY]: { availability: "live" } } });
  assert.equal(storageMessage(1, sold), "Your plan includes 1 GB of storage and it is full. Delete files you no longer need, add more storage on Plan & Pricing, or upgrade for more.");
  assert.equal(storageMessage(1, payload(1)), "Your plan includes 1 GB of storage and it is full. Delete files you no longer need, or upgrade for more.");
});

test("the near-limit note at 80% or more (ON); none below or OFF", async () => {
  assert.equal(NEAR_SHARE, 0.8);
  storageDeps.env = () => ON;
  storageDeps.getEntitlements = async () => payload(10);
  storageDeps.storageUsed = async () => used(GB * 8.2);
  const c = await storageCheck({}, "t");
  assert.equal(c.refusal, null);
  assert.equal(c.note, "You are using 8.2 GB of the 10 GB of storage your plan includes. Delete files you no longer need, or upgrade for more.");
  assert.ok(![0x2014, 0x2013].some((c0) => c.note.includes(String.fromCharCode(c0))), "no em or en dash");
  storageDeps.storageUsed = async () => used(GB * 7);
  assert.equal((await storageCheck({}, "t")).note, null);
  storageDeps.env = () => ({ CAP_ARION_STORAGE_ENFORCE: "off" });
  storageDeps.storageUsed = async () => used(GB * 8.2);
  assert.equal((await storageCheck({}, "t")).note, null);
});

test("ON: full is refused, room is not, a failure lets it through", async () => {
  storageDeps.env = () => ON;
  storageDeps.getEntitlements = async () => payload(1);
  storageDeps.storageUsed = async () => used(GB + 1);
  const r = await storageRefusal({}, "t");
  assert.equal(r.error, "storage_limit_reached");
  assert.equal(r.limitGb, 1);
  assert.equal(r.setting, "CAP_ARION_STORAGE_ENFORCE");
  storageDeps.storageUsed = async () => used(10);
  assert.equal(await storageRefusal({}, "t"), null);
  storageDeps.storageUsed = async () => { throw new Error("db down"); };
  assert.equal(await storageRefusal({}, "t"), null);
});

test("the WordPress import asks first; the meter route exists; publish and post saves are not refused", () => {
  const posts = fs.readFileSync(path.join(ROOT, "routes/arion/sitePosts.js"), "utf8");
  const imp = posts.slice(posts.indexOf("router.post('/import-wordpress'"));
  assert.ok(imp.indexOf("postsDeps.storageCheck(") > -1 && imp.indexOf("postsDeps.storageCheck(") < imp.indexOf("W.importWordPressPosts("));
  assert.match(imp, /const full = room\.refusal;\s*if \(full\) return res\.status\(402\)\.json\(\{ error: \{ code: 'STORAGE_LIMIT_REACHED'/);
  assert.match(imp, /limit_note: limitNoteOf\('storage', room\.cap\)/, "the note, with the shared shape, rides the import's answer");
  assert.match(imp, /details: \{ limitGb: full\.limitGb, usedBytes: full\.usedBytes, \.\.\.room\.cap \}/, "the refusal carries the shape");
  const save = posts.slice(posts.indexOf("async function save("), posts.indexOf("router.post('/posts'"));
  assert.ok(!/storageRefusal|storageCheck/.test(save), "saving a post is never refused for storage");
  const sites = fs.readFileSync(path.join(ROOT, "routes/arion/sites.js"), "utf8");
  assert.ok(sites.indexOf("router.get('/storage'") > -1 && sites.indexOf("router.get('/storage'") < sites.indexOf("router.get('/:siteId'"), "the meter is matched before /:siteId");
});

test("the same SQL as LUMEN's src/lib/arionStorage.js (when it is beside this repo)", async (t) => {
  // The first sibling found: the candidate (ic-) is compared with the candidate.
  const sibs = ["cp-lumen", "ic-lumen", "cs-lumen"].map((d) => path.join(ROOT, "..", d, "src/lib/arionStorage.js")).filter((p) => fs.existsSync(p)).slice(0, 1);
  if (!sibs.length) return t.skip("no LUMEN checkout beside this repo");
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  let compared = 0;
  for (const p of sibs) {
    let m;
    try { m = require(p); } catch { continue; }
    if (!m.STORAGE_USED_SQL) continue;
    assert.equal(m.STORAGE_USED_SQL, STORAGE_USED_SQL, p);
    compared += 1;
  }
  if (!compared) t.skip("no LUMEN sibling carries the storage cap yet");
});

// 16 Nov 2026: the storage cap's note and refusal carry ONE shape { setting, limit, used, unit,
// wayUp, sentence } (lib/planCap.js capShape), so a limit screen can draw a bar without more API work.
//
// MUTATIONS (each made, red here, restored):
//   M10 the refusal's shape dropped from storageCheck            -> "the refusal carries the shape" red
//   M11 the note's shape dropped                                 -> "the note carries the shape" red
//   M12 the way up always "upgrade"                              -> "the add-on is the way up" red
//   M13 used in bytes instead of GB                              -> "the refusal carries the shape" red
//   M14 the import route stops passing the shape                 -> "the WordPress import asks first" red
test("the refusal carries the shape: GB, used now, the way up as data; the old fields stay", async () => {
  storageDeps.env = () => ON;
  storageDeps.getEntitlements = async () => payload(1);
  storageDeps.storageUsed = async () => used(GB * 1.5);
  const c = await storageCheck({}, "t");
  assert.deepEqual(c.cap, {
    setting: "CAP_ARION_STORAGE_ENFORCE", limit: 1, used: 1.5, unit: "GB",
    wayUp: { kind: "upgrade", label: "Upgrade your plan" },
    sentence: "Your plan includes 1 GB of storage and it is full. Delete files you no longer need, or upgrade for more.",
  });
  for (const k of Object.keys(c.cap)) assert.deepEqual(c.refusal[k], c.cap[k], `refusal.${k}`);
  assert.equal(c.refusal.message, c.cap.sentence);
  assert.equal(c.refusal.limitGb, 1);
  assert.equal(c.refusal.usedBytes, GB * 1.5);
  assert.equal(c.note, null);
});

test("the note carries the shape (used = GB after this file)", async () => {
  storageDeps.env = () => ON;
  storageDeps.getEntitlements = async () => payload(10);
  storageDeps.storageUsed = async () => used(GB * 8.2);
  const c = await storageCheck({}, "t");
  assert.equal(c.refusal, null);
  assert.equal(c.cap.used, 8.2);
  assert.equal(c.cap.limit, 10);
  assert.equal(c.cap.unit, "GB");
  assert.equal(c.cap.sentence, c.note);
  storageDeps.storageUsed = async () => used(GB * 7);
  assert.equal((await storageCheck({}, "t")).cap, null, "not near: no shape");
});

test("the add-on is the way up when it is sold, with its label", () => {
  const sold = payload(1, true, { features: { [EXTRA_STORAGE_KEY]: { availability: "live" } } });
  assert.deepEqual(storageCapShape({ usedBytes: GB, limitGb: 1, payload: sold, sentence: "s" }).wayUp, { kind: "addon", label: "Add more storage" });
  assert.deepEqual(storageCapShape({ usedBytes: GB, limitGb: 1, payload: payload(1), sentence: "s" }).wayUp, { kind: "upgrade", label: "Upgrade your plan" });
  // 16 Nov 2026 (plan limits Question 6; getida.ai "Add 100 GB to any plan for $4.99/mo."): with the
  // catalog row's terms, the label names the block and the price a month rides along.
  const priced = payload(1, true, { features: { [EXTRA_STORAGE_KEY]: { availability: "live", terms: { price_cents: 499, units: 100 } } } });
  assert.deepEqual(storageCapShape({ usedBytes: GB, limitGb: 1, payload: priced, sentence: "s" }).wayUp, { kind: "addon", label: "Add 100 GB", priceMonthly: 4.99 });
});

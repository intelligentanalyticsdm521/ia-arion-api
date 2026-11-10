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
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  STORAGE_USED_SQL, STORAGE_CAP_KEY, GB, storageLimitGb, storageMeter, storageMessage, storageRefusal, storageDeps, storageUsed,
} from "../lib/arionStorage.js";
import { arionCapability, arionLimit } from "../lib/arionCatalog.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const saved = { ...storageDeps };
afterEach(() => Object.assign(storageDeps, saved));

const payload = (limit, allowed = true) => ({ sources: { catalog: "ok" }, features: { [STORAGE_CAP_KEY]: { allowed, limit } } });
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

test("storageRefusal: full is refused, room is not, a failure lets it through", async () => {
  storageDeps.getEntitlements = async () => payload(1);
  storageDeps.storageUsed = async () => used(GB + 1);
  const r = await storageRefusal({}, "t");
  assert.equal(r.error, "storage_limit_reached");
  assert.equal(r.limitGb, 1);
  storageDeps.storageUsed = async () => used(10);
  assert.equal(await storageRefusal({}, "t"), null);
  storageDeps.storageUsed = async () => { throw new Error("db down"); };
  assert.equal(await storageRefusal({}, "t"), null);
});

test("the WordPress import asks first; the meter route exists; publish and post saves are not refused", () => {
  const posts = fs.readFileSync(path.join(ROOT, "routes/arion/sitePosts.js"), "utf8");
  const imp = posts.slice(posts.indexOf("router.post('/import-wordpress'"));
  assert.ok(imp.indexOf("postsDeps.storageRefusal(") > -1 && imp.indexOf("postsDeps.storageRefusal(") < imp.indexOf("W.importWordPressPosts("));
  assert.match(imp, /status\(402\)\.json\(\{ error: \{ code: 'STORAGE_LIMIT_REACHED'/);
  const save = posts.slice(posts.indexOf("async function save("), posts.indexOf("router.post('/posts'"));
  assert.ok(!/storageRefusal/.test(save), "saving a post is never refused for storage");
  const sites = fs.readFileSync(path.join(ROOT, "routes/arion/sites.js"), "utf8");
  assert.ok(sites.indexOf("router.get('/storage'") > -1 && sites.indexOf("router.get('/storage'") < sites.indexOf("router.get('/:siteId'"), "the meter is matched before /:siteId");
});

test("the same SQL as LUMEN's src/lib/arionStorage.js (when it is beside this repo)", async (t) => {
  // The first sibling found: the candidate (ic-) is compared with the candidate.
  const sibs = ["ic-lumen", "cs-lumen"].map((d) => path.join(ROOT, "..", d, "src/lib/arionStorage.js")).filter((p) => fs.existsSync(p)).slice(0, 1);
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

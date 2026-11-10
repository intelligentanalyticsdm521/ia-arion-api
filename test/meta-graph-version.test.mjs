// test/meta-graph-version.test.mjs
//
// 5.7 (10 Nov 2026). One Meta Graph API version for every Graph call in IDA:
// the setting META_GRAPH_VERSION (lib/metaGraph.js; the same file is in
// arion-func and platform-api). arion-api's ads code read its own
// META_ADS_GRAPH_VERSION; it now reads the one setting.
//
// MUTATIONS (each made, red here, restored):
//   M1 metaAdsConfig reads META_ADS_GRAPH_VERSION again -> "the ads code reads the one setting" red
//   M2 a hard-coded graph.facebook.com URL in lib/ or routes/ -> "no source file" red
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { metaGraphVersion, META_GRAPH_VERSION_DEFAULT } from "../lib/metaGraph.js";
import { metaAdsConfig } from "../lib/ads/metaAds.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the default is v27.0 and the setting is read; malformed falls back", () => {
  assert.equal(META_GRAPH_VERSION_DEFAULT, "v27.0");
  assert.equal(metaGraphVersion({}), "v27.0");
  assert.equal(metaGraphVersion({ META_GRAPH_VERSION: "v28.0" }), "v28.0");
  assert.equal(metaGraphVersion({ META_GRAPH_VERSION: "latest" }), "v27.0");
});

test("the ads code reads the one setting", () => {
  assert.deepEqual(metaAdsConfig({ META_GRAPH_VERSION: "v26.0" }), { version: "v26.0", base: "https://graph.facebook.com/v26.0" });
  assert.equal(metaAdsConfig({ META_ADS_GRAPH_VERSION: "v20.0" }).version, "v27.0", "the old per-ads setting is gone");
});

test("the same metaGraph.js as arion-func and platform-api (when they are beside this repo)", (t) => {
  const mine = fs.readFileSync(path.join(ROOT, "lib/metaGraph.js"), "utf8").replace(/\r\n/g, "\n");
  const sibs = [path.join(ROOT, "..", "cs-func", "src/shared/metaGraph.js"), path.join(ROOT, "..", "cs-platform", "lib/metaGraph.js"),
    path.join(ROOT, "..", "ic-func", "src/shared/metaGraph.js"), path.join(ROOT, "..", "ic-platform", "lib/metaGraph.js")].filter((p) => fs.existsSync(p));
  if (!sibs.length) return t.skip("no sibling checkout beside this repo");
  for (const p of sibs) assert.equal(fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n"), mine, p);
});

test("no source file builds a Graph or dialog URL itself (all through lib/metaGraph.js)", () => {
  const offenders = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules") walk(p); continue; }
      if (!/\.(c|m)?js$/.test(e.name) || e.name === "metaGraph.js") continue;
      fs.readFileSync(p, "utf8").split(/\r?\n/).forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;
        if (/graph\.facebook\.com|facebook\.com\/v\d/.test(line)) offenders.push(`${path.relative(ROOT, p)}:${i + 1}`);
      });
    }
  };
  for (const d of ["lib", "routes", "jobs", "middleware", "services", "workers"]) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d));
  assert.deepEqual(offenders, []);
});

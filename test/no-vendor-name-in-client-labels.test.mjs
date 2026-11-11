// test/no-vendor-name-in-client-labels.test.mjs - DEFECT 11 Nov 2026.
//
// Website Studio on the Design Studio showed a WordPress section labelled
// "Workshop banner (built in Elementor)": a vendor name on a client screen.
// The server hands a hand-built section's own title through as its label
// (sectionSchema reduceToSectionList), and the dev fixture site planted five
// titles ending "(built in Elementor)". The signup progress screen had the
// same fault in production: "Minting Elementor publish credentials".
//
// The rule is the one on every client screen: plain words, no vendor names.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const VENDOR = /elementor|hostinger|wordpress\.com|wpforms/i;

test("no section title the fixture site plants names a vendor", () => {
  const seed = read("scripts/_dev_seed_wp_fixture.mjs");
  const titles = [...seed.matchAll(/_title:\s*'([^']*)'/g)].map((m) => m[1]);
  assert.ok(titles.length >= 5, "the hand-built sections' titles moved - re-point this test");
  for (const t of titles) assert.doesNotMatch(t, VENDOR, `fixture section title "${t}" names a vendor`);

  const real = JSON.parse(read("test/fixtures/website-real-elementor-pages.json"));
  const seen = [];
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === "object") {
      if (typeof n._title === "string") seen.push(n._title);
      Object.values(n).forEach(walk);
    }
  };
  walk(real.pages);
  assert.ok(seen.length >= 5);
  for (const t of seen) assert.doesNotMatch(t, VENDOR, `captured section title "${t}" names a vendor`);
});

test("the label a hand-built section shows is its own title, so the fixture title is what the client reads", async () => {
  const { reduceToSectionList } = await import("../lib/websiteBuilder/sectionSchema.js");
  const real = JSON.parse(read("test/fixtures/website-real-elementor-pages.json"));
  const list = reduceToSectionList(real.pages["our-workshop"].elementor_data);
  assert.equal(list.length, 5);
  for (const s of list) {
    assert.ok(s.label, "every section has a label");
    assert.doesNotMatch(s.label, VENDOR, `section label "${s.label}" names a vendor`);
  }
});

test("no signup progress label names a vendor", async () => {
  const { PHASES } = await import("../lib/provisioningPhase.js");
  for (const [key, p] of Object.entries(PHASES)) {
    assert.doesNotMatch(p.label, VENDOR, `phase ${key} reads "${p.label}"`);
  }
});

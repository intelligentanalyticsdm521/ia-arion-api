// test/brand-strings-guard.test.mjs — RB1 guard (10 Nov 2026).
//
// Fails when a NEW hard-coded platform-brand string ("Intelligent Analytics",
// ia-dm.com, intelligentanalyticsdm.com) appears on a code line in runtime
// source outside the brand file. Every occurrence that is allowed to stay is
// in test/fixtures/brand-allowlist.json with its exact count and its group:
//   b = Intelligent Analytics THE AGENCY (consulting, IA's own data) — stays
//   c = an identifier/key, not a brand on screen — left alone
//   d = unsure, waiting on Brandon
// A platform-brand string (group a) belongs in the brand file; read it from
// there instead of adding to the allowlist. Counts are exact both ways: a
// file that drops an occurrence must lower its count, so the list stays true.
// Full-line comments are not scanned (they are shown to no one).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ── per-repo configuration ────────────────────────────────────────────────
const SCAN = ["index.js", "server.js", "app.js", "lib", "routes", "middleware", "services", "jobs", "workers", "public"];
const BRAND_FILE = "lib/brand.js";
// ──────────────────────────────────────────────────────────────────────────

const ALLOWLIST = "test/fixtures/brand-allowlist.json";
const PATTERN = /Intelligent Analytics|ia-dm\\?\.com|intelligentanalyticsdm\\?\.com/g;
const EXT = /\.(js|mjs|cjs|ts|tsx|jsx|json|html|svg|webmanifest|vcf)$/;
const SKIP_DIR = new Set(["node_modules", "test", "tests", "__tests__", "dist", "build", "coverage", ".git"]);
const COMMENT = /^\s*(\/\/|\/\*|\*|--|#|<!--)/;

export function countBrandStrings(text) {
  let n = 0;
  for (const line of text.split(/\r?\n/)) {
    if (COMMENT.test(line)) continue;
    n += (line.match(PATTERN) || []).length;
  }
  return n;
}

export function scanRepo(root = ROOT) {
  const found = {};
  const visit = (rel) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) return;
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      for (const e of fs.readdirSync(abs)) {
        if (SKIP_DIR.has(e)) continue;
        visit(rel ? `${rel}/${e}` : e);
      }
      return;
    }
    if (!EXT.test(rel) || rel === BRAND_FILE || /\.test\.|\.spec\./.test(rel)) return;
    const n = countBrandStrings(fs.readFileSync(abs, "utf8"));
    if (n) found[rel] = n;
  };
  for (const s of SCAN) visit(s);
  return found;
}

export function compareToAllowlist(found, allow) {
  const problems = [];
  for (const [file, n] of Object.entries(found)) {
    const a = allow[file];
    if (!a) problems.push(`${file}: ${n} new hard-coded brand string(s) — read it from ${BRAND_FILE}`);
    else if (n > a.count) problems.push(`${file}: ${n} brand strings, allowlist says ${a.count} — read the new one from ${BRAND_FILE}`);
    else if (n < a.count) problems.push(`${file}: ${n} brand strings, allowlist says ${a.count} — lower the count in ${ALLOWLIST}`);
  }
  for (const file of Object.keys(allow)) {
    if (!found[file]) problems.push(`${file}: listed in ${ALLOWLIST} but has none — remove the entry`);
  }
  return problems;
}

test("no hard-coded platform-brand string outside the brand file and the allowlist", () => {
  const allow = JSON.parse(fs.readFileSync(path.join(ROOT, ALLOWLIST), "utf8"));
  assert.deepEqual(compareToAllowlist(scanRepo(), allow), []);
});

test("the comparison fails a new file, a higher count, a lower count and a stale entry", () => {
  const allow = { "a.js": { count: 2 }, "gone.js": { count: 1 } };
  const p = compareToAllowlist({ "a.js": 2, "gone.js": 1 }, allow);
  assert.deepEqual(p, [], "exact counts pass");
  assert.equal(compareToAllowlist({ "a.js": 2, "gone.js": 1, "new.js": 1 }, allow).length, 1, "a new file fails");
  assert.equal(compareToAllowlist({ "a.js": 3, "gone.js": 1 }, allow).length, 1, "one more string fails");
  assert.equal(compareToAllowlist({ "a.js": 1, "gone.js": 1 }, allow).length, 1, "one fewer must lower the count");
  assert.equal(compareToAllowlist({ "a.js": 2 }, allow).length, 1, "a stale entry fails");
});

test("every allowlist entry names its group and why", () => {
  const allow = JSON.parse(fs.readFileSync(path.join(ROOT, ALLOWLIST), "utf8"));
  for (const [file, a] of Object.entries(allow)) {
    assert.ok(Number.isInteger(a.count) && a.count > 0, `${file}: count`);
    assert.match(a.group, /^[bcd](\+[bcd])*$/, `${file}: group is b, c or d (a belongs in the brand file)`);
    assert.ok(String(a.why || "").trim().length > 0, `${file}: why`);
  }
});

test("the counter ignores full-line comments and counts every hit on a code line", () => {
  assert.equal(countBrandStrings("// Intelligent Analytics\n * ia-dm.com\n"), 0);
  assert.equal(countBrandStrings('const a = "Intelligent Analytics <noreply@ia-dm.com>";'), 2);
  assert.equal(countBrandStrings("x = 'https://portal.intelligentanalyticsdm.com'; // ia-dm.com"), 2);
  assert.equal(countBrandStrings(String.raw`const re = /^(customer|crew)\.ia-dm\.com$/;`), 1, "a RegExp-escaped domain counts too");
});

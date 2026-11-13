// test/brand-strings-guard.test.mjs — RB1 guard (10 Nov 2026), extended 13 Nov 2026.
//
// Fails when a NEW hard-coded platform-brand string ("Intelligent Analytics",
// ia-dm.com, intelligentanalyticsdm.com) appears on a code line in runtime
// source outside the brand file. Every occurrence that is allowed to stay is
// in test/fixtures/brand-allowlist.json with its exact count and its group:
//   b = Intelligent Analytics THE AGENCY where IA is truly the subject (IA's
//       own card, its own website sample, its own mailbox) — stays
//   c = an identifier/key, not a brand on screen — left alone
//   d = unsure, waiting on Brandon
// A platform-brand string (group a) belongs in the brand file; read it from
// there instead of adding to the allowlist. Counts are exact both ways: a
// file that drops an occurrence must lower its count, so the list stays true.
// Comments are not scanned (they are shown to no one).
//
// EXTENDED 13 Nov 2026 (defect: the IDA brand path on UAT still showed IA, and
// this guard missed it). Brandon, 12 Nov: every release carries both paths;
// the IDA brand shows IDA; Intelligent Analytics is an AGENCY whose name must
// come from data, not code. Three holes are closed:
//   1. "IA" as a word ("IA Insights", "Ask IA", "the IA team", "IA's team")
//      was never scanned. It is now, with its own exact-count allowlist,
//      test/fixtures/brand-ia-word-allowlist.json. The platform's initials
//      read BRAND.platformShortName; the agency's name comes from data (the
//      serving agency, named by the business identity chain); an "{agency}"
//      token in page text is filled from data.
//   2. A source folder named build/dist/coverage was skipped anywhere in the
//      tree, so the Portal's src/arion/build (the website wizard: "connected
//      to your Intelligent Analytics CRM") was never read. Only node_modules,
//      .git and test folders are skipped now.
//   3. Agency wording sat in the allowlist as group b ("IA the agency"). The
//      files fixed on 13 Nov are listed in NEVER_AGAIN below: they may never
//      carry either kind of string again, allowlisted or not.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ── per-repo configuration ────────────────────────────────────────────────
const SCAN = ["index.js","server.js","app.js","lib","routes","middleware","services","jobs","workers","public"];
const BRAND_FILE = "lib/brand.js";
// Fixed on 13 Nov 2026 (brand path / agency from data). Never again, allowlisted or not.
const NEVER_AGAIN = [
  "middleware/requireArionAccess.js",
  "lib/hosting/alerts.js",
  "lib/sitePublish/publisher.js",
  "lib/sitePublish/zip.js",
  "lib/websiteBuilder/domainBuy.js",
  "lib/websiteBuilder/domainRenewals.js",
];
// ──────────────────────────────────────────────────────────────────────────

const ALLOWLIST = "test/fixtures/brand-allowlist.json";
const WORD_ALLOWLIST = "test/fixtures/brand-ia-word-allowlist.json";
const PATTERN = /Intelligent Analytics|ia-dm\\?\.com|intelligentanalyticsdm\\?\.com/g;
// "IA" as a word in text: not part of an identifier (IA_BRAND, IADM, iaFee,
// ia-plugin), not a path or a host. "IA's" counts once.
const WORD = /(?<![A-Za-z0-9_$.\-/#@])IA(?:['’]s)?(?![A-Za-z0-9_$\-/])/g;
const EXT = /\.(js|mjs|cjs|ts|tsx|jsx|json|html|svg|webmanifest|vcf)$/;
// Not runtime source. A folder named build, dist or coverage INSIDE a source
// folder is source (src/arion/build is the website wizard) and is read.
const SKIP_DIR = new Set(["node_modules", ".git", "test", "tests", "__tests__"]);
const COMMENT = /^\s*(\/\/|\/\*|\*|--|#|<!--|\{\s*\/\*)/;
const BLOCKS = [["/*", "*/"], ["<!--", "-->"]];

/**
 * The parts of a file a person could ever read: every line except comment
 * lines (a full-line comment, and every line inside a block comment that
 * opens at the start of a line, including its continuation lines). Text
 * after a block comment closes on its last line still counts.
 */
export function codeLines(text) {
  const out = [];
  let closeWith = null;
  for (const line of String(text).split(/\r?\n/)) {
    if (closeWith) {
      const end = line.indexOf(closeWith);
      if (end < 0) continue;
      const rest = line.slice(end + closeWith.length);
      closeWith = null;
      if (rest.trim() && !COMMENT.test(rest)) out.push(rest);
      continue;
    }
    if (COMMENT.test(line)) {
      for (const [open, close] of BLOCKS) {
        const at = line.indexOf(open);
        if (at >= 0 && line.slice(0, at).replace(/\{/g, "").trim() === "" && line.indexOf(close, at + open.length) < 0) {
          closeWith = close;
          break;
        }
      }
      continue;
    }
    out.push(line);
  }
  return out;
}

// dropTrailing: also leave out a " // note" after code (the "IA" word count
// only; a brand domain in a trailing note still counts, as it always has).
function counter(re, dropTrailing = false) {
  return (text) => {
    let n = 0;
    for (const line of codeLines(text)) n += ((dropTrailing ? line.replace(/\s\/\/\s.*$/, "") : line).match(re) || []).length;
    return n;
  };
}

export const countBrandStrings = counter(PATTERN);
export const countIaWords = counter(WORD, true);

export function scanRepo(root = ROOT, count = countBrandStrings, scan = SCAN) {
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
    const n = count(fs.readFileSync(abs, "utf8"));
    if (n) found[rel] = n;
  };
  for (const s of scan) visit(s);
  return found;
}

export function compareToAllowlist(found, allow, list = ALLOWLIST) {
  const problems = [];
  for (const [file, n] of Object.entries(found)) {
    const a = allow[file];
    if (!a) problems.push(`${file}: ${n} new hard-coded brand string(s) — read it from ${BRAND_FILE}, or the agency's name from data`);
    else if (n > a.count) problems.push(`${file}: ${n} brand strings, ${list} says ${a.count} — read the new one from ${BRAND_FILE}, or the agency's name from data`);
    else if (n < a.count) problems.push(`${file}: ${n} brand strings, ${list} says ${a.count} — lower the count in ${list}`);
  }
  for (const file of Object.keys(allow)) {
    if (!found[file]) problems.push(`${file}: listed in ${list} but has none — remove the entry`);
  }
  return problems;
}

const readList = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

test("no hard-coded platform-brand string outside the brand file and the allowlist", () => {
  assert.deepEqual(compareToAllowlist(scanRepo(), readList(ALLOWLIST)), []);
});

test("no \"IA\" as a word in runtime text outside the brand file and its allowlist", () => {
  assert.deepEqual(compareToAllowlist(scanRepo(ROOT, countIaWords), readList(WORD_ALLOWLIST), WORD_ALLOWLIST), []);
});

test("the files fixed on 13 Nov 2026 carry no brand string and no \"IA\" word, and are in neither allowlist", () => {
  const brand = readList(ALLOWLIST);
  const words = readList(WORD_ALLOWLIST);
  for (const file of NEVER_AGAIN) {
    const abs = path.join(ROOT, file);
    assert.ok(fs.existsSync(abs), `${file} exists (keep this list true)`);
    const text = fs.readFileSync(abs, "utf8");
    assert.equal(countBrandStrings(text), 0, `${file}: a hard-coded brand string came back`);
    assert.equal(countIaWords(text), 0, `${file}: "IA" came back as a word`);
    assert.ok(!(file in brand), `${file} must not be allowlisted (${ALLOWLIST})`);
    assert.ok(!(file in words), `${file} must not be allowlisted (${WORD_ALLOWLIST})`);
  }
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
  for (const list of [ALLOWLIST, WORD_ALLOWLIST]) {
    for (const [file, a] of Object.entries(readList(list))) {
      assert.ok(Number.isInteger(a.count) && a.count > 0, `${list} ${file}: count`);
      assert.match(a.group, /^[bcd](\+[bcd])*$/, `${list} ${file}: group is b, c or d (a belongs in the brand file)`);
      assert.ok(String(a.why || "").trim().length > 0, `${list} ${file}: why`);
    }
  }
});

test("the counter ignores comments and counts every hit on a code line", () => {
  assert.equal(countBrandStrings("// Intelligent Analytics\n * ia-dm.com\n"), 0);
  assert.equal(countBrandStrings('const a = "Intelligent Analytics <noreply@ia-dm.com>";'), 2);
  assert.equal(countBrandStrings("x = 'https://portal.intelligentanalyticsdm.com'; // ia-dm.com"), 2);
  assert.equal(countBrandStrings(String.raw`const re = /^(customer|crew)\.ia-dm\.com$/;`), 1, "a RegExp-escaped domain counts too");
});

test("a block comment's continuation lines are comments; code after it closes still counts", () => {
  assert.equal(countBrandStrings("/* the four ones are\n   Intelligent Analytics. */\n"), 0);
  assert.equal(countBrandStrings("{/* JSX note\n   Intelligent Analytics\n*/}\n"), 0);
  assert.equal(countBrandStrings("<!-- page note\n stays on portal.intelligentanalyticsdm.com\n-->\n"), 0);
  assert.equal(countBrandStrings("/* note\n*/ const a = 'Intelligent Analytics';\n"), 1);
  assert.equal(countBrandStrings("const a = 'x'; /* Intelligent Analytics */\n"), 1, "a comment after code on the same line is not a comment line");
});

test("\"IA\" is counted as a word and never inside an identifier, a path or a host", () => {
  assert.equal(countIaWords('label: "IA Posts",'), 1);
  assert.equal(countIaWords('headline="Want IA to run your SEO?"'), 1);
  assert.equal(countIaWords("subtext=\"IA's team crafts replies\""), 1);
  assert.equal(countIaWords("<span>IA Insights</span>"), 1);
  assert.equal(countIaWords('"Des Moines, IA"'), 1, "a state abbreviation counts (it is allowlisted as c)");
  assert.equal(countIaWords("IA_BRAND; IADM; iaFee; ia-dm; /ia/x; x.IA; IAInsights; const IA_X = 1;"), 0);
  assert.equal(countIaWords('label: `${BRAND.platformShortName} Posts`'), 0);
  assert.equal(countIaWords('headline="Want {agency} to run your SEO?"'), 0);
  assert.equal(countIaWords("// the IA team\n * IA Insights\n"), 0);
  assert.equal(countIaWords("const x = 1; // the IA team"), 0, "a note after code is not text a person reads");
  assert.equal(countIaWords('const u = "https://x.test/a"; const y = "IA";'), 1);
});

test("a source folder named build is scanned (only node_modules, .git and test folders are skipped)", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brand-guard-"));
  try {
    for (const [rel, text] of [
      ["src/x/build/wizard.ts", "const a = 'Intelligent Analytics';\n"],
      ["src/x/dist/shown.ts", "const b = 'Intelligent Analytics';\n"],
      ["src/x/node_modules/dep.js", "const c = 'Intelligent Analytics';\n"],
      ["src/x/test/helper.js", "const d = 'Intelligent Analytics';\n"],
    ]) {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      fs.writeFileSync(path.join(tmp, rel), text);
    }
    assert.deepEqual(scanRepo(tmp, countBrandStrings, ["src"]), { "src/x/build/wizard.ts": 1, "src/x/dist/shown.ts": 1 });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

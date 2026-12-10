// test/guard-no-hardcoded-business.test.mjs (Gate E, 10 Dec 2026).
//
// Fails on any NEW hard-wired business or person in runtime source:
//   tenant  a known business id (the house agency, the platform owner, the dev
//           fixture businesses; from reviews/HARDCODED_BUSINESS_REVIEW_2026-12-10.md)
//   guid    any other GUID literal (a business id we do not know yet looks the same)
//   email   an IA staff address: any address on intelligentanalyticsdm.com,
//           ia-dm.com or getida.ai, or a named personal inbox
//   domain  intelligentanalyticsdm.com, ia-dm.com or getida.ai outside an address
// Every hit must be on ALLOW below with its exact count and a one-line reason;
// counts are exact both ways, so a fixed file must drop its entry. Comment
// lines are not scanned (the same reading as brand-strings-guard where a repo
// has one). Mount scans are tenant-membership-1210's job, not this file's.
// Settings, the database and the business's own brand row are where these
// values belong; read them from there instead of adding to ALLOW.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ── per-repo configuration ───────────────────────────────────────────────
const SCAN = ["index.js","lib","routes","middleware","workers","db"];
/** { file, kind, count, why }: one line each. */
const ALLOW = [
  { file: "lib/agency.js", kind: "tenant", count: 2, why: "house-agency and platform-owner default ids with an env override (platform identity, review item 9 b)" },
  { file: "lib/askIda/askIdaWidget.js", kind: "domain", count: 1, why: "the Ask IDA bubble runs on IDA's own site only (platform-owned site key)" },
  { file: "lib/askIda/presencePage.js", kind: "domain", count: 1, why: "IDA presence page default Portal link (IDA's own app host)" },
  { file: "lib/brand.js", kind: "email", count: 4, why: "the platform owner's own brand file: IA white-label default addresses (support, info, no-reply, unsubscribe)" },
  { file: "lib/brand.js", kind: "domain", count: 12, why: "the platform owner's own brand file: IA and IDA white-label default hosts and domains" },
  { file: "lib/configHealth.js", kind: "domain", count: 1, why: "config-health note naming IDA's own Portal host (text, not a link or a route)" },
  { file: "lib/coreTenants.js", kind: "guid", count: 1, why: "historical ARION service-id fallback (a product id, not a business; review b)" },
  { file: "lib/devAuth.js", kind: "tenant", count: 7, why: "dev-auth fixture businesses, refused outside dev; the production founder tenant is blocked (review b)" },
  { file: "lib/freeSites/overlay.js", kind: "domain", count: 2, why: "CSP frame-ancestors: the platform's own Portal hosts may frame a free site" },
  { file: "lib/hostingerStub.js", kind: "domain", count: 1, why: "dev Hostinger stub's portfolio default (IDA's own domain), stub only" },
  { file: "lib/reserved-slugs.json", kind: "domain", count: 3, why: "_note text inside the reserved-slug data file" },
  { file: "lib/socialPlan/tldr.js", kind: "domain", count: 1, why: "the platform's own demo-videos page in the social plan link list (env adds more)" },
  { file: "routes/admin/onboardExisting.js", kind: "guid", count: 2, why: "shared CIAM identity-provider id and the ARION service-id fallback (platform constants; review b)" },
];
// ─────────────────────────────────────────────────────────────────────────

export const KNOWN_TENANT_IDS = new Map([
  ["8c9527b9-8999-4b31-a306-f3d4ccc39fbd", "house agency / founder tenant (Intelligent Analytics)"],
  ["4715c5da-1588-4a7a-8751-a55537951ab4", "platform owner tenant"],
  ["a0000001-0000-0000-0000-000000000001", "dev fixture: Test Company A"],
  ["b0000002-0000-0000-0000-000000000002", "dev fixture: Test Company B"],
  ["aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "dev fixture: isolation-test-b"],
  ["c0000003-0000-0000-0000-000000000003", "dev fixture: Harbor Point Coffee"],
  ["0a6e0c00-0000-4000-8000-00000000a6e0", "dev fixture agency: The Software Company"],
  ["1a1a1a1a-0000-4000-8000-00000001a1a1", "dev fixture agency: IA POC"],
  ["d0000004-0000-0000-0000-000000000004", "dev fixture: Redbird Insurance"],
  ["b9000001-0000-4000-8000-0000000000b1", "dev fixture business (Portal picker)"],
  ["b9000002-0000-4000-8000-0000000000b2", "dev fixture business (Portal picker)"],
]);
// Named personal inboxes (any address on the IA domains is caught by the domain part).
const PERSONAL_INBOXES = ["intelligentanalyticsdm@gmail.com"];

const IA_DOMAIN = String.raw`(?:intelligentanalyticsdm|ia-dm)\\?\.com|getida\\?\.ai`;
const EMAIL = new RegExp(String.raw`[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\\?\.)*(?:${IA_DOMAIN})(?![A-Za-z0-9-])|${PERSONAL_INBOXES.map((e) => e.replace(/[.]/g, "\\.")).join("|")}`, "gi");
const DOMAIN = new RegExp(String.raw`(?<![A-Za-z0-9-])(?:[A-Za-z0-9-]+\\?\.)*(?:${IA_DOMAIN})(?![A-Za-z0-9-])`, "gi");
const GUID = /(?<![0-9A-Fa-f-])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![0-9A-Fa-f-])/g;
const NIL_GUID = "00000000-0000-0000-0000-000000000000";
const KINDS = ["tenant", "guid", "email", "domain"];

const EXT = /\.(js|mjs|cjs|ts|json)$/;
const SKIP_DIR = new Set(["node_modules", ".git", "test", "tests", "__tests__", "test-fixtures", "test-results", "scripts", "tools", "vendor", "docs"]);
const COMMENT = /^\s*(\/\/|\/\*|\*|--|#|<!--|\{\s*\/\*)/;
const BLOCKS = [["/*", "*/"], ["<!--", "-->"]];

/** Every line except comment lines (full-line comments and block-comment bodies). */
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

/** { tenant, guid, email, domain } counts for one file's text. */
export function countHits(text) {
  const n = { tenant: 0, guid: 0, email: 0, domain: 0 };
  for (const line of codeLines(text)) {
    for (const g of line.match(GUID) || []) {
      const id = g.toLowerCase();
      if (id === NIL_GUID) continue;
      if (KNOWN_TENANT_IDS.has(id)) n.tenant++;
      else n.guid++;
    }
    const emails = line.match(EMAIL) || [];
    n.email += emails.length;
    n.domain += (line.replace(EMAIL, " ").match(DOMAIN) || []).length;
  }
  return n;
}

export function scanRepo(root = ROOT, scan = SCAN) {
  const found = {};
  const visit = (rel) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) return;
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      for (const e of fs.readdirSync(abs)) if (!SKIP_DIR.has(e)) visit(rel ? `${rel}/${e}` : e);
      return;
    }
    if (!EXT.test(rel) || /\.(test|spec)\./.test(rel) || /(^|\/)package(-lock)?\.json$/.test(rel)) return;
    const n = countHits(fs.readFileSync(abs, "utf8"));
    for (const k of KINDS) if (n[k]) found[`${rel}|${k}`] = n[k];
  };
  for (const s of scan) visit(s);
  return found;
}

export function compareToAllow(found, allow) {
  const problems = [];
  const listed = new Map(allow.map((a) => [`${a.file}|${a.kind}`, a]));
  for (const [key, n] of Object.entries(found)) {
    const [file, kind] = key.split("|");
    const a = listed.get(key);
    if (!a) problems.push(`${file}: ${n} new hard-coded ${kind} hit(s) - read it from a setting, the database or the brand row, or add it to ALLOW with a reason`);
    else if (n !== a.count) problems.push(`${file}: ${n} ${kind} hit(s), ALLOW says ${a.count} - ${n > a.count ? "a new one was added" : "lower the count"}`);
  }
  for (const [key] of listed) if (!(key in found)) problems.push(`${key.replace("|", ": ")} is on ALLOW but has no hits - remove the entry`);
  return problems;
}

test("no hard-wired business id, IA domain or IA staff address outside ALLOW", () => {
  const found = scanRepo();
  assert.deepEqual(compareToAllow(found, ALLOW), []);
});

test("every ALLOW entry has a known kind, a positive count, one line of reason, and appears once", () => {
  const seen = new Set();
  for (const a of ALLOW) {
    assert.ok(KINDS.includes(a.kind), `${a.file}: kind ${a.kind}`);
    assert.ok(Number.isInteger(a.count) && a.count > 0, `${a.file}: count`);
    assert.ok(String(a.why || "").trim().length > 0 && !/\n/.test(a.why), `${a.file}: one-line why`);
    const key = `${a.file}|${a.kind}`;
    assert.ok(!seen.has(key), `${key} listed twice`);
    seen.add(key);
  }
});

test("the counter catches each kind, skips comments and the nil GUID", () => {
  assert.deepEqual(countHits(`const t = "8C9527B9-8999-4B31-A306-F3D4CCC39FBD";`), { tenant: 1, guid: 0, email: 0, domain: 0 });
  assert.deepEqual(countHits(`const t = "12345678-90ab-4cde-8f01-234567890abc";`), { tenant: 0, guid: 1, email: 0, domain: 0 });
  assert.deepEqual(countHits(`to: "someone@intelligentanalyticsdm.com"`), { tenant: 0, guid: 0, email: 1, domain: 0 });
  assert.deepEqual(countHits(`to: "intelligentanalyticsdm@gmail.com"`), { tenant: 0, guid: 0, email: 1, domain: 0 });
  assert.deepEqual(countHits(`url: "https://customer.ia-dm.com/x", ida: "https://app.getida.ai"`), { tenant: 0, guid: 0, email: 0, domain: 2 });
  assert.deepEqual(countHits(String.raw`const re = /^(customer|crew)\.ia-dm\.com$/;`), { tenant: 0, guid: 0, email: 0, domain: 1 });
  assert.deepEqual(countHits(`// 8C9527B9-8999-4B31-A306-F3D4CCC39FBD info@ia-dm.com\n/* getida.ai\n   intelligentanalyticsdm.com */\n`), { tenant: 0, guid: 0, email: 0, domain: 0 });
  assert.deepEqual(countHits(`const nil = "${NIL_GUID}";`), { tenant: 0, guid: 0, email: 0, domain: 0 });
  assert.deepEqual(countHits(`host: "notia-dm.com", other: "example.com"`), { tenant: 0, guid: 0, email: 0, domain: 0 });
});

test("a new file with a hard-wired business fails; a fixed file must leave ALLOW", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "biz-guard-"));
  try {
    fs.mkdirSync(path.join(tmp, "src", "test"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "src", "new.js"), `export const T = "8C9527B9-8999-4B31-A306-F3D4CCC39FBD"; export const TO = "brandon@intelligentanalyticsdm.com";\n`);
    fs.writeFileSync(path.join(tmp, "src", "test", "skipped.js"), `export const T = "8C9527B9-8999-4B31-A306-F3D4CCC39FBD";\n`);
    const found = scanRepo(tmp, ["src"]);
    assert.deepEqual(found, { "src/new.js|tenant": 1, "src/new.js|email": 1 });
    assert.equal(compareToAllow(found, []).length, 2, "a new hit fails");
    assert.equal(compareToAllow({}, [{ file: "src/new.js", kind: "tenant", count: 1, why: "x" }]).length, 1, "a stale entry fails");
    assert.equal(compareToAllow({ "src/new.js|tenant": 2 }, [{ file: "src/new.js", kind: "tenant", count: 1, why: "x" }]).length, 1, "one more fails");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

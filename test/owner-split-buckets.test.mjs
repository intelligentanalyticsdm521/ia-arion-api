// test/owner-split-buckets.test.mjs — OWNER SPLIT (Brandon, 10 Nov 2026).
//
// The one Intelligent Analytics GUID used to mean "the platform", "the
// agency" and "the founder" at once. It is now three buckets, and this table
// is the inventory of every runtime file that uses one, with the reason:
//
//   house_agency     Intelligent Analytics (HOUSE_AGENCY_TENANT_ID): keeps its
//                    id, clients, CRM, invoices and books; serves self-serve
//                    and 'direct' businesses; runs consulting.
//   platform_owner   IDA (PLATFORM_OWNER_TENANT_ID), or the money predicate
//                    "transacts on the platform Stripe account, pays no
//                    platform fee" (platform_owner OR platform_fee_exempt).
//   founder_role     the PERSON's founder platform role — never membership.
//   entra_directory  the sign-in directory id on every token (= IA's id).
//
// It FAILS when a file starts or stops using a bucket without this table
// saying so, when the raw IA or IDA GUID appears outside the one settings
// file, or when runtime code imports the deprecated founderTenantId names.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const RUNTIME = ["lib","middleware","routes","jobs","services","index.js","server.js","app.js"];
const SETTINGS_FILE = "lib/agency.js";

/** file → { buckets, why }. Every runtime use, classified. */
const TABLE = {
  "lib/agency.js": { buckets: ["house_agency","platform_owner"], why: "the settings file: HOUSE_AGENCY_TENANT_ID and PLATFORM_OWNER_TENANT_ID with their defaults; 'direct' businesses resolve to the house agency" },
  "lib/agencyScope.js": { buckets: ["house_agency"], why: "RB3 scope: a 'direct' business and a NULL grant provider are served by the house agency (IA), never IDA" },
  "lib/configWatch.js": { buckets: ["house_agency"], why: "system alert email sent as IA until IDA has a sender (open question)" },
  "lib/contentAgent/finishedEmail.js": { buckets: ["house_agency"], why: "system email sent as IA until IDA has a sender (open question)" },
  "lib/devAuth.js": { buckets: ["house_agency"], why: "a real business (IA) is never a dev business" },
  "lib/formOwnerNotice.js": { buckets: ["house_agency"], why: "New message from your website (gap G6): system email sent as IA until IDA has a sender (open question), like finishedEmail" },
  "lib/founderClient.js": { buckets: ["founder_role"], why: "the founder answer from platform-api plus its SQL form founderRoleExistsSql" },
  "lib/houseAgency.js": { buckets: ["house_agency"], why: "RB2 self-serve ARION buyers get the house agency as provider" },
  "middleware/enforceViewAsReadOnly.js": { buckets: ["founder_role"], why: "view-as needs the founder role, not IA membership" },
  "middleware/requireArionAccess.js": { buckets: ["house_agency","founder_role"], why: "operate-on-any-business arm = founder role; a NULL grant provider reads as IA's" },
  "middleware/requireFounder.js": { buckets: ["founder_role"], why: "founder screens: the person's role" },
  "middleware/requireTenantMember.js": { buckets: ["house_agency","founder_role"], why: "same admission as requireArionAccess: member, founder role, or a consulting grant from the house agency (D-ARION-TENANT-MEMBERSHIP-MISSING)" },
  "routes/arion/addWebsite.js": { buckets: ["house_agency","platform_owner"], why: "Add a website: Intelligent Analytics (the house agency) and IDA (the platform owner) are never charged for another website; theirs reads Included" },
  "routes/argus.js": { buckets: ["founder_role"], why: "credit grants, pricing editor and margin report need the founder role" },
  "routes/freeSites.js": { buckets: ["house_agency"], why: "the free website report alert to IDA staff is queued on the house agency's outbox, like the spam summary (system alert, open question: an IDA sender)" },
  "routes/internal/spamMonitorTick.js": { buckets: ["house_agency"], why: "system alert email sent as IA until IDA has a sender (open question)" },
  "routes/sso.js": { buckets: ["house_agency"], why: "IA staff (house agency members) keep the WP administrator fallback" },
};

export const BUCKETS = {
  house_agency: /\b(houseAgencyTenantId|isHouseAgencyTenantId|HOUSE_AGENCY_TENANT_ID_DEFAULT|FOUNDER_TENANT_ID_DEFAULT)\b/,
  platform_owner: /\b(platformOwnerTenantId|isPlatformOwnerTenantId|PLATFORM_OWNER_TENANT_ID_DEFAULT|isPlatformOwnerTenant|isPlatformFeeExempt)\b/,
  founder_role: /\b(founderRoleExistsSql|resolveFounderFacts|resolveFounder)\b/,
  entra_directory: /\bentraDirectoryTenantId\b/,
};
export const RAW_GUID = /8c9527b9-8999-4b31-a306-f3d4ccc39fbd|4715c5da-1588-4a7a-8751-a55537951ab4/i;
export const DEPRECATED_IMPORT = /import\s*\{[^}]*\b(founderTenantId|isFounderTenantId|PLATFORM_OWNER_FALLBACK_TENANT_ID)\b[^}]*\}\s*from\s*["'][^"']*(agency|platformTenant|founderTenant)(\.js|\.ts)?["']|require\(["'][^"']*agency["']\)\s*\.\s*(founderTenantId|isFounderTenantId|PLATFORM_OWNER_FALLBACK_TENANT_ID)\b|\{[^}]*\b(founderTenantId|PLATFORM_OWNER_FALLBACK_TENANT_ID)\b[^}]*\}\s*=\s*require\(["'][^"']*agency["']\)/;

function runtimeFiles() {
  const out = [];
  const walk = (rel) => {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) return;
    if (fs.statSync(abs).isFile()) { out.push(rel); return; }
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === "__tests__") continue;
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(r);
      else if (/\.(js|mjs|cjs|ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(r);
    }
  };
  for (const d of RUNTIME) walk(d);
  return out;
}

export function bucketMap(files, read) {
  const map = {};
  for (const f of files) {
    const body = read(f);
    const b = Object.keys(BUCKETS).filter((k) => BUCKETS[k].test(body));
    if (b.length) map[f] = b;
  }
  return map;
}

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("every runtime use of a bucket is in the table, with its bucket (and nothing stale)", () => {
  const actual = bucketMap(runtimeFiles(), read);
  const expected = Object.fromEntries(Object.entries(TABLE).map(([f, v]) => [f, v.buckets]));
  assert.deepEqual(actual, expected,
    "a file started or stopped using house_agency / platform_owner / founder_role: classify it in TABLE");
  for (const [f, v] of Object.entries(TABLE)) assert.ok(v.why && v.why.length > 10, `${f} needs a reason`);
});

test("the raw IA / IDA GUID appears only in the settings file", () => {
  const hits = runtimeFiles().filter((f) => f !== SETTINGS_FILE && RAW_GUID.test(read(f)));
  assert.deepEqual(hits, [], `raw GUID outside ${SETTINGS_FILE}: ${hits.join(", ")}`);
});

test("runtime code never imports the deprecated founderTenantId names", () => {
  const hits = runtimeFiles().filter((f) => f !== SETTINGS_FILE && DEPRECATED_IMPORT.test(read(f)));
  assert.deepEqual(hits, [], `use houseAgencyTenantId / platformOwnerTenantId / the founder role instead: ${hits.join(", ")}`);
});

test("MUTATION: each detector catches the paste it exists for", () => {
  assert.ok(RAW_GUID.test('const X = "8C9527B9-8999-4B31-A306-F3D4CCC39FBD";'));
  assert.ok(RAW_GUID.test("where tenant_id = '4715c5da-1588-4a7a-8751-a55537951ab4'"));
  assert.ok(DEPRECATED_IMPORT.test('import { founderTenantId } from "../lib/agency.js";'));
  assert.ok(DEPRECATED_IMPORT.test('const t = require("../lib/agency").founderTenantId();'));
  assert.ok(!DEPRECATED_IMPORT.test('import { houseAgencyTenantId } from "../lib/agency.js";'));
  // a new, unclassified use of a bucket shows up in the map the table is compared to
  const m = bucketMap(["x.js", "y.js"], (f) => (f === "x.js" ? "isPlatformOwnerTenant(t)" : "const a = 1;"));
  assert.deepEqual(m, { "x.js": ["platform_owner"] });
  // and a membership gate dressed as the founder check is NOT founder_role
  assert.deepEqual(bucketMap(["z.js"], () => "tu.tenant_id = @founder_tenant_id"), {});
});

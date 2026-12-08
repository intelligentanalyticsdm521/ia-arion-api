// AI reads only that business (HL1, 10 Nov 2026). Brandon: "no IL or AI
// inhouse or integrated can read anything other than that tenants SQL
// database and their metrics."
//
// Static half of the one guard (LUMEN src/lib/ai/businessPin.js holds the
// runtime half and the same rule): every read statement in this repo's AI
// paths (whatever a model is handed, and the internal routes ARGUS reads
// through) that touches a business table names the business with
// tenant_id = @... (or site_id = @... for a site the business owns), or is on ALLOWED with the reason it is not
// another business's rows. A new unpinned read in an AI path turns this red.
// Tests named "MUTATION guard" go red when the guard they name is removed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const BUSINESS_SCHEMAS = ["lumen", "oliver", "stella", "arion", "spark", "consulting", "crm", "fieldops", "qtc", "core", "argus", "il", "insights", "leadgen"];
/** Tables in those schemas that hold no business's rows, and why. */
const GLOBAL_TABLES = Object.freeze({
  "core.services": "the product catalog",
  "core.features": "the feature catalog",
  "argus.governance_agent_registration": "IA's registry of its own agents (no business's rows)"
});
const TABLE_RE = /\b(?:FROM|JOIN|UPDATE|INTO|MERGE)\s+(?:\[?(\w+)\]?\.\[?(\w+)\]?)/gi;
// ARION keys most rows by site: a site belongs to one business, and every route resolves the site from the business first.
const PIN_COLS = ["tenant_id", "site_id"];
const pinRes = () => PIN_COLS.flatMap((c) => [
  new RegExp(String.raw`\b(?:\w+\.)?${c}\s*\)*\s*=\s*(?:(?:TRY_)?(?:CAST|CONVERT)\(\s*(?:\w+(?:\(\d+\))?\s*,\s*)?|LOWER\(\s*|UPPER\(\s*)*@(\w+)`, "gi"),
  new RegExp(String.raw`@(\w+)\s*=\s*(?:\w+\.)?${c}\b`, "gi"),
  new RegExp(String.raw`\b(?:\w+\.)?${c}\s+IN\s*\(\s*@(\w+)\s*\)`, "gi"),
]);

function businessTablesOf(text) {
  const out = new Set();
  for (const m of String(text).matchAll(TABLE_RE)) {
    const s = m[1].toLowerCase();
    const t = `${s}.${m[2].toLowerCase()}`;
    if (BUSINESS_SCHEMAS.includes(s) && !Object.prototype.hasOwnProperty.call(GLOBAL_TABLES, t)) out.add(t);
  }
  return [...out];
}
const pinned = (text) => pinRes().some((re) => re.test(text));

function sqlStatementsIn(source) {
  const src = String(source || "");
  const out = [];
  const re = /`([^`]*)`|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g;
  let m;
  while ((m = re.exec(src))) {
    const text = m[1] ?? m[2] ?? m[3] ?? "";
    if (!/\b(SELECT|UPDATE|DELETE|MERGE|INSERT)\b/.test(text) || !/\b(FROM|INTO|UPDATE|MERGE)\b/.test(text)) continue;
    out.push({ line: src.slice(0, m.index).split("\n").length, text });
  }
  return out;
}

function unpinnedReads(rel, text) {
  const out = [];
  for (const s of sqlStatementsIn(text)) {
    if (/\b(INSERT|UPDATE|MERGE|DELETE)\b/i.test(s.text)) continue; // writes: not a model's read
    const tables = businessTablesOf(s.text);
    if (!tables.length || pinned(s.text)) continue;
    for (const t of tables) out.push({ key: `${rel}|${t}`, line: s.line });
  }
  return out;
}

/** The files whose reads feed a model, and the internal routes ARGUS reads through. */
const AI_PATHS = [
  "lib/contentAgent",
  "lib/aiCopy.js",
  "lib/gbpAiReply.js",
  "lib/seoExtras",
  "lib/websiteBuilder/interview.js",
  "lib/websiteBuilder/buildPrefill.js",
  "lib/contentList.js",
  "lib/team",
  "routes/internal/contentAgentRevise.js",
  "routes/internal/flowActions.js",
  // HH5: ARGUS's door for website changes and its actions.
  "routes/internal/argusActions.js",
  "lib/websiteBuilder/argusWebsite.js",
  "lib/websiteBuilder/aiPageProposal.js",
  // 7.6 (16 Nov 2026): the Website Studio half of asking IDA to change the website.
  "lib/websiteBuilder/idaStudioChanges.js",
  "lib/websiteBuilder/studioWords.js"
];

/** Reads in the AI paths that do not name the business, and why each is not another business's rows. */
const ALLOWED = Object.freeze({
  "lib/contentAgent/marginMonitor.js|arion.content_agent_tenant_config": "IA's margin report across businesses (cost per business for pricing); no model reads it",
  "lib/contentAgent/marginMonitor.js|arion.content_agent_run_log": "IA's margin report across businesses; no model reads it",
  "lib/contentAgent/openDraft.js|arion.content_agent_output": "WHERE ${WAITING_WHERE}, which starts o.tenant_id = @t (openDraft.js WAITING_WHERE)",
  "lib/contentAgent/openDraft.js|arion.content_plan_item": "joined p.tenant_id = o.tenant_id inside the WAITING_WHERE read (o.tenant_id = @t)",
  "routes/internal/contentAgentRevise.js|arion.content_agent_output": "POST /redraw: WHERE output_id = @o AND ${WAITING_WHERE} (openDraft.js, starts o.tenant_id = @t)",
  "lib/contentAgent/postsPush.js|arion.content_agent_output": "WHERE ${WAITING_WHERE} (o.tenant_id = @t)",
  "lib/contentAgent/postsPush.js|arion.content_plan_item": "joined p.tenant_id = o.tenant_id inside the WAITING_WHERE read",
  "lib/contentAgent/tick.js|arion.content_agent_tenant_config": "tenant_id IN (@t0, @t1, ...): the tick reads the settings of the businesses whose role is on, each row then runs pinned",
  "lib/seoExtras/auditFix.js|arion.seo_audit_issue": "by audit_run_id of the run read pinned to the site just above",
  "lib/team/jobState.js|core.tenant_feature_overrides": "JOB_STATE_SQL: s.tenant_id IN ({keys}) of the businesses being run (pinned by the shared fixture); correlated o.tenant_id = s.tenant_id",
  "lib/team/jobState.js|core.team_hire": "JOB_STATE_SQL, correlated h.tenant_id = s.tenant_id",
  "lib/team/jobState.js|core.tenant_services": "JOB_STATE_SQL, correlated to s.tenant_id",
  "lib/team/jobState.js|core.team_job_setting": "JOB_STATE_SQL: the settings rows of the businesses being run",
  "lib/team/jobState.js|core.team_job": "JOB_STATE_SQL: the role definitions (no business's rows)",
  "lib/team/jobState.js|core.tenants": "JOB_STATE_SQL, joined t.tenant_id = s.tenant_id",
  "lib/team/jobState.js|core.team_job_playbook_version": "JOB_STATE_SQL: the pinned playbook version of each setting row"
});

function aiPathFiles() {
  const out = [];
  for (const p of AI_PATHS) {
    const abs = path.join(ROOT, p);
    if (!fs.existsSync(abs)) continue;
    if (fs.statSync(abs).isDirectory()) {
      for (const f of fs.readdirSync(abs)) if (f.endsWith(".js")) out.push(`${p}/${f}`);
    } else out.push(p);
  }
  return out;
}

test("every read in the AI paths names the business, or is on ALLOWED with its reason", () => {
  const files = aiPathFiles();
  assert.ok(files.length >= 30, `found ${files.length} AI-path files`);
  const bad = [];
  const seen = new Set();
  for (const rel of files) {
    for (const u of unpinnedReads(rel, fs.readFileSync(path.join(ROOT, rel), "utf8"))) {
      seen.add(u.key);
      if (!ALLOWED[u.key]) bad.push(`${rel}:${u.line} ${u.key.split("|")[1]}`);
    }
  }
  assert.deepEqual(bad, [], "pin the read to the business or write it on ALLOWED with why it is not another business's rows");
  assert.deepEqual(Object.keys(ALLOWED).filter((k) => !seen.has(k)), [], "an ALLOWED entry that no longer matches a read: remove it");
});

test("MUTATION guard (static check): an AI read with its business predicate removed is caught", () => {
  const rel = "lib/seoExtras/nextSteps.js";
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const before = unpinnedReads(rel, src).map((u) => u.key);
  const broken = src.replace("FROM arion.seo_mention WHERE site_id = @siteId AND", "FROM arion.seo_mention WHERE");
  assert.notEqual(broken, src, "the mutation applied");
  const after = unpinnedReads(rel, broken).map((u) => u.key);
  assert.ok(after.length > before.length, "the unpinned read is reported");
  assert.ok(after.some((k) => !ALLOWED[k]), "and it is not excused by ALLOWED");
});

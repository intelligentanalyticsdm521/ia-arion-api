// lib/configWatch.js: reads every app's /health config block, emails Brandon
// once per new problem and once when resolved, and needs no Key Vault to do it.
import test from "node:test";
import assert from "node:assert/strict";
import {
  runConfigWatch, resolveTargets, alertTo, configOf, DEFAULT_TARGETS, NO_ANSWER_AFTER,
} from "../lib/configWatch.js";
import { SETTINGS } from "../lib/configHealth.js";

const KV = "@Microsoft.KeyVault(SecretUri=https://kv-iadm-prod.vault.azure.net/secrets/X/)";

/** arion-api's own block reads process-style env: give it every required setting. */
function okEnv(extra = {}) {
  extra = { CONFIG_WATCH_ALERT_TO: "ops@example.com", ...extra };
  const env = { CONFIG_WATCH_TARGETS: "func=https://func.example/api/health,lumen=https://lumen.example/health" };
  for (const s of SETTINGS) if (!s.optional) env[s.names[0]] = "x";
  return { ...env, ...extra };
}

/** An in-memory arion.config_watch_problem. */
function memoryStore() {
  const rows = [];
  let id = 0;
  return {
    rows,
    async openRows() { return rows.filter((r) => !r.resolved_at).map((r) => ({ ...r })); },
    async insert(p, now) {
      if (rows.some((r) => !r.resolved_at && r.problem_key === p.key)) throw new Error("UX_config_watch_problem_open");
      rows.push({ problem_id: ++id, problem_key: p.key, app: p.app, setting_name: p.setting, state: p.state, first_seen_at: now, last_seen_at: now, misses: 1, alerted_at: null, resolved_at: null, resolved_alerted_at: null });
    },
    async seen(pid, now) { const r = rows.find((x) => x.problem_id === pid); r.last_seen_at = now; r.misses += 1; },
    async resolve(pid, now) { const r = rows.find((x) => x.problem_id === pid); if (!r.resolved_at) r.resolved_at = now; },
    async markAlerted(ids, now) { for (const i of ids) rows.find((x) => x.problem_id === i).alerted_at = now; },
    async resolvedToTell() { return rows.filter((r) => r.resolved_at && r.alerted_at && !r.resolved_alerted_at).map((r) => ({ ...r })); },
    async markResolvedAlerted(ids, now) { for (const i of ids) rows.find((x) => x.problem_id === i).resolved_alerted_at = now; },
  };
}

/** fetch that answers from a map url -> body (or throws for "down"). */
function apps(map) {
  return async (url) => {
    const v = map[url];
    if (v === "down") throw new Error("ECONNREFUSED");
    return { ok: true, status: 200, json: async () => v };
  };
}
const FUNC = "https://func.example/api/health";
const LUMEN = "https://lumen.example/health";
const fine = { status: "ok", config: { ok: true, missing: [], unresolved: [] } };

function harness() {
  const store = memoryStore();
  const sent = [];
  let t = Date.UTC(2026, 9, 23, 12, 0, 0);
  const run = (env, map) => runConfigWatch({
    env, store, fetchImpl: apps(map), log: () => {},
    queue: async (m) => { sent.push(m); return { status: "queued" }; },
    now: () => new Date((t += 3600_000)),
  });
  return { store, sent, run };
}

test("all fine: nothing sent", async () => {
  const h = harness();
  const s = await h.run(okEnv(), { [FUNC]: fine, [LUMEN]: fine });
  assert.equal(s.open, 0);
  assert.equal(h.sent.length, 0);
});

test("a new problem: ONE email naming the app, the setting, the state and the first-seen time; not again while it lasts", async () => {
  const h = harness();
  const bad = { status: "ok", config: { ok: false, missing: ["DATAFORSEO_LOGIN"], unresolved: ["ARION_INGEST_KEY", "PLATFORM_INTERNAL_TOKEN"] } };
  await h.run(okEnv(), { [FUNC]: bad, [LUMEN]: fine });
  assert.equal(h.sent.length, 1);
  const m = h.sent[0];
  assert.equal(m.to, "ops@example.com");
  assert.equal(m.categoryKey, "owner_alerts");
  assert.match(m.subject, /func/);
  assert.match(m.bodyText, /func: ARION_INGEST_KEY is an unresolved Key Vault reference/);
  assert.match(m.bodyText, /func: DATAFORSEO_LOGIN is missing/);
  assert.match(m.bodyText, /first seen 2026-10-23T13:00:00.000Z/);
  assert.ok(m.dedupeKey.startsWith("once:config-watch:new:"));
  await h.run(okEnv(), { [FUNC]: bad, [LUMEN]: fine });
  await h.run(okEnv(), { [FUNC]: bad, [LUMEN]: fine });
  assert.equal(h.sent.length, 1, "no second email while the same problems last");
  // A further problem on another app is its own one email.
  await h.run(okEnv(), { [FUNC]: bad, [LUMEN]: { data: { status: "ok", config: { ok: false, missing: [], unresolved: ["SQL_SERVER"] } } } });
  assert.equal(h.sent.length, 2);
  assert.match(h.sent[1].bodyText, /^lumen: SQL_SERVER is an unresolved/);
  assert.doesNotMatch(h.sent[1].bodyText, /ARION_INGEST_KEY/);
});

test("resolved: ONE resolved email, then silence; a recurrence is a new problem", async () => {
  const h = harness();
  const bad = { config: { ok: false, missing: [], unresolved: ["ARION_INGEST_KEY"] } };
  await h.run(okEnv(), { [FUNC]: bad, [LUMEN]: fine });
  const s = await h.run(okEnv(), { [FUNC]: fine, [LUMEN]: fine });
  assert.equal(s.resolved, 1);
  assert.equal(h.sent.length, 2);
  assert.match(h.sent[1].subject, /^Config resolved/);
  assert.match(h.sent[1].bodyText, /func: ARION_INGEST_KEY is fine now \(first seen .*, resolved .*\)/);
  await h.run(okEnv(), { [FUNC]: fine, [LUMEN]: fine });
  assert.equal(h.sent.length, 2);
  await h.run(okEnv(), { [FUNC]: bad, [LUMEN]: fine });
  assert.equal(h.sent.length, 3, "the same problem coming back is told again");
});

test(`no answer: told only after ${NO_ANSWER_AFTER} misses in a row; one miss and back is silent`, async () => {
  const h = harness();
  await h.run(okEnv(), { [FUNC]: "down", [LUMEN]: fine });
  assert.equal(h.sent.length, 0);
  await h.run(okEnv(), { [FUNC]: fine, [LUMEN]: fine });
  assert.equal(h.sent.length, 0, "one miss then an answer: nothing to tell, nothing resolved to tell");
  await h.run(okEnv(), { [FUNC]: "down", [LUMEN]: fine });
  await h.run(okEnv(), { [FUNC]: "down", [LUMEN]: fine });
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].bodyText, /func: the app did not answer \/health 2 times in a row/);
});

test("an app that does not answer keeps its config problems open", async () => {
  const h = harness();
  const bad = { config: { ok: false, missing: ["X_KEY"], unresolved: [] } };
  await h.run(okEnv(), { [FUNC]: bad, [LUMEN]: fine });
  const s = await h.run(okEnv(), { [FUNC]: "down", [LUMEN]: fine });
  assert.equal(s.resolved, 0);
  assert.ok(h.store.rows.find((r) => r.setting_name === "X_KEY" && !r.resolved_at));
});

test("an app without a config block yet is noted, not alerted", async () => {
  const h = harness();
  const s = await h.run(okEnv(), { [FUNC]: { status: "ok" }, [LUMEN]: fine });
  assert.deepEqual(s.noConfigBlock, ["func"]);
  assert.equal(h.sent.length, 0);
});

test("arion-api reads its own block in-process: its own unresolved setting is a problem", async () => {
  const h = harness();
  await h.run(okEnv({ HOSTINGER_API_TOKEN: KV }), { [FUNC]: fine, [LUMEN]: fine });
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].bodyText, /arion-api: HOSTINGER_API_TOKEN is an unresolved/);
  assert.ok(!h.sent[0].bodyText.includes("SecretUri"));
});

test("the watcher's own settings never stop it alerting: unusable ones fall back to the defaults, loudly", () => {
  const lines = [];
  const log = (l) => lines.push(l);
  assert.equal(resolveTargets({}, log), DEFAULT_TARGETS);
  assert.equal(resolveTargets({ CONFIG_WATCH_TARGETS: KV }, log), DEFAULT_TARGETS);
  assert.equal(resolveTargets({ CONFIG_WATCH_TARGETS: "nonsense" }, log), DEFAULT_TARGETS);
  assert.equal(alertTo({ CONFIG_WATCH_ALERT_TO: KV }, log), null);
  assert.equal(alertTo({ CONFIG_WATCH_ALERT_TO: "ops@example.com" }, log), "ops@example.com");
  assert.equal(lines.length, 4);
  for (const l of lines) assert.ok(l.startsWith("[config-health] arion-api: CONFIG_WATCH_"), l);
  assert.ok(DEFAULT_TARGETS.every((t) => t.self || /^https:\/\/.+\/(api\/)?health$/.test(t.url)));
  assert.deepEqual(DEFAULT_TARGETS.map((t) => t.name).sort(), ["arion-api", "arion-func", "forge-api", "iadm-webhooks", "lumen-api", "oliver-api", "platform-api"]);
});

test("configOf keeps names only: a value smuggled into the lists is dropped", () => {
  const c = configOf({ config: { ok: false, missing: ["GOOD_NAME", "has spaces = secret value"], unresolved: [{ v: 1 }, "OK_2"] } });
  assert.deepEqual(c, { ok: false, missing: ["GOOD_NAME"], unresolved: ["OK_2"] });
  assert.equal(configOf({ status: "ok" }), null);
});

test("a failure to queue the email throws (a failed watch is never quiet) and the next run tries again", async () => {
  const store = memoryStore();
  const bad = { config: { ok: false, missing: ["X_KEY"], unresolved: [] } };
  const deps = { env: okEnv(), store, fetchImpl: apps({ [FUNC]: bad, [LUMEN]: fine }), log: () => {}, now: () => new Date(0) };
  await assert.rejects(runConfigWatch({ ...deps, queue: async () => { throw new Error("db down"); } }), /db down/);
  const sent = [];
  await runConfigWatch({ ...deps, queue: async (m) => { sent.push(m); return { status: "queued" }; } });
  assert.equal(sent.length, 1);
});

// The config-health module (src/shared/configHealth.js) and the anonymous
// /health that carries it. 23 Oct 2026: this app's Key Vault references
// sat unresolved for six months and every reader skipped quietly.
import test from "node:test";
import assert from "node:assert/strict";
import {
  SETTINGS, stateOfValue, stateOfSetting, checkConfig, healthBlock, usableValue,
  logConfigHealthAtStartup, reportSkip, resetReported,
} from "../lib/configHealth.js";
import { platformApiUrl, platformInternalToken } from "../lib/platformEnv.js";
import { getEntitlements } from "../lib/entitlements.js";
import { feedConfig } from "../lib/serpFeed.js";
import { buildHealthBody } from "../routes/health.js";

const SECRET = "s3cr3t-VALUE-never-shown";
const KV = "@Microsoft.KeyVault(SecretUri=https://kv-iadm-prod.vault.azure.net/secrets/ARION-INGEST-KEY/)";

/** Every required setting present (each with the secret marker as its value). */
function fullEnv() {
  const env = {};
  for (const s of SETTINGS) if (!s.optional) env[s.names[0]] = `${SECRET}-${s.names[0]}`;
  return env;
}

test("a value is present, missing or unresolved", () => {
  assert.equal(stateOfValue("abc"), "present");
  assert.equal(stateOfValue(""), "missing");
  assert.equal(stateOfValue("   "), "missing");
  assert.equal(stateOfValue(undefined), "missing");
  assert.equal(stateOfValue(null), "missing");
  assert.equal(stateOfValue(KV), "unresolved");
  assert.equal(stateOfValue("  @microsoft.keyvault(VaultName=kv;SecretName=x)"), "unresolved");
  // Only the PREFIX makes it a reference: a value that mentions it later is a value.
  assert.equal(stateOfValue("token@Microsoft.KeyVault("), "present");
});

test("all required present: ok, nothing listed", () => {
  const r = checkConfig(fullEnv());
  assert.equal(r.ok, true);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.unresolved, []);
});

test("a required setting missing: not ok, named in missing", () => {
  const env = fullEnv();
  delete env.ARION_INGEST_KEY;
  const r = healthBlock(env);
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ["ARION_INGEST_KEY"]);
  assert.deepEqual(r.unresolved, []);
});

test("a required setting unresolved: not ok, named in unresolved (not missing)", () => {
  const env = fullEnv();
  env.ARION_INGEST_KEY = KV;
  env.DATAFORSEO_PASSWORD = KV;
  const r = healthBlock(env);
  assert.equal(r.ok, false);
  assert.deepEqual(r.unresolved.sort(), ["ARION_INGEST_KEY", "DATAFORSEO_PASSWORD"]);
  assert.deepEqual(r.missing, []);
});

test("an optional setting missing is fine; an optional setting unresolved is not", () => {
  const env = fullEnv();
  assert.equal(SETTINGS.find((s) => s.names[0] === "STRIPE_SECRET_KEY").optional, true);
  let r = checkConfig(env);
  assert.equal(r.ok, true);
  assert.ok(r.optionalMissing.includes("STRIPE_SECRET_KEY"));
  env.STRIPE_SECRET_KEY = KV;
  r = checkConfig(env);
  assert.equal(r.ok, false);
  assert.deepEqual(r.unresolved, ["STRIPE_SECRET_KEY"]);
});

test("a legacy name satisfies a setting; an unresolved canonical with a present legacy is present", () => {
  const env = fullEnv();
  delete env.PLATFORM_API_URL;
  env.PLATFORM_API_BASE_URL = "https://platform.example";
  assert.equal(stateOfSetting(SETTINGS.find((s) => s.names[0] === "PLATFORM_API_URL"), env), "present");
  env.PLATFORM_API_URL = KV;
  assert.equal(stateOfSetting(SETTINGS.find((s) => s.names[0] === "PLATFORM_API_URL"), env), "present");
  delete env.PLATFORM_API_BASE_URL;
  assert.equal(stateOfSetting(SETTINGS.find((s) => s.names[0] === "PLATFORM_API_URL"), env), "unresolved");
});

test("the health block and every log line carry names, never a value", () => {
  const env = fullEnv();
  env.ARION_INGEST_KEY = KV;
  delete env.DATAFORSEO_LOGIN;
  env.STRIPE_SECRET_KEY = `${SECRET}-stripe`;
  const json = JSON.stringify(healthBlock(env));
  assert.ok(!json.includes(SECRET), json);
  assert.ok(!json.includes("SecretUri"), json);
  assert.ok(!json.includes("kv-iadm-prod"), json);
  const lines = [];
  logConfigHealthAtStartup(env, (l) => lines.push(l));
  assert.equal(lines.length, 2);
  for (const l of lines) {
    assert.ok(l.startsWith("[config-health] arion-api: "), l);
    assert.ok(!l.includes(SECRET) && !l.includes("SecretUri"), l);
  }
  assert.ok(lines.some((l) => l.includes("ARION_INGEST_KEY is an unresolved Key Vault reference")));
  assert.ok(lines.some((l) => l.includes("DATAFORSEO_LOGIN is missing")));
});

test("the /health body carries the block and no value", async () => {
  const env = fullEnv();
  env.ARION_INGEST_KEY = KV;
  const body = buildHealthBody({ ok: true }, { ok: true }, new Date(0), env).body;
  assert.equal(body.status, "ok");
  assert.equal(body.service, "arion-api");
  assert.ok("commit" in body);
  assert.deepEqual(body.config, { ok: false, missing: [], unresolved: ["ARION_INGEST_KEY"] });
  const text = JSON.stringify(body);
  assert.ok(!text.includes(SECRET) && !text.includes("SecretUri"), text);
  const down = buildHealthBody({ ok: false, code: "ELOGIN", message: "Login failed" }, { ok: true }, new Date(0), env);
  assert.equal(down.status, 503, "the status follows the databases, not the config");
  assert.deepEqual(down.body.config.unresolved, ["ARION_INGEST_KEY"]);
  assert.equal(buildHealthBody({ ok: true }, { ok: true }, new Date(0), env).status, 200, "a config problem does not change the status");
});

test("usableValue: an unresolved reference reads as empty", () => {
  assert.equal(usableValue(KV), "");
  assert.equal(usableValue(""), "");
  assert.equal(usableValue(" x "), "x");
});

test("reportSkip: one error line naming the setting and its state, at most hourly", () => {
  resetReported();
  const lines = [];
  const log = (l) => lines.push(l);
  const env = { DATAFORSEO_LOGIN: KV };
  assert.match(reportSkip("DATAFORSEO_LOGIN", "the buying run bought nothing", { env, log, now: 1000 }), /\[config-health\] arion-api: DATAFORSEO_LOGIN is an unresolved Key Vault reference/);
  assert.equal(reportSkip("DATAFORSEO_LOGIN", "the buying run bought nothing", { env, log, now: 2000 }), null);
  assert.ok(reportSkip("DATAFORSEO_LOGIN", "the buying run bought nothing", { env, log, now: 1000 + 3600_001 }));
  assert.match(reportSkip("DATAFORSEO_BASE", "x", { env: {}, log, now: 1 }), /DATAFORSEO_BASE is missing - x/);
  assert.equal(lines.length, 3);
  for (const l of lines) assert.ok(!l.includes("SecretUri"));
});

test("platformEnv skips an unresolved reference instead of sending it as a token", () => {
  assert.equal(platformInternalToken({ PLATFORM_INTERNAL_TOKEN: KV }), "");
  assert.equal(platformInternalToken({ PLATFORM_INTERNAL_TOKEN: KV, PLATFORM_INTERNAL_SERVICE_TOKEN: "legacy" }), "legacy");
  assert.equal(platformApiUrl({ PLATFORM_API_URL: KV }), "");
});

test("the plan gate (getEntitlements) with an unresolved token: no request, null, and an error line", async () => {
  resetReported();
  const errors = [];
  const orig = console.error;
  console.error = (l) => errors.push(String(l));
  let called = false;
  try {
    const out = await getEntitlements("8C9527B9-8999-4B31-A306-F3D4CCC39FBD", {
      force: true,
      env: { PLATFORM_API_URL: "https://platform.example", PLATFORM_INTERNAL_TOKEN: KV },
      fetchImpl: async () => { called = true; return { ok: true, json: async () => ({}) }; },
    });
    assert.equal(out, null);
  } finally {
    console.error = orig;
  }
  assert.equal(called, false);
  assert.ok(errors.some((l) => l.includes("[config-health]") && l.includes("PLATFORM_INTERNAL_TOKEN") && l.includes("unresolved")), errors.join("\n"));
});

test("the data feed's feedConfig: an unresolved login is not a login, and it is said at error level", () => {
  resetReported();
  const errors = [];
  const orig = console.error;
  console.error = (l) => errors.push(String(l));
  try {
    const cfg = feedConfig({ DATAFORSEO_LOGIN: KV, DATAFORSEO_PASSWORD: SECRET, DATAFORSEO_BASE: "https://api.dataforseo.com" });
    assert.equal(cfg.ok, false);
    assert.equal(cfg.code, "feed_not_configured");
    const ok = feedConfig({ DATAFORSEO_LOGIN: "me", DATAFORSEO_PASSWORD: SECRET, DATAFORSEO_BASE: "https://api.dataforseo.com" });
    assert.equal(ok.ok, true);
  } finally {
    console.error = orig;
  }
  assert.equal(errors.length, 1, errors.join("\n"));
  assert.match(errors[0], /^\[config-health\] arion-api: DATAFORSEO_LOGIN is an unresolved Key Vault reference/);
  assert.ok(!errors[0].includes(SECRET) && !errors[0].includes("SecretUri"));
});

// 10 Dec 2026: no client or alert path is hard-wired to IA's or a person's address.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { applyWpMailSmtpConfig } from "../lib/pluginStack.js";
import { alertTo, runConfigWatch } from "../lib/configWatch.js";
import { wpAdminEmailFor } from "../lib/wpAdminEmail.js";

const kvWith = (pw, user) => () => ({
  async getSecret(name) {
    if (/pw$/.test(name)) return { value: pw };
    return { value: user };
  },
});

test("pluginStack: no sender secret and no configured default -> no shared IA sender installed", async () => {
  const cmds = [], logs = [], failed = [];
  await applyWpMailSmtpConfig("client.example", logs, failed, {}, {
    kv: kvWith("pw", ""), runWpCli: async (d, c) => { cmds.push(c); return { stdout: "" }; }, smtpUserFallback: null,
  });
  assert.equal(cmds.length, 0);
  assert.equal(failed.length, 1);
  assert.ok(!cmds.join("").includes("intelligentanalyticsdm"));
});

test("pluginStack: the Key Vault sender is used when present", async () => {
  const cmds = [];
  await applyWpMailSmtpConfig("client.example", [], [], {}, {
    kv: kvWith("pw", "mail@client.example"), runWpCli: async (d, c) => { cmds.push(c); return { stdout: "" }; }, smtpUserFallback: null,
  });
  assert.equal(cmds.length, 1);
  assert.match(cmds[0], /mail@client\.example/);
});

test("pluginStack: no literal IA address default in source", () => {
  const src = fs.readFileSync(new URL("../lib/pluginStack.js", import.meta.url), "utf8");
  assert.ok(!/SMTP_USER_FALLBACK\s*=[^;]*@/.test(src));
});

test("configWatch: no personal default recipient; platform ops address from config", () => {
  const lines = [];
  assert.equal(alertTo({}, (l) => lines.push(l)), null);
  assert.equal(alertTo({ PLATFORM_OPS_ALERT_EMAIL: "ops@example.com" }, () => {}), "ops@example.com");
  assert.equal(alertTo({ CONFIG_WATCH_ALERT_TO: "a@example.com", PLATFORM_OPS_ALERT_EMAIL: "ops@example.com" }, () => {}), "a@example.com");
  const src = fs.readFileSync(new URL("../lib/configWatch.js", import.meta.url), "utf8");
  assert.ok(!/brandon\.sheriff|DEFAULT_ALERT_TO\s*=/.test(src));
});

test("configWatch: with no recipient nothing is queued to a made-up address", async () => {
  const sent = [];
  const rows = [];
  const store = {
    async openRows() { return rows.filter((r) => !r.resolved_at); },
    async insert(p, now) { rows.push({ problem_id: rows.length + 1, problem_key: p.key, app: p.app, setting_name: p.setting, state: p.state, misses: 1, alerted_at: null, resolved_at: null }); },
    async seen() {}, async resolve() {}, async markAlerted() {}, async resolvedToTell() { return []; }, async markResolvedAlerted() {},
  };
  const fetchImpl = async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "" });
  await runConfigWatch({
    env: { CONFIG_WATCH_TARGETS: "func=https://func.example/api/health" }, store, queue: async (m) => { sent.push(m); return { status: "queued" }; },
    fetchImpl, log: () => {}, now: () => new Date("2026-12-10T00:00:00Z"),
  });
  for (const m of sent) assert.ok(m.to, "never queued without a recipient");
});

test("WordPress admin email: owner's email or explicit setting, never an IA contact default", () => {
  assert.equal(wpAdminEmailFor("owner@client.example", {}), "owner@client.example");
  assert.equal(wpAdminEmailFor("owner@client.example", { IA_STAFF_ADMIN_EMAIL: "staff@example.com" }), "staff@example.com");
  assert.throws(() => wpAdminEmailFor("", {}), /administrator/);
  for (const f of ["../lib/websiteBuilder/wordpressHost.js", "../routes/onboarding/submit.js"]) {
    const src = fs.readFileSync(new URL(f, import.meta.url), "utf8");
    assert.ok(!/adminEmail\s*=[^;\n]*BRAND\.contactEmail/.test(src), f);
  }
});

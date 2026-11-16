// test/model-learning-signup.test.mjs - step A's unchecked box "Opt out: don't
// use my data to make IDA smarter. (We never sell it; we just help IDA get
// better at helping you.)" on the website build after buying ARION (Brandon,
// 13 Nov 2026; lib/modelLearning.js; platform-api migration 174).
//
// MUTATION CHECKS (run by hand when written; each went red):
//   - dropping "OR @optOut = 1" from the stamp  -> "a tick always wins"
//   - stamping in tenant mode (IA's build)       -> "self-serve only"
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { optOutFrom, stampSignupModelLearning, STAMP_SIGNUP_MODEL_LEARNING_SQL } from "../lib/modelLearning.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const quiet = { warn() {} };
const fakePool = (answer) => ({ request() { const r = { inputs: {}, input(n, v) { r.inputs[n] = v; return r; }, async query(t) { return answer(t, r.inputs); } }; return r; } });

test("unchecked is in; only a tick opts out", () => {
  for (const v of [undefined, null, false, "", "false"]) assert.equal(optOutFrom(v), false, String(v));
  for (const v of [true, "true", 1, "on"]) assert.equal(optOutFrom(v), true, String(v));
});

test("a first answer is stamped; a tick always wins; an unticked box never undoes a Settings choice", () => {
  assert.match(STAMP_SIGNUP_MODEL_LEARNING_SQL, /AND \(model_learning_notice_at IS NULL OR @optOut = 1\)/);
  assert.match(STAMP_SIGNUP_MODEL_LEARNING_SQL, /model_learning_changed_via = N''signup''/);
  assert.match(STAMP_SIGNUP_MODEL_LEARNING_SQL, /model_learning_notice_at = SYSDATETIMEOFFSET\(\)/);
});

test("never throws", async () => {
  assert.deepEqual(await stampSignupModelLearning(fakePool(() => { throw new Error("down"); }), "x", true, { log: quiet }), { stamped: false, reason: "error" });
  assert.deepEqual(await stampSignupModelLearning(fakePool(() => ({ recordset: [{ stamped: -1 }] })), "x", true, { log: quiet }), { stamped: false, reason: "column_missing" });
  assert.deepEqual(await stampSignupModelLearning(fakePool(() => ({ recordset: [{ stamped: 1 }] })), "x", true, { log: quiet }), { stamped: true });
});

test("/onboarding/build/start stamps it for the self-serve buyer only, before the build", () => {
  const src = fs.readFileSync(path.join(ROOT, "routes", "websiteBuild.js"), "utf8");
  assert.match(src, /if \(mode === 'session' && c\.path === 'self_serve' && req\.body && 'modelLearningOptOut' in req\.body\) \{\s*await buildDeps\.stampModelLearning\(c\.tenantId, optOutFrom\(req\.body\.modelLearningOptOut\)\);/);
  const start = src.indexOf("router.post('/start'");
  assert.ok(start > 0 && src.indexOf("buildDeps.stampModelLearning(c.tenantId", start) < src.indexOf("cleanInputs(req.body", start), "stamped after the build was refused or started");
});

// IDA Learning (Brandon, 16 Nov 2026, changed decision; platform-api migration 199): the box is "Opt out of
// IDA Learning" and the switch is ONE (ida_training_opt_in, with the 174 column as its mirror).
// MUTATION CHECKED: the CASE written as "WHEN @optOut = 1 THEN 1" went red; dropping the log INSERT went red.
test("IDA Learning: the stamp sets the one switch and its mirror together, with a consent-log row", () => {
  const sql = STAMP_SIGNUP_MODEL_LEARNING_SQL;
  assert.match(sql, /ELSE IF COL_LENGTH\('core\.tenants', 'ida_training_opt_in'\) IS NULL/);
  assert.match(sql, /ida_training_opt_in = CASE WHEN @optOut = 1 THEN 0 ELSE 1 END/);
  assert.match(sql, /model_learning_opt_out = @optOut/);
  assert.match(sql, /INSERT INTO core\.tenant_ida_training_consent_log/);
  assert.match(sql, /N''signup'', @terms\)/);
  assert.match(sql, /BEGIN TRANSACTION;[\s\S]*COMMIT TRANSACTION;/);
});

test("IDA Learning: the stamp sends the terms version and an unticked box is IDA Learning on", async () => {
  const seen = [];
  const pool = { request() { const r = { inputs: {}, input(n, v) { r.inputs[n] = v; return r; }, async query(t) { seen.push({ t, inputs: { ...r.inputs } }); return { recordset: [{ stamped: 1 }] }; } }; return r; } };
  assert.deepEqual(await stampSignupModelLearning(pool, "11111111-2222-3333-4444-555555555555", optOutFrom(undefined)), { stamped: true });
  assert.equal(seen[0].inputs.optOut, 0);
  assert.equal(seen[0].inputs.terms, "2026-11-16.2");
});

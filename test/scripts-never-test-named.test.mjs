// test/scripts-never-test-named.test.mjs: nothing under scripts/ may carry a name node's test
// runner picks up on its own.
//
// 14 Nov 2026: a `node --test` run with no file list picked up every file under scripts/ named like
// a test (test-*.js, *-test.js, *_test.mjs ...) and RAN them: scripts that act on production DNS,
// the production database, a Hostinger sandbox and a real mailbox. Logged on the defect register.
// The scripts were renamed (prod-*, dev-*, *_check), and this guard keeps any new one from coming
// back under a test name. node's default patterns (Node 20/22): **/*.test.*, **/*-test.*,
// **/*_test.*, **/test-*.*, **/test.* (js, cjs, mjs; ts, cts, mts on 22) and anything under a
// folder named test. The only test files are the ones under test/.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPTS = path.join(ROOT, "scripts");
const TEST_NAME = /^(test|test-.*|.*[.\-_]test)\.(c|m)?(j|t)s$/i;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function testNamedScripts(root = SCRIPTS) {
  if (!fs.existsSync(root)) return [];
  return walk(root)
    .map((p) => path.relative(ROOT, p).split(path.sep).join("/"))
    .filter((rel) => TEST_NAME.test(path.posix.basename(rel)) || /(^|\/)test\//.test(rel.slice("scripts/".length)));
}

test("the pattern knows node's default test names", () => {
  for (const n of ["test.js", "test-worker.js", "smoke-test.js", "_poll_runner_test.mjs", "x.test.cjs", "a-test.mts"]) assert.ok(TEST_NAME.test(n), n);
  for (const n of ["prod-bind-portal-domain-v3.js", "_prod_setup_registration_check.mjs", "_stripe_testmode_shop_pay.mjs", "latest.js", "contest.mjs"]) assert.ok(!TEST_NAME.test(n), n);
});

test("no file under scripts/ has a name node --test would run", () => {
  assert.deepEqual(testNamedScripts(), [], "rename these (prod-*, dev-*, *_check): a bare `node --test` would run them");
});

// scripts/dev/form-robot-check-mutation-check.mjs
//
// Each mutation BREAKS one guard of the ALTCHA robot check and the static
// form path (lib/formRobotCheck.js, lib/formSpamRules.mjs, lib/formSpamGuard.js,
// routes/publicForms.js, lib/sitePublish/transforms.js), runs the two test
// files and expects RED; the file is put back byte for byte.
// Brandon, 22 Oct 2026: a missing, forged or replayed solution is held as spam.
//
//   node scripts/dev/form-robot-check-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = ['form-robot-check.test.mjs', 'form-spam-guard.test.mjs'].map((f) => path.join(REPO, 'test', f));
const CHECK = 'lib/formRobotCheck.js';
const RULES = 'lib/formSpamRules.mjs';
const GUARD = 'lib/formSpamGuard.js';
const PUB = 'routes/publicForms.js';
const TR = 'lib/sitePublish/transforms.js';

const MUTATIONS = [
  { id: 'A1', what: 'a forged or wrong answer passes', file: CHECK, find: "  if (result.error) return { state: result.verification?.expired ? 'expired' : 'failed' };", to: '' },
  { id: 'A2', what: 'a replayed answer passes', file: CHECK, find: "  return { state: first ? 'ok' : 'replayed' };", to: "  return { state: 'ok' };" },
  { id: 'A3', what: 'a missing answer on our form is not counted', file: CHECK, find: "  if (!raw || (typeof raw === 'string' && !raw.trim())) return { state: expected ? 'missing' : 'not_checked' };", to: "  if (!raw || (typeof raw === 'string' && !raw.trim())) return { state: 'not_checked' };" },
  { id: 'A4', what: 'a form carrying our stamp may drop the check', file: RULES, find: "  return guardValue(body, ALTCHA_SHOWN_FIELD) === '1' || guardValue(body, STAMP_FIELD).trim() !== '';", to: "  return guardValue(body, ALTCHA_SHOWN_FIELD) === '1';" },
  { id: 'A5', what: 'a replayed answer is not a spam reason', file: RULES, find: "  } else if (altcha?.state === 'replayed') {", to: "  } else if (false) {" },
  { id: 'A6', what: 'a forged answer is not a spam reason', file: RULES, find: "  if (altcha?.state === 'failed') {", to: '  if (false) {' },
  { id: 'A7', what: 'the guard never asks the robot check', file: GUARD, find: '  const altcha = trap\n', to: "  const altcha = true\n" },
  { id: 'A8', what: 'Turnstile is called for a site without its own keys', file: GUARD, find: '  if (ts?.secret) {', to: '  if (true) {' },
  { id: 'A9', what: 'a static form can send the visitor to another website', file: PUB, find: "  return /^\\/[A-Za-z0-9._~\\-/]*$/.test(p) && !p.startsWith('//') ? p : '/';", to: '  return p;' },
  { id: 'A10', what: 'the static form post is not signed with the site token', file: PUB, find: "  req.headers['x-arion-site-token'] = site.site_token_raw;", to: '' },
  { id: 'A11', what: 'published forms do not carry the robot check', file: TR, find: "  out = out.replace(/(<form\\b[^>]*\\bclass=\"[^\"]*\\bds-form\\b[^\"]*\"[^>]*>)([\\s\\S]*?)(<\\/form>)/gi, (m, open, body, close) => (body.includes('name=\"ia_altcha\"') ? m : `${open}${body}${widget}${close}`));", to: '' },
  { id: 'A12', what: 'an expired answer counts as spam on its own', file: RULES, find: '  altcha_expired: 3,', to: '  altcha_expired: 10,' },
];

function runTests() {
  const r = spawnSync(process.execPath, ['--test', '--test-timeout=60000', ...TESTS], { cwd: REPO, encoding: 'utf8', timeout: 300_000 });
  return r.status === 0;
}

let survivors = 0;
if (!runTests()) { console.error('BASELINE IS RED: fix the tests before checking mutations.'); process.exit(2); }
// The rules file is byte-identical in LUMEN-API (a test compares the two), so
// a mutation of it is made in BOTH copies; otherwise the copy test, not the
// guard's own test, would be what turns red.
const LUMEN_RULES = path.resolve(REPO, '..', 'LUMEN-API-septa', 'src', 'lib', 'formSpamRules.mjs');
for (const m of MUTATIONS) {
  const targets = [path.join(REPO, m.file)];
  if (m.file === RULES && fs.existsSync(LUMEN_RULES)) targets.push(LUMEN_RULES);
  const befores = targets.map((f) => fs.readFileSync(f, 'utf8'));
  if (!befores[0].includes(m.find)) { console.error(`${m.id} ${m.what}: the line to mutate is not in ${m.file} (the check is stale)`); survivors += 1; continue; }
  try {
    targets.forEach((f, i) => fs.writeFileSync(f, befores[i].replace(m.find, m.to)));
    const green = runTests();
    if (green) { survivors += 1; console.log(`SURVIVED ${m.id} ${m.what}`); } else console.log(`killed   ${m.id} ${m.what}`);
  } finally {
    targets.forEach((f, i) => fs.writeFileSync(f, befores[i]));
    if (targets.some((f, i) => fs.readFileSync(f, 'utf8') !== befores[i])) { console.error(`RESTORE FAILED for ${m.file}`); process.exit(3); }
  }
}
console.log(survivors ? `${survivors} of ${MUTATIONS.length} mutations SURVIVED` : `all ${MUTATIONS.length} mutations killed`);
process.exit(survivors ? 1 : 0);

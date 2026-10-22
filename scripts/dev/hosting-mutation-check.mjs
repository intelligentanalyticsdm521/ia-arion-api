// scripts/dev/hosting-mutation-check.mjs
//
// A green guard proves nothing until it is made to fail on purpose
// (feedback_mutation_test_your_guards). Each mutation BREAKS one guard of the
// hosting checks (lib/hosting/*, routes/arion/hosting.js), runs
// test/hosting-checks.test.mjs and expects RED. The file is put back byte for
// byte in a finally block, and the restore is checked.
//
//   node scripts/dev/hosting-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = [path.join(REPO, 'test', 'hosting-checks.test.mjs')];
const CHECKS = 'lib/hosting/checks.js';
const RUNNER = 'lib/hosting/runner.js';
const ALERTS = 'lib/hosting/alerts.js';
const ROUTE = 'routes/arion/hosting.js';

const MUTATIONS = [
  { id: 'H1', what: 'the kill switch is ignored', file: RUNNER, find: "  if (env.HOSTING_CHECKS_DISABLED === 'true') {", to: '  if (false) {' },
  { id: 'H2', what: 'alerts go out while alerts are switched off', file: RUNNER, find: '    if (alertsOff) {', to: '    if (false) {' },
  { id: 'H3', what: 'one failed check is called an outage', file: CHECKS, find: 'export const DOWN_AFTER_FAILURES = 2;', to: 'export const DOWN_AFTER_FAILURES = 1;' },
  { id: 'H4', what: 'an alert is sent again on every run (no claim)', file: RUNNER, find: '    if (!claimed) return false;', to: '    if (false) return false;' },
  { id: 'H5', what: 'a domain that renews by itself is still warned about', file: RUNNER, find: "        if (domEnd && !(autoRenew === true || autoRenew === 1)) {", to: '        if (domEnd) {' },
  { id: 'H6', what: 'the back-up message is never sent', file: RUNNER, find: '      } else if (probe.up && open) {', to: '      } else if (false) {' },
  { id: 'H7', what: 'fixture domains are probed', file: RUNNER, find: '  return !C.isLocalHost(site.domain);', to: '  return true;' },
  { id: 'H8', what: 'the 60-day step is missing', file: CHECKS, find: "  { key: '60d', ms: 60 * DAY, words: '60 days' },\n", to: '' },
  { id: 'H9', what: 'a 500 answer counts as up', file: CHECKS, find: '    return { up: res.status < 500,', to: '    return { up: true,' },
  { id: 'H10', what: 'a wrong server is not a failure', file: CHECKS, find: "    website.push({ id: 'apex', record: `A ${rec.host}`, state: 'fail', found: rec.apexA, want: ips,", to: "    website.push({ id: 'apex', record: `A ${rec.host}`, state: 'ok', found: rec.apexA, want: ips," },
  { id: 'H11', what: 'DKIM records are not managed (unlocked)', file: CHECKS, find: "  if (name.includes('._domainkey')) return true;\n", to: '' },
  { id: 'H12', what: 'an alert is queued with no once-key (sent twice on a retry)', file: ALERTS, find: "        dedupeKey: `once:hosting:${String(siteId).toLowerCase()}:${alertKey}:${audience}`,", to: '        dedupeKey: null,' },
  { id: 'H13', what: 'IA is mailed at a made-up address when none is configured', file: ALERTS, find: "  return String(env.HOSTING_ALERT_IA_EMAIL || env.SITE_REQUEST_NOTIFY_EMAIL || '').trim() || null;", to: "  return String(env.HOSTING_ALERT_IA_EMAIL || env.SITE_REQUEST_NOTIFY_EMAIL || 'ops@ia.invalid').trim() || null;" },
  { id: 'H14', what: 'a domain that renews by itself shows as a problem', file: ROUTE, find: '  else if (domainDays != null && domainDays <= 60 && autoRenew !== true)', to: '  else if (domainDays != null && domainDays <= 60)' },
  { id: 'H16', what: 'DNS that could not be asked is reported as pointing nowhere', file: CHECKS, find: '  if (rec.unreachable) {', to: '  if (false) {' },
  { id: 'H17', what: "a host's temporary address is sent to RDAP and warned about", file: RUNNER, find: "        const dom = C.onHostPlatform(site.domain) ?", to: '        const dom = false ?' },
  { id: 'H18', what: 'Check now reaches a site this machine is limited away from', file: RUNNER, find: '  if (only.length && !only.includes(String(site.site_id).toLowerCase())) {', to: '  if (false) {' },
  { id: 'H19', what: 'a wildcard DKIM answer is taken as a confirmed key', file: CHECKS, find: '  const dkimWildcard = probe.ok && keyIn(flatTxt(probe.value));', to: '  const dkimWildcard = false;' },
  { id: 'H20', what: 'an empty (revoked) DKIM key counts as signing', file: CHECKS, find: '      if (emptyIn(txts)) { dkimEmpty = true; continue; }', to: '      if (emptyIn(txts)) { dkim.push(sel); continue; }' },
  { id: 'H15', what: 'RDAP claims a domain renews by itself', file: CHECKS, find: "    return { ...parseRdap(body), autoRenew: null, source: 'rdap', error: null };", to: "    return { ...parseRdap(body), autoRenew: true, source: 'rdap', error: null };" },
];

function runTests() {
  const r = spawnSync(process.execPath, ['--test', '--test-timeout=30000', ...TESTS], { cwd: REPO, encoding: 'utf8', timeout: 240_000 });
  return r.status === 0;
}

let survivors = 0;
if (!runTests()) { console.error('BASELINE IS RED: fix the tests before checking mutations.'); process.exit(2); }
for (const m of MUTATIONS) {
  const abs = path.join(REPO, m.file);
  const before = fs.readFileSync(abs, 'utf8');
  if (!before.includes(m.find)) { console.error(`${m.id} ${m.what}: the line to mutate is not in ${m.file} (the check is stale)`); survivors += 1; continue; }
  try {
    fs.writeFileSync(abs, before.replace(m.find, m.to));
    const green = runTests();
    if (green) { survivors += 1; console.log(`SURVIVED ${m.id} ${m.what}`); } else console.log(`killed   ${m.id} ${m.what}`);
  } finally {
    fs.writeFileSync(abs, before);
    if (fs.readFileSync(abs, 'utf8') !== before) { console.error(`RESTORE FAILED for ${m.file}`); process.exit(3); }
  }
}
console.log(survivors ? `${survivors} of ${MUTATIONS.length} mutations SURVIVED` : `all ${MUTATIONS.length} mutations killed`);
process.exit(survivors ? 1 : 0);

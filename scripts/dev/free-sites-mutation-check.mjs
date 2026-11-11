// scripts/dev/free-sites-mutation-check.mjs
//
// Each mutation BREAKS one guard of ARION Free on idasites.com and its
// anti-spam (lib/freeSites/*, lib/sitePublish/publisher.js, routes/freeSites.js,
// routes/websiteBuild.js), runs test/free-sites.test.mjs and expects RED; the
// file is put back byte for byte. (PLAN_IDA_WORK 7.8 and 5.5, 10 Nov 2026.)
//
//   node scripts/dev/free-sites-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = [path.join(REPO, 'test', 'free-sites.test.mjs')];
const RULES = 'lib/freeSites/rules.js';
const GATES = 'lib/freeSites/gates.js';
const GUARD = 'lib/sitePublish/fileGuard.js';
const SCAN = 'lib/freeSites/scan.js';
const OVER = 'lib/freeSites/overlay.js';
const POL = 'lib/freeSites/policy.js';
const PR = 'lib/freeSites/publishRules.js';
const PUB = 'lib/sitePublish/publisher.js';
const LIFE = 'lib/freeSites/lifecycle.js';
const SIGN = 'lib/freeSites/signup.js';
const ROUTES = 'routes/freeSites.js';
const BUILD = 'routes/websiteBuild.js';

const MUTATIONS = [
  { id: 'F1', what: 'reserved words can be a free address', file: RULES, find: "  if (RESERVED_WORDS.has(l) || RESERVED_WORDS.has(flat)) return", to: '  if (false) return' },
  { id: 'F2', what: 'another company\'s name can be a free address', file: RULES, find: "  if (BRANDS_ANYWHERE.some((b) => flat.includes(b)) || words.some((w) => BRAND_WORDS.has(w)) || BRAND_WORDS.has(flat)) {", to: '  if (false) {' },
  { id: 'F3', what: 'look-alike digits get past the address rules', file: RULES, find: "  for (const variant of l.includes('1') ? [l, l.replace(/1/g, 'l')] : [l]) {", to: '  for (const variant of [l]) {' },
  { id: 'F4', what: 'swear words can be a free address', file: RULES, find: "  if (PROFANE_ANYWHERE.some((w) => flat.includes(w)) || words.some((w) => PROFANE_WORDS.has(w)) || PROFANE_WORDS.has(flat)) {", to: '  if (false) {' },
  { id: 'F5', what: 'server code can be published on any site (the one guard, lib/sitePublish/fileGuard.js)', file: GUARD, find: "  if (LAST_EXT.has(last) || PHP_N.test(last)) return 'server code';", to: '' },
  { id: 'F6', what: 'Raw HTML blocks publish on Free', file: GATES, find: '    if (RAW_HTML_RE.test(text)) rawPages.push(path);', to: '' },
  { id: 'F7', what: 'download files publish on Free', file: GATES, find: '    if (!FREE_FILE_TYPES.has(ext)) { downloads.push(path); continue; }', to: '' },
  { id: 'F8', what: 'a password box passes the scan', file: SCAN, find: "    if (type === 'password') { credential = true; add('block', 'password_box', 'a box that asks for a password'); continue; }", to: '' },
  { id: 'F9', what: 'a form sending elsewhere passes the scan', file: SCAN, find: "    if (host && host !== ownHost && !hostListed(host, allowedFormHosts)) add('block', 'form_elsewhere', `a form that sends to ${host}`);", to: '' },
  { id: 'F10', what: 'links to bad hosts pass the scan', file: SCAN, find: "    if (host && hostListed(host, badHosts)) add('block', 'bad_host', `a link to ${host}, which is on the list of bad sites`);", to: '' },
  { id: 'F11', what: 'a blocked scan still publishes', file: PR, find: "  if (scan.verdict === 'block') throw makeError(blockWords(scan), 'CONTENT_HELD', 422);", to: '' },
  { id: 'F12', what: 'a taken-down site can be published by its owner', file: PR, find: "  if (ctx.policy.state === 'taken_down') throw makeError(TAKEN_DOWN_WORDS, 'SITE_TAKEN_DOWN', 423);", to: '' },
  { id: 'F13', what: 'the owner\'s own code goes on a free site', file: PUB, find: '    if (free) tracking = Free.trackingForFree(tracking);', to: '' },
  { id: 'F14', what: 'the free checks are skipped', file: PUB, find: '  if (free && !hold) await Free.checkBeforePublish(', to: '  if (false) await Free.checkBeforePublish(' },
  { id: 'F15', what: 'the badge is never drawn', file: OVER, find: "  const block = `${badge ? badgeHtml(label, env) : ''}${ping ? visitPingHtml(siteId, base) : ''}`;", to: "  const block = `${ping ? visitPingHtml(siteId, base) : ''}`;" },
  { id: 'F16', what: 'forms on a free site may post anywhere (no CSP form-action)', file: OVER, find: "    `form-action 'self'${api ? ` ${api}` : ''} https://duckduckgo.com`,", to: '' },
  { id: 'F17', what: 'a hold deletes the site\'s files', file: OVER, find: '  const out = new Map(files);\n  out.set(HOLD_FILE', to: '  const out = new Map([...files].filter(([p]) => p === \'.htaccess\'));\n  out.set(HOLD_FILE' },
  { id: 'F18', what: 'a grandfathered paid Lite site gets the Free rules', file: POL, find: '  if (!site || !truthy(site.free_site)) return false;', to: '  if (!site) return false;' },
  { id: 'F19', what: 'an unread plan puts a site to sleep', file: POL, find: '    sleeps: domain === false,', to: '    sleeps: domain !== true,' },
  { id: 'F20', what: 'a business that signed in is put to sleep', file: LIFE, find: "    if (signedIn > cutoff) { out.kept.push({ siteId: site.site_id, why: 'signed in' }); continue; }", to: '' },
  { id: 'F21', what: 'a failed hold leaves the state changed', file: LIFE, find: '    await deps.store.setState(pool, { siteId: site.site_id, from: to, to: from }).catch(() => false);', to: '' },
  { id: 'F22', what: 'a staff take-down needs no reason', file: LIFE, find: "  if (!reason || String(reason).trim().length < 3) return { ok: false, reason: 'Say why the website is taken down.' };", to: '' },
  { id: 'F23', what: 'a sign-up without the robot check goes through in production', file: SIGN, find: "  if (robot.state !== 'ok' && !devSkip) {", to: "  if (robot.state === 'failed') {" },
  { id: 'F24', what: 'one email can make many free websites', file: SIGN, find: '  if (counts.emailCreated > 0 || await deps.store.emailHasArionSite(pool, email)) {', to: '  if (false) {' },
  { id: 'F25', what: 'throwaway inboxes can sign up', file: SIGN, find: "  if (THROWAWAY_DOMAINS.has(domain) || extra.has(domain)) return 'throwaway';", to: '' },
  { id: 'F26', what: 'reports skip the robot check', file: ROUTES, find: "      if (!robotOk(robot.state, env)) return err(res, 400, 'ROBOT_CHECK_FAILED',", to: "      if (false) return err(res, 400, 'ROBOT_CHECK_FAILED'," },
  { id: 'F27', what: 'reports are not rate limited', file: ROUTES, find: "    const rate = checkRate({ key: `free-report:${ip}`, windowSec: 3600, maxHits: 5 });", to: '    const rate = { ok: true };' },
  { id: 'F28', what: 'IDA\'s view-as counts as the owner signing in', file: ROUTES, find: '    if (!tenantId || req.viewAsReadOnly) return;', to: '    if (!tenantId) return;' },
  { id: 'F29', what: 'the Free build may pick WordPress or a bought domain', file: BUILD, find: "  const out = { ...inputs, siteType: 'static', pageLimit: policy.pageLimit };", to: '  const out = { ...inputs, pageLimit: policy.pageLimit };' },
  { id: 'F30', what: 'the Free page plan is not cut', file: GATES, find: '  if (!Array.isArray(plan) || plan.length <= limit) return plan;', to: '  return plan;' },
];

function runTests() {
  const r = spawnSync(process.execPath, ['--test', '--test-timeout=60000', ...TESTS], { cwd: REPO, encoding: 'utf8', timeout: 300_000 });
  return r.status === 0;
}

let survivors = 0;
if (!runTests()) { console.error('BASELINE IS RED: fix the tests before checking mutations.'); process.exit(2); }
for (const m of MUTATIONS) {
  const file = path.join(REPO, m.file);
  const before = fs.readFileSync(file, 'utf8');
  if (!before.includes(m.find)) { console.error(`${m.id} ${m.what}: the line to mutate is not in ${m.file} (the check is stale)`); survivors += 1; continue; }
  try {
    fs.writeFileSync(file, before.replace(m.find, m.to));
    if (runTests()) { survivors += 1; console.log(`SURVIVED ${m.id} ${m.what}`); } else console.log(`killed   ${m.id} ${m.what}`);
  } finally {
    fs.writeFileSync(file, before);
  }
}
console.log(survivors ? `${survivors} mutation(s) survived` : `all ${MUTATIONS.length} mutations killed`);
process.exit(survivors ? 1 : 0);

// scripts/dev/seo-page-check-mutation-check.mjs
//
// A green guard proves nothing until it is made to fail on purpose
// (feedback_mutation_test_your_guards). Each mutation BREAKS one guard of the
// on-page checker, runs test/seo-page-check.test.mjs, and expects RED. The file
// is put back byte for byte in a finally block, and the restore is checked.
//
//   node scripts/dev/seo-page-check-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEST = path.join(REPO, 'test', 'seo-page-check.test.mjs');
const LIB = 'lib/seoPageCheck.js';
const ROUTE = 'routes/arion/seoPageCheck.js';

const MUTATIONS = [
  { id: 'M1', what: 'a page on another site is read and speed-tested', file: LIB,
    find: '  if (bareHost(u.host) !== bareHost(siteHost)) {', to: '  if (false) {' },
  { id: 'M2', what: 'a one-letter keyword is checked', file: LIB,
    find: '  if (k.length < KEYWORD_MIN || k.length > KEYWORD_MAX) return null;', to: '  if (!k) return null;' },
  { id: 'M3', what: 'a website that throws crashes the whole report', file: LIB,
    find: "    return { state: 'missing', line: SOURCE_WORDS.pluginUnreachable(err?.message || 'it did not answer'), page: null };", to: '    throw err;' },
  { id: 'M4', what: 'a check with no website answer is guessed as a pass', file: LIB,
    find: "  if (!title) out.push(check('keyword_in_title', 'Keyword in the title', STATUS.UNKNOWN, UNREAD_BOTH));",
    to: "  if (!title) out.push(check('keyword_in_title', 'Keyword in the title', STATUS.PASS, UNREAD_BOTH));" },
  { id: 'M5', what: 'unreadable crawl results crash the report', file: LIB,
    find: "    return { state: 'missing', line: SOURCE_WORDS.crawlFailed, run: null, issues: [] };\n  }\n}", to: '    throw new Error(\'crawl\');\n  }\n}' },
  { id: 'M6', what: 'a speed test that fails or hangs crashes the report', file: LIB,
    find: "  } catch {\n    return { state: 'missing', line: SOURCE_WORDS.speedMissing, speed: null };\n  }", to: "  } catch (e) {\n    throw e;\n  }" },
  { id: 'M7', what: 'an unreadable Search Console sign-in crashes the report', file: LIB,
    find: '  try { refresh = openToken(site); } catch { return { state: \'missing\', line: SOURCE_WORDS.gscUnreadable, rows: null }; }', to: '  refresh = openToken(site);' },
  { id: 'M8', what: 'a crawl that did not reach the page is reported as clean', file: LIB,
    find: '    else if (reached === false) line = SOURCE_WORDS.crawlNotReached(day);\n', to: '' },
  { id: 'M9', what: 'a noindex our crawler saw in the headers is ignored', file: LIB,
    find: "  const noindexIssue = (crawl?.issues || []).find((i) => /noindex/i.test(String(i.key)));", to: '  const noindexIssue = null;' },
  { id: 'M10', what: 'the route runs for another feature key', file: ROUTE,
    find: '    if (req.seoFeature.key !== FEATURE_KEY || req.seoFeature.met === false) {', to: '    if (req.seoFeature.met === false) {' },
  { id: 'M11', what: 'the route runs with no answer from the SEO gate', file: ROUTE,
    find: '    if (!req.seoFeature) {', to: '    if (!req.seoFeature && false) {' },
  { id: 'M12', what: 'a failed speed test is kept and served for 30 minutes', file: LIB,
    find: "    if (!r || !r.scores) return { state: 'missing', line: SOURCE_WORDS.speedMissing, speed: null };",
    to: "    if (!r || !r.scores) { const v = { state: 'missing', line: SOURCE_WORDS.speedMissing, speed: null }; _psiCache.set(url, { at: now(), value: v }); return v; }" },
  { id: 'M13', what: 'a noindex the crawler was served is ignored', file: LIB,
    find: '  if (p?.noindex || sv?.noindex || noindexIssue) {', to: '  if (p?.noindex || noindexIssue) {' },
  { id: 'M14', what: 'a database before migration 080 is read as "the crawl did not reach the page"', file: LIB,
    find: "  if (rows.length === 1 && rows[0] && Object.prototype.hasOwnProperty.call(rows[0], 'no_table')) return undefined;\n", to: '' },
  { id: 'M15', what: 'a page still queued in the crawl is reported as read', file: LIB,
    find: '      reached = Boolean(served && served.fetched);', to: '      reached = Boolean(served);' },
  // Skeptic pass (16 Oct 2026): a page the crawl did not read is never lost or guessed.
  { id: 'M16', what: 'a page robots.txt keeps search engines out of is reported as merely not reached', file: LIB,
    find: '    const blocked = Boolean(served && served.blocked);', to: '    const blocked = false;' },
  { id: 'M17', what: 'a crawl that may not have read the page says it found no problems', file: LIB,
    find: "|| (!crawl.issues.length && crawl.reached !== true)) {", to: ') {' },
  { id: 'M18', what: 'a crawl that may not have read the page clears it for listing', file: LIB,
    find: '  } else if (p || crawl?.reached === true) {', to: "  } else if (p || crawl?.state === 'ok') {" },
  { id: 'M19', what: 'a page the crawler could not open loses why', file: LIB,
    find: "    else if (served && served.fetchState === 'failed') line = SOURCE_WORDS.crawlCouldNotOpen(day, served.fetchError);\n", to: '' },
  { id: 'M20', what: 'the kept speed answers grow without end', file: LIB,
    find: '  if (_psiCache.size >= PSI_CACHE_MAX) {', to: '  if (false) {' },
];

function runTest() {
  const r = spawnSync(process.execPath, ['--test', '--test-timeout=20000', TEST], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });
  return r.status === 0;
}

let survivors = 0;
if (!runTest()) { console.error('BASELINE IS RED: fix the test before checking mutations.'); process.exit(2); }
for (const m of MUTATIONS) {
  const abs = path.join(REPO, m.file);
  const original = fs.readFileSync(abs);
  const text = original.toString('utf8');
  if (!text.includes(m.find)) { console.log(`${m.id} ANCHOR MISSING (${m.what}): the harness tests nothing here`); survivors += 1; continue; }
  try {
    fs.writeFileSync(abs, text.replace(m.find, m.to));
    const green = runTest();
    console.log(`${m.id} ${green ? 'SURVIVED' : 'RED'}  ${m.what}`);
    if (green) survivors += 1;
  } finally {
    fs.writeFileSync(abs, original);
    if (!fs.readFileSync(abs).equals(original)) { console.error(`${m.id} RESTORE FAILED for ${m.file}`); process.exit(3); }
  }
}
if (!runTest()) { console.error('RED AFTER RESTORE'); process.exit(3); }
console.log(survivors ? `${survivors} mutation(s) survived` : 'every mutation went RED; the file is restored and green');
process.exit(survivors ? 1 : 0);

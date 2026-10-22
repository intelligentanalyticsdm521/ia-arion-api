// scripts/dev/seo-links-keyword-mutation-check.mjs
//
// A green guard proves nothing until it is made to fail on purpose
// (feedback_mutation_test_your_guards). Each mutation BREAKS one guard of the
// link checks or the keyword data (our two formulas, the diffs, the cadence,
// the cache, the switch, the account, the cost row, the cap, the plan), runs
// the two test files, and expects RED. The file is put back byte for byte in a
// finally block, and the restore is checked.
//
//   node scripts/dev/seo-links-keyword-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = ['seo-links.test.mjs', 'seo-keyword-data.test.mjs'].map((f) => path.join(REPO, 'test', f));
const STRENGTH = 'lib/seoLinks/strength.js';
const DIFF = 'lib/seoLinks/diff.js';
const PLAN = 'lib/seoLinks/plan.js';
const RUNNER = 'lib/seoLinks/runner.js';
const LIVE = 'lib/seoFeedLive.js';
const KD = 'lib/seoKeywordData/difficulty.js';
const CACHE = 'lib/seoKeywordData/cache.js';
const KRUN = 'lib/seoKeywordData/runner.js';
const PROVIDERS = 'lib/contentAgent/keywordProviders.js';

const MUTATIONS = [
  // our link strength
  { id: 'S1', what: 'a lone small website is stretched to 100 (no reference floor)', file: STRENGTH, find: '  const c = Math.max(Number(ceiling) || 0, REFERENCE_POINTS);', to: '  const c = Number(ceiling) || 1;' },
  { id: 'S2', what: 'links weigh as much as linking websites', file: STRENGTH, find: 'export const LINK_WEIGHT = 0.25;', to: 'export const LINK_WEIGHT = 0.75;' },
  { id: 'S3', what: 'Bing\'s check is used before the feed\'s', file: STRENGTH, find: "  const rank = (src) => (src === 'feed' ? 2 : 1);", to: "  const rank = (src) => (src === 'feed' ? 1 : 2);" },
  // the diffs
  { id: 'D1', what: 'a website missing from a cut list is called lost', file: DIFF, find: '  const lostDomains = cur?.complete ?', to: '  const lostDomains = true ?' },
  { id: 'D2', what: 'a first check calls every website new', file: DIFF, find: '  if (!prev) return { newDomains: null, lostDomains: null, newCount: null, lostCount: null };', to: '  if (!prev) prev = { domains: [], complete: true };' },
  // the cadence
  { id: 'C1', what: 'Essentials buys link checks', file: PLAN, find: 'export const LINK_FEED_DAYS = Object.freeze({ growth: 90, authority: 30 });', to: 'export const LINK_FEED_DAYS = Object.freeze({ essentials: 30, growth: 90, authority: 30 });' },
  { id: 'C4', what: 'Growth buys link checks monthly (Brandon, 22 Oct 2026: quarterly on Growth)', file: PLAN, find: 'export const LINK_FEED_DAYS = Object.freeze({ growth: 90, authority: 30 });', to: 'export const LINK_FEED_DAYS = Object.freeze({ growth: 30, authority: 30 });' },
  { id: 'C5', what: 'Authority buys link checks quarterly (Brandon, 22 Oct 2026: monthly on Authority)', file: PLAN, find: 'export const LINK_FEED_DAYS = Object.freeze({ growth: 90, authority: 30 });', to: 'export const LINK_FEED_DAYS = Object.freeze({ growth: 90, authority: 90 });' },
  { id: 'C2', what: 'the 30-day floor is gone', file: PLAN, find: '  return Math.max(LINK_FEED_FLOOR_DAYS, n);', to: '  return n;' },
  { id: 'C3', what: 'a check is bought again before it is due', file: RUNNER, find: '          if (!isLinkCheckDue(lastDays.get(w.domain) || null, days, today)) { summary.notDue += 1; continue; }', to: '          if (false) { continue; }' },
  // the runner
  { id: 'R1', what: 'a site whose switch is off is bought for', file: RUNNER, find: '      if (!isOn(site.seo_feed_on)) { summary.switchOff += 1; continue; }\n', to: '' },
  { id: 'R2', what: 'a check that could pass the month\'s cap is made', file: RUNNER, find: '          if (wouldPassCap(monthUsd, est, capUsd)) {', to: '          if (false) {' },
  { id: 'R3', what: 'a refused plan is bought for', file: RUNNER, find: "        if (gate.action === 'refuse') { summary.refused += 1; continue; }\n        if (gate.action !== 'run')", to: "        if (gate.action !== 'run')" },
  { id: 'R4', what: 'a check that may have been charged loses its claim (bought again tomorrow)', file: RUNNER, find: '            if (!MAYBE_BOUGHT_CODES.includes(read.code)) await store.dropClaim(pool, claimId);', to: '            await store.dropClaim(pool, claimId);' },
  { id: 'R5', what: 'link strength is not scored after a check', file: RUNNER, find: '  if (wrote > 0 || deps.rescore) {', to: '  if (deps.rescore) {' },
  // the cost row before use
  { id: 'L1', what: 'an answer is used when its cost row could not be written', file: LIVE, find: "    return { ok: false, code: 'cost_not_recorded', message: `The call was bought but its cost could not be recorded, so it will not be used (${err.message}).` };", to: '    costId = null;' },
  { id: 'L2', what: 'the row records less than the provider charged', file: LIVE, find: '  const usd = Number.isFinite(said) && said > ours ? round6(said) : ours;', to: '  const usd = ours;' },
  { id: 'L3', what: 'a call is made without the account', file: LIVE, find: '  if (!cfg.ok) return { ok: false, code: cfg.code, message: cfg.message };\n  if (typeof deps.recordCost', to: "  if (!cfg.ok) Object.assign(cfg, { base: 'https://sandbox.dataforseo.com', login: 'x', password: 'y' });\n  if (typeof deps.recordCost" },
  // our difficulty
  { id: 'K1', what: 'a difficulty is guessed without a competition figure', file: KD, find: '  if (competitionIndex == null || !Number.isFinite(ci)) return null;', to: '  if (!Number.isFinite(ci)) return 0;' },
  { id: 'K2', what: 'the price per click weighs more than published', file: KD, find: 'export const WEIGHTS = Object.freeze({ competition: 0.6, cpc: 0.25, volume: 0.15 });', to: 'export const WEIGHTS = Object.freeze({ competition: 0.6, cpc: 0.35, volume: 0.15 });' },
  // the cache
  { id: 'K3', what: 'the cache never answers (a second ask inside 30 days buys again)', file: CACHE, find: '  return Number.isFinite(age) && age < CACHE_DAYS * 86400000;', to: '  return false;' },
  { id: 'K4', what: 'the cache answers for ever (never bought again after 30 days)', file: CACHE, find: '  return Number.isFinite(age) && age < CACHE_DAYS * 86400000;', to: '  return true;' },
  { id: 'K5', what: 'keyword data is bought for a site switched off', file: CACHE, find: "  if (!site || !(site.seo_feed_on === true || Number(site.seo_feed_on) === 1)) return { ok: false, code: 'switch_off', message: SWITCH_OFF_MESSAGE };", to: '  if (!site) return { ok: false, code: \'switch_off\', message: SWITCH_OFF_MESSAGE };' },
  { id: 'K6', what: 'a lookup that would pass the cap is made', file: CACHE, find: "        if (wouldPassCap(monthUsd, priceUsd('keyword_volume_task', 1), capUsd)) {", to: '        if (false) {' },
  { id: 'K7', what: 'a keyword with no data is not cached (bought again)', file: CACHE, find: '    const r = byNorm.get(norm) || { keyword: k };', to: '    const r = byNorm.get(norm);\n    if (!r) continue;' },
  { id: 'K8', what: 'the keyword runner buys for a refused plan', file: KRUN, find: "      if (gate.action === 'refuse') { summary.refused += 1; continue; }\n", to: '' },
  // the skeptic's additions (16 Oct 2026)
  { id: 'R6', what: 'the link runner trusts its own running total and misses what the other runners spent', file: RUNNER, find: '          monthUsd = Math.max(await monthCostUsd(pool, site.site_id, d.now()), monthUsd);\n', to: '' },
  { id: 'K9', what: 'a website held after a lookup that may have been charged is bought again', file: CACHE, find: "    else if (hold.held) out.notBought = { code: 'held', message: HELD_MESSAGE };\n", to: '' },
  { id: 'K10', what: 'a lookup that may have been charged writes no hold', file: CACHE, find: '              await writeMaybeBoughtHold(pool, site, got.message);', to: '              void writeMaybeBoughtHold;' },
  { id: 'K11', what: 'without the History table keyword data is bought anyway', file: CACHE, find: "    else if (!hold.installed) out.notBought = { code: 'not_installed',", to: "    else if (false) out.notBought = { code: 'not_installed'," },
  { id: 'K12', what: 'the keyword lookups trust their own running total and miss what the other runners spent', file: CACHE, find: '        if (i > 0) monthUsd = Math.max(await monthCostUsd(pool, site.site_id, now), monthUsd);\n', to: '' },
  { id: 'O1', what: 'a first link check prints 0 new and 0 lost', file: 'lib/seoLinks/read.js', find: '    newDomains: row.new_referring_domains == null ? null : Number(row.new_referring_domains),', to: '    newDomains: Number(row.new_referring_domains || 0),' },
  // the Content Agent
  { id: 'A1', what: 'the Content Agent reads the earlier tool before ours', file: PROVIDERS, find: "  if (!skip.includes(PROVIDERS.OURS) && feedConfig(env).ok) {", to: '  if (false) {' },
];

function runTests() {
  const r = spawnSync(process.execPath, ['--test', '--test-timeout=30000', ...TESTS], { cwd: REPO, encoding: 'utf8', timeout: 240_000 });
  return r.status === 0;
}

let survivors = 0;
if (!runTests()) { console.error('BASELINE IS RED: fix the tests before checking mutations.'); process.exit(2); }
for (const m of MUTATIONS) {
  const abs = path.join(REPO, m.file);
  const original = fs.readFileSync(abs);
  const text = original.toString('utf8');
  if (text.split(m.find).length !== 2) { console.log(`${m.id} ANCHOR MISSING OR NOT UNIQUE (${m.what}): the harness tests nothing here`); survivors += 1; continue; }
  try {
    fs.writeFileSync(abs, text.replace(m.find, m.to));
    const green = runTests();
    console.log(`${m.id} ${green ? 'SURVIVED' : 'RED'}  ${m.what}`);
    if (green) survivors += 1;
  } finally {
    fs.writeFileSync(abs, original);
    if (!fs.readFileSync(abs).equals(original)) { console.error(`${m.id} RESTORE FAILED for ${m.file}`); process.exit(3); }
  }
}
if (!runTests()) { console.error('RED AFTER RESTORE'); process.exit(3); }
console.log(survivors ? `${survivors} mutation(s) survived` : 'every mutation went RED; the files are restored and green');
process.exit(survivors ? 1 : 0);

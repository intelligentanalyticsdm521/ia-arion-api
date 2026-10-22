// scripts/dev/seo-extras-mutation-check.mjs
//
// A green guard proves nothing until it is made to fail on purpose
// (feedback_mutation_test_your_guards). Each mutation BREAKS one guard of the
// SEO pages in the new shape (the map grid's and the mention finder's
// cadence, switch, account, plan, cap and cost-row-first rules; the fallback
// page reader's (P: switch, key, cap, 10 a request, cost row first); Fix it's own
// rule; the length checks; the model-words check; the singular words), runs
// test/seo-extras.test.mjs, and expects RED. The file is put back byte for
// byte in a finally block, and the restore is checked.
//
//   node scripts/dev/seo-extras-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = [path.join(REPO, 'test', 'seo-extras.test.mjs'), path.join(REPO, 'test', 'seo-page-fallback.test.mjs')];
const YOU = 'lib/youContents.js';
const FB = 'lib/seoPageFallback.js';
const GPLAN = 'lib/seoGrid/plan.js';
const GRUN = 'lib/seoGrid/runner.js';
const MPLAN = 'lib/seoMentions/plan.js';
const MRUN = 'lib/seoMentions/runner.js';
const CLASSIFY = 'lib/seoMentions/classify.js';
const FIX = 'lib/seoExtras/auditFix.js';
const NEXT = 'lib/seoExtras/nextSteps.js';
const GAP = 'lib/seoExtras/contentGap.js';
const OLD = 'lib/seoExtras/oldPages.js';

const MUTATIONS = [
  // the fallback page reader (Brandon, 22 Oct 2026)
  { id: 'P1', what: 'a page that is gone (404) is bought from the fallback', file: FB, find: '  if (page.status === 404 || page.status === 410) return false;', to: '' },
  { id: 'P2', what: 'a page our reader read in full is bought again', file: FB, find: '  if (page.ok) return Number.isFinite(page.textChars) && page.textChars < JS_ONLY_TEXT_CHARS;', to: '  if (page.ok) return true;' },
  { id: 'P3', what: 'the fallback runs for a site switched off', file: FB, find: '  if (!isOn(site?.seo_feed_on)) { counts.switchedOff = list.length; return { pages, counts, notes }; }', to: '' },
  { id: 'P4', what: 'the fallback ignores the month cap', file: FB, find: '    if (wouldPassCap(monthUsd, contentsUsd(chunk.length), capUsd)) {', to: '    if (false) {' },
  { id: 'P5', what: 'more than 10 addresses a request', file: YOU, find: 'export const CONTENTS_MAX_URLS = 10;', to: 'export const CONTENTS_MAX_URLS = 50;' },
  { id: 'P6', what: 'a call without the key', file: YOU, find: "  if (!cfg.ok) return { ok: false, code: 'not_configured', message: 'The fallback page reader is not set up (YOU_CONTENTS_API_KEY).' };", to: '' },
  { id: 'P7', what: 'pages used though their cost row was not written', file: YOU, find: "    return { ok: false, code: 'cost_not_recorded', maybeBilled: true, message: `The pages were read but their cost could not be recorded, so they will not be used (${err.message}).` };", to: '    costId = null;' },
  { id: 'P8', what: 'every page our reader tried goes to the fallback', file: MRUN, find: '        const failedOurs = tried.filter((t) => wantsFallback(t.page));', to: '        const failedOurs = tried;' },
  { id: 'P9', what: 'the fallback is priced at the wrong rate', file: YOU, find: 'export const CONTENTS_USD_PER_PAGE = 0.001;', to: 'export const CONTENTS_USD_PER_PAGE = 0.0001;' },
  { id: 'P10', what: 'the content gap sends competitors whose sitemap was read', file: GAP, find: '    const unread = read.filter((c) => !c.urls.length && c.domain);', to: '    const unread = read.filter((c) => c.domain);' },
  // the map grid: cadence and plan
  { id: 'G1', what: 'Essentials buys a map grid', file: GPLAN, find: '  growth: Object.freeze({ keywords: 5, size: 5, days: 30 }),', to: "  essentials: Object.freeze({ keywords: 5, size: 5, days: 30 }),\n  growth: Object.freeze({ keywords: 5, size: 5, days: 30 })," },
  { id: 'G2', what: 'the 7-day floor is gone', file: GPLAN, find: '  return Math.max(GRID_FLOOR_DAYS, n);', to: '  return n;' },
  { id: 'G3', what: 'a blank map pin counts as 0,0', file: GPLAN, find: "  const lat0 = blank(center?.lat) ? NaN : Number(center.lat);", to: '  const lat0 = Number(center?.lat);' },
  // the map grid: runner
  { id: 'G4', what: 'a site switched off is bought for', file: GRUN, find: '    if (!isOn(site.seo_feed_on)) { summary.switchOff += 1; continue; }\n', to: '' },
  { id: 'G5', what: 'a refused plan is bought for', file: GRUN, find: "      if (gate.action === 'refuse') { summary.refused += 1; continue; }\n      if (gate.action !== 'run')", to: "      if (gate.action !== 'run' && gate.action !== 'refuse')" },
  { id: 'G6', what: 'a grid that could pass the cap is started', file: GRUN, find: '        if (wouldPassCap(monthUsd, round6(left * pointUsd()), capUsd)) {', to: '        if (false) {' },
  { id: 'G7', what: 'the month is not read again before each point', file: GRUN, find: '          monthUsd = Math.max(await monthCostUsd(pool, site.site_id, d.now()), monthUsd);\n          if (wouldPassCap(monthUsd, pointUsd(), capUsd))', to: '          if (wouldPassCap(monthUsd, pointUsd(), capUsd))' },
  { id: 'G8', what: 'a pull that may have been charged loses its claim', file: GRUN, find: '            if (MAYBE_BOUGHT_CODES.includes(bought.code)) await store.markFailed(pool, claimId, bought.message);\n            else await store.dropClaim(pool, claimId);', to: '            await store.dropClaim(pool, claimId);' },
  { id: 'G9', what: 'a grid is bought again before it is due', file: GRUN, find: "if (!resuming && (seen.todayClaims >= grid.points.length || !isGridDue(seen.lastBefore, days, today))) { summary.notDue += 1; continue; }", to: 'if (false) { continue; }' },
  { id: 'G10', what: 'a point not answered in 72 hours is never given up', file: GRUN, find: '        if (ageHours > GRID_EXPIRE_HOURS) {', to: '        if (false) {' },
  // the mention finder
  { id: 'M1', what: 'Growth runs the mention finder (Brandon, 22 Oct 2026: Authority only)', file: MPLAN, find: 'export const MENTION_TIERS = Object.freeze({\n  authority:', to: 'export const MENTION_TIERS = Object.freeze({\n  growth: Object.freeze({ own: 30, gap: null, ai: 30 }),\n  authority:' },
  { id: 'M10', what: 'the mention finder asks for the page key (Growth) instead of its own (Authority)', file: MRUN, find: "export const MENTION_FEATURE_KEY = 'arion_seo_mention_finder';", to: "export const MENTION_FEATURE_KEY = 'arion_seo_links_mentions';" },
  { id: 'M11', what: 'the Mentions routes are gated on the page key', file: 'middleware/requireSeoAddon.js', find: "key: 'arion_seo_mention_finder' }", to: "key: 'arion_seo_links_mentions' }" },
  { id: 'M12', what: 'the Links tab is gated on Market Monitor (Authority)', file: 'middleware/requireSeoAddon.js', find: "links-watch\\b/i, key: 'arion_seo_links_mentions' }", to: "links-watch\\b/i, key: 'arion_seo_market_monitor' }" },
  { id: 'M2', what: 'the mention floor is gone', file: MPLAN, find: '  return Math.max(MENTION_FLOOR_DAYS, n);\n}', to: '  return n;\n}' },
  { id: 'M3', what: 'a search that could pass the cap is made', file: MRUN, find: '        if (wouldPassCap(monthUsd, maxSearchUsd(), capUsd)) {', to: '        if (false) {' },
  { id: 'M4', what: 'the neutral name is searched for', file: MRUN, find: "      const brandName = id && !id.neutral && id.display_name ? String(id.display_name) : null;", to: "      const brandName = id && id.display_name ? String(id.display_name) : null;" },
  { id: 'M5', what: 'below the catalog\'s rung the mention finder runs', file: MRUN, find: "      if (!rungMeets(rung, gate.entry?.addon_min_tier || null)) { summary.refused += 1; continue; }", to: '' },
  { id: 'M6', what: 'an answer whose cost may have been charged loses its claim', file: MRUN, find: "              if (got.code === 'cap' || !MAYBE_BOUGHT_CODES.includes(got.code)) await store.dropCheck(pool, claim);", to: '              await store.dropCheck(pool, claim);' },
  { id: 'M7', what: 'a scope not due is searched again', file: MRUN, find: "      if (cfg.ok && isDue(last.get('own'), ownDays, today)) {", to: '      if (cfg.ok) {' },
  { id: 'M8', what: 'one competitor named counts as a mention gap', file: CLASSIFY, find: "    if (!named && (page.competitorsNamed || []).length >= 2) {", to: "    if (!named && (page.competitorsNamed || []).length >= 1) {" },
  { id: 'M9', what: 'a page with our phone is called wrong details', file: CLASSIFY, find: "  if (linkOk && page.hasOwnPhone === false && (page.otherPhones || []).length > 0) {", to: "  if (linkOk && (page.otherPhones || []).length > 0 || page.hasOwnPhone === true) {" },
  // Fix it / Approve
  { id: 'F1', what: 'Fix it takes any value, not our rule\'s', file: FIX, find: "    if (expected !== v) return { ok: false, code: 'changed', message: 'The page changed since this was worked out. Reload and try again.' };", to: '' },
  { id: 'F2', what: 'a title of any length is saved', file: FIX, find: "  if (field === 'title') return n >= LIMITS.titleMin && n <= LIMITS.titleMax;", to: "  if (field === 'title') return n > 0;" },
  { id: 'F3', what: 'a read-back that did not stick is called changed', file: FIX, find: "  return same ? { ok: true } : { ok: false, readBackFailed: true,", to: "  return true ? { ok: true } : { ok: false, readBackFailed: true," },
  { id: 'F4', what: 'a site we cannot write to gets Fix it', file: FIX, find: "  if (!f || !canWrite) return { cls: 'C', field: null };", to: "  if (!f) return { cls: 'C', field: null };" },
  { id: 'F5', what: 'the live page is not checked', file: FIX, find: "  const live = await (deps.liveShows || liveShows)(url, field, v);", to: '  const live = true;' },
  // What to do next
  { id: 'N1', what: 'model words with a new number are shown', file: NEXT, find: "    if (numbersIn(`${w.title} ${w.why}`).some((x) => !allowed.has(x))) return false;", to: '' },
  { id: 'N2', what: 'Starter sees five', file: NEXT, find: "  return String(rung || '').toLowerCase() === 'starter' ? 3 : 5;", to: '  return 5;' },
  { id: 'N3', what: 'rejected model words are not kept (the model is asked again)', file: NEXT, find: '  if (worded || ask.ok) {', to: '  if (worded) {' },
  { id: 'N4', what: 'one page reads in the plural', file: NEXT, find: "${f.mentions.ai_source_skip === 1 ? 'does' : 'do'} not name you", to: 'do not name you' },
  // content gap and old pages
  { id: 'C1', what: 'a gap is listed for what the business does not sell', file: GAP, find: '  for (const svc of services || []) {', to: '  for (const svc of [...(services || []), \'Solar panels\']) {' },
  { id: 'C2', what: 'a page the business already has is a gap', file: GAP, find: '    if (ownStems.some((s) => covers(s, st))) continue;', to: '' },
  { id: 'O1', what: 'a tiny page counts as lost value', file: OLD, find: 'export const MIN_CLICKS_THEN = 10;', to: 'export const MIN_CLICKS_THEN = 1;' },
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
  if (!before.includes(m.find)) { console.log(`${m.id} SKIPPED (the text is not there: fix the mutation) - ${m.what}`); survivors += 1; continue; }
  try {
    fs.writeFileSync(abs, before.replace(m.find, m.to));
    const green = runTests();
    console.log(`${m.id} ${green ? 'SURVIVED' : 'killed'} - ${m.what}`);
    if (green) survivors += 1;
  } finally {
    fs.writeFileSync(abs, before);
    if (fs.readFileSync(abs, 'utf8') !== before) { console.error(`${m.file} WAS NOT RESTORED`); process.exit(3); }
  }
}
console.log(survivors ? `${survivors} mutation(s) survived or skipped` : 'every mutation was killed');
process.exit(survivors ? 1 : 0);

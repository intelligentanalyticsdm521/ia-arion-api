// scripts/dev/seo-ai-mutation-check.mjs
//
// A green guard proves nothing until it is made to fail on purpose
// (feedback_mutation_test_your_guards). Each mutation BREAKS one guard of the
// AI answer runner (the finder, the parser, our formula, the cadence, the
// switch, the plan, the cost row, the cap, the routes, the door), runs the
// three AI test files, and expects RED. The file is put back byte for byte in
// a finally block, and the restore is checked.
//
//   node scripts/dev/seo-ai-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = ['seo-ai-pure.test.mjs', 'seo-ai-runner.test.mjs', 'seo-ai-routes.test.mjs'].map((f) => path.join(REPO, 'test', f));
const MENTIONS = 'lib/seoAi/mentions.js';
const CITATIONS = 'lib/seoAi/citations.js';
const VIS = 'lib/seoAi/visibility.js';
const CADENCE = 'lib/seoAi/cadence.js';
const RUNNER = 'lib/seoAi/runner.js';
const FEED = 'lib/seoAi/aiFeed.js';
const READ = 'lib/seoAi/read.js';
const ROUTE = 'routes/arion/seoAi.js';
const COST = 'routes/arion/seoDataCost.js';
const DOOR = 'routes/internal/seoAiTick.js';

const MUTATIONS = [
  // the mention finder
  { id: 'F1', what: 'a name matches inside another word', file: MENTIONS, find: '  const padded = ` ${hay} `;\n  const needle = ` ${variant} `;', to: '  const padded = hay;\n  const needle = variant;' },
  { id: 'F2', what: 'a legal ending ("Co", "LLC") must be written for the name to match', file: MENTIONS, find: '  while (words.length > 1 && LEGAL_ENDINGS.has(words[words.length - 1])) {', to: '  while (false) {' },
  { id: 'F3', what: 'a competitor counts by the business\'s own words', file: MENTIONS, find: '      .filter((v) => !brandVariants.includes(v));', to: '      .filter(() => true);' },
  { id: 'F4', what: 'position counts the competitors named after the business', file: MENTIONS, find: 'c.mentioned && c.firstIndex < brand.firstIndex', to: 'c.mentioned && c.firstIndex > brand.firstIndex' },
  { id: 'F5', what: 'praise for another business counts as ours', file: MENTIONS, find: '  const about = sentences.filter((s) => vs.some((v) => indexesOf(s, v).length));', to: '  const about = sentences;' },
  // the citation parser
  { id: 'P1', what: 'the same page is counted twice', file: CITATIONS, find: '  if (seen.has(k) || list.length >= MAX_CITATIONS) return;', to: '  if (list.length >= MAX_CITATIONS) return;' },
  { id: 'P2', what: 'Gemini\'s redirect is kept instead of the page', file: CITATIONS, find: '{ url: a?.direct_url || a?.url,', to: '{ url: a?.url,' },
  { id: 'P3', what: 'an AI Overview in the knowledge panel is missed', file: CITATIONS, find: "    if (it && it.type === 'knowledge_graph' && Array.isArray(it.items)) {", to: '    if (false) {' },
  { id: 'P4', what: 'a look-alike address counts as the business\'s own page', file: CITATIONS, find: '  return h === d || h.endsWith(`.${d}`);', to: '  return h === d || h.endsWith(d);' },
  { id: 'P5', what: 'the model\'s reasoning is stored as its answer', file: CITATIONS, find: "    if (!it || it.type !== 'message') continue;", to: '    if (!it) continue;' },
  // our formula
  { id: 'V1', what: 'second place scores as first', file: VIS, find: 'positionBonus: Object.freeze({ 1: 30, 2: 20, 3: 10 }),', to: 'positionBonus: Object.freeze({ 1: 30, 2: 30, 3: 10 }),' },
  { id: 'V2', what: 'a cited page scores nothing unless the business is named', file: VIS, find: '  if (linked) score += f.cited;', to: '  if (linked && mentioned) score += f.cited;' },
  { id: 'V3', what: 'no answers shows a score of 0', file: VIS, find: '  if (!nums.length) return null;', to: '  if (!nums.length) return 0;' },
  // the cadence
  { id: 'C1', what: 'a "daily" prompt is asked daily', file: CADENCE, find: '  return Math.max(AI_MIN_DAYS, days);\n}', to: "  return c === 'daily' ? 1 : days;\n}" },
  { id: 'C2', what: 'a one-day cadence is due the next day', file: CADENCE, find: '  const d = Math.max(AI_MIN_DAYS, Number(days));', to: '  const d = Number(days);' },
  { id: 'C3', what: 'Starter and Essentials get AI checks', file: CADENCE, find: '  if (!SEO_ADDON_RUNGS.includes(r) || aiEnginesForRung(r).length === 0) return null;', to: '  if (!SEO_ADDON_RUNGS.includes(r)) return null;' },
  { id: 'C4', what: 'six days later is due', file: CADENCE, find: '  return gap == null ? false : gap >= d;', to: '  return gap == null ? false : gap >= d - 1;' },
  // the runner
  { id: 'R1', what: 'a site whose switch is off is bought for', file: RUNNER, find: '    if (!(site.seo_feed_on === true || Number(site.seo_feed_on) === 1)) { summary.switchOff += 1; continue; }\n', to: '' },
  { id: 'R2', what: 'the site query reads switched-off sites', file: RUNNER, find: '     WHERE seo_feed_on = 1\n', to: '     WHERE 1 = 1\n' },
  { id: 'R3', what: 'without the account the run goes on and claims checks', file: RUNNER, find: '    summary.notes.push(AI_NOT_CONFIGURED_MESSAGE);\n    return summary;', to: '    summary.notes.push(AI_NOT_CONFIGURED_MESSAGE);' },
  { id: 'R4', what: 'a prompt is bought again before it is due', file: RUNNER, find: "          if (!isDue(last.get(`${p.seo_prompt_id}|${engine}`), today, days)) { summary.notDue += 1; continue; }", to: '          if (false) { continue; }' },
  { id: 'R5', what: 'more prompts than the add-on includes are asked', file: RUNNER, find: "    .input('cap', sql.Int, AI_PROMPT_CAP)", to: "    .input('cap', sql.Int, 50)" },
  { id: 'R6', what: 'a check that passes the month\'s cap is made', file: RUNNER, find: '          if (wouldPassCap(monthUsd, est, capUsd)) {', to: '          if (false) {' },
  { id: 'R7', what: 'a live answer is used when its cost row could not be written', file: FEED, find: '  if (!rec.ok) return rec;\n  const result', to: '  const result' },
  { id: 'R8', what: 'a refused plan (a cancelled add-on) is bought for', file: RUNNER, find: "      if (gate.action === 'refuse') { summary.refused += 1; continue; }\n", to: '' },
  { id: 'R9', what: 'an undecided plan is bought for', file: RUNNER, find: "      if (gate.action !== 'run') { summary.held += 1; d.log(`site ${site.site_id}: held (${gate.reason})`); continue; }\n", to: '' },
  { id: 'R10', what: 'a rung below the catalog\'s is bought for', file: RUNNER, find: '      if (!rungMeets(rung, gate.entry?.addon_min_tier || null)) { summary.refused += 1; continue; }\n', to: '' },
  { id: 'R11', what: 'a check another run claimed today is bought again', file: RUNNER, find: '          if (!taskId) { summary.notDue += 1; continue; }\n', to: '' },
  { id: 'R12', what: 'the cap skip is written on every run', file: RUNNER, find: '  const guard = oncePerDay\n', to: '  const guard = false\n' },
  { id: 'R13', what: 'a queued check never finished is waited on for ever', file: RUNNER, find: '      if (age > QUEUED_EXPIRE_MS) {', to: '      if (false) {' },
  { id: 'R14', what: 'the AI Overview is asked only from the cache', file: FEED, find: 'extra: { load_async_ai_overview: true }', to: 'extra: {}' },
  // added by the skeptic pass (16 Oct 2026)
  { id: 'R15', what: 'the AI Overview check is recorded without the AI Overview fee', file: FEED, find: "const usd = aio ? AI_OVERVIEW_USD : priceUsd('ai_page', 1);", to: "const usd = priceUsd('ai_page', 1);" },
  { id: 'R16', what: 'the cap reckons the AI Overview check at the AI page price', file: RUNNER, find: "  if (engine === 'google_ai_overview') return AI_OVERVIEW_USD;\n", to: '' },
  { id: 'R17', what: 'a check that may have been bought is asked again the next day', file: RUNNER, find: "  return MAYBE_BOUGHT_CODES.includes(code) ? 'expired' : 'failed';", to: "  return 'failed';" },
  { id: 'R18', what: 'the cadence SQL forgets checks that may have been bought', file: RUNNER, find: "state IN (N'claimed', N'posted', N'done', N'expired')", to: "state IN (N'claimed', N'posted', N'done')" },
  { id: 'R19', what: 'a live answer with no provider cost is recorded below our estimate', file: FEED, find: ': LIVE_ESTIMATE_USD;', to: ": priceUsd('ai_page', 1);" },
  { id: 'D3', what: 'a due day is promised while checks cannot run', file: READ, find: 'nextDue: running ? nextDueDay(', to: 'nextDue: true ? nextDueDay(' },
  // the pages' answers
  { id: 'D1', what: 'nothing checked does not say "No check yet"', file: READ, find: '    noCheckYet: checked ? null : NO_CHECK_YET,', to: '    noCheckYet: null,' },
  { id: 'D2', what: 'nothing checked shows a page score of 0', file: READ, find: '      visibilityScore: checkedEngines.length ? averageVisibility(checkedEngines.map((e) => e.current.visibilityScore)) : null,', to: '      visibilityScore: checkedEngines.length ? averageVisibility(checkedEngines.map((e) => e.current.visibilityScore)) : 0,' },
  // the routes
  { id: 'RT1', what: 'the route runs with no answer from the SEO gate', file: ROUTE, find: '    if (!req.seoFeature) {', to: '    if (!req.seoFeature && false) {' },
  { id: 'RT2', what: 'the route answers for another page\'s key', file: ROUTE, find: '    if (req.seoFeature.key !== key) {', to: '    if (false) {' },
  { id: 'RT3', what: 'a rung below the page\'s gets the full answer', file: ROUTE, find: '      if (gate.met === false) {', to: '      if (false) {' },
  { id: 'RT4', what: 'another business\'s site is read', file: ROUTE, find: "SELECT TOP 1 * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId", to: 'SELECT TOP 1 * FROM arion.site WHERE site_id = @siteId' },
  { id: 'RT5', what: 'a sixth prompt can be added', file: ROUTE, find: "        .input('text', sql.NVarChar(800), text)\n        .input('cap', sql.Int, AI_PROMPT_CAP)\n        .input('userId'", to: "        .input('text', sql.NVarChar(800), text)\n        .input('cap', sql.Int, 99)\n        .input('userId'" },
  { id: 'RT6', what: 'a prompt longer than the engines take is stored', file: ROUTE, find: '    if (text.length > AI_PROMPT_MAX) return', to: '    if (false) return' },
  { id: 'RT7', what: 'a business that is not an agency reads the data cost', file: COST, find: '      if (!caller || !(await d.isAgency(caller))) return res.json({ agency: false });', to: '      if (!caller) return res.json({ agency: false });' },
  { id: 'RT8', what: 'an agency reads another agency\'s client', file: COST, find: '        if (t === caller || String(await d.agencyOf(t)).toUpperCase() === caller) mine.add(t);', to: '        mine.add(t);' },
  { id: 'RT9', what: 'the door opens with no key set', file: DOOR, find: '  if (!key) {', to: '  if (false) {' },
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

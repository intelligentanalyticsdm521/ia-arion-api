// scripts/dev/spam-monitor-mutation-check.mjs
//
// Each mutation BREAKS one guard of the spam monitor (lib/spamMonitor.js,
// routes/internal/spamMonitorTick.js), runs test/spam-monitor.test.mjs and
// expects RED; the file is put back byte for byte.
//
//   node scripts/dev/spam-monitor-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = [path.join(REPO, 'test', 'spam-monitor.test.mjs')];
const MON = 'lib/spamMonitor.js';
const TICK = 'routes/internal/spamMonitorTick.js';

const MUTATIONS = [
  { id: 'M1', what: 'a submission the business marked spam after it passed is not counted as got through', file: MON, find: "      if (r.spam_verdict === 'spam' && r.spam_by === 'owner') out.leaked += 1;", to: '' },
  { id: 'M2', what: 'one the checks held and the owner released counts as passed', file: MON, find: '    const heldByChecks = Number(r.spam_score) >= THRESHOLD;', to: "    const heldByChecks = r.spam_verdict === 'spam';" },
  { id: 'M3', what: 'submissions from before the checks are counted', file: MON, find: '    if (r.spam_score == null) continue;', to: '' },
  { id: 'M4', what: 'the leak count threshold is ignored', file: MON, find: '  return month.leaked > t.maxLeaksPerMonth ||', to: '  return false ||' },
  { id: 'M5', what: 'the leak rate threshold is ignored', file: MON, find: ' || (rateCounts && month.leakRate != null && month.leakRate > t.maxLeakRate);', to: ';' },
  { id: 'M6', what: 'the thresholds are not settings', file: MON, find: '    maxLeaksPerMonth: Number.isFinite(n) && n >= 0 ? n : 3,', to: '    maxLeaksPerMonth: 3,' },
  { id: 'M7', what: 'the weekly summary ignores its kill switch', file: TICK, find: "  if (env.SPAM_MONITOR_WEEKLY_DISABLED === 'true')", to: '  if (false)' },
  { id: 'M8', what: 'the weekly summary can go out twice in a week', file: TICK, find: 'dedupeKey: `once:spam-weekly:${week}`', to: 'dedupeKey: null' },
  { id: 'M9', what: 'the robot check is not the first reason counted', file: MON, find: "  if (codes.some((c) => ROBOT_CODES.has(c))) return 'robot';", to: '' },
  { id: 'M10', what: 'a leak rate on a handful of messages flags the site', file: 'lib/spamMonitor.js', find: '  const rateCounts = (month.passed ?? 0) >= (t.minPassedForRate ?? 0);', to: '  const rateCounts = true;' },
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

// Phase B fix round 5, arion-api (the dev clicks of 16 Oct 2026, MASTER_DEFECT_REGISTER
// 04:35Z and 05:50Z). Pure: no database, no HTTP.
//
//   (d) the draft card said "Your job is set to Send me first." The review
//       mode's one word is Ask me first: no user-visible string in lib/ or
//       routes/ says "Send me first" (comments may).
//   (f) "What it has been doing" labelled the run the Blog Posts workflow asked
//       for "Started by hand". A run its role's workflow started (trigger
//       "flow", run-role) says "Started by ARION's Blog Posts", the workflow's
//       name (platform-api names a role's flow "<agent>'s <role>").
//
// Mutations (each made once, this file red, restored byte for byte):
//   lib/agents/runs.js: the "flow" trigger falls back to "Started by hand" again
//     -> "MUTATION guard: a run the role's workflow started is named after it ..." RED
//   lib/jobChecks.js: HELD_WORDS.send_me_first says "Send me first" again
//     -> "MUTATION guard: no user-visible string says Send me first" RED
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { normaliseRunRow, normaliseReviewRunRow, flowStartedWords } from '../lib/agents/runs.js';
import { HELD_WORDS } from '../lib/jobChecks.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = '2026-10-16T05:50:10Z';

test("MUTATION guard: a run the role's workflow started is named after it, never Started by hand", () => {
  const row = (trigger, jobKey) => normaliseRunRow({ run_id: 'r1', status: 'completed', trigger_source: trigger, triggered_at: NOW, completed_at: NOW, decision_rule_flags_json: '[]', drafted: 1, job_key: jobKey });
  assert.equal(row('flow', 'arion.blog').trigger_label, "Started by ARION's Blog Posts");
  assert.equal(row('flow', 'arion.blog_posts').trigger_label, "Started by ARION's Blog Posts", 'an old job key reads as its role');
  assert.equal(row('flow', 'arion.social').trigger_label, "Started by ARION's Social Media");
  assert.equal(row('flow', null).trigger_label, 'Started by its workflow');
  assert.equal(row('timer', 'arion.blog').trigger_label, 'On its weekly schedule');
  assert.equal(row('manual', 'arion.blog').trigger_label, 'You ran it');
  const review = normaliseReviewRunRow({ run_id: 'g1', status: 'completed', outcome: 'worked', trigger_source: 'flow', drafted: 1, notes_json: '[]', started_at: NOW, finished_at: NOW });
  assert.equal(review.trigger_label, "Started by ARION's Reviews");
  assert.equal(flowStartedWords('arion.reviews'), "Started by ARION's Reviews");
});

/** Every line of a source file that is not a comment. */
function codeLines(file) {
  let inBlock = false;
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => {
    const t = line.trim();
    if (inBlock) { if (t.includes('*/')) inBlock = false; return false; }
    if (t.startsWith('/*')) { if (!t.includes('*/')) inBlock = true; return false; }
    return !(t.startsWith('//') || t.startsWith('*'));
  });
}

function sourceFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(m?js|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('MUTATION guard: no user-visible string says Send me first; the draft card says Ask me first', () => {
  assert.equal(HELD_WORDS.send_me_first, 'Your job is set to Ask me first.');
  const said = [];
  for (const dir of ['lib', 'routes']) {
    for (const f of sourceFiles(path.join(ROOT, dir))) {
      for (const line of codeLines(f)) if (/send me first/i.test(line)) said.push(`${path.relative(ROOT, f)}: ${line.trim()}`);
    }
  }
  assert.deepEqual(said, []);
});

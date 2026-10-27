// test/playbook-change.test.mjs - "the chat updates a role's Playbook"
// (Brandon, 27 Oct 2026). The owner's words rewrite the ACTIVE Playbook as a
// PROPOSAL: changed lines replaced in place, no dated notes, no old rule kept
// beside the new one, the was/now pairs kept as the proof; never a mode change.

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import {
  proposePlaybookChange, checkRewrite, scheduleChanges, changeSchema, buildChangeTurn, DATED_NOTE, CHANGE_WORDS,
} from '../lib/contentAgent/playbookChange.js';
import { makeContentAgentReviseRouter } from '../routes/internal/contentAgentRevise.js';

const T = 'a1111111-1111-4111-8111-111111111111';
const DOC = 'e5555555-5555-4555-8555-555555555555';
const BEFORE = "# Blog Posts\n## Schedule\nBrandon's Take: 2 times a month, any day Tuesday to Thursday.\n## Lengths\nHow-To posts: 900 to 1200 words.";
const AFTER = "# Blog Posts\n## Schedule\nBrandon's Take: 3 times a month, always on a Thursday morning.\n## Lengths\nHow-To posts: 900 to 1200 words.";
const SAID = "I need Brandon's Take to switch to 3 times a month instead of 2 and always go on a Thursday morning";

const GOOD = {
  understood: "You want Brandon's Take 3 times a month, always on a Thursday morning.",
  nothing_to_change: false,
  changes: [{ was: "Brandon's Take: 2 times a month, any day Tuesday to Thursday.", now: "Brandon's Take: 3 times a month, always on a Thursday morning." }],
  body_md: AFTER,
  settings: { run_day: 'thu', run_time: '09:00', posts_per_week: 0 },
};

function deps({ answers = [GOOD], knowledge = { playbook_md: BEFORE, playbook_settings: { mode: 'automatic', run_day: 'tue', run_time: '09:00', posts_per_week: 1 } }, readOk = true, storeOk = true } = {}) {
  const asked = [];
  const proposed = [];
  return {
    asked, proposed,
    deps: {
      env: {},
      knowledgeFor: async () => (readOk ? { ok: true, knowledge } : { ok: false, error: 'HTTP 503' }),
      askForJson: async (a) => { asked.push(a); const json = answers[Math.min(asked.length - 1, answers.length - 1)]; return { json, credits: 2 }; },
      proposeKnowledge: async (t, r, p) => { proposed.push({ t, r, p }); return storeOk ? { ok: true, proposal: { document_id: DOC, version: 4, status: 'proposed' } } : { ok: false, error: 'HTTP 500' }; },
    },
  };
}

test('the owner\'s words become a PROPOSED Playbook with the reason and every was/now; only the changed schedule, never the mode', async () => {
  const d = deps();
  const out = await proposePlaybookChange({ pool: {}, tenantId: T, roleKey: 'arion.blog', instruction: SAID, turns: [{ role: 'user', content: SAID }], project: { name: 'Content', instructions: 'Brandon\'s Take is co-written.' }, deps: d.deps });
  assert.equal(out.ok, true, out.message);
  assert.equal(out.outcome, 'proposed');
  assert.equal(out.document_id, DOC);
  assert.equal(out.version, 4);
  assert.equal(out.role_name, 'Blog Posts');
  assert.equal(d.proposed.length, 1);
  const { r, p } = d.proposed[0];
  assert.equal(r, 'arion.blog');
  assert.equal(p.kind, 'playbook');
  assert.equal(p.body_md, AFTER);
  assert.equal(p.reason, GOOD.understood);
  assert.deepEqual(p.evidence_json, { instruction: SAID, changes: GOOD.changes });
  assert.deepEqual(p.settings_json, { run_day: 'thu', run_time: '09:00', posts_per_week: 1 }, 'the changed day, the rest as it was, no mode');
  assert.equal('mode' in p.settings_json, false);
  assert.deepEqual(out.settings, { run_day: 'thu' });
  // The model saw the ACTIVE Playbook, the words, the chat and the project, with a strict schema.
  const a = d.asked[0];
  assert.match(a.userTurn, /Brandon's Take: 2 times a month/);
  assert.match(a.userTurn, /WHAT THE OWNER SAID TO CHANGE:\nI need Brandon's Take/);
  assert.match(a.userTurn, /THE PROJECT THE OWNER IS IN \("Content"\)/);
  assert.equal(a.jsonSchema.additionalProperties, false);
  assert.match(a.systemPrefix, /REPLACE a changed line in place/);
});

test('a dated note or the old rule kept beside the new one is refused: one retry naming it, then nothing is changed', async () => {
  const dated = { ...GOOD, body_md: `${AFTER}\nUpdated on 27 Oct 2026: Brandon's Take moved to Thursdays.` };
  const kept = { ...GOOD, body_md: AFTER.replace('## Lengths', "Old: Brandon's Take: 2 times a month, any day Tuesday to Thursday.\n## Lengths") };
  const fixed = deps({ answers: [dated, GOOD] });
  const ok = await proposePlaybookChange({ pool: {}, tenantId: T, roleKey: 'arion.blog', instruction: SAID, deps: fixed.deps });
  assert.equal(ok.outcome, 'proposed');
  assert.equal(fixed.asked.length, 2);
  assert.match(fixed.asked[1].userTurn, /YOUR PREVIOUS ANSWER FAILED A CHECK: a dated change note/);

  const bad = deps({ answers: [kept, kept] });
  const no = await proposePlaybookChange({ pool: {}, tenantId: T, roleKey: 'arion.blog', instruction: SAID, deps: bad.deps });
  assert.equal(no.ok, false);
  assert.equal(no.message, CHANGE_WORDS.notChanged);
  assert.equal(bad.proposed.length, 0, 'nothing proposed');
});

test('the Playbook must really change; nothing_to_change says so and proposes nothing', async () => {
  const same = deps({ answers: [{ ...GOOD, body_md: BEFORE }, { ...GOOD, body_md: BEFORE }] });
  assert.equal((await proposePlaybookChange({ pool: {}, tenantId: T, roleKey: 'arion.blog', instruction: SAID, deps: same.deps })).ok, false);
  assert.equal(same.proposed.length, 0);
  const nothing = deps({ answers: [{ ...GOOD, nothing_to_change: true, changes: [], body_md: BEFORE, understood: 'You want 2 a month, which it already says.' }] });
  const out = await proposePlaybookChange({ pool: {}, tenantId: T, roleKey: 'arion.blog', instruction: SAID, deps: nothing.deps });
  assert.equal(out.outcome, 'nothing_to_change');
  assert.equal(nothing.proposed.length, 0);
});

test('refusals are plain sentences: no Playbook, unreadable, not stored, a role that is not ARION\'s', async () => {
  const none = await proposePlaybookChange({ pool: {}, tenantId: T, roleKey: 'arion.social', instruction: SAID, deps: deps({ knowledge: { playbook_md: null, playbook_settings: {} } }).deps });
  assert.equal(none.message, CHANGE_WORDS.noPlaybook('Social Media'));
  assert.equal((await proposePlaybookChange({ pool: {}, tenantId: T, roleKey: 'arion.blog', instruction: SAID, deps: deps({ readOk: false }).deps })).error, 'playbook_unreadable');
  assert.equal((await proposePlaybookChange({ pool: {}, tenantId: T, roleKey: 'arion.blog', instruction: SAID, deps: deps({ storeOk: false }).deps })).error, 'not_stored');
  assert.equal((await proposePlaybookChange({ pool: {}, tenantId: T, roleKey: 'spark.bulk', instruction: SAID, deps: deps().deps })).error, 'bad_role');
  assert.equal((await proposePlaybookChange({ pool: {}, tenantId: T, roleKey: 'arion.blog', instruction: ' ', deps: deps().deps })).error, 'no_words');
  for (const w of [CHANGE_WORDS.noWords, CHANGE_WORDS.unreadable, CHANGE_WORDS.notChanged, CHANGE_WORDS.notStored, CHANGE_WORDS.noPlaybook('Blog Posts')]) {
    assert.doesNotMatch(w, /tenant|JSON|arion\.|role_key/i);
  }
});

test('pure: the checks and the schedule', () => {
  assert.equal(checkRewrite(BEFORE, GOOD), null);
  assert.match(checkRewrite(BEFORE, { ...GOOD, body_md: '' }), /empty/);
  assert.match(checkRewrite(BEFORE, { ...GOOD, changes: [] }), /changes was empty/);
  for (const s of ['Updated on 27 Oct', 'As of October 27, posts go Thursdays', 'Changed on 10/27', "3 times a month (was 2)", 'Last updated: today']) assert.ok(DATED_NOTE.test(s), s);
  for (const s of ['Posts go out on Thursday mornings.', 'Update the owner when a post is live.']) assert.equal(DATED_NOTE.test(s), false, s);
  assert.equal(checkRewrite(`${BEFORE}\nAs of 2025 we serve two towns.`, { ...GOOD, body_md: `${AFTER}\nAs of 2025 we serve two towns.` }), null, 'a dated line the owner already had is not a new note');
  assert.deepEqual(scheduleChanges('arion.blog', { run_day: 'Thursday', run_time: '9:00', posts_per_week: 0 }, { run_day: 'tue', run_time: '09:00' }), { run_day: 'thu' });
  assert.deepEqual(scheduleChanges('arion.blog', { run_day: '', run_time: '25:00', posts_per_week: 9 }, {}), {}, 'out of limits = not changed');
  assert.deepEqual(scheduleChanges('arion.social', { run_day: '', run_time: '', posts_per_week: 5 }, { posts_per_week: 3 }), { posts_per_week: 5 });
  assert.deepEqual(scheduleChanges('arion.blog', { mode: 'automatic', enabled: true }, {}), {}, 'never a mode or a switch');
  assert.deepEqual(changeSchema().required, ['understood', 'nothing_to_change', 'changes', 'body_md', 'settings']);
  assert.doesNotMatch(buildChangeTurn({ playbookMd: BEFORE, instruction: SAID }), /PROJECT/);
});

test('the door: x-internal-token, then the business and the role must be named', async () => {
  const app = express();
  app.use(express.json());
  let got = null;
  app.use('/internal/content-agent', makeContentAgentReviseRouter({
    env: { PLATFORM_INTERNAL_TOKEN: 'tok' }, getPool: async () => ({}),
    proposePlaybookChange: async (a) => { got = a; return { ok: true, outcome: 'proposed', document_id: DOC, version: 4 }; },
  }));
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/internal/content-agent/playbook-change`;
  const post = (body, token = 'tok') => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': token } : {}) }, body: JSON.stringify(body) });
  try {
    assert.equal((await post({}, null)).status, 401);
    assert.equal((await post({}, 'wrong')).status, 401);
    assert.equal((await post({ tenant_id: 'x', role_key: 'arion.blog' })).status, 400);
    const ok = await post({ tenant_id: T, role_key: 'arion.blog', instruction: SAID, turns: [{ role: 'user', content: SAID }], project: { name: 'Content' } });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).document_id, DOC);
    assert.equal(got.tenantId, T);
    assert.equal(got.roleKey, 'arion.blog');
    assert.equal(got.instruction, SAID);
    assert.deepEqual(got.project, { name: 'Content' });
  } finally { server.close(); }
});

// 9 Dec 2026 - Codex r7 agent-suggestions (trust 2): an ARION social post offered a "free spring yard check" that is not
// in the business's allowed offers, and nothing on it said so. The post was saved on 19 Oct, before the writer checked its
// own words, so it sat as a plain waiting draft. A waiting draft is now read by the same rules before it is shown and held
// with the sentence named; the writer's own rewrite (fixDraft) still removes such a sentence before saving.
// Pure + fake pool only (no database, no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { recheckPending } from '../lib/contentAgent/heldRecheck.js';
import { fixDraft, findProblems } from '../lib/contentAgent/publicWords.js';
import { checkContext } from '../lib/jobChecks.js';

const T = 'a0000001-0000-0000-0000-000000000001';
const BODY = "Mulch installation is one of those jobs that looks simple.\n\nRight now we're offering a free spring yard check so we can tell you what your beds actually need.\n\nReply or message us to get your free spring yard check scheduled.\n\n#MulchInstallation";
const row = (over = {}) => ({
  output_id: '0DB6B3F0-C832-4926-B798-2606E2B72A8F', content_type: 'social_post', job_key: 'arion.social', title: 'Mulch Installation That Actually Holds Up This Season',
  body_markdown: BODY, review_status: 'pending', held_reason: 'send_me_first', decision_rule_flags_json: '[]', captions_json: null, ...over,
});
const brand = (offers = null) => ({ fields: offers ? { offersAllowed: { set: true, value: offers.map((words) => ({ words })) } } : {} });

function recordingPool() {
  const statements = [];
  return {
    statements,
    request() {
      const inputs = {};
      const req = {
        input(n, _t, v) { inputs[n] = v; return req; },
        async query(text) { statements.push({ text, inputs: { ...inputs } }); return { recordset: [{ affected: 1 }] }; },
      };
      return req;
    },
  };
}

test('a waiting draft that offers what the business has not allowed is held, with the sentence named', async () => {
  const pool = recordingPool();
  const r = await recheckPending(pool, { tenantId: T, row: row(), brief: brand() });
  assert.equal(r.changed, true);
  assert.ok(r.flags.length >= 1);
  assert.ok(r.flags.some((f) => /free spring/i.test(String(f.evidence || f.detail))), JSON.stringify(r.flags));
  const upd = pool.statements.find((s) => /UPDATE arion\.content_agent_output/.test(s.text));
  assert.ok(upd, 'the hold is written');
  assert.match(upd.text, /review_status = 'escalated'/);
  assert.match(upd.text, /review_status = 'pending'/, 'only a draft still waiting is held');
  assert.match(upd.inputs.f, /free spring/i);
});

test('the same words are fine when the offer IS one the business allows', async () => {
  const pool = recordingPool();
  const r = await recheckPending(pool, { tenantId: T, row: row(), brief: brand(['Free spring yard check']) });
  assert.equal(r.changed, false);
  assert.equal(pool.statements.length, 0);
});

test('an approved, published, scheduled or already held draft is never touched, and no business details means nothing is read', async () => {
  for (const over of [{ review_status: 'escalated' }, { review_status: 'approved' }, { approved_at: new Date() }, { published_at: new Date() }, { scheduled_social_post_id: 'p1' }]) {
    const pool = recordingPool();
    assert.equal((await recheckPending(pool, { tenantId: T, row: row(over), brief: brand() })).changed, false);
    assert.equal(pool.statements.length, 0);
  }
  assert.equal((await recheckPending(recordingPool(), { tenantId: T, row: row(), brief: null })).changed, false);
});

test('a clean waiting draft stays as it is, and a database that fails never throws', async () => {
  const pool = recordingPool();
  assert.equal((await recheckPending(pool, { tenantId: T, row: row({ body_markdown: 'Mulch installation done right. Message us for a visit.' }), brief: brand() })).changed, false);
  const broken = { request() { throw new Error('down'); } };
  assert.equal((await recheckPending(broken, { tenantId: T, row: row(), brief: brand() })).changed, false);
});

test('the Agents list reads every waiting draft through recheckPending before it shows it', () => {
  const src = fs.readFileSync(new URL('../lib/agents/activity.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ recheckHeld, recheckPending, recheckQuality \}/);
  assert.match(src, /rows\.filter\(\(x\) => x\.review_status === 'pending'\)/);
});

test("the writer's own rewrite takes an unallowed offer out before the draft is saved", async () => {
  const ctx = checkContext(brand(), { shippedFeatures: [] });
  const draft = { title: 'Mulch', body_markdown: BODY, caption_facebook: BODY, caption_instagram: BODY, caption_linkedin: BODY };
  const opts = { contentType: 'social_post', brief: brand(), checkNames: ['offers_from_brief_only'], checkCtx: ctx };
  assert.ok(findProblems(draft, opts).some((p) => /free spring/i.test(p.matched)));
  const out = await fixDraft(draft, {
    ...opts, escalationCtx: {},
    callModel: async ({ userTurn }) => JSON.stringify({ items: [...userTurn.matchAll(/SENTENCE (\d+)/g)].map((m) => ({ id: Number(m[1]), text: '' })) }),
  });
  assert.equal(out.remaining.filter((p) => /free spring/i.test(p.matched)).length, 0, JSON.stringify(out.remaining));
  assert.ok(!/free spring/i.test(out.draft.caption_facebook));
});

test('the plan links name the month they plan, so the Plan tab opens on it (content-plan-pieces: December planned, January opened)', async () => {
  const { PLAN_LINKS } = await import('../lib/contentPlan/planMonthDoor.js');
  const src = fs.readFileSync(new URL('../lib/contentPlan/planMonthDoor.js', import.meta.url), 'utf8');
  assert.ok(src.includes('&month=${month}'));
  assert.ok(PLAN_LINKS['arion.blog'].href.endsWith('tab=plan'));
});

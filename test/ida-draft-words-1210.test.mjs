// test/ida-draft-words-1210.test.mjs - D-ASK-IDA-SOCIAL-ASK-WROTE-BLOG, the draft's own words (DEV click test, 10 Dec 2026).
//
// Ask IDA "Write a social post about our gutter cleaning visits this month" made an arion.blog draft (B6F18464) whose
// title started with a space (" Here's What Our Bismarck Crew Covers Instead") and whose body had an em dash. The
// routing half is the Portal's (test/ida-draft-first-and-not-on-plan-1209 in the Portal); here: every draft ARION saves
// has a trimmed title and no em dashes, the same rule the IDA voice samples use (LUMEN lib/voice/calibration.js).
// No network, no database: the model and the pool are fakes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { tidyDraftWords, withoutDashes, NO_DASH_RULE, buildSystemPrefix, draftContentUnit } from '../lib/contentAgent/drafting.js';
import { RunCostBreaker } from '../lib/contentAgent/costBreaker.js';

const T = 'a1111111-1111-4111-8111-111111111111';

test('W1 withoutDashes: an em dash or a dash between phrases becomes a comma; markdown bullets, rules and ranges stay', () => {
  assert.equal(withoutDashes('We clean gutters — fast.'), 'We clean gutters, fast.');
  assert.equal(withoutDashes('Spring – fall visits'), 'Spring, fall visits');
  assert.equal(withoutDashes('Spring - fall visits'), 'Spring, fall visits');
  assert.equal(withoutDashes('3–5 visits'), '3-5 visits');
  assert.equal(withoutDashes('Done—'), 'Done');
  assert.equal(withoutDashes('# Head\n\n- one\n- two\n\n---\n\nwell-kept lawns'), '# Head\n\n- one\n- two\n\n---\n\nwell-kept lawns');
  assert.equal(withoutDashes(null), null);
});

test('W2 tidyDraftWords: the title is trimmed and no written field keeps an em dash', () => {
  const d = tidyDraftWords({
    title: " Here's What Our Bismarck Crew Covers Instead ", meta_description: ' Gutters — done right. ', url_slug: ' gutter-cleaning ',
    body_markdown: 'We cleared 40 gutters this month — every downspout flushed.\n\n- Front gutters\n- Back gutters',
    caption_facebook: 'Gutters — cleared.', caption_instagram: 'x', caption_linkedin: 'y', first_comment: 'Book — here',
    slides: [{ heading: 'Before — after', body: 'Clean — clear' }], screens: ['One — two'], cover_image_prompt: 'kept — as is',
  });
  assert.equal(d.title, "Here's What Our Bismarck Crew Covers Instead");
  assert.equal(d.meta_description, 'Gutters, done right.');
  assert.equal(d.url_slug, 'gutter-cleaning');
  assert.equal(d.body_markdown, 'We cleared 40 gutters this month, every downspout flushed.\n\n- Front gutters\n- Back gutters');
  assert.equal(d.caption_facebook, 'Gutters, cleared.');
  assert.equal(d.first_comment, 'Book, here');
  assert.deepEqual(d.slides, [{ heading: 'Before, after', body: 'Clean, clear' }]);
  assert.deepEqual(d.screens, ['One, two']);
  assert.equal(d.cover_image_prompt, 'kept — as is', 'the picture prompt is never published');
});

test('W3 the writer is told: rule 10 is in the prompt, blog and social', () => {
  for (const contentType of ['blog_post', 'social_post']) {
    const p = buildSystemPrefix({ brandVoice: null, contentType });
    assert.ok(p.includes(NO_DASH_RULE), contentType);
  }
});

function fakePool() {
  return {
    request() {
      const req = {
        input() { return req; },
        async query(text) {
          if (/SUM\(cost_usd\)/i.test(text)) return { recordset: [{ spent: 0 }], rowsAffected: [1] };
          if (/argus_action_pricing|action_pricing/i.test(text)) return { recordset: [{ credits_per_call: 0, outlier_cap_usd: 100, is_active: true }], rowsAffected: [1] };
          return { recordset: [], rowsAffected: [0] };
        },
        async execute() { return { recordset: [{ balance: 1000, plan_credits: 1000, carry_credits: 0 }] }; },
      };
      return req;
    },
  };
}

test('W4 a draft the model returns with a leading space and em dashes comes back trimmed and dash free', async () => {
  const body = `Gutter cleaning this month — 40 homes in Bismarck. ${'We flushed every downspout and checked each hanger. '.repeat(30)}\n\n## Gutter cleaning, what we checked\n\nEvery run — front and back.`;
  const draftJson = JSON.stringify({ title: " Gutter cleaning: Here's What Our Crew Covers", meta_description: 'Gutter cleaning — this month.', url_slug: 'gutter-cleaning', body_markdown: body, cover_image_prompt: 'x', confidence_note: '' });
  const res = await draftContentUnit({
    pool: fakePool(), tenantId: T, topic: { keyword: 'gutter cleaning' }, breaker: new RunCostBreaker(), contentType: 'blog_post',
    callImpl: async () => ({ inputTokens: 10, outputTokens: 10, imageCount: 0, data: { text: draftJson } }),
  });
  assert.equal(res.draft.title, "Gutter cleaning: Here's What Our Crew Covers");
  for (const f of ['title', 'body_markdown', 'meta_description']) assert.doesNotMatch(res.draft[f], /[—–]/, f);
});

// The re-click (DEV 10 Dec 2026, 21:03Z): the same ask, now a social card, got the blog row asked for 20 minutes before
// back ("again", nothing started): the 30-minute same-topic check only ever looked at Blog rows.
import { recentPieceByTopic } from '../lib/contentPlan/store.js';
import { makeContentPlanRouter } from '../routes/arion/contentPlan.js';

test('W5 the 30-minute same-topic check is per role: a social ask never gets the blog row back', async () => {
  const seen = [];
  const pool = { request() { const q = { input(n, _t, v) { seen.push([n, v]); return q; }, async query(text) { seen.push(['sql', text]); return { recordset: [] }; } }; return q; } };
  await recentPieceByTopic(pool, { tenantId: T, topic: 'gutter cleaning', roleKey: 'arion.social' });
  assert.deepEqual(seen.find(([n]) => n === 'role'), ['role', 'arion.social']);
  assert.match(seen.find(([n]) => n === 'sql')[1], /i\.role_key = @role/);
  seen.length = 0;
  await recentPieceByTopic(pool, { tenantId: T, topic: 'gutter cleaning' });
  assert.deepEqual(seen.find(([n]) => n === 'role'), ['role', 'arion.blog'], 'a blog ask, as before');

  const asked = [];
  const router = makeContentPlanRouter({
    getPool: async () => ({}), briefFor: async () => ({ ok: true, brief: {} }),
    deps: {
      planSchemaReady: async () => true, timeZoneFor: async () => 'America/Chicago',
      recentPieceByTopic: async (_p, a) => { asked.push(a.roleKey); return null; },
      addPlanItems: async (_p, a) => [{ id: 'c5555555-5555-4555-8555-555555555555', month: a.month, status: 'proposed' }],
      writeItems: async (a) => ({ accepted: a.itemIds, refused: [], done: Promise.resolve([]) }),
    },
  });
  const layer = router.stack.find((l) => l.route?.path === '/content-plan/piece' && l.route.methods.post);
  const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
  await layer.route.stack[0].handle({ params: {}, body: { topic: 'our gutter cleaning visits this month', role: 'arion.social', place: false }, tenant: { tenantId: T }, query: {} }, res);
  assert.equal(res.code, 202);
  assert.deepEqual(asked, ['arion.social']);
  assert.equal(res.body.data.started, 1);
});

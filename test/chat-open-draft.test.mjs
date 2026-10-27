// test/chat-open-draft.test.mjs - the ARGUS AI chat sees the business's waiting
// drafts (D-CHAT-CANT-SEE-DRAFTS, 27 Oct 2026): the list LUMEN finds a draft
// in, opening one into a chat (a chat hold, the draft untouched), and the yes
// keeping the month plan's time.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { waitingDrafts, openDraft, needsOwnerWords, goesOutAt } from '../lib/contentAgent/openDraft.js';
import { _setChatDraftReady, _setDraftPreviewReady } from '../lib/contentAgent/chatDraft.js';
import { makeContentAgentReviseRouter } from '../routes/internal/contentAgentRevise.js';

const T = 'a1111111-1111-4111-8111-111111111111';
const OUT = 'd4444444-4444-4444-8444-444444444444';
const RUN = 'e5555555-5555-4555-8555-555555555555';
const OLD_RUN = 'f6666666-6666-4666-8666-666666666666';
const NOW = Date.parse('2026-10-27T12:00:00Z');

function fakePool(answer = () => []) {
  const queries = [];
  return {
    queries,
    request() {
      const params = {};
      const req = {
        input(name, _type, value) { params[name] = value; return req; },
        async query(text) {
          queries.push({ text, params });
          const rows = await answer(text, params);
          return { recordset: rows || [], rowsAffected: [Array.isArray(rows) ? rows.length : 0] };
        },
      };
      return req;
    },
  };
}

const deps = { businessTimeZone: async () => 'America/Chicago', now: () => NOW };
const planned = {
  output_id: OUT.toUpperCase(), content_type: 'blog_post', job_key: 'arion.blog', review_status: 'pending',
  approved_at: null, published_at: null, scheduled_social_post_id: null,
  title: "Nature Breaks Attention Restoration: What a Walk Actually Fixes", body_markdown: 'Part 1 words.', body_markdown_final: null,
  owner_questions_json: null, publish_at: null, label: "Brandon's Take", planned_at: new Date('2026-11-27T15:00:00Z'),
  channels_json: '["website"]', owner_input: false, brief: 'Part 1 then 5 questions to Brandon', plan_topic: 'Nature breaks',
};

test('a piece needs the owner\'s words: owner_input, questions, a co-authored or Take label, questions to the owner in the brief', () => {
  assert.equal(needsOwnerWords({ label: "Brandon's Take" }), true);
  assert.equal(needsOwnerWords({ label: 'Co-authored series: SEO Intelligence' }), true);
  assert.equal(needsOwnerWords({ brief: 'draft then send 5 questions to Brandon' }), true);
  assert.equal(needsOwnerWords({ owner_input: true }), true);
  assert.equal(needsOwnerWords({ questions: ['When do you walk?'] }), true);
  assert.equal(needsOwnerWords({ label: 'Tuesday Insight', brief: 'Carousel, final slide takeaway' }), false);
});

test('when it goes out: the owner\'s time first, else the plan\'s slot, only while ahead', () => {
  assert.equal(goesOutAt({ publish_at: null, planned_at: '2026-11-27T15:00:00Z' }, NOW), '2026-11-27T15:00:00.000Z');
  assert.equal(goesOutAt({ publish_at: '2026-11-28T15:00:00Z', planned_at: '2026-11-27T15:00:00Z' }, NOW), '2026-11-28T15:00:00.000Z');
  assert.equal(goesOutAt({ publish_at: null, planned_at: '2026-10-01T15:00:00Z' }, NOW), null);
});

test('the waiting list: only drafts still waiting, with the plan row, its time in words and whether it needs the owner', async () => {
  _setChatDraftReady(true);
  const pool = fakePool((text) => (/FROM arion\.content_agent_output o/.test(text) ? [planned] : []));
  const list = await waitingDrafts(pool, { tenantId: T, deps });
  assert.match(pool.queries[0].text, /review_status IN \('pending','escalated'\) AND o\.approved_at IS NULL AND o\.published_at IS NULL/);
  assert.match(pool.queries[0].text, /LEFT JOIN arion\.content_plan_item p/);
  assert.equal(list.length, 1);
  assert.equal(list[0].output_id, OUT);
  assert.equal(list[0].role_key, 'arion.blog');
  assert.equal(list[0].label, "Brandon's Take");
  assert.equal(list[0].planned_words, 'Fri, Nov 27, 9:00 AM');
  assert.equal(list[0].needs_owner_words, true);
  assert.deepEqual(list[0].channels, ['website']);
});

test('opening a draft makes ONE chat hold for it and never writes the draft', async () => {
  _setChatDraftReady(true); _setDraftPreviewReady(true);
  const holds = [];
  const pool = fakePool((text, p) => {
    if (/FROM arion\.content_agent_output o/.test(text)) return [planned];
    if (/LOWER\(draft_refs_json\) = @refs/.test(text)) return holds.filter((h) => h.status === 'pending' && h.refs === p.refs).map((h) => ({ flow_run_id: h.run }));
    if (/INSERT INTO arion\.flow_role_hold/.test(text)) { holds.push({ hold_id: holds.length + 1, run: p.run, node: p.node, tenant_id: p.t, status: 'drafting' }); return []; }
    if (/FROM arion\.flow_role_hold WHERE flow_run_id = @run/.test(text)) return holds.filter((h) => h.run === p.run).map((h) => ({ ...h }));
    if (/SET status = N'pending'/.test(text)) { const h = holds.find((x) => x.hold_id === p.id); h.status = 'pending'; h.refs = p.refs; return []; }
    return [];
  });
  const out = await openDraft({ pool, tenantId: T, outputId: OUT, runId: RUN, deps });
  assert.equal(out.ok, true);
  assert.equal(out.run_id, RUN);
  assert.equal(out.preview.title, planned.title);
  assert.equal(out.preview.publish_at_words, 'Fri, Nov 27, 9:00 AM');
  assert.equal(out.preview.needs_owner_words, true);
  assert.equal(holds.length, 1);
  assert.equal(holds[0].node, 'argus-chat');
  assert.equal(holds[0].refs, JSON.stringify([OUT]));
  // Opened again from another chat run: the waiting hold is reused, not doubled.
  const again = await openDraft({ pool, tenantId: T, outputId: OUT, runId: OLD_RUN, deps });
  assert.equal(again.run_id, RUN);
  assert.equal(holds.length, 1);
  assert.ok(!pool.queries.some((q) => /UPDATE arion\.content_agent_output|UPDATE arion\.content_plan_item|DELETE/.test(q.text)), 'the draft and its plan row are never written');
});

test('a draft already decided or gone is said plainly, and no hold is made', async () => {
  _setChatDraftReady(true);
  const gone = await openDraft({ pool: fakePool(() => []), tenantId: T, outputId: OUT, runId: RUN, deps });
  assert.equal(gone.error, 'not_found');
  const pool = fakePool((text) => (/FROM arion\.content_agent_output o/.test(text) ? [{ ...planned, approved_at: new Date() }] : []));
  const decided = await openDraft({ pool, tenantId: T, outputId: OUT, runId: RUN, deps });
  assert.equal(decided.error, 'decided');
  assert.ok(!pool.queries.some((q) => /INSERT INTO arion\.flow_role_hold/.test(q.text)));
});

test('the internal doors: waiting and open answer behind the token; a bad id is refused', async () => {
  const env = { PLATFORM_INTERNAL_TOKEN: 'tok' };
  const router = makeContentAgentReviseRouter({
    env, getPool: async () => ({}),
    waitingDrafts: async () => [{ output_id: OUT }],
    openDraft: async ({ outputId, runId }) => ({ ok: true, outcome: 'opened', output_id: outputId, run_id: runId, preview: {} }),
  });
  const call = (path, body, token = 'tok') => new Promise((resolve) => {
    const req = { method: 'POST', url: path, headers: { 'x-internal-token': token }, body, get(h) { return this.headers[h.toLowerCase()]; }, header(h) { return this.headers[h.toLowerCase()]; } };
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(v) { resolve({ status: this.statusCode, body: v }); return this; }, setHeader() {}, end() { resolve({ status: this.statusCode }); } };
    router.handle(req, res, () => resolve({ status: 404 }));
  });
  const w = await call('/waiting', { tenant_id: T });
  assert.equal(w.status, 200);
  assert.deepEqual(w.body.drafts, [{ output_id: OUT }]);
  const o = await call('/open', { tenant_id: T, output_id: OUT, run_id: RUN });
  assert.equal(o.body.run_id, RUN);
  const bad = await call('/open', { tenant_id: T, output_id: 'nope', run_id: RUN });
  assert.equal(bad.status, 400);
  const noToken = await call('/waiting', { tenant_id: T }, 'wrong');
  assert.notEqual(noToken.status, 200);
});

test('a brief that only names a Take as its source does not make a piece need the owner\'s words', () => {
  assert.equal(needsOwnerWords({ label: 'Tuesday Insight', brief: "Carousel built from a Brandon's Take published 5+ days prior" }), false);
});

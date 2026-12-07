// test/owner-questions.test.mjs - the owner's own words (27 Oct 2026).
//
// A planned piece the playbook marks as needing the owner (owner_input) is
// first researched and turned into questions, then written with the answers;
// the agent never writes the owner's experiences, opinions or quotes itself.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildSystemPrefix, buildUserTurn } from '../lib/contentAgent/drafting.js';
import { draftPlanItem } from '../lib/contentPlan/writer.js';
import { cleanQuestions, answersLines, questionsSystemPrefix, askOwnerQuestions } from '../lib/contentPlan/ownerQuestions.js';
import { questionsOf, publicItem } from '../lib/contentPlan/store.js';
import { checkPlan } from '../lib/contentPlan/planner.js';
import { readAnswers, readPatch } from '../routes/arion/contentPlan.js';
import { STARTERS } from './helpers/team-job-fakes.mjs';

const T = 'a1111111-1111-4111-8111-111111111111';
const ITEM = 'c3333333-3333-4333-8333-333333333333';
const OUT = 'd4444444-4444-4444-8444-444444444444';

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

const LAYERS = {
  knowledge: { ok: true, playbookMd: "## Brandon's Take\nResearch first, then 5 questions, then his answers in his voice.", playbookSettings: {}, learningsMd: null, version: 1 },
  profile: { businessName: 'Acme Analytics' }, covered: [], sitePosts: [], unread: [], timeZone: 'America/Chicago',
};

const ROW = {
  item_id: ITEM, tenant_id: T, role_key: 'arion.blog', plan_month: '2026-11', planned_at: new Date('2026-11-27T15:00:00Z'),
  content_type: 'blog_post', label: "Brandon's Take", topic: 'Nature breaks and attention', keyword: 'nature breaks attention',
  brief: 'Personal, curious.', channels_json: '["website"]', website_json: null, status: 'drafting', output_id: null,
  owner_input: true, first_draft_md: null, questions_json: null,
};

function rowPool(row) {
  return fakePool((text) => {
    if (/SET status = 'drafting'/.test(text)) return [{ affected: 1 }];
    if (/FROM arion\.content_plan_item i\s+LEFT JOIN/.test(text)) return [row];
    if (/FROM arion\.content_agent_tenant_config/.test(text)) return [];
    if (/SELECT title, cover_image_prompt/.test(text)) return [{ title: 'x', cover_image_prompt: 'y' }];
    return [];
  });
}

const DEPS = {
  env: {},
  briefFor: async () => ({ ok: true, brief: { version: 1, fields: { services: { set: true, value: ['Analytics'] } } } }),
  jobsOn: async () => ({ ok: true, on: new Map([[T.toUpperCase(), new Map([['arion.blog', { playbook: { version: 2, def: STARTERS['arion.blog'] } }]])]]) }),
  loadLayers: async () => LAYERS,
  makeFeaturedImage: async () => ({ ok: true }),
};

test('every draft is told never to invent the owner\'s experiences, opinions or quotes', () => {
  for (const ct of ['blog_post', 'social_post', 'social_carousel']) {
    const s = buildSystemPrefix({ contentType: ct });
    assert.match(s, /9\. Never invent the owner's/);
    assert.match(s, /ONLY with words from THE OWNER'S ANSWERS/);
  }
});

test('a piece that needs the owner asks its questions first and is NOT written', async () => {
  const pool = rowPool({ ...ROW });
  let wrote = 0;
  const out = await draftPlanItem({
    pool, tenantId: T, itemId: ITEM,
    deps: {
      ...DEPS,
      runCycle: async () => { wrote += 1; return { outputIds: [OUT] }; },
      askOwnerQuestions: async ({ item }) => {
        assert.equal(item.topic, 'Nature breaks and attention');
        return { firstDraft: 'Research part. [Your answers go here]', questions: ['What surprised you?', 'Where is the usual advice wrong?'] };
      },
    },
  });
  assert.equal(out.outcome, 'questions');
  assert.equal(out.questions, 2);
  assert.equal(wrote, 0, 'the final piece waits for the answers');
  const saved = pool.queries.find((q) => /SET status = 'questions'/.test(q.text));
  assert.ok(saved, 'the row waits for the owner');
  assert.deepEqual(JSON.parse(saved.params.qs), [{ q: 'What surprised you?', a: null }, { q: 'Where is the usual advice wrong?', a: null }]);
  assert.match(saved.params.fd, /Research part/);
});

test('once answered, the piece is written with the first draft and the owner\'s answers', async () => {
  const pool = rowPool({
    ...ROW, first_draft_md: 'Research part.',
    questions_json: JSON.stringify([{ q: 'What surprised you?', a: 'That photos of trees helped too.' }, { q: 'Skip me', a: null }]),
  });
  let args;
  const out = await draftPlanItem({
    pool, tenantId: T, itemId: ITEM,
    deps: { ...DEPS, askOwnerQuestions: async () => { throw new Error('must not ask twice'); }, runCycle: async (a) => { args = a; return { outputIds: [OUT] }; } },
  });
  assert.equal(out.outcome, 'drafted', out.words);
  assert.equal(args.plan.ownerInput, true);
  assert.equal(args.plan.firstDraft, 'Research part.');
  const turn = buildUserTurn({ topic: { keyword: 'k' }, plan: args.plan });
  assert.match(turn, /YOUR FIRST DRAFT/);
  assert.match(turn, /A1: That photos of trees helped too\./);
  assert.doesNotMatch(turn, /Skip me/, 'a blank answer is left out');
});

test('no answers at all: written without any owner story; a plain piece has no answers block', () => {
  assert.match(answersLines([{ q: 'a', a: null }]).join('\n'), /DID NOT ANSWER/);
  const plain = buildUserTurn({ topic: { keyword: 'k' }, plan: { topic: 't' } });
  assert.doesNotMatch(plain, /OWNER'S ANSWERS|DID NOT ANSWER/);
});

test('questions are cleaned: numbering off, repeats out, at most 10 (Brandon 7 Dec: "5-10 questions")', () => {
  assert.deepEqual(cleanQuestions(['1. One?', '- Two?', 'one?', '', ...Array.from({ length: 10 }, (_, i) => `Q${i}?`)]).slice(0, 2), ['One?', 'Two?']);
  assert.equal(cleanQuestions(Array.from({ length: 12 }, (_, i) => `Q${i}?`)).length, 10);
});

test('the question step reads the playbook and fails in plain words when it asks nothing', async () => {
  assert.match(questionsSystemPrefix({ contentType: 'blog_post', layers: LAYERS }), /Research first, then 5 questions/);
  await assert.rejects(
    askOwnerQuestions({ pool: null, tenantId: T, item: ROW, layers: LAYERS, deps: { askForJson: async () => ({ json: { first_draft_markdown: 'x', questions: [] } }) } }),
    /couldn't come up with questions/,
  );
});

test('the plan carries owner_input; the row shows it with its questions', () => {
  const at = '2026-11-27';
  const { items } = checkPlan([{ date: at, time: '09:00', topic: 'T', keyword: 'nature breaks', owner_input: true, website: {} }],
    { roleKey: 'arion.blog', month: '2026-11', timeZone: 'America/Chicago', now: Date.parse('2026-10-27T00:00:00Z') });
  assert.equal(items[0].owner_input, true);
  const row = publicItem({ ...ROW, status: 'questions', questions_json: '[{"q":"Why?","a":null}]', first_draft_md: 'FD' });
  assert.equal(row.owner_input, true);
  assert.deepEqual(row.questions, [{ q: 'Why?', a: null }]);
  assert.equal(row.first_draft, 'FD');
  assert.deepEqual(questionsOf('not json'), []);
});

test('answers must match the questions one for one; blanks are allowed; owner_input can be set on a row', () => {
  assert.match(readAnswers({ answers: ['x'] }, [{ q: 'a' }, { q: 'b' }]).error, /each of the 2 questions/);
  assert.deepEqual(readAnswers({ answers: [' x ', ''] }, [{ q: 'a' }, { q: 'b' }]).questions, [{ q: 'a', a: 'x' }, { q: 'b', a: null }]);
  assert.match(readAnswers({ answers: ['x'.repeat(4001)] }, [{ q: 'a' }]).error, /under 4,000/);
  assert.deepEqual(readPatch({ owner_input: true }).fields, { owner_input: true });
});

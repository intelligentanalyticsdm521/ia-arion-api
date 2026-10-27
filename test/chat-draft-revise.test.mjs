// test/chat-draft-revise.test.mjs - content work in an ARGUS AI project chat
// (27 Oct 2026): the project's documents in the prompt, the agent's questions
// and the owner's time kept on the draft, the SAME draft changed, approve to schedule.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildUserTurn, projectLines, revisionLines, draftSchema } from '../lib/contentAgent/drafting.js';
import { extrasOf, extrasView, chatWhenWords, _setChatDraftReady } from '../lib/contentAgent/chatDraft.js';
import { reviseDraft, REVISE_WORDS } from '../lib/contentAgent/revise.js';
import { projectOf } from '../lib/roles/contentRoles.js';
import { makeContentAgentReviseRouter } from '../routes/internal/contentAgentRevise.js';
import { STARTERS } from './helpers/team-job-fakes.mjs';

const T = 'a1111111-1111-4111-8111-111111111111';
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

test('the project\'s instructions and documents reach the draft, capped, and never above the rules', () => {
  const lines = projectLines({ name: 'IA Content', instructions: 'Write in my voice.', documents: [{ filename: 'process.md', text: 'Step one.' }] }).join('\n');
  assert.match(lines, /THE PROJECT THE OWNER IS WORKING IN: IA Content/);
  assert.match(lines, /never switches off a NON-NEGOTIABLE RULE/);
  assert.match(lines, /<<<DOCUMENT process\.md\nStep one\.\nDOCUMENT>>>/);
  assert.deepEqual(projectLines(null), []);
  assert.deepEqual(projectLines({ name: '', instructions: '', documents: [] }), []);
  const big = projectLines({ documents: [{ filename: 'a', text: 'x'.repeat(200000) }] }).join('\n');
  assert.ok(big.length < 125000, 'documents are cut to the cap');
});

test('a change carries the draft as it stands, the questions being answered and the owner\'s words', () => {
  const turn = buildUserTurn({
    topic: { keyword: 'nature breaks' },
    revision: { instruction: 'Make it shorter. My answer: I walk at lunch.', current: { title: 'T', body_markdown: 'Body', questions: ['When do you walk?'], publish_at_local: '2026-11-27 09:00' }, turns: [] },
  });
  assert.match(turn, /YOU ARE CHANGING YOUR OWN DRAFT/);
  assert.match(turn, /EARLIER publish_at_local: 2026-11-27 09:00/);
  assert.match(turn, /1\. When do you walk\?/);
  assert.match(turn, /My answer: I walk at lunch\./);
  assert.match(turn, /Write the changed piece now/);
  assert.deepEqual(revisionLines(null), []);
});

test('the draft is asked for its questions, its time and its website terms', () => {
  const s = draftSchema('blog_post');
  for (const k of ['questions_for_owner', 'publish_at_local', 'website_category', 'website_tags']) assert.ok(s.required.includes(k), k);
});

test('extras: questions cleaned; a time on the business\'s clock kept as UTC only when ahead; website terms for a blog post', () => {
  const now = Date.parse('2026-10-27T12:00:00Z');
  const x = extrasOf({ questions_for_owner: ['1. What surprised you?', 'what surprised you?', ''], publish_at_local: '2026-11-27 09:00', website_category: "Brandon's Take", website_tags: ['ARION'] },
    { timeZone: 'America/Chicago', contentType: 'blog_post', now });
  assert.deepEqual(x.questions, ['What surprised you?']);
  assert.equal(x.publishAt, '2026-11-27T15:00:00.000Z');
  assert.deepEqual(x.website, { category: "Brandon's Take", tags: ['ARION'] });
  assert.equal(extrasOf({ publish_at_local: '2026-10-01 09:00' }, { timeZone: 'America/Chicago', contentType: 'blog_post', now }).publishAt, null, 'a time already past is not a plan');
  assert.equal(extrasOf({ website_category: 'X' }, { contentType: 'social_post', now }).website, null);
  assert.equal(chatWhenWords('2026-11-27T15:00:00.000Z', 'America/Chicago'), 'Fri, Nov 27, 9:00 AM');
  const v = extrasView({ owner_questions_json: '["Q?"]', publish_at: new Date('2026-11-27T15:00:00Z') }, 'America/Chicago');
  assert.deepEqual(v.questions, ['Q?']);
  assert.equal(v.publish_at_words, 'Fri, Nov 27, 9:00 AM');
});

test('the chat\'s project is cleaned before it reaches the writer', () => {
  assert.equal(projectOf({}), null);
  assert.equal(projectOf({ project: [] }), null);
  const p = projectOf({ project: { name: 'IA Content', instructions: ' x ', documents: [{ filename: 'a.md', text: 'hi' }, { filename: 'b', text: '' }] } });
  assert.deepEqual(p, { name: 'IA Content', instructions: 'x', documents: [{ filename: 'a.md', text: 'hi' }] });
});

const ROW = {
  output_id: OUT, content_type: 'blog_post', review_status: 'pending', approved_at: null, published_at: null,
  scheduled_social_post_id: null, primary_keyword: 'nature breaks', keyword_intent: null, title: 'Old', body_markdown: 'Old body',
  meta_description: 'm', url_slug: 's', job_key: 'arion.blog', owner_questions_json: '["When do you walk?"]', publish_at: null, website_json: null,
};
const DEPS = {
  env: {},
  briefFor: async () => ({ ok: true, brief: { version: 1, fields: { services: { set: true, value: ['Analytics'] } } } }),
  jobsOn: async () => ({ ok: true, on: new Map([[T.toUpperCase(), new Map([['arion.blog', { playbook: { version: 2, def: STARTERS['arion.blog'] } }]])]]) }),
  loadLayers: async () => ({ knowledge: { ok: true }, timeZone: 'America/Chicago', covered: [], sitePosts: [] }),
};

test('the SAME draft is changed with the owner\'s words; its questions and time are kept on it', async () => {
  _setChatDraftReady(true);
  const pool = fakePool((text) => (/FROM arion\.content_agent_output WHERE tenant_id = @t AND output_id = @o/.test(text) && /SELECT output_id/.test(text) ? [ROW] : []));
  let asked;
  const out = await reviseDraft({
    pool, tenantId: T, outputId: OUT, instruction: 'I walk at lunch. Schedule it for Nov 27 at 9am.', turns: [{ from: 'you', text: 'Write a Brandon\'s Take' }],
    project: { name: 'IA Content', instructions: 'Be plain.', documents: [] },
    deps: {
      ...DEPS,
      draftContentUnit: async (a) => {
        asked = a;
        return {
          draft: { title: 'New', body_markdown: 'New body', meta_description: 'm2', url_slug: 's2', cover_image_prompt: 'p', confidence_note: 'n',
            questions_for_owner: [], publish_at_local: '2099-11-27 09:00', website_category: "Brandon's Take", website_tags: [] },
          guardrails: { escalate: false, failures: [] }, audit: { credits_charged: 12 },
        };
      },
    },
  });
  assert.equal(out.ok, true, out.message);
  assert.equal(out.output_id, OUT);
  assert.equal(out.preview.title, 'New');
  assert.deepEqual(out.preview.questions, [], 'answered: no more questions');
  assert.equal(out.credits, 12);
  assert.equal(asked.revision.current.body_markdown, 'Old body');
  assert.deepEqual(asked.revision.current.questions, ['When do you walk?']);
  assert.equal(asked.project.name, 'IA Content');
  const upd = pool.queries.find((q) => /UPDATE arion\.content_agent_output\s+SET title = @title/.test(q.text));
  assert.ok(upd, 'the same row is changed');
  assert.equal(upd.params.o, OUT);
  assert.match(upd.text, /review_status IN \('pending','escalated'\)/, 'never a decided draft');
  const extras = pool.queries.find((q) => /owner_questions_json = @q/.test(q.text));
  assert.ok(extras.params.at instanceof Date, 'the owner\'s time is kept');
  assert.equal(extras.params.rev, 1);
});

test('a decided, gone or wordless change is refused in plain words and nothing is written', async () => {
  _setChatDraftReady(true);
  const run = (row, instruction = 'shorter') => reviseDraft({
    pool: fakePool((text) => (/SELECT output_id/.test(text) ? (row ? [row] : []) : [])), tenantId: T, outputId: OUT, instruction,
    deps: { ...DEPS, draftContentUnit: async () => { throw new Error('must not draft'); } },
  });
  assert.equal((await run(ROW, '  ')).message, REVISE_WORDS.noWords);
  assert.equal((await run(null)).error, 'not_found');
  assert.match((await run({ ...ROW, review_status: 'approved', approved_at: new Date() })).message, /already approved/);
  assert.match((await run({ ...ROW, published_at: new Date() })).message, /already out/);
  assert.match((await run({ ...ROW, review_status: 'rejected' })).message, /one you said no to/);
});

test('the revise door needs the platform token and names the business and the draft', async () => {
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use('/internal/content-agent', makeContentAgentReviseRouter({ env: { PLATFORM_INTERNAL_TOKEN: 'tok' }, getPool: async () => ({}), reviseDraft: async () => ({ ok: true, outcome: 'revised' }) }));
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/internal/content-agent/revise`;
  try {
    const no = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(no.status, 401);
    const bad = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': 'tok' }, body: '{}' });
    assert.equal(bad.status, 400);
    const ok = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': 'tok' }, body: JSON.stringify({ tenant_id: T, output_id: OUT, instruction: 'x' }) });
    assert.equal(ok.status, 200);
  } finally { server.close(); }
});

test('a piece the owner asked for in the chat is written from their words when research finds no topic', async () => {
  const { askTopic } = await import('../lib/contentAgent/runner.js');
  assert.equal(askTopic('Write a social post about our spring clean-up season.'), 'spring clean-up season');
  assert.equal(askTopic('write a blog post on pricing a service call'), 'pricing a service call');
  assert.equal(askTopic(''), "the owner's request");
  const src = (await import('node:fs')).readFileSync(new URL('../lib/contentAgent/runner.js', import.meta.url), 'utf8');
  assert.match(src, /if \(ownerAsk && !\(topics\.selected \|\| \[\]\)\.length\) \{/);
});

// test/brandons-take-voice-1209.test.mjs - Brandon's Take in Ask IDA (9 Dec 2026).
//
// Brandon, 9 Dec 2026 (IA, production): "it's providing an article, the article is beyond technical and not my
// branding or voice style. It is answering the questions which again are super technical. It isn't reading the old
// Brandon's Take articles to get the feel and voice down and it's just basically doing what it wants."
//
//   A  VOICE: a piece written as the owner reads up to 3 of the owner's published posts of that series (the website
//      category of the same name) and the prompt carries them as voice examples.
//   B  READING LEVEL: the playbook's own target ("Reading ease above 60 (Flesch)") is in the prompt; the draft is
//      scored once and, under the target, rewritten ONCE and scored again; the scores are in the review notes,
//      never in the post.
//   C  THE QUESTIONS BELONG TO THE OWNER: the first draft never carries the owner's section; the owner's section is
//      written only from the owner's own words (answers, or the notes they wrote: 8 Dec 2026); with none the piece
//      is blocked and says so (the writer and the answers route).
//
// Each test is red on review/1117 (run against `git archive review/1117`; recorded in the commit).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildSystemPrefix, buildUserTurn, draftContentUnit } from '../lib/contentAgent/drafting.js';
import { questionsSystemPrefix, askOwnerQuestions } from '../lib/contentPlan/ownerQuestions.js';
import { draftPlanItem, WRITE_WORDS } from '../lib/contentPlan/writer.js';
import { readVoiceExamples } from '../lib/contentPlan/voiceExamples.js';
import { fleschReadingEase, readingTargetOf } from '../lib/contentAgent/readingEase.js';
import { makeContentPlanRouter } from '../routes/arion/contentPlan.js';
import { RunCostBreaker } from '../lib/contentAgent/costBreaker.js';
import { STARTERS } from './helpers/team-job-fakes.mjs';

const T = 'a1111111-1111-4111-8111-111111111111';
const ITEM = 'c3333333-3333-4333-8333-333333333333';
const OUT = 'd4444444-4444-4444-8444-444444444444';
const SITE = 'e5555555-5555-4555-8555-555555555555';
const TAKE = "Brandon's Take";

// The spec's own words (IA_Brandons_Take_Format_Spec_v1 section 9).
const PLAYBOOK = "## Brandon's Take\nResearch first, then 5 questions.\n| Reading ease above 60 (Flesch) | Dense academic phrasing |";

const DENSE = Array.from({ length: 8 }, () => 'Quantum error correction methodologies distribute logical information across numerous physical qubits, enabling identification and correction of decoherence-induced computational inaccuracies without collapsing superposition characteristics.').join(' ');
const PLAIN = Array.from({ length: 12 }, () => 'A qubit is a tiny switch. It loses what it holds very fast. So you spread one bit over many. Then you can fix a slip.').join(' ');
const EXAMPLE = 'In 2022, 61 companies in the UK cut the working week. Most kept it. I liked that. '.repeat(10);

const LAYERS = (extra = {}) => ({
  knowledge: { ok: true, playbookMd: PLAYBOOK, playbookSettings: {}, learningsMd: null, version: 2 },
  profile: { businessName: 'Acme Analytics' }, covered: [], sitePosts: [], unread: [], timeZone: 'America/Chicago', ...extra,
});

const ROW = {
  item_id: ITEM, tenant_id: T, role_key: 'arion.blog', plan_month: '2026-12', planned_at: new Date('2026-12-16T15:00:00Z'),
  content_type: 'blog_post', label: TAKE, topic: 'Quantum error correction', keyword: 'quantum error correction',
  brief: 'Personal, curious.', channels_json: '["website"]', website_json: null, status: 'drafting', output_id: null,
  owner_input: true, first_draft_md: null, questions_json: null,
};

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
        async execute() { return { recordset: [{ balance: 1000, plan_credits: 1000, carry_credits: 0 }] }; },
      };
      return req;
    },
  };
}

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
  loadLayers: async () => LAYERS(),
  makeFeaturedImage: async () => ({ ok: true }),
};

/* ── A: voice examples ─────────────────────────────────────────────────── */

test('A1 a Take reads the owner\'s published posts in the website category of the same name (Studio site), newest first', async () => {
  const pool = fakePool((text) => (/FROM arion\.site_post p/.test(text)
    ? [{ title: 'The Four-Day Workweek Trials', body_html: `<p>${EXAMPLE}</p><h2>Brandon’s Take</h2><p>I would recommend it.</p>`, published_at: new Date('2026-10-13T14:00:00Z') }]
    : []));
  const got = await readVoiceExamples(pool, T, TAKE, { pickSite: async () => ({ site_id: SITE, publish_mode: 'static' }) });
  assert.equal(got.length, 1);
  assert.equal(got[0].title, 'The Four-Day Workweek Trials');
  assert.match(got[0].text, /61 companies in the UK/);
  assert.match(got[0].text, /## Brandon's Take|## Brandon’s Take/);
  const q = pool.queries.find((x) => /FROM arion\.site_post p/.test(x.text));
  assert.equal(q.params.n, "brandon's take", 'the category is the plan label, matched without case or curly quotes');
  assert.match(q.text, /status = 'published'/);
  assert.deepEqual(await readVoiceExamples(pool, T, 'How-To', { pickSite: async () => { throw new Error('never read'); } }), [], 'not a piece written as the owner: nothing read');
});

test('A2 the Take\'s first draft AND its rewrite are written with the examples in the prompt', async () => {
  const layers = LAYERS({ voiceExamples: [{ title: 'Spaced Practice', date: '2026-10-20', text: EXAMPLE }], voiceLabel: TAKE });
  for (const prompt of [questionsSystemPrefix({ contentType: 'blog_post', layers, label: TAKE }), buildSystemPrefix({ contentType: 'blog_post', layers })]) {
    assert.match(prompt, /VOICE EXAMPLES - the owner's own published Brandon's Take posts/);
    assert.match(prompt, /<<<EXAMPLE 1: Spaced Practice \(2026-10-20\)/);
    assert.match(prompt, /61 companies in the UK/);
    assert.match(prompt, /never a\s+source/);
  }
});

test('A3 the writer gives a Take its voice examples (read for the row\'s label) and a plain post none', async () => {
  const answered = { ...ROW, first_draft_md: 'Research part.', questions_json: JSON.stringify([{ q: 'What surprised you?', a: 'How slow it is.' }]) };
  let args; let readFor = null;
  const out = await draftPlanItem({
    pool: rowPool(answered), tenantId: T, itemId: ITEM,
    deps: {
      ...DEPS,
      readVoiceExamples: async (_p, _t, label) => { readFor = label; return [{ title: 'Old Take', date: '2026-10-13', text: EXAMPLE }]; },
      runCycle: async (a) => { args = a; return { outputIds: [OUT] }; },
    },
  });
  assert.equal(out.outcome, 'drafted', out.words);
  assert.equal(readFor, TAKE);
  assert.equal(args.layers.voiceExamples.length, 1);
  assert.match(buildSystemPrefix({ contentType: 'blog_post', layers: args.layers }), /<<<EXAMPLE 1: Old Take/);
});

/* ── B: reading level ──────────────────────────────────────────────────── */

test('B1 the playbook\'s reading-ease target is read from its own words and put in the prompt; the score tells dense from plain', () => {
  assert.equal(readingTargetOf(PLAYBOOK), 60);
  assert.equal(readingTargetOf('Flesch reading ease of at least 65.'), 65);
  assert.equal(readingTargetOf('Write plainly.'), null);
  assert.ok(fleschReadingEase(DENSE) < 30, `dense ${fleschReadingEase(DENSE)}`);
  assert.ok(fleschReadingEase(PLAIN) > 80, `plain ${fleschReadingEase(PLAIN)}`);
  assert.match(buildSystemPrefix({ contentType: 'blog_post', layers: LAYERS() }), /READING LEVEL \(the playbook's rule\): Flesch reading ease above 60/);
  assert.doesNotMatch(buildSystemPrefix({ contentType: 'blog_post', layers: { ...LAYERS(), knowledge: { ok: true, playbookMd: 'Write plainly.' } } }), /READING LEVEL/);
});

test('B2 the first draft under the target is rewritten ONCE and both scores are in its review notes; a plain one is not rewritten', async () => {
  const calls = [];
  const ask = (texts) => async (a) => { calls.push(a); return { json: { first_draft_markdown: texts[calls.length - 1], questions: ['What surprised you?'] } }; };
  const got = await askOwnerQuestions({ pool: null, tenantId: T, item: ROW, layers: LAYERS(), deps: { askForJson: ask([`# T\n\n${DENSE}`, `# T\n\n${PLAIN}`]) } });
  assert.equal(calls.length, 2, 'scored, rewritten once');
  assert.equal(calls[1].purpose, 'owner_questions_reading');
  assert.match(calls[1].userTurn, /SCORED .* ON FLESCH READING EASE; THE PLAYBOOK SAYS ABOVE 60/);
  assert.match(got.firstDraft, /A qubit is a tiny switch/);
  assert.match(got.firstDraft, /\*\*Review notes \(not part of the post\)\*\*/);
  assert.match(got.firstDraft, /Reading ease \(Flesch\): -?\d+(\.\d)? on the first pass, under the target of 60, so it was rewritten once for plain reading: now \d+/);
  assert.ok(got.reading.first < 60 && got.reading.final > 60 && got.reading.rewrote);

  calls.length = 0;
  const still = await askOwnerQuestions({ pool: null, tenantId: T, item: ROW, layers: LAYERS(), deps: { askForJson: ask([`# T\n\n${DENSE}`, `# T\n\n${DENSE}`, 'never asked']) } });
  assert.equal(calls.length, 2, 'never a loop, even when the rewrite is still under');
  assert.match(still.firstDraft, /still under the target/);

  calls.length = 0;
  const plain = await askOwnerQuestions({ pool: null, tenantId: T, item: ROW, layers: LAYERS(), deps: { askForJson: ask([`# T\n\n${PLAIN}`]) } });
  assert.equal(calls.length, 1, 'a plain draft is not rewritten');
  assert.match(plain.firstDraft, /Reading ease \(Flesch\): \d+(\.\d)? \(target above 60\)\./);
});

test('B3 the final draft: under the target it is rewritten once; the review notes go to confidence_note, never the post', async () => {
  const pool = fakePool((text) => {
    if (/SUM\(cost_usd\)/i.test(text)) return [{ spent: 0 }];
    if (/argus_action_pricing|action_pricing/i.test(text)) return [{ credits_per_call: 0, outlier_cap_usd: 100, is_active: true }];
    return [];
  });
  const kw = 'quantum error correction';
  const draftOf = (body) => JSON.stringify({
    title: `Quantum error correction, plainly`, meta_description: `What quantum error correction fixed.`, url_slug: 'quantum-error-correction',
    body_markdown: `Quantum error correction is the topic.\n\n## What quantum error correction does\n\n${body}\n\n---\n\n**Review notes (not part of the post)**\n- A sentence not from the owner: the closing line.`,
    cover_image_prompt: 'x', confidence_note: 'Unsure of one date.',
  });
  const bodies = [DENSE, PLAIN];
  let n = 0;
  const res = await draftContentUnit({
    pool, tenantId: T, topic: { keyword: kw }, breaker: new RunCostBreaker(), contentType: 'blog_post', layers: LAYERS(),
    // IDA voice round 2: the voice judge (the small model) answers a pass and is not a draft call.
    callImpl: async (args) => (args && args.model === 'claude-haiku-4-5'
      ? { inputTokens: 1, outputTokens: 1, imageCount: 0, data: { text: '{"pass":true,"reasons":[]}' } }
      : { inputTokens: 10, outputTokens: 10, imageCount: 0, data: { text: draftOf(bodies[Math.min(n++, 1)]) } }),
  });
  assert.equal(n, 2, 'one reading rewrite');
  assert.match(res.draft.body_markdown, /A qubit is a tiny switch/);
  assert.doesNotMatch(res.draft.body_markdown, /Review notes|not from the owner/, 'the notes never ride in the post');
  assert.match(res.draft.confidence_note, /Unsure of one date\./);
  assert.match(res.draft.confidence_note, /A sentence not from the owner: the closing line./);
  assert.match(res.draft.confidence_note, /Reading ease \(Flesch\): .* rewritten once for plain reading: now \d+/);
});

/* ── C: the questions belong to the owner ──────────────────────────────── */

test('C1 the first draft never carries the owner\'s section: the rule is in the prompt and one the model wrote anyway is cut', async () => {
  const prompt = questionsSystemPrefix({ contentType: 'blog_post', layers: LAYERS(), label: TAKE });
  assert.match(prompt, /THIS IS A "Brandon's Take" PIECE, WRITTEN AS THE OWNER/);
  assert.match(prompt, /never answer them, never suggest answers/);
  assert.doesNotMatch(questionsSystemPrefix({ contentType: 'blog_post', layers: LAYERS(), label: 'How-To' }), /WRITTEN AS THE OWNER/);
  const md = `# T\n\n${PLAIN}\n\n---\n\n## Brandon's Take\n\nI was surprised by how slow it is. I think the press gets it wrong.\n\n## Frequently Asked Questions\n\n### Is it here?\n\nNot yet.`;
  const got = await askOwnerQuestions({ pool: null, tenantId: T, item: ROW, layers: LAYERS(), deps: { askForJson: async () => ({ json: { first_draft_markdown: md, questions: ['What surprised you?'] } }) } });
  assert.doesNotMatch(got.firstDraft, /## Brandon's Take|I was surprised|press gets it wrong/);
  assert.match(got.firstDraft, /## Frequently Asked Questions/);
  assert.match(got.firstDraft, /section is not written yet: it is written only from your answers.*A version written before your answers was taken out/);
});

test("C2 a Take with none of the owner's words (no answer, no note) is BLOCKED, never written: it waits again with words that say why", async () => {
  const pool = rowPool({ ...ROW, first_draft_md: 'Research part.', questions_json: JSON.stringify([{ q: 'What surprised you?', a: null }]) });
  let wrote = 0;
  const out = await draftPlanItem({ pool, tenantId: T, itemId: ITEM, deps: { ...DEPS, readVoiceExamples: async () => [], runCycle: async () => { wrote += 1; return { outputIds: [OUT] }; } } });
  assert.equal(out.outcome, 'blocked');
  assert.equal(wrote, 0, 'never written from nothing');
  assert.equal(out.words, WRITE_WORDS.blockedOnAnswers(TAKE));
  const back = pool.queries.find((q) => /SET status = 'questions', error = @e/.test(q.text));
  assert.ok(back, 'the row waits for the answers again');
  assert.match(back.params.e, /Blocked: the Brandon's Take section is written only from your own words/);
  // The owner's notes are their words (8 Dec 2026, ask-ida-owner-words-1208): a note alone is enough to write it.
  let notesWrote = 0;
  const withNote = await draftPlanItem({
    pool: rowPool({ ...ROW, first_draft_md: 'Research part.', questions_json: JSON.stringify([{ q: 'What surprised you?', a: null }, { notes: 'I think it is slower than the press says.' }]) }),
    tenantId: T, itemId: ITEM, deps: { ...DEPS, readVoiceExamples: async () => [], runCycle: async () => { notesWrote += 1; return { outputIds: [OUT] }; } },
  });
  assert.equal(withNote.outcome, 'drafted', withNote.words);
  assert.equal(notesWrote, 1);
});

test('C4 the rewrite reads the first draft without its review notes', async () => {
  const answered = {
    ...ROW, first_draft_md: 'Research part.\n\n---\n\n**Review notes (not part of the post)**\n- Reading ease (Flesch): 64 (target above 60).',
    questions_json: JSON.stringify([{ q: 'What surprised you?', a: 'How slow it is.' }]),
  };
  let args;
  await draftPlanItem({ pool: rowPool(answered), tenantId: T, itemId: ITEM, deps: { ...DEPS, readVoiceExamples: async () => [], runCycle: async (a) => { args = a; return { outputIds: [OUT] }; } } });
  assert.equal(args.plan.firstDraft, 'Research part.');
});

test('C5 Send my notes and answers with no answer on a Take is refused at the route: nothing moves, nothing is written', async () => {
  const calls = { save: [], enqueue: [] };
  const row = { item_id: ITEM, status: 'questions', content_type: 'blog_post', label: TAKE, questions_json: JSON.stringify([{ q: 'What surprised you?', a: null }]) };
  const router = makeContentPlanRouter({
    getPool: async () => ({}), briefFor: async () => ({ ok: true, brief: {} }),
    deps: {
      planSchemaReady: async () => true, getItem: async () => row,
      saveAnswers: async (_p, a) => { calls.save.push(a); return true; },
      enqueue: async (_p, _t, ids) => { calls.enqueue.push(ids); return []; },
    },
  });
  const layer = router.stack.find((l) => l.route?.path === '/content-plan/:id/answers' && l.route.methods.post);
  const send = async (body) => {
    const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
    await layer.route.stack[0].handle({ params: { id: ITEM }, body, tenant: { tenantId: T }, query: {} }, res);
    return res;
  };
  const refused = await send({ answers: [''] });
  assert.equal(refused.code, 409, JSON.stringify(refused.body));
  assert.match(JSON.stringify(refused.body), /Blocked: the Brandon's Take section is written only from your own words/);
  assert.equal(calls.save.length, 0);
  assert.equal(calls.enqueue.length, 0);
  const ok = await send({ answers: ['How slow it is.'] });
  assert.equal(ok.code, 202, 'one answer is enough to write it');
  assert.equal((await send({ answers: [''], notes: 'My notes.' })).code, 202, "so are the owner's notes");
});

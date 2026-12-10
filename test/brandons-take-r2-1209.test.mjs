// test/brandons-take-r2-1209.test.mjs - Brandon's Take, round 2 (9 Dec 2026).
//
//   D-ARION-TOPIC-REPEAT-BLIND-STUDIO  IA's site is a Website Studio site (publish_mode 'static'): its posts live in
//     arion.site_post and its WordPress API answers 404. The 90-day "already covered" check read only WordPress, so
//     "Quantum Error Correction Breakthroughs, One Year Later" was planned ten weeks after "Quantum Computing
//     Revisited" went out. The check now reads the Studio site's own posts.
//   D-ARION-TAKE-REVISE-NO-VOICE  changing a waiting Take from the chat (reviseDraft) used neither the owner's past
//     Takes as voice examples nor, so, the voice the first draft had; the reading-level check runs on the change too.
//
// Each test is red on review/1117 (run against `git archive review/1117`; recorded in the commit).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readSitePosts, studioPostsOf, _resetSitePostsCache } from '../lib/contentPlan/sitePosts.js';
import { siteCovered } from '../lib/contentPlan/layers.js';
import { reviseDraft } from '../lib/contentAgent/revise.js';
import { _setChatDraftReady } from '../lib/contentAgent/chatDraft.js';
import { STARTERS } from './helpers/team-job-fakes.mjs';

const T = 'a1111111-1111-4111-8111-111111111111';
const OUT = 'd4444444-4444-4444-8444-444444444444';
const SITE = 'e5555555-5555-4555-8555-555555555555';
const TAKE = "Brandon's Take";
const NOW = Date.parse('2026-12-07T18:50:00Z');

const STUDIO = {
  landings: [{ landingId: 'L1', slug: 'blog' }],
  terms: [{ termId: 'C1', kind: 'category', name: 'Brandon’s Take' }, { termId: 'G1', kind: 'tag', name: 'Quantum' }],
  posts: [
    { postId: 'P1', landingId: 'L1', title: 'Quantum Computing Revisited: What Error Correction Actually Fixed', slug: 'quantum-computing-revisited', status: 'published', publishedAt: new Date('2026-09-29T14:00:00Z'), trashed: false, termIds: ['C1', 'G1'] },
    { postId: 'P2', landingId: 'L1', title: 'A draft never out', slug: 'draft', status: 'draft', publishedAt: null, trashed: false, termIds: [] },
    { postId: 'P3', landingId: 'L1', title: 'In the trash', slug: 'trash', status: 'published', publishedAt: new Date('2026-11-01T14:00:00Z'), trashed: true, termIds: [] },
    { postId: 'P4', landingId: 'L1', title: 'Year-end note', slug: 'year-end', status: 'published', publishedAt: new Date('2026-12-11T18:00:00Z'), trashed: false, termIds: [] },
  ],
};

/* ── D-ARION-TOPIC-REPEAT-BLIND-STUDIO ─────────────────────────────────── */

test('S1 a Studio site\'s own posts are read for the 90-day check (never WordPress), and the earlier Quantum Take is covered', async () => {
  _resetSitePostsCache();
  let wp = 0;
  const site = { site_id: SITE, domain: 'example.com', publish_mode: 'static' };
  const got = await readSitePosts({}, T, {
    noCache: true, now: () => NOW,
    pickSite: async () => site,
    readStudio: async (_pool, siteId) => { assert.equal(siteId, SITE); return STUDIO; },
    fetchImpl: async () => { wp += 1; return { ok: false, status: 404 }; },
    fetchPages: async () => { wp += 1; return { ok: false }; },
  });
  assert.equal(got.ok, true, got.error);
  assert.equal(wp, 0, 'a Studio site is never read through WordPress');
  assert.deepEqual(got.posts.map((p) => p.title), ['Year-end note', 'Quantum Computing Revisited: What Error Correction Actually Fixed']);
  const q = got.posts[1];
  assert.equal(q.url, 'https://example.com/blog/quantum-computing-revisited/');
  assert.deepEqual(q.categories, ["Brandon's Take"]);
  assert.deepEqual(q.tags, ['Quantum']);
  assert.equal(got.posts[0].status, 'future', 'published for a later day: scheduled');
  const covered = siteCovered(got.posts, 90, NOW);
  assert.ok(covered.some((c) => /Quantum Computing Revisited/.test(c.title) && c.type === 'website post'), 'the Sep 29 Take is inside the 90 days');
});

test('S2 drafts and the trash are never "covered"; a WordPress site still reads WordPress', async () => {
  assert.deepEqual(studioPostsOf(STUDIO, { domain: 'example.com', publish_mode: 'static' }, NOW).map((p) => p.title).includes('A draft never out'), false);
  assert.equal(studioPostsOf(STUDIO, { domain: 'example.com' }, NOW).some((p) => p.title === 'In the trash'), false);
  _resetSitePostsCache();
  let studio = 0;
  const got = await readSitePosts({}, T, {
    noCache: true, now: () => NOW,
    pickSite: async () => ({ site_id: SITE, domain: 'example.com', publish_mode: 'wordpress' }),
    readStudio: async () => { studio += 1; return STUDIO; },
    fetchImpl: async (url) => ({ ok: true, headers: { get: () => '1' }, json: async () => (/\/posts\?/.test(url) ? [{ id: 9, date_gmt: '2026-11-02T10:00:00', title: { rendered: 'WP post' }, link: 'https://example.com/wp-post/', categories: [], tags: [] }] : []) }),
    fetchPages: async () => ({ ok: false }),
  });
  assert.equal(studio, 0);
  assert.deepEqual(got.posts.map((p) => p.title), ['WP post']);
});

/* ── D-ARION-TAKE-REVISE-NO-VOICE ──────────────────────────────────────── */

const PLAYBOOK = "## Brandon's Take\n| Reading ease above 60 (Flesch) | Dense academic phrasing |";
const EXAMPLE = 'In 2022, 61 companies in the UK cut the working week. Most kept it. I liked that. '.repeat(10);
const DENSE = Array.from({ length: 8 }, () => 'Quantum error correction methodologies distribute logical information across numerous physical qubits, enabling identification and correction of decoherence-induced computational inaccuracies without collapsing superposition characteristics.').join(' ');
const PLAIN = Array.from({ length: 12 }, () => 'A qubit is a tiny switch. It loses what it holds very fast. So you spread one bit over many. Then you can fix a slip.').join(' ');

const ROW = {
  output_id: OUT, content_type: 'blog_post', review_status: 'pending', approved_at: null, published_at: null,
  scheduled_social_post_id: null, primary_keyword: 'quantum error correction', keyword_intent: null, title: 'Old', body_markdown: 'Old body',
  meta_description: 'm', url_slug: 's', job_key: 'arion.blog', owner_questions_json: '[]', publish_at: null, website_json: null,
};

function pool(label) {
  const queries = [];
  return {
    queries,
    request() {
      const params = {};
      const req = {
        input(name, _type, value) { params[name] = value; return req; },
        async query(text) {
          queries.push({ text, params });
          let rows = [];
          if (/SELECT output_id/.test(text) && /FROM arion\.content_agent_output/.test(text)) rows = [ROW];
          else if (/FROM arion\.content_plan_item WHERE tenant_id = @t AND output_id = @o/.test(text)) rows = label ? [{ label }] : [];
          else if (/SUM\(cost_usd\)/i.test(text)) rows = [{ spent: 0 }];
          else if (/action_pricing/i.test(text)) rows = [{ credits_per_call: 0, outlier_cap_usd: 100, is_active: true }];
          return { recordset: rows, rowsAffected: [rows.length || 1] };
        },
        async execute() { return { recordset: [{ balance: 1000, plan_credits: 1000, carry_credits: 0 }] }; },
      };
      return req;
    },
  };
}

const DEPS = {
  env: {},
  briefFor: async () => ({ ok: true, brief: { version: 1, fields: { services: { set: true, value: ['Analytics'] } } } }),
  jobsOn: async () => ({ ok: true, on: new Map([[T.toUpperCase(), new Map([['arion.blog', { playbook: { version: 2, def: STARTERS['arion.blog'] } }]])]]) }),
  loadLayers: async () => ({ knowledge: { ok: true, playbookMd: PLAYBOOK, playbookSettings: {}, learningsMd: null, version: 2 }, profile: { businessName: 'Acme Analytics' }, covered: [], sitePosts: [], unread: [], timeZone: 'America/Chicago' }),
};

const draftOf = (body) => JSON.stringify({
  title: 'Quantum error correction, plainly', meta_description: 'What quantum error correction fixed.', url_slug: 'quantum-error-correction',
  body_markdown: `Quantum error correction is the topic.\n\n## What quantum error correction does\n\n${body}`,
  cover_image_prompt: 'x', confidence_note: 'Unsure of one date.', questions_for_owner: [], publish_at_local: '', website_category: TAKE, website_tags: [],
});

test('R1 changing a waiting Take from the chat writes with the owner\'s past Takes as voice examples, and the reading check runs once', async () => {
  _setChatDraftReady(true);
  const calls = [];
  let readFor = null;
  const bodies = [DENSE, PLAIN];
  const out = await reviseDraft({
    pool: pool(TAKE), tenantId: T, outputId: OUT, instruction: 'Make it simpler. My take: I would wait a year.',
    deps: {
      ...DEPS,
      readVoiceExamples: async (_p, _t, label) => { readFor = label; return [{ title: 'Spaced Practice', date: '2026-10-20', text: EXAMPLE }]; },
      // IDA voice round 2: the voice judge (the small model) answers a pass and is not a draft call.
      callImpl: async (args) => { if (args.model === 'claude-haiku-4-5') return { inputTokens: 1, outputTokens: 1, imageCount: 0, data: { text: '{"pass":true,"reasons":[]}' } }; calls.push(args); return { inputTokens: 10, outputTokens: 10, imageCount: 0, data: { text: draftOf(bodies[Math.min(calls.length - 1, 1)]) } }; },
    },
  });
  assert.equal(out.ok, true, out.message);
  assert.equal(readFor, TAKE, 'the examples are read for the plan item\'s series');
  assert.match(calls[0].systemPrefix, /VOICE EXAMPLES - the owner's own published Brandon's Take posts/);
  assert.match(calls[0].systemPrefix, /<<<EXAMPLE 1: Spaced Practice \(2026-10-20\)/);
  assert.match(calls[0].systemPrefix, /Reading ease|reading ease/);
  assert.match(calls[0].userTurn, /YOU ARE CHANGING YOUR OWN DRAFT/);
  assert.equal(calls.length, 2, 'scored under the target: rewritten once, never looped');
  assert.match(calls[1].userTurn, /YOUR DRAFT, AS YOU RETURNED IT/);
  assert.match(out.preview.body_markdown || out.preview.body || JSON.stringify(out.preview), /A qubit is a tiny switch/);
});

test('R2 a change to a post that is not written as the owner reads no examples', async () => {
  _setChatDraftReady(true);
  let read = 0;
  const calls = [];
  const out = await reviseDraft({
    pool: pool('How-To'), tenantId: T, outputId: OUT, instruction: 'Shorter.',
    deps: {
      ...DEPS,
      readVoiceExamples: async () => { read += 1; return []; },
      callImpl: async (args) => { calls.push(args); return { inputTokens: 10, outputTokens: 10, imageCount: 0, data: { text: draftOf(PLAIN) } }; },
    },
  });
  assert.equal(out.ok, true, out.message);
  assert.equal(read, 0);
  assert.doesNotMatch(calls[0].systemPrefix, /VOICE EXAMPLES/);
});

// test/content-plan.test.mjs - agents that know the business and learn, ARION half
// (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING_2026-10-26 section 3.2).
//
//   1. the drafting prompt carries the playbook, the learnings, the profile and
//      "ALREADY COVERED" (ARION's drafts and the website's own posts), real links only
//   2. "Write these drafts" drafts a planned row as Ask me first and links the draft
//   3. the timed publisher never publishes before planned_at, and does after
//   4. category, tags, address, SEO fields and the featured image reach the plugin calls
//   5. the learning review needs 4 posts per group; too little data writes nothing
//   6. the setup read returns a proposal and writes nothing
//
// Mutations made once each, the named test red, then restored (26 Oct 2026):
//   M1  scheduledPublisher `if (planned_at > now) continue;` removed -> "never publishes before planned_at" RED
//   M1b publisher plannedLater -> `return false` -> "the publisher itself refuses ... before its moment" RED
//   M2  learningReview findGroups `g.n >= minPerGroup` -> `g.n >= 1` -> "needs at least 4 posts" RED
//   M3  setupRead blankProfileOnly saved-answer skip removed -> "only blank profile fields" RED
//   M4  drafting buildUserTurn real-link filter removed -> "real addresses on the site only" RED
//   M5  planner checkPlan already-covered drop removed -> "not already covered" RED
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildSystemPrefix, buildUserTurn, playbookSetsLength, saveOutput } from '../lib/contentAgent/drafting.js';
import { linkCandidates, siteCovered, windowDaysOf, profileOf, loadLayers } from '../lib/contentPlan/layers.js';
import { readKnowledgeBody, knowledgeFor, proposeKnowledge } from '../lib/team/knowledge.js';
import { draftPlanItem } from '../lib/contentPlan/writer.js';
import { runPlanTick } from '../lib/contentPlan/scheduledPublisher.js';
import { _setPlanSchemaReady } from '../lib/contentPlan/store.js';
import { publishApproved, plannedLater, plannedWebsite } from '../lib/contentAgent/publisher.js';
import { composePostFromHtml } from '../lib/websiteBuilder/postComposer.js';
import { findGroups, reviewRole, MIN_PER_GROUP } from '../lib/contentPlan/learningReview.js';
import { readSetup, blankProfileOnly, cleanSettings } from '../lib/contentPlan/setupRead.js';
import { checkPlan, alreadyCovered } from '../lib/contentPlan/planner.js';
import { localToUtc } from '../lib/businessTimeZone.js';
import { planOf, contentDecide, normaliseContentRow } from '../lib/agents/activity.js';
import { buildImagePrompt, imageRulesFrom, sizeFrom, makeFeaturedImage } from '../lib/contentPlan/featuredImage.js';
import { readSitePosts, _resetSitePostsCache } from '../lib/contentPlan/sitePosts.js';
import { readPatch } from '../routes/arion/contentPlan.js';
import { plannedSocialTime, plannedChannels } from '../routes/arion/contentAgent.js';
import { signImage, imageSignatureOk, imagePath } from '../lib/contentPlan/imageLink.js';
import { STARTERS } from './helpers/team-job-fakes.mjs';

const T = 'a1111111-1111-4111-8111-111111111111';
const ITEM = 'c3333333-3333-4333-8333-333333333333';
const OUT = 'd4444444-4444-4444-8444-444444444444';

/** A pool whose every query is answered by `answer(text, params)`; it records each one. */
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
  knowledge: { ok: true, playbookMd: '## Types of post\nHow-To posts, 900 to 1200 words, three H2 sections.\n## Pictures\nWarm daylight photos of real work.', playbookSettings: {}, learningsMd: 'Tuesday posts get twice the clicks.', version: 3 },
  profile: { businessName: 'Acme Yard', description: 'Lawn care for homeowners.', targetAudience: 'Homeowners in the north suburbs', differentiators: 'Same crew every visit', rulesPlainText: 'Never mention prices on social.' },
  covered: [
    { date: '2026-10-01T15:00:00.000Z', title: 'Fall aeration guide', keyword: 'fall aeration', type: 'blog_post', source: 'arion' },
    { date: '2026-09-20T15:00:00.000Z', title: 'Why we mulch leaves', keyword: null, type: 'website post', source: 'website' },
  ],
  sitePosts: [
    { title: 'Why we mulch leaves', url: 'https://acme.example/why-we-mulch-leaves/', categories: ['Lawn'], tags: ['leaves'] },
    { title: 'Spring lawn checklist', url: 'https://acme.example/spring-lawn-checklist/', categories: ['Lawn'], tags: [] },
    { title: 'A scheduled post', url: null, categories: [], tags: [] },
  ],
  unread: [],
  timeZone: 'America/Chicago',
};

/* ── 1. The prompt reads the layers ─────────────────────────────────────── */

test('the drafting prompt carries the playbook, the learnings, the profile and the owner\'s rules', () => {
  const sys = buildSystemPrefix({ brandVoice: 'Plain.', contentType: 'blog_post', layers: LAYERS });
  assert.ok(sys.includes('<<<PLAYBOOK') && sys.includes('900 to 1200 words, three H2 sections'), 'the playbook is in the prefix');
  assert.ok(sys.includes('WHAT HAS BEEN LEARNED FROM RESULTS') && sys.includes('Tuesday posts get twice the clicks.'));
  assert.ok(sys.includes('What it does: Lawn care for homeowners.'));
  assert.ok(sys.includes('Who it is for: Homeowners in the north suburbs'));
  // IDA voice phase 1: the differentiators are the business's proof points in the voice profile.
  assert.ok(sys.includes('What it brings (its proof points; claim nothing beyond them): Same crew every visit'));
  assert.ok(sys.includes("THE OWNER'S RULES") && sys.includes('Never mention prices on social.'));
  assert.ok(sys.includes('NON-NEGOTIABLE RULES'), 'the fixed safety rules stay');
  // Stable per business: the same layers give the same prefix (it is the cached half).
  assert.equal(sys, buildSystemPrefix({ brandVoice: 'Plain.', contentType: 'blog_post', layers: LAYERS }));
  // No layers: no playbook (the voice guardrails still stand).
  const bare = buildSystemPrefix({ brandVoice: 'Plain.', contentType: 'blog_post' });
  assert.ok(!bare.includes('PLAYBOOK'));
  assert.ok(bare.includes('1. VOICE GUARDRAILS') && bare.includes('How it sounds: Plain.'));
});

// IDA voice phase 1 (Brandon 10 Dec 2026, design section 11): never paragraphs on social, whatever length a playbook names.
test('a social post is one or two lines whatever length the playbook names', () => {
  assert.equal(playbookSetsLength('Keep each post 40-80 words.'), true);
  assert.equal(playbookSetsLength('Under 150 words.'), true);
  assert.equal(playbookSetsLength('Friendly and short.'), false);
  const long = buildSystemPrefix({ brandVoice: 'x', contentType: 'social_post', layers: { ...LAYERS, knowledge: undefined, playbookMd: 'Each post is 200 to 260 words.' } });
  assert.ok(!long.includes('60 to 180 words') && !long.includes('as long as the playbook below says'));
  assert.ok(long.includes('META (Facebook, Instagram, TikTok): mostly reels and visual cards, NEVER PARAGRAPHS'));
  assert.ok(long.includes("The playbook's word counts are for its other pieces: a social post stays one or two lines."));
  const silent = buildSystemPrefix({ brandVoice: 'x', contentType: 'social_post', layers: { profile: {}, playbookMd: 'Friendly and short.' } });
  assert.ok(silent.includes('NEVER PARAGRAPHS') && !silent.includes('60 to 180 words'));
});

test('the user turn carries ALREADY COVERED (ARION\'s drafts and the website\'s posts) and the plan row', () => {
  const turn = buildUserTurn({
    topic: { keyword: 'winter lawn prep' }, styleContext: '', covered: LAYERS.covered,
    links: linkCandidates(LAYERS.sitePosts, 'mulch leaves'),
    plan: { label: 'How-To', topic: 'Getting a lawn ready for winter', brief: 'Teach three steps.', whenWords: 'Tue 3 Nov, 10:00' },
  });
  assert.ok(turn.includes('ALREADY COVERED'));
  assert.ok(turn.includes('2026-10-01 - "Fall aeration guide" - keyword "fall aeration" - blog_post'));
  assert.ok(turn.includes('"Why we mulch leaves" - website post'));
  assert.ok(turn.includes("TYPE (the playbook's own name for it): How-To"));
  assert.ok(turn.includes('WHAT THIS PIECE MUST DO: Teach three steps.'));
  assert.ok(turn.includes('IT GOES OUT: Tue 3 Nov, 10:00'));
});

test('internal links are real addresses on the site only, the closest first; an invented one never gets in', () => {
  const links = linkCandidates(LAYERS.sitePosts, 'mulch leaves');
  assert.equal(links[0].url, 'https://acme.example/why-we-mulch-leaves/');
  assert.ok(links.every((l) => /^https:\/\//.test(l.url)), 'a post with no address is not a link');
  const turn = buildUserTurn({ topic: { keyword: 'x' }, styleContext: '', links: [{ title: 'Made up', url: '/made-up' }, { title: 'Real', url: 'https://acme.example/real/' }] });
  assert.ok(turn.includes('https://acme.example/real/'));
  assert.ok(!turn.includes('/made-up'), 'real addresses only');
});

test('the website\'s posts inside the window are covered; older ones are not; the window comes from the playbook', () => {
  const now = Date.parse('2026-10-26T12:00:00Z');
  const posts = [
    { title: 'New', date: '2026-10-01T00:00:00Z', status: 'publish' },
    { title: 'Old', date: '2025-01-01T00:00:00Z', status: 'publish' },
    { title: 'Scheduled', date: null, status: 'future' },
  ];
  assert.deepEqual(siteCovered(posts, 90, now).map((p) => p.title), ['New', 'Scheduled']);
  assert.equal(windowDaysOf({}), 90);
  assert.equal(windowDaysOf({ window_days: 180 }), 180);
  assert.deepEqual(profileOf({ fields: { description: { set: true, value: ' Lawns ' }, rulesPlainText: { set: false } } }).description, 'Lawns');
});

test('loadLayers reads the knowledge route, ARION\'s memory and the site; what it cannot read is named, never thrown', async () => {
  const layers = await loadLayers({
    pool: fakePool(), tenantId: T, roleKey: 'arion.blog', brief: null,
    deps: {
      knowledgeFor: async () => ({ ok: true, knowledge: { playbook_md: 'PB', playbook_settings: { window_days: 30 }, learnings_md: null, version: 1 } }),
      readMemory: async (_p, _t, _r, days) => { assert.equal(days, 30); return [{ date: '2026-10-20T00:00:00Z', title: 'Mine', keyword: 'k', type: 'blog_post', source: 'arion' }]; },
      readSitePosts: async () => ({ ok: false, error: 'site_posts_unreadable' }),
      timeZoneFor: async () => 'America/Denver',
    },
  });
  assert.equal(layers.knowledge.playbookMd, 'PB');
  assert.equal(layers.windowDays, 30);
  assert.equal(layers.covered[0].title, 'Mine');
  assert.deepEqual(layers.unread, ['site_posts']);
  assert.equal(layers.timeZone, 'America/Denver');
});

test('the knowledge client reads the platform route\'s shape and fails closed on anything else', async () => {
  assert.deepEqual(readKnowledgeBody({ playbook_md: '# P', playbook_settings: '{"window_days":60}', learnings_md: null, version: 2, learnings_version: null }),
    { playbook_md: '# P', playbook_settings: { window_days: 60 }, learnings_md: null, version: 2 });
  assert.equal(readKnowledgeBody({ hello: 1 }), null);
  const env = { PLATFORM_API_URL: 'https://platform.example.test', PLATFORM_INTERNAL_TOKEN: 'tok' };
  const calls = [];
  const ok = await knowledgeFor(T, 'arion.blog', { env, log: {}, fetchImpl: async (url, o) => { calls.push({ url, o }); return { status: 200, json: async () => ({ playbook_md: null, playbook_settings: null, learnings_md: null, version: null }) }; } });
  assert.equal(ok.ok, true);
  assert.equal(ok.knowledge.playbook_md, null, 'no playbook yet is a true answer');
  assert.equal(calls[0].url, `https://platform.example.test/internal/agents/${T}/arion.blog/knowledge`);
  assert.equal(calls[0].o.headers['x-internal-token'], 'tok');
  assert.equal((await knowledgeFor(T, 'arion.blog', { env, log: {}, fetchImpl: async () => ({ status: 500 }) })).ok, false);
  assert.equal((await knowledgeFor(T, 'arion.blog', { env: {}, log: {} })).ok, false);
  // A proposal is stored only on a 2xx with a body.
  const sent = [];
  const stored = await proposeKnowledge(T, 'arion.social', { kind: 'learnings', body_md: 'x', reason: 'y', evidence_json: { n: 4 } },
    { env, log: {}, fetchImpl: async (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); return { status: 201, json: async () => ({ document_id: 'd', version: 2, status: 'proposed' }) }; } });
  assert.equal(stored.ok, true);
  assert.equal(sent[0].url, `https://platform.example.test/internal/agents/${T}/arion.social/proposal`);
  assert.deepEqual(sent[0].body, { kind: 'learnings', body_md: 'x', reason: 'y', evidence_json: { n: 4 } });
  assert.equal((await proposeKnowledge(T, 'arion.social', { kind: 'learnings', body_md: 'x', reason: 'y' }, { env, log: {}, fetchImpl: async () => ({ status: 503 }) })).ok, false);
  assert.equal((await proposeKnowledge(T, 'arion.social', { kind: 'other', body_md: 'x', reason: 'y' }, { env, log: {} })).ok, false);
});

/* ── 2. Write these drafts ──────────────────────────────────────────────── */

const ITEM_ROW = {
  item_id: ITEM, tenant_id: T, role_key: 'arion.blog', plan_month: '2026-11', planned_at: new Date('2026-11-03T16:00:00Z'),
  content_type: 'blog_post', label: 'How-To', topic: 'Winter lawn prep', keyword: 'winter lawn prep', brief: 'Teach three steps.',
  channels_json: '["website"]', website_json: '{"category":"Lawn","tags":["winter"]}', status: 'drafting', output_id: null,
};

function planPool({ claim = 1 } = {}) {
  return fakePool((text) => {
    if (/SET status = 'drafting'/.test(text)) return [{ affected: claim }];
    if (/FROM arion\.content_plan_item i\s+LEFT JOIN/.test(text)) return [ITEM_ROW];
    if (/FROM arion\.content_agent_tenant_config/.test(text)) return [];
    if (/SELECT title, cover_image_prompt/.test(text)) return [{ title: 'Winter lawn prep', cover_image_prompt: 'A frosty lawn at dawn.' }];
    return [];
  });
}
const JOB = { playbook: { version: 2, def: STARTERS['arion.blog'] } };

test('a planned row is drafted Ask me first with its keyword, brief and layers, and the draft is linked to the row', async () => {
  const pool = planPool();
  let asked;
  let imaged;
  const out = await draftPlanItem({
    pool, tenantId: T, itemId: ITEM,
    deps: {
      env: {},
      briefFor: async () => ({ ok: true, brief: { version: 1, fields: { services: { set: true, value: ['Mowing'] } } } }),
      jobsOn: async () => ({ ok: true, on: new Map([[T.toUpperCase(), new Map([['arion.blog', JOB]])]]) }),
      loadLayers: async (a) => { assert.equal(a.excludePlanItemId, ITEM); return LAYERS; },
      runCycle: async (args) => { asked = args; return { status: 'completed', drafted: 1, outputIds: [OUT], alerts: [] }; },
      makeFeaturedImage: async (a) => { imaged = a; return { ok: true, uri: 'content-agent/x/y/featured.jpg' }; },
    },
  });
  assert.equal(out.outcome, 'drafted', out.words);
  assert.equal(asked.planItemId, ITEM);
  assert.deepEqual(asked.plannedTopic.keyword, 'winter lawn prep');
  assert.equal(asked.plan.brief, 'Teach three steps.');
  assert.equal(asked.plan.label, 'How-To');
  assert.equal(asked.layers, LAYERS);
  assert.equal(asked.automaticBy, null, 'a planned piece never goes out by itself');
  assert.equal(asked.holdReason, 'send_me_first');
  const linked = pool.queries.find((q) => /SET status = 'drafted', output_id = @o/.test(q.text));
  assert.ok(linked, 'the row is linked to its draft');
  assert.equal(linked.params.o, OUT);
  assert.equal(imaged.outputId, OUT, 'a planned blog draft gets its featured image');
});

test('a row another writer already took is not written twice; a playbook that cannot be read fails the row in plain words', async () => {
  let ran = 0;
  const deps = { env: {}, runCycle: async () => { ran += 1; return {}; } };
  assert.equal((await draftPlanItem({ pool: planPool({ claim: 0 }), tenantId: T, itemId: ITEM, deps })).outcome, 'skipped');
  assert.equal(ran, 0);
  const pool = planPool();
  const out = await draftPlanItem({
    pool, tenantId: T, itemId: ITEM,
    deps: {
      ...deps,
      briefFor: async () => ({ ok: true, brief: { version: 1, fields: { services: { set: true, value: ['Mowing'] } } } }),
      jobsOn: async () => ({ ok: true, on: new Map([[T.toUpperCase(), new Map([['arion.blog', JOB]])]]) }),
      loadLayers: async () => ({ ...LAYERS, knowledge: { ok: false } }),
    },
  });
  assert.equal(out.outcome, 'failed');
  assert.match(out.words, /couldn't read this role's playbook/);
  assert.equal(ran, 0);
  assert.ok(pool.queries.some((q) => /SET status = 'failed'/.test(q.text)));
});

test('saveOutput names plan_item_id only for a planned draft (an unplanned one writes the statement it always did)', async () => {
  const pool = fakePool(() => [{ output_id: OUT }]);
  const base = { runId: OUT, tenantId: T, contentType: 'blog_post', topic: { keyword: 'k' }, draft: { title: 't', body_markdown: 'b', meta_description: 'm', url_slug: 's' }, guardrails: { escalate: false, failures: [] } };
  await saveOutput(pool, base);
  await saveOutput(pool, { ...base, planItemId: ITEM });
  assert.ok(!/plan_item_id/.test(pool.queries[0].text));
  assert.ok(/plan_item_id/.test(pool.queries[1].text) && /@planItemId/.test(pool.queries[1].text));
  assert.equal(pool.queries[1].params.planItemId, ITEM);
});

/* ── 3. The timed publisher ─────────────────────────────────────────────── */

test('the timed publisher never publishes before planned_at, and publishes after (with its WordPress id and address)', async () => {
  _setPlanSchemaReady(true);
  const now = new Date('2026-11-03T15:00:00Z');
  const rows = [
    { item_id: ITEM, tenant_id: T, output_id: OUT, planned_at: new Date('2026-11-03T16:00:00Z'), error: null },
  ];
  const published = [];
  const deps = {
    dueBlogPosts: async () => rows,
    publish: async (a) => { published.push(a.outputId); return { ok: true, wordpressPostId: 77, postUrl: 'https://acme.example/winter/' }; },
    resume: async () => [],
    notify: async () => ({}),
  };
  const pool = fakePool();
  const early = await runPlanTick(pool, { now, env: {}, deps });
  assert.equal(published.length, 0, 'an hour early: nothing goes out');
  assert.equal(early.published, 0);
  const late = await runPlanTick(pool, { now: new Date('2026-11-03T16:05:00Z'), env: {}, deps });
  assert.deepEqual(published, [OUT]);
  assert.equal(late.published, 1);
  const marked = pool.queries.find((q) => /SET published_at = SYSDATETIMEOFFSET\(\), wordpress_post_id = @wp/.test(q.text));
  assert.equal(marked.params.wp, 77);
  assert.equal(marked.params.url, 'https://acme.example/winter/');
});

test('a failed timed publish leaves the post approved with the reason, and tells the owner only the first time', async () => {
  _setPlanSchemaReady(true);
  const notified = [];
  const pool = fakePool();
  const deps = {
    dueBlogPosts: async () => [{ item_id: ITEM, tenant_id: T, output_id: OUT, planned_at: new Date('2026-11-03T16:00:00Z'), error: null }],
    publish: async () => ({ ok: false, alert: { failure_mode: 'F5', code: 'plugin_call_failed', message: 'Your website refused it.' } }),
    resume: async () => [],
    notify: async (a) => { notified.push(a); },
  };
  const out = await runPlanTick(pool, { now: new Date('2026-11-03T16:05:00Z'), env: {}, deps });
  assert.equal(out.failed, 1);
  assert.equal(out.published, 0);
  assert.ok(!pool.queries.some((q) => /SET published_at = SYSDATETIMEOFFSET/.test(q.text)), 'never marked published');
  const why = pool.queries.find((q) => /SET error = @err/.test(q.text));
  assert.equal(why.params.err, 'Your website refused it.');
  assert.equal(notified.length, 1);
  deps.dueBlogPosts = async () => [{ item_id: ITEM, tenant_id: T, output_id: OUT, planned_at: new Date('2026-11-03T16:00:00Z'), error: 'Your website refused it.' }];
  await runPlanTick(pool, { now: new Date('2026-11-03T17:10:00Z'), env: {}, deps });
  assert.equal(notified.length, 1, 'the second failure is not a second email');
});

test('the publisher itself refuses a planned post before its moment, whoever asks', async () => {
  assert.equal(plannedLater({ plan_item_id: ITEM, planned_at: '2026-11-03T16:00:00Z' }, Date.parse('2026-11-03T15:59:00Z')), true);
  assert.equal(plannedLater({ plan_item_id: ITEM, planned_at: '2026-11-03T16:00:00Z' }, Date.parse('2026-11-03T16:00:01Z')), false);
  assert.equal(plannedLater({ plan_item_id: null, planned_at: null }), false, 'an unplanned draft is never "not yet"');
  _setPlanSchemaReady(true);
  const pool = fakePool((text) => (/FROM arion\.content_agent_output o/.test(text) ? [{
    output_id: OUT, site_id: null, content_type: 'blog_post', title: 'Winter lawn prep', body_markdown: 'Body',
    body_markdown_final: null, meta_description: 'm', url_slug: 'winter-lawn-prep', review_status: 'approved',
    approved_at: new Date(), published_at: null, primary_keyword: 'winter lawn prep', plan_item_id: ITEM,
    featured_image_uri: null, featured_image_alt: null, planned_at: new Date('2026-11-03T16:00:00Z'), website_json: '{}',
  }] : []));
  let composed = false;
  await assert.rejects(
    publishApproved({ pool, tenantId: T, outputId: OUT, status: 'publish', now: () => Date.parse('2026-11-01T00:00:00Z'), timeZone: async () => 'America/Chicago', compose: async () => { composed = true; return { ok: true }; } }),
    (err) => err.code === 'not_yet' && /Tue 3 Nov, 10:00/.test(err.message),
  );
  assert.equal(composed, false);
});

/* ── 4. Taxonomy, SEO and the featured image reach the plugin ───────────── */

test('composePostFromHtml sends slug, categories and tags by name, the picture (sideloaded, with alt) and the SEO fields', async () => {
  const calls = [];
  const client = {
    createPage: async (_s, p) => { calls.push(['create', p]); return { ok: true, data: { page_id: 42 } }; },
    writePageSections: async (_s, id, p) => { calls.push(['sections', id, p.status]); return { ok: true, data: { permalink: 'https://acme.example/?p=42' } }; },
    sideloadMedia: async (_s, p) => { calls.push(['sideload', p]); return { ok: true, data: { attachment_id: 9, url: 'https://acme.example/wp-content/uploads/w.jpg' } }; },
    writePageSettings: async (_s, id, p) => { calls.push(['settings', id, p]); return { ok: true, data: { permalink: 'https://acme.example/winter-lawn-prep/' } }; },
    writePageSeo: async (_s, id, p) => { calls.push(['seo', id, p]); return { ok: true, data: {} }; },
  };
  const r = await composePostFromHtml({
    site: { domain: 'acme.example' }, title: 'Winter lawn prep', contentHtml: '<p>Body</p>', excerpt: 'The summary.',
    categories: ['Lawn'], tags: ['winter', 'prep'], slug: 'Winter Lawn Prep!',
    featuredImage: { dataBase64: 'AAAA', contentType: 'image/jpeg', filename: 'winter.jpg', alt: 'A frosty lawn' },
    seo: { title: 'Winter lawn prep', description: 'The summary.', focusKeyword: 'winter lawn prep' }, client,
  });
  assert.equal(r.ok, true);
  const side = calls.find((c) => c[0] === 'sideload')[1];
  assert.deepEqual(side, { url: undefined, filename: 'winter.jpg', content_type: 'image/jpeg', data_base64: 'AAAA', alt: 'A frosty lawn' });
  const settings = calls.find((c) => c[0] === 'settings')[2];
  assert.deepEqual(settings, { excerpt: 'The summary.', categories: ['Lawn'], tags: ['winter', 'prep'], slug: 'winter-lawn-prep', featured_image_id: 9 });
  assert.deepEqual(calls.find((c) => c[0] === 'seo')[2], { title: 'Winter lawn prep', description: 'The summary.', focus_keyword: 'winter lawn prep' });
  assert.deepEqual(r.landed, { settings: true, seo: true, image: true });
  assert.equal(r.postUrl, 'https://acme.example/winter-lawn-prep/', 'the new address is the one reported');
});

test('a finishing touch that did not land is said, never reported as done', async () => {
  const r = await composePostFromHtml({
    site: { domain: 'acme.example' }, title: 'T', contentHtml: '<p>B</p>', tags: ['a'],
    featuredImage: { dataBase64: 'AAAA', alt: 'x' }, seo: { title: 'T' },
    client: {
      createPage: async () => ({ ok: true, data: { page_id: 5 } }),
      writePageSections: async () => ({ ok: true, data: {} }),
      sideloadMedia: async () => ({ ok: false, message: 'too big' }),
      writePageSettings: async () => ({ ok: true, data: {} }),
      writePageSeo: async () => ({ ok: false, message: 'Rank Math is off' }),
    },
  });
  assert.equal(r.ok, true, 'the post itself is live');
  assert.deepEqual(r.landed, { settings: true, seo: false, image: false });
  assert.ok(r.warnings.some((w) => /picture would not upload \(too big\)/.test(w)));
  assert.ok(r.warnings.some((w) => /search title and description would not save/.test(w)));
});

test('publishApproved hands a planned post\'s website settings, SEO fields and stored picture to the composer', async () => {
  _setPlanSchemaReady(true);
  const pool = fakePool((text) => {
    if (/FROM arion\.content_agent_output o/.test(text)) return [{
      output_id: OUT, site_id: null, content_type: 'blog_post', title: 'Winter lawn prep', body_markdown: '## Why\nBody',
      body_markdown_final: null, meta_description: 'The summary.', url_slug: 'winter-lawn-prep', review_status: 'approved',
      approved_at: new Date(), published_at: null, primary_keyword: 'winter lawn prep', plan_item_id: ITEM,
      featured_image_uri: `content-agent/${T}/${OUT}/featured.jpg`, featured_image_alt: 'A frosty lawn',
      planned_at: new Date('2026-11-03T16:00:00Z'), website_json: '{"category":"Lawn","tags":["winter","prep"],"slug":"winter-prep"}',
    }];
    if (/FROM arion\.site/.test(text)) return [{ site_id: 's', tenant_id: T, domain: 'acme.example', site_token_raw: 'x' }];
    return [];
  });
  let got;
  const out = await publishApproved({
    pool, tenantId: T, outputId: OUT, status: 'publish', env: { WEBSITE_SITE_NAME: 'arion' },
    now: () => Date.parse('2026-11-03T16:01:00Z'),
    guard: async () => ({ ok: true }),
    siteTerms: async () => ({ categories: [{ id: 5, name: 'Lawn', slug: 'lawn' }], tags: [{ id: 6, name: 'winter', slug: 'winter' }, { id: 7, name: 'prep', slug: 'prep' }] }),
    readImage: async ({ path }) => { assert.ok(path.endsWith('featured.jpg')); return { buffer: Buffer.from('jpg'), contentType: 'image/jpeg' }; },
    compose: async (a) => { got = a; return { ok: true, postId: 42, postUrl: 'https://acme.example/winter-prep/', landed: { settings: true, seo: true, image: true }, warnings: [] }; },
  });
  assert.equal(out.ok, true);
  assert.deepEqual(got.categories, ['Lawn']);
  assert.deepEqual(got.tags, ['winter', 'prep']);
  assert.equal(got.slug, 'winter-prep');
  assert.equal(got.excerpt, 'The summary.');
  assert.deepEqual(got.seo, { title: 'Winter lawn prep', description: 'The summary.', focusKeyword: 'winter lawn prep' });
  assert.equal(got.featuredImage.alt, 'A frosty lawn');
  assert.equal(got.featuredImage.dataBase64, Buffer.from('jpg').toString('base64'));
  assert.deepEqual(plannedWebsite({ website_json: '{"categories":["A","B"]}', url_slug: 's' }), { categories: ['A', 'B'], tags: [], slug: 's' });
});

test('the featured image: the draft\'s prompt plus the playbook\'s picture rules, never any text, cropped to 1200x630 or the playbook\'s size', async () => {
  assert.match(imageRulesFrom(LAYERS.knowledge.playbookMd), /Warm daylight photos of real work/);
  const prompt = buildImagePrompt({ coverPrompt: 'A frosty lawn at dawn.', title: 't', imageRules: 'Warm daylight.' });
  assert.ok(prompt.includes('A frosty lawn at dawn.') && prompt.includes('Warm daylight.') && /no text, no letters/i.test(prompt) && /no logos/.test(prompt));
  assert.deepEqual(sizeFrom({}), { width: 1200, height: 630 });
  assert.deepEqual(sizeFrom({ image_size: '1600x900' }), { width: 1600, height: 900 });
  const stored = [];
  const out = await makeFeaturedImage({
    pool: fakePool(() => [{ affected: 1 }]), tenantId: T, outputId: OUT, draft: { title: 'Winter', cover_image_prompt: 'A frosty lawn at dawn.' }, layers: LAYERS,
    deps: {
      meter: async (a) => ({ ok: true, result: (await a.runCall()).data }),
      generate: async () => ({ buffer: Buffer.from('png') }),
      crop: async (_b, size) => { assert.deepEqual(size, { width: 1200, height: 630 }); return Buffer.from('jpg'); },
      store: async (a) => { stored.push(a); return `content-agent/${T}/${OUT}/featured.jpg`; },
    },
  });
  assert.equal(out.ok, true);
  assert.equal(stored[0].name, 'featured.jpg');
  assert.equal(out.alt, 'A frosty lawn at dawn.');
  const failed = await makeFeaturedImage({ pool: fakePool(), tenantId: T, outputId: OUT, draft: {}, deps: { meter: async () => ({ ok: false, error: { code: 'insufficient_credits' } }) } });
  assert.equal(failed.ok, false);
  assert.match(failed.words, /couldn't be made/);
});

/* ── 5. The learning review ─────────────────────────────────────────────── */

const at = (iso) => ({ at: iso });
function posts(dayIsoList, value, label = null) { return dayIsoList.map((d) => ({ ...at(d), value, label })); }
// Tuesdays and Fridays of Oct/Nov 2026 at 10:00 Chicago (15:00Z).
const TUE = ['2026-09-01', '2026-09-08', '2026-09-15', '2026-09-22', '2026-09-29'].map((d) => `${d}T15:00:00Z`);
const FRI = ['2026-09-04', '2026-09-11', '2026-09-18', '2026-09-25', '2026-10-02'].map((d) => `${d}T15:00:00Z`);

test('the learning review needs at least 4 posts in each group, and a clear difference', () => {
  assert.equal(MIN_PER_GROUP, 4);
  const three = [...posts(TUE.slice(0, 3), 20), ...posts(FRI.slice(0, 3), 2)];
  assert.equal(findGroups(three).find((f) => f.dim === 'weekday'), undefined, 'three a group is too few');
  const four = [...posts(TUE.slice(0, 4), 20), ...posts(FRI.slice(0, 4), 2)];
  const day = findGroups(four).find((f) => f.dim === 'weekday');
  assert.ok(day, 'four a group with a clear gap is a finding');
  assert.equal(day.best.key, 'tue');
  assert.equal(day.best.n, 4);
  assert.equal(day.worst.key, 'fri');
  const close = [...posts(TUE.slice(0, 4), 10), ...posts(FRI.slice(0, 4), 9)];
  assert.equal(findGroups(close).find((f) => f.dim === 'weekday'), undefined, 'a small difference is not a finding');
});

test('too little data writes nothing; a clear finding is proposed through the platform with its evidence', async () => {
  const proposed = [];
  const base = { pool: fakePool(), tenantId: T, roleKey: 'arion.social', deps: { briefFor: async () => ({ ok: false }), timeZoneFor: async () => 'America/Chicago', knowledgeFor: async () => ({ ok: true, knowledge: { learnings_md: 'Older finding.' } }), propose: async (...a) => { proposed.push(a); return { ok: true }; } } };
  const few = await reviewRole({ ...base, deps: { ...base.deps, readResults: async () => ({ ok: true, metricWords: 'engagements', posts: posts(TUE.slice(0, 3), 5) }) } });
  assert.equal(few.outcome, 'not_enough');
  assert.equal(proposed.length, 0);
  const many = await reviewRole({ ...base, deps: { ...base.deps, readResults: async () => ({ ok: true, metricWords: 'engagements', posts: [...posts(TUE.slice(0, 4), 20), ...posts(FRI.slice(0, 4), 2)] }) } });
  assert.equal(many.outcome, 'proposed');
  const [tenantId, roleKey, payload] = proposed[0];
  assert.equal(tenantId, T);
  assert.equal(roleKey, 'arion.social');
  assert.equal(payload.kind, 'learnings');
  assert.ok(payload.body_md.startsWith('Older finding.'), 'what the owner had is kept');
  assert.match(payload.body_md, /Posts on Tuesday averaged 20 \(4 posts\); posts on Friday averaged 2 \(4 posts\)/);
  assert.equal(payload.evidence_json.sample_size, 8);
  assert.equal(payload.evidence_json.min_per_group, 4);
  const notStored = await reviewRole({ ...base, deps: { ...base.deps, propose: async () => ({ ok: false }), readResults: async () => ({ ok: true, metricWords: 'e', posts: [...posts(TUE.slice(0, 4), 20), ...posts(FRI.slice(0, 4), 2)] }) } });
  assert.equal(notStored.outcome, 'not_stored', 'a proposal that did not land is not reported as made');
});

/* ── 6. The setup read ──────────────────────────────────────────────────── */

test('the setup read returns a proposal and writes nothing; only blank profile fields; only the role\'s own settings', async () => {
  const pool = fakePool(() => { throw new Error('the setup read must not touch the database'); });
  const asked = [];
  const proposal = await readSetup({
    pool, tenantId: T, text: '# Our content process\nWe post How-To blogs on Tuesdays at 9am, 2 a week.',
    filename: 'IA_Content_Agent_Process_v1.md',
    deps: {
      briefFor: async () => ({ ok: true, brief: { version: 3, fields: { description: { set: true, value: 'Saved already.' }, targetAudience: { set: false } } } }),
      askForJson: async (a) => {
        asked.push(a);
        return { json: {
          profile: { description: 'From the doc', targetAudience: 'Small business owners', timeZone: 'Not/AZone', madeUp: 'x' },
          roles: {
            'arion.blog': { playbook_md: '## Schedule\nTuesdays at 9:00, 2 a week.', settings: { mode: 'review', posts_per_week: 2, run_day: 'Tuesday', run_time: '9am', post_days: ['tue'], channels: ['facebook'] } },
            'arion.social': { playbook_md: '## Social\nDaily.', settings: { posts_per_week: 9, post_time: '14:30', tone_facebook: 'friendly' } },
          },
          understood: ['You write How-To posts.'], missing: ['Which categories do you use?'],
        } };
      },
    },
  });
  assert.equal(pool.queries.length, 0, 'nothing read from or written to the database');
  assert.match(asked[0].userTurn, /IA_Content_Agent_Process_v1\.md/);
  assert.match(asked[0].userTurn, /How-To blogs on Tuesdays/);
  assert.deepEqual(proposal.profile, { targetAudience: 'Small business owners' }, 'a saved answer stands; nonsense and unknown names are dropped');
  assert.equal(proposal.roles['arion.blog'].playbook_md, '## Schedule\nTuesdays at 9:00, 2 a week.');
  assert.deepEqual(proposal.roles['arion.blog'].settings, { mode: 'review', posts_per_week: 2, run_day: 'tue', run_time: '09:00' });
  assert.deepEqual(proposal.roles['arion.social'].settings, { posts_per_week: 7, post_time: '14:30', tone_facebook: 'friendly' });
  assert.ok(proposal.missing.includes('Which categories do you use?'));
  assert.ok(proposal.missing.some((m) => /asks for 9 social posts a week/.test(m)));
  assert.deepEqual(proposal.understood, ['You write How-To posts.']);
});

test('the setup read refuses when it cannot tell which details are blank, or has nothing to read', async () => {
  await assert.rejects(readSetup({ pool: fakePool(), tenantId: T, text: '', deps: { briefFor: async () => ({ ok: true, brief: {} }) } }), (e) => e.status === 400);
  await assert.rejects(readSetup({ pool: fakePool(), tenantId: T, text: 'doc', deps: { briefFor: async () => ({ ok: false }) } }), (e) => e.code === 'brief_unreadable');
  assert.deepEqual(blankProfileOnly({ description: 'x' }, { fields: { description: { set: true, value: 'y' } } }), {});
  assert.deepEqual(cleanSettings('arion.blog', { post_time: '10:00' }).settings, {}, 'post_time is not a blog setting');
});

/* ── The plan's checks, the Needs you row, the routes' pure parts ──────── */

test('the plan keeps only rows in the month, ahead of now, on the playbook\'s days, not already covered, not twice', () => {
  const now = Date.parse('2026-10-26T12:00:00Z');
  const { items, dropped } = checkPlan([
    { date: '2026-11-03', time: '10:00', label: 'How-To', topic: 'Winter prep', keyword: 'winter lawn prep', website: { category: 'Lawn', tags: ['winter'] } },
    { date: '2026-12-01', time: '10:00', topic: 'x', keyword: 'december' },
    { date: '2026-11-06', time: '10:00', topic: 'Friday', keyword: 'friday topic' },
    { date: '2026-11-10', time: '10:00', topic: 'Aeration again', keyword: 'fall aeration' },
    { date: '2026-11-17', time: '10:00', topic: 'Again', keyword: 'winter lawn prep' },
    { date: '2026-11-24', topic: '', keyword: 'empty' },
  ], { roleKey: 'arion.blog', month: '2026-11', timeZone: 'America/Chicago', settings: { post_days: ['tue'] }, covered: LAYERS.covered, now });
  assert.equal(items.length, 1);
  assert.equal(items[0].planned_at, '2026-11-03T16:00:00.000Z', '10:00 on the business\'s clock, stored as UTC');
  assert.deepEqual(items[0].website, { category: 'Lawn', tags: ['winter'], author: null, slug: null });
  assert.deepEqual(items[0].channels, ['website']);
  assert.equal(dropped.length, 5);
  assert.ok(dropped.some((d) => /already covered/.test(d)));
  assert.ok(dropped.some((d) => /doesn't post on that day/.test(d)));
  assert.equal(alreadyCovered('why we mulch leaves', LAYERS.covered), true, 'a website post\'s title counts');
  assert.equal(localToUtc('America/Chicago', '2026-07-01', '10:00'), '2026-07-01T15:00:00.000Z', 'summer time');
  const social = checkPlan([{ date: '2026-11-04', time: '12:00', topic: 't', keyword: 'k', channels: ['Instagram', 'myspace'] }], { roleKey: 'arion.social', month: '2026-11', timeZone: 'America/Chicago', now });
  assert.deepEqual(social.items[0].channels, ['instagram']);
});

test('Needs you: a planned draft carries row.plan (date, label, channels, website, picture, time zone) and goes out on its date', () => {
  const env = { PLATFORM_INTERNAL_TOKEN: 'k' };
  const row = {
    output_id: OUT, content_type: 'blog_post', review_status: 'pending', plan_item_id: ITEM,
    plan_planned_at: new Date('2026-11-03T16:00:00Z'), plan_label: 'How-To', plan_channels_json: '["website"]',
    plan_website_json: '{"category":"Lawn","tags":["winter"]}', featured_image_uri: 'content-agent/x', featured_image_alt: 'A frosty lawn',
  };
  const plan = planOf(row, 'America/Chicago', env);
  assert.equal(plan.planned_at, '2026-11-03T16:00:00.000Z');
  assert.equal(plan.label, 'How-To');
  assert.deepEqual(plan.channels, ['website']);
  assert.deepEqual(plan.website, { category: 'Lawn', tags: ['winter'] });
  assert.equal(plan.time_zone, 'America/Chicago');
  assert.equal(plan.featured_image.alt, 'A frosty lawn');
  assert.ok(plan.featured_image.url.startsWith(`/public/content-image/${OUT}/`));
  assert.equal(contentDecide(row).approve.when, 'planned', 'no time to pick');
  // Approved and waiting for its date: no button, not in Needs you.
  const approved = { ...row, review_status: 'approved', plan_planned_at: new Date(Date.now() + 86_400_000) };
  assert.deepEqual(contentDecide(approved), {});
  assert.match(normaliseContentRow(approved, { timeZone: 'America/Chicago' }).status_label, /^Approved\. It goes on your website on /);
  // Its moment passed and the publish failed: the reason, and Try again.
  const failed = { ...approved, plan_planned_at: new Date(Date.now() - 3600_000), plan_error: 'Your website refused it.' };
  assert.equal(contentDecide(failed).publish.label, 'Try again now');
  // An unplanned draft is unchanged.
  assert.equal(planOf({ output_id: OUT }), null);
  assert.equal(contentDecide({ output_id: OUT, content_type: 'blog_post', review_status: 'approved' }).publish.label, 'Put it on your website');
});

test('the picture address is signed: only the address this API handed out opens it', () => {
  const env = { PLATFORM_INTERNAL_TOKEN: 'k' };
  const sig = signImage(OUT, env);
  assert.equal(imageSignatureOk(OUT, sig, env), true);
  assert.equal(imageSignatureOk(OUT, '0'.repeat(32), env), false);
  assert.equal(imageSignatureOk(ITEM, sig, env), false);
  assert.equal(imagePath(OUT, false, env), null);
  assert.equal(signImage(OUT, {}), null, 'no key, no address');
});

test('PATCH reads only its own fields; a planned social goes at its moment (never earlier), on its channels', () => {
  const now = Date.parse('2026-10-26T12:00:00Z');
  assert.deepEqual(readPatch({ topic: ' New ', planned_at: '2026-11-04T16:00:00Z', other: 1 }, now).fields, { topic: 'New', planned_at: '2026-11-04T16:00:00.000Z' });
  assert.match(readPatch({ planned_at: '2026-10-26T12:10:00Z' }, now).error, /still ahead/);
  assert.match(readPatch({ keyword: '' }, now).error, /can't be empty/);
  assert.equal(readPatch({ remove: true }, now).remove, true);
  assert.equal(plannedSocialTime('2026-11-04T16:00:00Z', now), '2026-11-04T16:00:00.000Z');
  assert.equal(plannedSocialTime('2026-10-01T16:00:00Z', now), new Date(now + 120_000).toISOString(), 'a late approval goes in two minutes');
  assert.deepEqual(plannedChannels('["website","facebook","Instagram"]'), ['facebook', 'instagram']);
});

test('the website\'s own posts: the public list paged with names, the scheduled ones from the plugin, cached for an hour', async () => {
  _resetSitePostsCache();
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    const body = /\/posts/.test(url)
      ? [{ id: 1, date_gmt: '2026-10-01T14:00:00', title: { rendered: 'Why we mulch &amp; rake' }, link: 'https://acme.example/why/', categories: [3], tags: [7] },
        { id: 2, date_gmt: '2026-09-01T14:00:00', title: { rendered: 'Off site' }, link: 'https://elsewhere.example/x/', categories: [], tags: [] }]
      : /categories/.test(url) ? [{ id: 3, name: 'Lawn' }] : [{ id: 7, name: 'leaves' }];
    return { ok: true, status: 200, headers: { get: () => '1' }, json: async () => body };
  };
  const deps = { fetchImpl, pickSite: async () => ({ domain: 'acme.example', site_token_raw: 't' }), fetchPages: async () => ({ ok: true, data: { pages: [{ page_id: 9, type: 'post', status: 'future', title: 'Coming soon' }] } }) };
  const out = await readSitePosts(fakePool(), T, deps);
  assert.equal(out.ok, true);
  assert.ok(urls[0].startsWith('https://acme.example/wp-json/wp/v2/posts?status=publish&per_page=100&page=1&_fields=id,date_gmt,title,link,categories,tags'));
  const mulch = out.posts.find((p) => p.id === 1);
  assert.deepEqual(mulch, { id: 1, date: '2026-10-01T14:00:00.000Z', title: 'Why we mulch & rake', url: 'https://acme.example/why/', categories: ['Lawn'], tags: ['leaves'], status: 'publish' });
  assert.equal(out.posts.find((p) => p.id === 2).url, null, 'an address off the site is not a link');
  assert.ok(out.posts.some((p) => p.status === 'future' && p.title === 'Coming soon'));
  const n = urls.length;
  await readSitePosts(fakePool(), T, deps);
  assert.equal(urls.length, n, 'the second read inside the hour is the cache');
  _resetSitePostsCache();
  const broken = await readSitePosts(fakePool(), T, { ...deps, fetchImpl: async () => ({ ok: false, status: 500 }) });
  assert.equal(broken.ok, false, 'a site that could not be read never reads as "no posts"');
});

test('a category or tag written with its website id ("194 SEO and Digital Presence") reads as its name', async () => {
  const { termName } = await import('../lib/contentAgent/publisher.js');
  assert.equal(termName('194 SEO and Digital Presence'), 'SEO and Digital Presence');
  assert.equal(termName('201 arion'), 'arion');
  assert.equal(termName("183 Brandon's Take"), "Brandon's Take");
  assert.equal(termName('How-To and Resources'), 'How-To and Resources');
});

test("planned terms are matched to the website's own (id, slug or name); a term the site lacks is left off, never made", async () => {
  const { matchTerms } = await import('../lib/contentPlan/siteTerms.js');
  const cats = [{ id: 194, name: 'SEO &amp; Digital Presence', slug: 'seo-digital-presence' }, { id: 184, name: 'How-To &amp; Resources', slug: 'how-to-resources' }, { id: 183, name: "Brandon's Take", slug: 'brandons-take' }];
  const tags = [{ id: 201, name: 'ARION', slug: 'arion' }, { id: 193, name: 'SEO Intelligence Series', slug: 'seo-intelligence-series' }, { id: 189, name: 'how-to', slug: 'how-to' }];
  assert.deepEqual(matchTerms(['194 SEO and Digital Presence'], cats), { names: ['SEO & Digital Presence'], missing: [] });
  assert.deepEqual(matchTerms(['How-To and Resources'], cats).names, ['How-To & Resources'], 'and vs & by name');
  assert.deepEqual(matchTerms(["183 Brandon's Take"], cats).names, ["Brandon's Take"]);
  assert.deepEqual(matchTerms(['201 arion', 'seo-intelligence-series', '189 how-to'], tags).names, ['ARION', 'SEO Intelligence Series', 'how-to']);
  assert.deepEqual(matchTerms(['Newsletter'], cats), { names: [], missing: ['Newsletter'] });
});

test('the publisher sends only the website names; an unreadable list sends none and says so', async () => {
  const pub = await import('../lib/contentAgent/publisher.js');
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../lib/contentAgent/publisher.js', import.meta.url), 'utf8'), /const terms = await siteTerms\(site\);[\s\S]*if \(!terms\) \{[\s\S]*extras\.categories = \[\];/);
  assert.equal(typeof pub.publishApproved, 'function');
});

test('Make the picture again: only a planned blog draft not yet on the website', async () => {
  const { makeContentPlanRouter } = await import('../routes/arion/contentPlan.js');
  const rows = {
    'aaaaaaaa-0000-0000-0000-000000000001': { title: 'T', cover_image_prompt: 'c', content_type: 'blog_post', plan_item_id: 'p', published_at: null },
    'aaaaaaaa-0000-0000-0000-000000000002': { title: 'T', cover_image_prompt: 'c', content_type: 'blog_post', plan_item_id: null, published_at: null },
    'aaaaaaaa-0000-0000-0000-000000000003': { title: 'T', cover_image_prompt: 'c', content_type: 'blog_post', plan_item_id: 'p', published_at: new Date() },
  };
  const pool = { request() { const ins = {}; const r = { input(k, _t, v) { ins[k] = v; return r; }, async query(q) { if (/COL_LENGTH|OBJECT_ID/.test(q)) return { recordset: [{ ok: 1, c: 1 }] }; return { recordset: rows[ins.o] ? [rows[ins.o]] : [] }; } }; return r; } };
  let made = 0;
  const router = makeContentPlanRouter({ getPool: async () => pool, deps: { planSchemaReady: async () => true, loadLayers: async () => null, makeFeaturedImage: async () => { made += 1; return { ok: true, alt: 'a' }; } } });
  const layer = router.stack.find((l) => l.route?.path === '/content-plan/output/:outputId/image');
  const call = async (id) => { const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } }; await layer.route.stack[0].handle({ params: { outputId: id }, tenant: { tenantId: 't' } }, res); return res; };
  const ok = await call('aaaaaaaa-0000-0000-0000-000000000001');
  assert.equal(ok.code, 200);
  assert.equal(made, 1);
  assert.equal((await call('aaaaaaaa-0000-0000-0000-000000000002')).code, 404, 'an unplanned draft is not this door');
  assert.equal((await call('aaaaaaaa-0000-0000-0000-000000000003')).code, 409, 'a published post keeps its picture');
  assert.equal(made, 1, 'no picture made for either');
});

test('the featured image is cropped to its exact size with sharp (no browser), centered, as a JPEG', async () => {
  const { cropCover } = await import('../lib/contentPlan/featuredImage.js');
  const sharpMod = await import('file:///C:/dev/iadm/rel-lumen/node_modules/sharp/lib/index.js').catch(() => null);
  if (!sharpMod) return; // sharp not on this machine: the crop runs on the server's Linux build
  const sharp = sharpMod.default || sharpMod;
  const src = await sharp({ create: { width: 1536, height: 1024, channels: 3, background: { r: 10, g: 80, b: 120 } } }).png().toBuffer();
  const out = await cropCover(src, { width: 1200, height: 630 }, { load: async () => sharpMod });
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.deepEqual([meta.width, meta.height], [1200, 630]);
});

test('a kept draft\'s keyword gap reaches the Needs you card in words', async () => {
  const { normaliseContentRow } = await import('../lib/agents/activity.js');
  const row = { output_id: 'o1', review_status: 'pending', content_type: 'blog_post', title: 'T', primary_keyword: 'k',
    decision_rule_flags_json: JSON.stringify([{ rule: 'keyword_placement', detail: 'The keyword "k" is not in: a subheading.' }, { rule: 'other', detail: 'x' }]) };
  const out = normaliseContentRow(row);
  // Said in plain words with what to do and why (agent output r4, 9 Dec 2026).
  assert.equal(out.detail.check_notes.length, 1);
  assert.match(out.detail.check_notes[0], /The search phrase "k" is missing from a subheading\. Search engines and readers use it/);
});

test("the featured image's address is absolute on ARION's public address (the Portal shows it from its own domain)", async () => {
  const { imagePath } = await import('../lib/contentPlan/imageLink.js');
  const id = 'e5253aac-f142-4185-aca0-3f16fcd815cd';
  const env = { CONTENT_IMAGE_LINK_KEY: 'k', ARION_PUBLIC_BASE_URL: 'https://arion.example/' };
  assert.match(imagePath(id, true, env), /^https:\/\/arion\.example\/public\/content-image\/e5253aac-f142-4185-aca0-3f16fcd815cd\/[0-9a-f]{32}\.jpg$/);
  assert.equal(imagePath(id, false, env), null);
});

test('a social plan only uses connected accounts; a post that only goes to an unconnected one is left out with the reason', async () => {
  const { checkPlan } = await import('../lib/contentPlan/planner.js');
  const raw = [
    { date: '2026-11-03', time: '12:00', topic: 'A', keyword: 'alpha topic', channels: ['facebook', 'instagram', 'linkedin'] },
    { date: '2026-11-05', time: '08:30', topic: 'B', keyword: 'beta topic', channels: ['linkedin'] },
  ];
  const out = checkPlan(raw, { roleKey: 'arion.social', month: '2026-11', timeZone: 'America/Chicago', now: Date.parse('2026-10-27T00:00:00Z'), connected: ['facebook', 'instagram'] });
  assert.deepEqual(out.items.map((i) => i.channels), [['facebook', 'instagram']]);
  assert.ok(out.dropped.some((d) => /only goes to LinkedIn, which isn't connected/.test(d)));
  const unread = checkPlan(raw, { roleKey: 'arion.social', month: '2026-11', timeZone: 'America/Chicago', now: Date.parse('2026-10-27T00:00:00Z'), connected: null });
  assert.equal(unread.items.length, 2, 'an unreadable list filters nothing');
});

test('a month plan in the next two weeks quiets the weekly run; none, or unreadable, lets it run', async () => {
  const { planCovers, PLAN_COVERS_WORDS } = await import('../lib/contentAgent/tick.js');
  const pool = (rows, boom = false) => ({ request() { const r = { input() { return r; }, async query() { if (boom) throw new Error('x'); return { recordset: rows }; } }; return r; } });
  assert.equal(await planCovers(pool([{ hit: 1 }]), 't', 'arion.blog'), true);
  assert.equal(await planCovers(pool([]), 't', 'arion.blog'), false);
  assert.equal(await planCovers(pool([], true), 't', 'arion.blog'), false);
  assert.match(PLAN_COVERS_WORDS, /month plan covers/);
  const src = (await import('node:fs')).readFileSync(new URL('../lib/contentAgent/tick.js', import.meta.url), 'utf8');
  assert.match(src, /if \(!ownerAsk && await planCovers\(pool, tenantId, job\.key\)\)/);
});

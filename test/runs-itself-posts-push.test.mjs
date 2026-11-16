// test/runs-itself-posts-push.test.mjs - Runs itself (9 Nov 2026): "2 posts are ready
// for your OK" on the owner's phone (lib/contentAgent/postsPush.js), the client for
// platform-api POST /internal/push/topic (lib/pushTopic.js), the hooks where posts come
// to wait (runRole, the month plan's writer, the weekly tick), and "New Google review:
// N stars" from the Reviews intake (lib/reviewPush.js). Every door is a fake here.

import test from 'node:test';
import assert from 'node:assert/strict';

import { pushTopic, isTransient, TOPIC_ROUTE } from '../lib/pushTopic.js';
import {
  notifyPostsWaiting, postsTitle, postsBody, postsUrl, postsNotice, kindOf, POSTS_OUTCOME, CLAIM_PREFIX, readWaitingPosts,
} from '../lib/contentAgent/postsPush.js';
import { draftInBackground } from '../lib/roles/runRole.js';
import { enqueue, _resetBatches } from '../lib/contentPlan/writer.js';
import { runTick } from '../lib/contentAgent/tick.js';
import { notifyNewReview, reviewTitle, reviewBody, isRecent, REVIEWS_URL } from '../lib/reviewPush.js';
import { runReviewReplyTick } from '../lib/gbpReplyRunner.js';
import { fakeJobsOn, fakeBriefFor } from './helpers/team-job-fakes.mjs';
import { ALLOW_ALL } from './helpers/feature-fakes.mjs';

const T = 'a1111111-1111-4111-8111-111111111111';
const O = (n) => `d444444${n}-4444-4444-8444-444444444444`;
const I = (n) => `c333333${n}-3333-4333-8333-333333333333`;
const ENV = { PLATFORM_API_URL: 'https://platform.test/', PLATFORM_INTERNAL_TOKEN: 'tok' };

const BLOG = (n) => ({ output_id: O(n), content_type: 'blog_post', job_key: 'arion.blog', channels_json: null });
const LINKEDIN = (n) => ({ output_id: O(n), content_type: 'social_post', job_key: 'arion.social', channels_json: '["linkedin"]' });

/** A pool holding the claim table (arion.content_finished_notice) and the waiting drafts. */
function claimPool({ waiting = [], insertError = null } = {}) {
  const queries = [];
  const claims = new Map();
  const pool = {
    queries, claims, waiting,
    request() {
      const params = {};
      const req = {
        input(n, _t, v) { params[n] = v; return req; },
        async query(text) {
          queries.push({ text, params: { ...params } });
          if (/INSERT INTO arion\.content_finished_notice/.test(text)) {
            if (insertError) throw insertError;
            if (claims.has(params.k)) throw Object.assign(new Error('dup'), { number: 2627 });
            claims.set(params.k, { ...params });
            return { recordset: [], rowsAffected: [1] };
          }
          if (/DELETE FROM arion\.content_finished_notice/.test(text)) { claims.delete(params.k); return { recordset: [] }; }
          if (/SELECT notice_key FROM arion\.content_finished_notice/.test(text)) {
            return { recordset: [...claims.keys()].filter((k) => k.startsWith('posts_push:')).map((k) => ({ notice_key: k })) };
          }
          if (/FROM arion\.content_agent_output o/.test(text)) return { recordset: pool.waiting };
          return { recordset: [] };
        },
      };
      return req;
    },
  };
  return pool;
}

/** A fake push door: records each notice and answers `answer`. */
function door(answer = { ok: true, status: 200, reason: null, sent: 1, total: 1, skipped_off: 0 }) {
  const sent = [];
  const fn = async (n) => { sent.push(n); return typeof answer === 'function' ? answer(n) : answer; };
  return { sent, fn };
}

/* ── the client: POST /internal/push/topic ─────────────────────────────── */

test('pushTopic posts the contract to platform-api with the internal token and reads the counts', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { status: 200, json: async () => ({ ok: true, sent: 2, removed: 1, failed: 0, total: 3, skipped_off: 1 }) };
  };
  const out = await pushTopic({ tenantId: T, topic: 'posts', title: 'Hi', body: 'There', url: '/app/x', tag: 'posts-x' }, { env: ENV, fetchImpl });
  assert.deepEqual(out, { ok: true, status: 200, reason: null, sent: 2, removed: 1, failed: 0, total: 3, skipped_off: 1 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://platform.test${TOPIC_ROUTE}`, 'trailing slash stripped');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['x-internal-token'], 'tok');
  assert.deepEqual(JSON.parse(calls[0].init.body), { tenant_id: T, topic: 'posts', title: 'Hi', body: 'There', url: '/app/x', tag: 'posts-x' });
});

test('MUTATION guard: pushTopic never throws and names every failure; nothing configured = nothing sent', async () => {
  let called = 0;
  const fetchImpl = async () => { called += 1; return { status: 200, json: async () => ({}) }; };
  assert.equal((await pushTopic({ tenantId: T, topic: 'posts', title: 'x' }, { env: {}, fetchImpl })).reason, 'push_not_configured');
  assert.equal((await pushTopic({ tenantId: T, topic: 'news', title: 'x' }, { env: ENV, fetchImpl })).reason, 'bad_topic');
  assert.equal(called, 0, 'neither reached platform-api');
  const r503 = await pushTopic({ tenantId: T, topic: 'posts', title: 'x' }, { env: ENV, fetchImpl: async () => ({ status: 503, json: async () => ({ error: 'vapid_not_configured' }) }) });
  assert.equal(r503.ok, false);
  assert.equal(r503.reason, 'push_unavailable_on_platform');
  assert.equal(isTransient(r503), true);
  const r400 = await pushTopic({ tenantId: T, topic: 'posts', title: 'x' }, { env: ENV, fetchImpl: async () => ({ status: 400, json: async () => ({ error: 'bad' }) }) });
  assert.equal(r400.reason, 'push_refused');
  assert.equal(isTransient(r400), false, 'a refusal is not tried again');
  const down = await pushTopic({ tenantId: T, topic: 'posts', title: 'x' }, { env: ENV, fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(down.ok, false);
  assert.equal(down.reason, 'push_unreachable');
  assert.equal(isTransient(down), true);
  assert.equal(isTransient({ ok: true, status: 200 }), false);
});

/* ── the words (the mockup's first phone) ──────────────────────────────── */

test('the words are the mockup\'s: "N posts are ready for your OK" and what they are', () => {
  assert.equal(postsTitle(1), '1 post is ready for your OK');
  assert.equal(postsTitle(2), '2 posts are ready for your OK');
  assert.equal(postsBody([BLOG(1), LINKEDIN(2)]), 'A blog post and a LinkedIn post, written with you in mind. Tap to read and approve.');
  assert.equal(postsBody([LINKEDIN(2), BLOG(1)]), 'A blog post and a LinkedIn post, written with you in mind. Tap to read and approve.', 'blog first');
  assert.equal(postsBody([BLOG(1), BLOG(2), { ...LINKEDIN(3), channels_json: '["instagram"]' }]),
    '2 blog posts and an Instagram post, written with you in mind. Tap to read and approve.');
  assert.equal(postsBody([{ ...LINKEDIN(1), channels_json: '["facebook","linkedin"]' }]),
    'A social post, written with you in mind. Tap to read and approve.', 'more than one channel = a social post');
  assert.deepEqual(kindOf({ content_type: 'social_carousel', channels_json: '["x"]' }), ['X post', 'X posts']);
  assert.equal(postsBody([{ content_type: 'social_post', channels_json: '["x"]' }]), 'An X post, written with you in mind. Tap to read and approve.');
  assert.doesNotMatch(postsBody([BLOG(1), LINKEDIN(2)]), /—/, 'no em dashes');
});

test('a tap opens where the posts wait: the role\'s Needs you, or Workflows > Needs you from ARION when both roles wait', () => {
  assert.equal(postsUrl([BLOG(1)]), '/app/services/argus_agent_arion?role=arion.blog');
  assert.equal(postsUrl([LINKEDIN(1), LINKEDIN(2)]), '/app/services/argus_agent_arion?role=arion.social');
  assert.equal(postsUrl([{ output_id: O(1), content_type: 'social_post', job_key: null }]), '/app/services/argus_agent_arion?role=arion.social', 'an old draft with no role: its type says');
  assert.equal(postsUrl([BLOG(1), LINKEDIN(2)]), '/app/services/argus_workflows?tab=needs-you&from=arion');
  const n = postsNotice(T.toUpperCase(), [BLOG(1)]);
  assert.equal(n.topic, 'posts');
  assert.equal(n.tag, `posts-${T}`, 'one tag per business: a newer one replaces the older');
  assert.ok(n.url.startsWith('/'), 'a Portal path');
});

/* ── once per post, counting everything that waits ─────────────────────── */

test('MUTATION guard: posts that wait are pushed ONCE; a later call with nothing new pushes nothing; a new post pushes the full count', async () => {
  const pool = claimPool({ waiting: [BLOG(1), LINKEDIN(2)] });
  const d = door();
  const first = await notifyPostsWaiting({ pool, tenantId: T, env: ENV, deps: { pushTopic: d.fn } });
  assert.equal(first.outcome, POSTS_OUTCOME.PUSHED);
  assert.equal(d.sent.length, 1);
  assert.equal(d.sent[0].title, '2 posts are ready for your OK');
  assert.equal(d.sent[0].body, 'A blog post and a LinkedIn post, written with you in mind. Tap to read and approve.');
  assert.equal(pool.claims.size, 2);
  assert.ok(pool.claims.has(`${CLAIM_PREFIX}${O(1)}`));

  const again = await notifyPostsWaiting({ pool, tenantId: T, env: ENV, deps: { pushTopic: d.fn } });
  assert.equal(again.outcome, POSTS_OUTCOME.ALREADY_PUSHED);
  assert.equal(d.sent.length, 1, 'the same hold never pushes twice');

  pool.waiting.push(BLOG(3));
  const more = await notifyPostsWaiting({ pool, tenantId: T, env: ENV, deps: { pushTopic: d.fn } });
  assert.equal(more.outcome, POSTS_OUTCOME.PUSHED);
  assert.equal(more.fresh, 1);
  assert.equal(d.sent[1].title, '3 posts are ready for your OK', 'counts every post still waiting');
});

test('MUTATION guard: both locks hold on their own: a post already claimed is not claimed again, and a claim the key refuses is not fresh', async () => {
  // The read of what was pushed says O(1) was: no INSERT is tried for it.
  const pool = claimPool({ waiting: [BLOG(1), LINKEDIN(2)] });
  const d = door();
  await notifyPostsWaiting({ pool, tenantId: T, env: ENV, deps: { pushTopic: d.fn, readPushed: async () => new Set([O(1)]) } });
  const inserts = pool.queries.filter((q) => /INSERT INTO arion\.content_finished_notice/.test(q.text)).map((q) => q.params.k);
  assert.deepEqual(inserts, [`${CLAIM_PREFIX}${O(2)}`]);
  // The read misses a claim another call wrote a moment ago: the key refuses it, nothing is pushed.
  const raced = claimPool({ waiting: [BLOG(1)] });
  raced.claims.set(`${CLAIM_PREFIX}${O(1)}`, {});
  const d2 = door();
  const r = await notifyPostsWaiting({ pool: raced, tenantId: T, env: ENV, deps: { pushTopic: d2.fn, readPushed: async () => new Set() } });
  assert.equal(r.outcome, POSTS_OUTCOME.ALREADY_PUSHED);
  assert.equal(d2.sent.length, 0);
});

test('nothing waiting: nothing claimed, nothing pushed; no platform door on this host: nothing read', async () => {
  const pool = claimPool({ waiting: [] });
  const d = door();
  assert.equal((await notifyPostsWaiting({ pool, tenantId: T, env: ENV, deps: { pushTopic: d.fn } })).outcome, POSTS_OUTCOME.NOTHING_WAITING);
  assert.equal(d.sent.length, 0);
  const quiet = claimPool({ waiting: [BLOG(1)] });
  assert.equal((await notifyPostsWaiting({ pool: quiet, tenantId: T, env: {} })).outcome, POSTS_OUTCOME.NOT_CONFIGURED);
  assert.equal(quiet.queries.length, 0);
});

test('MUTATION guard: a push that did not get through gives its claims back (tried again later); a refusal keeps them', async () => {
  const pool = claimPool({ waiting: [BLOG(1)] });
  const down = door({ ok: false, status: 0, reason: 'push_unreachable' });
  const r = await notifyPostsWaiting({ pool, tenantId: T, env: ENV, deps: { pushTopic: down.fn } });
  assert.equal(r.outcome, POSTS_OUTCOME.PUSH_FAILED);
  assert.equal(r.reason, 'push_unreachable', 'the reason is returned, not swallowed');
  assert.equal(pool.claims.size, 0);
  const up = door();
  assert.equal((await notifyPostsWaiting({ pool, tenantId: T, env: ENV, deps: { pushTopic: up.fn } })).outcome, POSTS_OUTCOME.PUSHED);

  const refused = claimPool({ waiting: [BLOG(1)] });
  const no = door({ ok: false, status: 400, reason: 'push_refused' });
  assert.equal((await notifyPostsWaiting({ pool: refused, tenantId: T, env: ENV, deps: { pushTopic: no.fn } })).outcome, POSTS_OUTCOME.PUSH_FAILED);
  assert.equal(refused.claims.size, 1, 'a refusal is not sent again and again');
});

test('MUTATION guard: a claim that cannot be written pushes nothing', async () => {
  const pool = claimPool({ waiting: [BLOG(1)], insertError: new Error("Invalid object name 'arion.content_finished_notice'") });
  const d = door();
  assert.equal((await notifyPostsWaiting({ pool, tenantId: T, env: ENV, deps: { pushTopic: d.fn } })).outcome, POSTS_OUTCOME.CLAIM_UNAVAILABLE);
  assert.equal(d.sent.length, 0);
});

test('the waiting posts are read the way Needs you reads them: pending or escalated, not approved or out, blog and social only', async () => {
  const pool = claimPool({ waiting: [BLOG(1)] });
  await notifyPostsWaiting({ pool, tenantId: T, env: ENV, deps: { pushTopic: door().fn } });
  const read = pool.queries.find((q) => /FROM arion\.content_agent_output o/.test(q.text));
  assert.match(read.text, /review_status IN \('pending','escalated'\)/);
  assert.match(read.text, /approved_at IS NULL AND o\.published_at IS NULL/);
  // A reel (IDA runs your social media, 16 Nov 2026) waits like any other social post.
  assert.match(read.text, /content_type IN \(@ty0, @ty1, @ty2, @ty3\)/);
  assert.deepEqual([read.params.ty0, read.params.ty1, read.params.ty2, read.params.ty3], ['blog_post', 'social_post', 'social_carousel', 'social_reel']);
});

test('MUTATION guard: a database without the month plan still counts its waiting posts; any other failure is not hidden', async () => {
  const seen = [];
  const pool = (fail) => ({
    request() {
      const r = { input() { return r; }, async query(text) {
        seen.push(text);
        if (/content_plan_item/.test(text)) throw new Error(fail);
        return { recordset: [{ output_id: O(1), content_type: 'social_post', job_key: 'arion.social', channels_json: null }] };
      } };
      return r;
    },
  });
  const rows = await readWaitingPosts(pool("Invalid object name 'arion.content_plan_item'."), T);
  assert.equal(rows.length, 1);
  assert.equal(seen.length, 2);
  assert.doesNotMatch(seen[1], /content_plan_item/);
  assert.match(seen[1], /NULL AS channels_json/);
  await assert.rejects(() => readWaitingPosts(pool('Login failed'), T), /Login failed/);
});

/* ── the hooks ─────────────────────────────────────────────────────────── */

function roleCtx({ chat = false, notifyPosts } = {}) {
  return {
    pool: {}, tenantId: T, flowRunId: 'f1', nodeId: 'n1', chat, roleKeys: ['arion.blog'],
    deps: { notifyPosts },
  };
}
const fakeHolds = () => ({
  creditsSince: async () => 0,
  markDone: async () => {},
  markPending: async () => {},
  markOnce: async () => {},
  dropHold: async () => {},
  wakeFlow: async () => ({ resumed: true }),
});
const nothingRunner = { agentKey: 'arion', words: { nothing: 'Nothing to write.' }, draft: async () => ({ refs: [] }) };
const failingRunner = { agentKey: 'arion', words: { nothing: 'x' }, draft: async () => ({ fail: { error: 'e', message: 'm', retry: true } }) };

test('MUTATION guard: a role run tells the phone after its draft; never for Ask ARGUS, never for a draft that stopped', async () => {
  const calls = [];
  const notifyPosts = async (a) => { calls.push(a); return { outcome: 'pushed' }; };
  await draftInBackground(roleCtx({ notifyPosts }), nothingRunner, fakeHolds(), 7);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tenantId, T);
  assert.equal(calls[0].source, 'run');
  await draftInBackground(roleCtx({ chat: true, notifyPosts }), nothingRunner, fakeHolds(), 7);
  assert.equal(calls.length, 1, 'the owner is in the chat');
  await draftInBackground(roleCtx({ notifyPosts }), failingRunner, fakeHolds(), 7);
  assert.equal(calls.length, 1, 'a stopped draft left nothing new');
});

test('a posts notification that throws never fails the role run', async () => {
  const answer = await draftInBackground(roleCtx({ notifyPosts: async () => { throw new Error('boom'); } }), nothingRunner, fakeHolds(), 7);
  assert.equal(answer.ok, true);
  assert.equal(answer.outcome, 'nothing');
});

function planPool() {
  const pool = claimPool();
  const base = pool.request.bind(pool);
  pool.request = () => {
    const r = base();
    const q = r.query;
    const params = {};
    const input = r.input;
    r.input = (n, t, v) => { params[n] = v; input(n, t, v); return r; };
    r.query = async (text) => {
      if (/SET status = 'drafting'/.test(text)) return { recordset: [{ affected: 1 }] };
      if (/FROM arion\.content_plan_item i\s+LEFT JOIN/.test(text)) {
        return { recordset: [{ item_id: params.id, tenant_id: T, role_key: 'arion.social', plan_month: '2026-11', planned_at: new Date('2026-11-03T16:00:00Z'),
          content_type: 'social_post', label: 'Tip', topic: 'Leaves', keyword: 'leaves', brief: 'b', channels_json: '["facebook"]', status: 'drafting' }] };
      }
      if (/@@ROWCOUNT AS affected/.test(text)) return { recordset: [{ affected: 1 }] };
      return q(text);
    };
    return r;
  };
  return pool;
}

test('the month plan\'s batch tells the phone once, after its last row, beside the email', async () => {
  _resetBatches();
  const pool = planPool();
  let written = 0;
  const order = [];
  const deps = {
    env: {},
    briefFor: async () => ({ ok: true, brief: { version: 1, fields: { services: { set: true, value: ['Mowing'] } } } }),
    jobsOn: async () => ({ ok: true, on: new Map([[T.toUpperCase(), new Map([['arion.social', { playbook: { version: 1, def: (await import('./helpers/team-job-fakes.mjs')).STARTERS['arion.social'] } }]])]]) }),
    loadLayers: async () => ({ knowledge: { ok: true, playbookMd: '' }, timeZone: 'America/Chicago' }),
    runCycle: async () => { written += 1; return { status: 'completed', drafted: 1, outputIds: [O(written)], alerts: [] }; },
    makeFeaturedImage: async () => ({ ok: true }),
    notifyFinished: async () => { order.push('email'); return { outcome: 'sent' }; },
    notifyPosts: async (a) => { order.push(`push:${a.source}:${written}`); return { outcome: 'pushed' }; },
  };
  await enqueue(pool, T, [I(1), I(2)], deps);
  assert.deepEqual(order, ['email', 'push:plan:2']);

  // A batch that wrote nothing (every row failed) tells the phone nothing.
  order.length = 0;
  _resetBatches();
  await enqueue(planPool(), T, [I(3)], { ...deps, runCycle: async () => ({ status: 'failed', drafted: 0, outputIds: [], alerts: [] }) });
  assert.equal(order.filter((x) => x.startsWith('push')).length, 0);
});

test('a weekly run tells the phone once after every role ran, never for the chat\'s own piece', async () => {
  let n = 0;
  const cycle = async () => { n += 1; return { runId: `r${n}`, status: 'completed', outcome: 'selected', drafted: 1, escalated: 0, outputIds: [O(n)], costUsd: 0, alerts: [] }; };
  const pushed = [];
  const base = {
    pool: claimPool(), env: {}, ownership: async (product, ids) => ({ product, owned: [...ids], off: [], unknown: [], undecided: false, error: null }),
    notify: async () => [], doResearch: async () => ({ provider: 'none', capabilities: { provider: 'none' }, rows: [{ keyword: 'k' }], detail: 't' }),
    jobsOn: fakeJobsOn({ [T]: ['arion.blog', 'arion.social'] }), briefFor: fakeBriefFor(), cycle,
    notifyFinished: async () => ({ outcome: 'sent' }),
    notifyPosts: async (a) => { pushed.push(a); return { outcome: 'pushed', waiting: 2 }; },
    layersFor: async () => null,
  };
  const s = await runTick(base);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].source, 'run');
  assert.equal(s.postsPushed[0].outcome, 'pushed', 'the outcome is recorded on the run summary');
  pushed.length = 0;
  await runTick({ ...base, ownerAsk: 'Write about leaves' });
  assert.equal(pushed.length, 0);
});

/* ── New Google review ─────────────────────────────────────────────────── */

const NOW = Date.parse('2026-11-09T15:00:00Z');

test('the review words: "New Google review: N stars", the first 80 characters', () => {
  assert.equal(reviewTitle(5), 'New Google review: 5 stars');
  assert.equal(reviewTitle(1), 'New Google review: 1 star');
  assert.equal(reviewBody('Great.'), 'Great.');
  const long = 'a'.repeat(79) + ' bcdefghij';
  assert.equal(reviewBody(long), `${'a'.repeat(79)}...`, 'cut at 80, trailing space trimmed');
  assert.equal(reviewBody(null), '');
  assert.equal(isRecent('2026-11-05T00:00:00Z', NOW), true);
  assert.equal(isRecent('2026-10-01T00:00:00Z', NOW), false);
  assert.equal(isRecent(null, NOW), false, 'no date: not known to be new');
});

test('MUTATION guard: a new review pushes on google_reviews to the reviews screen; an old one does not', async () => {
  const d = door();
  const r = await notifyNewReview({ tenantId: T, draftId: 'D-1', stars: 4, text: 'Fast and tidy.', createTime: '2026-11-09T10:00:00Z' }, { now: () => NOW, pushTopic: d.fn });
  assert.equal(r.outcome, 'pushed');
  assert.deepEqual(d.sent[0], { tenantId: T, topic: 'google_reviews', title: 'New Google review: 4 stars', body: 'Fast and tidy.', url: REVIEWS_URL, tag: 'google-review-d-1' });
  assert.equal(REVIEWS_URL, '/app/services/arion_business_reviews');
  const old = await notifyNewReview({ tenantId: T, draftId: 'D-2', stars: 5, text: 'x', createTime: '2025-01-01T00:00:00Z' }, { now: () => NOW, pushTopic: d.fn });
  assert.equal(old.outcome, 'not_recent');
  assert.equal(d.sent.length, 1);
  const failed = await notifyNewReview({ tenantId: T, draftId: 'D-3', stars: 5, text: 'x', createTime: '2026-11-09T10:00:00Z' }, { now: () => NOW, pushTopic: async () => ({ ok: false, reason: 'push_unreachable' }) });
  assert.deepEqual(failed, { outcome: 'push_failed', reason: 'push_unreachable' });
});

function intakePool({ inserted = true } = {}) {
  return {
    request() {
      const r = {
        input() { return r; },
        async query(text) {
          if (/FROM arion\.site\s+WHERE tenant_id IN/.test(text)) return { recordset: [{ tenant_id: T, site_id: 's1', gbp_location_name: 'locations/1', gbp_oauth_token_ref: 'ref' }] };
          if (/INSERT INTO arion\.gbp_reply_draft/.test(text)) {
            if (!inserted) throw Object.assign(new Error('dup'), { number: 2627 });
            return { recordset: [{ draft_id: 'D-9' }] };
          }
          if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: 'run-1' }] };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
}

test('MUTATION guard: the Reviews intake pushes each review it takes in, once; a review another intake took is not pushed', async () => {
  const review = { reviewId: 'g-1', reviewerName: 'Lee', starRating: 5, comment: 'Great work.', createTime: '2026-11-09T10:00:00Z' };
  const deps = (pushReview) => ({
    ownership: async (product, ids) => ({ product, owned: [...ids], off: [], unknown: [], undecided: false, error: null }),
    getEntitlements: ALLOW_ALL,
    jobsOn: fakeJobsOn({ [T]: ['arion.reviews'] }),
    api: { fetchReviews: async () => ({ reviews: [review] }), replyToReview: async () => ({}) },
    runsFor: async () => ({ ok: true, live: new Set() }),
    flowOn: async () => ({ ok: true, on: true, flow_id: 'F1' }),
    fireEvent: async () => ({ ok: true }),
    pushReview,
  });
  const pushes = [];
  const s = await runReviewReplyTick(intakePool(), () => {}, deps(async (a) => { pushes.push(a); return { outcome: 'pushed' }; }));
  assert.equal(s.taken, 1);
  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0], { tenantId: T, draftId: 'D-9', stars: 5, text: 'Great work.', createTime: '2026-11-09T10:00:00Z' });
  assert.equal(s.reviewPushes[0].outcome, 'pushed');

  pushes.length = 0;
  await runReviewReplyTick(intakePool({ inserted: false }), () => {}, deps(async (a) => { pushes.push(a); return { outcome: 'pushed' }; }));
  assert.equal(pushes.length, 0, 'the row is the claim: no second push');

  const t = await runReviewReplyTick(intakePool(), () => {}, deps(async () => { throw new Error('boom'); }));
  assert.equal(t.taken, 1, 'a push that throws never stops the intake');
  assert.equal(t.reviewPushes[0].outcome, 'push_failed');
});

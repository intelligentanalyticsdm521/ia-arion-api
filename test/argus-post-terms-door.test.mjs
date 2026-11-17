// test/argus-post-terms-door.test.mjs - D-ASK-IDA-POST-CATEGORY-MISROUTE (Brandon, 17 Nov 2026): "it should A) be able
// to understand what I'm talking about and B) ask if I want IDA to update the category." IDA Advanced (LUMEN's doer,
// change_post_terms) changes a website post's categories and tags through ARION's ARGUS door, after the owner presses
// Allow once on its card:
//   website.posts       read: the posts (not the trash) with their landing page, categories and tags
//   website.post_terms  { postId, categories?, tags? }: only the kinds sent change; the Undo is the same action with
//                       the names the post had
// Nothing reaches a database: the store is stubbed (argusWebsiteDeps). The SQL is pinned by a static read.
//
// MUTATIONS (each turned this file red, then was restored):
//   1. setPostTerms without "site_id = @siteId" on the post read       -> "the SQL: the post is read on THIS site only"
//   2. postTerms sending both kinds always (tags: tags ?? [])          -> "only the kinds sent change"
//   3. the Undo data with the new names instead of the old ones        -> "the Undo puts the names it had back"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { argusWebsiteDeps, runWebsiteAction, WEBSITE_ACTIONS } from '../lib/websiteBuilder/argusWebsite.js';
import { readDoorBody } from '../routes/internal/argusActions.js';
import { checkTermNames } from '../lib/sitePosts/store.js';

const T = 'a0000001-0000-4000-8000-000000000001';
const T2 = 'a0000002-0000-4000-8000-000000000002';
const SITE = 'd0000001-0000-4000-8000-000000000001';
const SITE2 = 'd0000002-0000-4000-8000-000000000002';
const POST = 'e0000001-0000-4000-8000-000000000007';
const OTHER_POST = 'e0000002-0000-4000-8000-000000000008';
const L_NEWS = 'f0000001-0000-4000-8000-000000000001';
const C_NEWS = 'c0000001-0000-4000-8000-000000000001';
const T_BRIEF = 'c0000002-0000-4000-8000-000000000002';

const SITES = [
  { site_id: SITE, tenant_id: T, domain: 'acme.example', arion_tier: 'standard', publish_mode: 'static', created_at: new Date('2026-01-01') },
  { site_id: SITE2, tenant_id: T2, domain: 'other.example', arion_tier: 'pro', created_at: new Date('2026-01-01') },
];

/** The store as one site has it: Issue 007 on the Newsletter landing page, category Newsletter. */
function stub({ owned = 'owned', tier = 'standard' } = {}) {
  const saved = { ...argusWebsiteDeps };
  const log = { reads: [], sets: [] };
  const posts = new Map([[POST, { title: 'October Issue 007', categories: ['Newsletter'], tags: [] }]]);
  Object.assign(argusWebsiteDeps, {
    getServicesPool: async () => ({}),
    listSites: async (_p, tenantId) => SITES.filter((s) => s.tenant_id === tenantId),
    readSite: async (_p, tenantId, siteId) => SITES.find((s) => s.tenant_id === tenantId && s.site_id === siteId) || null,
    purchasedArionTier: async () => ({ state: owned, tier: owned === 'owned' ? tier : null }),
    readSitePosts: async (_p, siteId) => {
      log.reads.push(siteId);
      return {
        landings: [{ landingId: L_NEWS, name: 'The Intelligence Brief', slug: 'articles', kind: 'newsletter' }],
        posts: [
          { postId: POST, landingId: L_NEWS, title: 'October Issue 007', status: 'published', trashed: false, termIds: [C_NEWS] },
          { postId: OTHER_POST, landingId: L_NEWS, title: 'Old one', status: 'draft', trashed: true, termIds: [] },
        ],
        terms: [{ termId: C_NEWS, kind: 'category', name: 'Newsletter' }, { termId: T_BRIEF, kind: 'tag', name: 'The Intelligence Brief' }],
      };
    },
    setPostTerms: async (_p, siteId, postId, { categories, tags }, by) => {
      log.sets.push({ siteId, postId, categories, tags, by });
      const p = siteId === SITE ? posts.get(postId) : null;
      if (!p) return null;
      const before = { categories: [...p.categories], tags: [...p.tags] };
      if (categories !== null) p.categories = categories;
      if (tags !== null) p.tags = tags;
      return { title: p.title, before, after: { categories: [...p.categories], tags: [...p.tags] } };
    },
  });
  return { log, posts, restore: () => Object.assign(argusWebsiteDeps, saved) };
}

const body = (input = {}, key = 'k-1', tenantId = T) => readDoorBody({ tenantId, actor: { ownerUserId: null, ownerEmail: 'owner@acme.example', allowedBy: 'owner@acme.example', actionId: 'act-1' }, idempotencyKey: key, input });

test('the posts read: titles, landing page, categories and tags; the trash left out; pinned to the business', async () => {
  const s = stub();
  try {
    const out = await runWebsiteAction('website.posts', body({}, null));
    assert.equal(out.ok, true, out.summary);
    assert.deepEqual(out.data.items, [{ postId: POST, title: 'October Issue 007', status: 'published', landing: 'The Intelligence Brief', categories: ['Newsletter'], tags: [] }]);
    assert.deepEqual(out.data.known, { categories: ['Newsletter'], tags: ['The Intelligence Brief'] });
    assert.deepEqual(s.log.reads, [SITE], "only this business's site");
    assert.deepEqual(out.links, [{ label: 'Open Posts', href: '/app/services/arion_website_posts' }]);
    assert.equal(WEBSITE_ACTIONS['website.posts'].write, false);
  } finally { s.restore(); }
});

test('his ask: Issue 007 moves from Newsletter to The Intelligence Brief; only the kinds sent change; publish says when it is live', async () => {
  const s = stub();
  try {
    const out = await runWebsiteAction('website.post_terms', body({ postId: POST, categories: ['The Intelligence Brief'] }));
    assert.equal(out.ok, true, out.summary);
    assert.equal(out.summary, 'Changed "October Issue 007": categories The Intelligence Brief (was Newsletter). It reaches your website the next time you publish (the Publish bar on Digital Presence > Website > Posts).');
    assert.deepEqual(s.log.sets, [{ siteId: SITE, postId: POST, categories: ['The Intelligence Brief'], tags: null, by: 'ARGUS for owner@acme.example' }], 'only the kinds sent change');
    assert.deepEqual(out.data.after, { categories: ['The Intelligence Brief'], tags: [] });
    assert.equal(out.data.published, false, 'nothing is published');
  } finally { s.restore(); }
});

test('the Undo puts the names it had back (the same action, the old names)', async () => {
  const s = stub();
  try {
    const out = await runWebsiteAction('website.post_terms', body({ postId: POST, categories: ['The Intelligence Brief'], tags: ['October'] }));
    assert.deepEqual(out.undo, { kind: 'website.post_terms', data: { siteId: SITE, postId: POST, categories: ['Newsletter'], tags: [] }, until: null });
    const back = await runWebsiteAction('website.post_terms', body(out.undo.data, 'undo-1'));
    assert.equal(back.ok, true);
    assert.deepEqual(s.posts.get(POST), { title: 'October Issue 007', categories: ['Newsletter'], tags: [] });
  } finally { s.restore(); }
});

test('refusals: no key, no post, a post on another site, nothing to change, names not a list; nothing written', async () => {
  const s = stub();
  try {
    assert.equal((await runWebsiteAction('website.post_terms', body({ postId: POST, tags: ['x'] }, null))).error, 'idempotency_key_required');
    assert.equal((await runWebsiteAction('website.post_terms', body({ tags: ['x'] }))).error, 'bad_post');
    assert.equal((await runWebsiteAction('website.post_terms', body({ postId: POST }))).error, 'nothing_to_change');
    assert.equal((await runWebsiteAction('website.post_terms', body({ postId: POST, tags: 'x' }))).error, 'bad_names');
    assert.equal(s.log.sets.length, 0, 'nothing was written');
    const other = await runWebsiteAction('website.post_terms', body({ postId: OTHER_POST, tags: ['x'] }));
    assert.equal(other.status, 404);
    assert.equal(other.error, 'post_not_found');
    assert.match(other.summary, /nothing was changed/);
  } finally { s.restore(); }
});

test('the plan: no AI, so ARION Standard on a Fast website is let in; a business without ARION is refused', async () => {
  let s = stub();
  try {
    assert.equal(WEBSITE_ACTIONS['website.post_terms'].pro, false);
    assert.equal((await runWebsiteAction('website.post_terms', body({ postId: POST, tags: ['x'] }))).ok, true, 'Standard, publish_mode static');
  } finally { s.restore(); }
  s = stub({ owned: 'not_owned' });
  try {
    const out = await runWebsiteAction('website.post_terms', body({ postId: POST, tags: ['x'] }));
    assert.equal(out.error, 'feature_not_available');
    assert.equal(s.log.sets.length, 0);
  } finally { s.restore(); }
});

test('names are checked like a post save: trimmed, 120 characters, no repeats in any case, at most 50', () => {
  assert.equal(checkTermNames(undefined), null);
  assert.equal(checkTermNames(null), null);
  assert.deepEqual(checkTermNames([' The Intelligence Brief ', 'the intelligence brief', '', 'x'.repeat(130)]), ['The Intelligence Brief', 'x'.repeat(120)]);
  assert.deepEqual(checkTermNames([]), [], 'an empty list takes them all off');
  assert.equal(checkTermNames(Array.from({ length: 60 }, (_, i) => `t${i}`)).length, 50);
  assert.throws(() => checkTermNames('x'), (e) => e.code === 'BAD_NAMES');
});

test('the SQL: the post is read on THIS site only; only the kind sent is cleared; one transaction', () => {
  const src = fs.readFileSync(new URL('../lib/sitePosts/store.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export async function setPostTerms'), src.indexOf('export async function createTerm'));
  assert.match(fn, /SELECT post_id, title FROM arion\.site_post WITH \(UPDLOCK\) WHERE site_id = @siteId AND post_id = @postId/);
  assert.match(fn, /DELETE pt FROM arion\.site_post_term pt JOIN arion\.site_term t ON t\.term_id = pt\.term_id\s+WHERE pt\.post_id = @postId AND t\.kind = @kind/);
  assert.match(fn, /if \(list === null\) continue;/, 'a kind not sent is left as it is');
  assert.match(fn, /UPDATE arion\.site_post SET updated_at = SYSDATETIMEOFFSET\(\), updated_by = @by WHERE site_id = @siteId AND post_id = @postId/);
  assert.match(fn, /new sql\.Transaction\(pool\)[\s\S]*await tx\.commit\(\)/);
});

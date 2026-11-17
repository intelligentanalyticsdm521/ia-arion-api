// Newsletter from a post (approved by Brandon 17 Nov 2026: "mockup for the
// newsletter from a post is approved"). The issue is written as a post on the
// Newsletters page, so the post IS the website version: the newsletter's
// website step only publishes it (keep_post), its own Category and Tags win
// (question 5). Newsletter Studio's + New post opens the Newsletters page
// (newsletterHome); a post says which WordPress post it came over from
// (sourceRef), so IA's issues 001 to 007 are their posts' issues.
// MUTATION-TESTED (each broken on purpose, red, restored):
//   postToStudioSite ignores keepPost (rewrites the post)  -> "keep_post only publishes the post"
//   publishKeptPost publishes an already published post   -> "a published post keeps its date"
//   postToSite stops passing keep_post                      -> "postToSite hands keep_post to the Website Studio writer"
//   the WordPress keep_post refusal removed                 -> "a WordPress site has no post to keep"
//   publishPost loses COALESCE (re-dates)                  -> "publishPost: published, the date it has kept"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { postToSite } from '../routes/arion/plugin.js';
import * as S from '../lib/sitePosts/store.js';
import { postToStudioSite, publishKeptPost, newsletterHome } from '../lib/sitePosts/newsletterPost.js';
import { featureForPath } from '../middleware/arionRouteFeatures.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = '8c9527b9-8999-4b31-a306-f3d4ccc39fbd';
const SITE = { site_id: '64c43f2f-b4fe-40c2-b023-0f06f7d275fa', tenant_id: T, domain: 'intelligentanalyticsdm.com', publish_mode: 'static' };
const NEWS = { landingId: 'aaaaaaaa-0000-4000-8000-000000000003', name: 'Newsletters', slug: 'intelligence-brief', kind: 'newsletter' };
const P8 = '9318c245-3221-48a7-83ee-2a54fe0c4886';

function site(post) {
  const calls = { published: [], saved: [] };
  const store = {
    ...S,
    readAll: async () => ({ landings: [NEWS], posts: post ? [post] : [], terms: [] }),
    getPost: async (_p, _s, id) => (post && post.postId === id ? post : null),
    publishPost: async (_p, siteId, id, now, by) => { calls.published.push({ siteId, id, now, by }); return true; },
    savePost: async (...a) => { calls.saved.push(a); return P8; },
  };
  return { calls, deps: { store, findImported: async () => null, now: () => new Date('2026-11-17T15:00:00Z') } };
}
const draft = { postId: P8, landingId: NEWS.landingId, slug: 'intelligence-brief-november-2026-issue-008', title: 'Issue 008', status: 'draft', publishedAt: null, trashed: false };

test('keep_post only publishes the post: nothing else of it is rewritten', async () => {
  const { calls, deps } = site(draft);
  const out = await postToStudioSite(null, SITE, { keepPost: true, sitePostId: P8, title: 'from the email', contentHtml: '<table>email</table>', categories: ['Newsletter'], tags: ['Newsletter'], status: 'publish' }, deps);
  assert.equal(calls.saved.length, 0, 'no body, title, terms or address written');
  assert.deepEqual(calls.published.map((x) => x.id), [P8]);
  assert.equal(calls.published[0].by, 'Newsletter Studio');
  assert.equal(out.status, 200);
  assert.equal(out.body.kept, true);
  assert.equal(out.body.site_post_id, P8);
  assert.equal(out.body.post_url, 'https://intelligentanalyticsdm.com/intelligence-brief/intelligence-brief-november-2026-issue-008/');
  assert.match(out.body.warning, /next Publish/);
});

test('a published post keeps its date (Publish with the newsletter already put it live)', async () => {
  const { calls, deps } = site({ ...draft, status: 'published', publishedAt: '2026-11-17T14:00:00Z' });
  const out = await publishKeptPost(null, SITE, { sitePostId: P8 }, deps);
  assert.equal(calls.published.length, 0);
  assert.equal(out.body.already_published, true);
  assert.equal(out.body.warning, null);
});

test('no post, or a post in the trash, is refused with the way back', async () => {
  assert.equal((await publishKeptPost(null, SITE, { sitePostId: null }, site(draft).deps)).body.error, 'post_required');
  const gone = await publishKeptPost(null, SITE, { sitePostId: P8 }, site({ ...draft, trashed: true }).deps);
  assert.equal(gone.status, 404);
  assert.match(gone.body.message, /Digital Presence > Website > Posts/);
});

const poolOf = (row) => ({ request() { const r = { input() { return r; }, query: async () => ({ recordset: [row] }) }; return r; } });

test('postToSite hands keep_post to the Website Studio writer; a WordPress site has no post to keep', async () => {
  let got = null; let composed = false;
  await postToSite(T, { title: 'Issue 8', site_post_id: P8, status: 'publish', keep_post: true }, {
    getPool: async () => poolOf(SITE), compose: async () => { composed = true; return { ok: true }; },
    studio: async (_p, _s, a) => { got = a; return { status: 200, body: { ok: true } }; },
  });
  assert.equal(got.keepPost, true);
  assert.equal(got.sitePostId, P8);
  const wp = await postToSite(T, { title: 'Issue 8', keep_post: true }, {
    getPool: async () => poolOf({ site_id: 's1', domain: 'example.org', publish_mode: null }), compose: async () => { composed = true; return { ok: true }; },
  });
  assert.equal(wp.status, 400);
  assert.equal(wp.body.error, 'keep_post_studio_only');
  assert.equal(composed, false, 'nothing is written to WordPress');
});

test('publishPost: published, the date it has kept, never a post in the trash', async () => {
  let q = null;
  const pool = { request() { const r = { input() { return r; }, query: async (s) => { q = s; return { rowsAffected: [1] }; } }; return r; } };
  assert.equal(await S.publishPost(pool, SITE.site_id, P8, new Date(), 'Newsletter Studio'), true);
  assert.match(q, /status = N'published', published_at = COALESCE\(published_at, @now\)/);
  assert.match(q, /trashed_at IS NULL/);
});

test("a post says which WordPress post it came over from (the issue's wp_post_id)", () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib/sitePosts/store.js'), 'utf8');
  assert.match(src, /sourceRef: r\.source_ref \?\? null/);
  assert.match(src, /focus_keyword, noindex, source, source_ref, updated_at/);
});

test("+ New post in Newsletter Studio: the Website Studio site with a Newsletter page, and that page", async () => {
  let q = null;
  const pool = (row) => ({ request() { const r = { input() { return r; }, query: async (s) => { q = s; return { recordset: row ? [row] : [] }; } }; return r; } });
  const home = await newsletterHome(pool({ site_id: SITE.site_id, domain: 'intelligentanalyticsdm.com', landing_id: NEWS.landingId, name: 'Newsletters', slug: 'intelligence-brief' }), T);
  assert.deepEqual(home, { siteId: SITE.site_id, domain: 'intelligentanalyticsdm.com', landing: { landingId: NEWS.landingId, name: 'Newsletters', slug: 'intelligence-brief' } });
  assert.match(q, /l\.kind = N'newsletter'/);
  assert.match(q, /publish_mode = N'static'/);
  assert.equal(await newsletterHome(pool(null), T), null);
  assert.equal(featureForPath('/arion/newsletter/site-posts')?.key, 'arion_website_posts', 'gated like Posts');
  const routes = fs.readFileSync(path.join(ROOT, 'routes/arion.js'), 'utf8');
  assert.match(routes, /router\.get\('\/newsletter\/site-posts'/);
});

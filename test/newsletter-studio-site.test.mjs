// D-NEWSLETTER-TO-STUDIO-SITE (17 Nov 2026): SPARK Newsletter Studio's website
// step writes a platform post on a Website Studio site's Newsletter page, and
// a WordPress post on a WordPress site exactly as before.
// MUTATION-TESTED (each broken on purpose, red, restored):
//   isStudioSite always false                       -> "a Website Studio site goes to its Newsletter page"
//   newsletterLanding takes the first landing       -> "the Newsletter page, not the first page"
//   the imported-post lookup removed                -> "an issue that came over from WordPress rewrites that post"
//   the existing post's picture not kept            -> "rewritten in place: picture, address, page and first date stay"
//   pickNewsletterSite's own query skipped          -> "the site with a Newsletter page, not the newest site"
//   the -2 retry removed                            -> "an address already taken gets -2"
import test from 'node:test';
import assert from 'node:assert/strict';
import { postToSite } from '../routes/arion/plugin.js';
import * as S from '../lib/sitePosts/store.js';
import { isStudioSite, newsletterLanding, studioPostUrl, pickNewsletterSite, postToStudioSite, NO_LANDING, NEWSLETTER_BY } from '../lib/sitePosts/newsletterPost.js';

const T = '8c9527b9-8999-4b31-a306-f3d4ccc39fbd';
const SITE = { site_id: '64c43f2f-b4fe-40c2-b023-0f06f7d275fa', tenant_id: T, domain: 'intelligentanalyticsdm.com', publish_mode: 'static' };
const ARTICLES = { landingId: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Articles', slug: 'articles', kind: 'blog' };
const HOWTO = { landingId: 'aaaaaaaa-0000-4000-8000-000000000002', name: 'How-to', slug: 'how-to', kind: 'blog' };
const NEWS = { landingId: 'aaaaaaaa-0000-4000-8000-000000000003', name: 'Newsletters', slug: 'intelligence-brief', kind: 'newsletter' };
const ISSUE7 = '9318c245-3221-48a7-83ee-2a54fe0c4886';

/** An in-memory site: the real checks, the store's SQL replaced. */
function fakeSite({ landings = [ARTICLES, HOWTO, NEWS], posts = [], imported = {} } = {}) {
  const saved = [];
  const store = {
    ...S,
    readAll: async () => ({ landings, posts: posts.map((p) => ({ trashed: false, ...p })), terms: [] }),
    getPost: async (_pool, _site, id) => posts.find((p) => p.postId.toLowerCase() === String(id).toLowerCase()) || null,
    savePost: async (_pool, siteId, fields, opts) => {
      const clash = !opts.postId && posts.some((p) => p.landingId === fields.landingId && p.slug === fields.slug);
      if (clash) throw Object.assign(new Error('taken'), { code: 'ADDRESS_TAKEN', status: 409 });
      saved.push({ siteId, fields, opts });
      return opts.postId || 'bbbbbbbb-0000-4000-8000-00000000000' + saved.length;
    },
  };
  const deps = { store, findImported: async (_p, _s, ref) => imported[String(ref)] || null, now: () => new Date('2026-11-26T14:00:00Z') };
  return { deps, saved };
}

const input = (o = {}) => ({ title: 'The Intelligence Brief: November 2026 | Issue 008', contentHtml: '<p>Hello <script>x()</script>world</p>', excerpt: 'This month', categories: ['The Intelligence Brief'], tags: ['Newsletter'], status: 'publish', slug: 'intelligence-brief-november-2026-issue-008', ...o });

test('a Website Studio site is the Fast website type; an empty type is WordPress', () => {
  assert.equal(isStudioSite({ publish_mode: 'static' }), true);
  assert.equal(isStudioSite({ publish_mode: ' Static ' }), true);
  assert.equal(isStudioSite({ publish_mode: 'wordpress' }), false);
  assert.equal(isStudioSite({ publish_mode: null, wp_admin_url: 'https://x/wp-admin/' }), false);
});

test('the Newsletter page, not the first page; none: the first page, said; nothing: none', () => {
  assert.equal(newsletterLanding([ARTICLES, HOWTO, NEWS]).landing, NEWS);
  assert.equal(newsletterLanding([ARTICLES, HOWTO, NEWS]).fallback, false);
  assert.deepEqual(newsletterLanding([ARTICLES, HOWTO]), { landing: ARTICLES, fallback: true });
  assert.deepEqual(newsletterLanding([]), { landing: null, fallback: false });
  assert.equal(studioPostUrl(SITE, 'intelligence-brief', 'x-1'), 'https://intelligentanalyticsdm.com/intelligence-brief/x-1/');
});

test("a new issue goes on the Newsletter page with the settings' Category and Tag, cleaned, as published", async () => {
  const { deps, saved } = fakeSite();
  const out = await postToStudioSite({}, SITE, input(), deps);
  assert.equal(out.status, 201);
  assert.equal(saved.length, 1);
  const f = saved[0].fields;
  assert.equal(f.landingId, NEWS.landingId);
  assert.equal(f.status, 'published');
  assert.equal(f.slug, 'intelligence-brief-november-2026-issue-008');
  assert.deepEqual(f.categories, ['The Intelligence Brief']);
  assert.deepEqual(f.tags, ['Newsletter']);
  assert.doesNotMatch(f.bodyHtml, /script/, 'the body is cleaned like any post');
  assert.equal(saved[0].opts.by, NEWSLETTER_BY);
  assert.equal(saved[0].opts.postId, null);
  assert.equal(out.body.ok, true);
  assert.equal(out.body.site_type, 'studio');
  assert.equal(out.body.post_id, null, 'no WordPress id');
  assert.match(out.body.site_post_id, /^bbbbbbbb-/);
  assert.equal(out.body.post_url, 'https://intelligentanalyticsdm.com/intelligence-brief/intelligence-brief-november-2026-issue-008/');
  assert.equal(out.body.status, 'publish');
  assert.equal(out.body.live_at_next_publish, true);
  assert.match(out.body.warning, /next Publish in Website Studio/);
  assert.equal(out.body.landing.slug, 'intelligence-brief');
});

test('a draft is a draft, and says nothing about Publish', async () => {
  const { deps, saved } = fakeSite();
  const out = await postToStudioSite({}, SITE, input({ status: 'draft' }), deps);
  assert.equal(saved[0].fields.status, 'draft');
  assert.equal(saved[0].fields.publishedAt, null);
  assert.equal(out.body.status, 'draft');
  assert.equal(out.body.live_at_next_publish, false);
  assert.equal(out.body.warning, null);
});

const issue7 = { postId: ISSUE7, landingId: NEWS.landingId, title: 'Old', slug: 'intelligence-brief-october-2026-issue-007', status: 'published', publishedAt: new Date('2026-10-29T13:00:01Z'), excerpt: 'old excerpt', image: { src: '/media/p/issue7.jpg', alt: 'Issue 7' }, authorName: 'Brandon', seoTitle: 'Seo', seoDescription: 'Desc', focusKeyword: 'brief', noindex: false, source: 'wordpress' };

test("rewritten in place: picture, address, page and first date stay; the issue's own post first", async () => {
  const { deps, saved } = fakeSite({ posts: [issue7] });
  const out = await postToStudioSite({}, SITE, input({ sitePostId: ISSUE7.toUpperCase(), title: 'The Intelligence Brief: October 2026 | Issue 007', slug: 'something-else' }), deps);
  assert.equal(out.status, 200);
  assert.equal(out.body.updated, true);
  const { fields, opts } = saved[0];
  assert.equal(opts.postId, ISSUE7);
  assert.equal(fields.slug, 'intelligence-brief-october-2026-issue-007', 'the address never moves');
  assert.deepEqual(fields.image, { src: '/media/p/issue7.jpg', alt: 'Issue 7' });
  assert.equal(fields.authorName, 'Brandon');
  assert.equal(fields.seoTitle, 'Seo');
  assert.equal(new Date(fields.publishedAt).toISOString(), '2026-10-29T13:00:01.000Z');
  assert.equal(out.body.site_post_id, ISSUE7);
});

test('an issue that came over from WordPress rewrites that post (its wp_post_id is the import\'s source_ref)', async () => {
  const { deps, saved } = fakeSite({ posts: [issue7], imported: { 4990: ISSUE7 } });
  const out = await postToStudioSite({}, SITE, input({ wpPostId: 4990 }), deps);
  assert.equal(out.status, 200);
  assert.equal(saved[0].opts.postId, ISSUE7);
});

test("a post in the trash is not the issue's post any more: a new one is made", async () => {
  const { deps, saved } = fakeSite({ posts: [{ ...issue7, trashed: true }] });
  const out = await postToStudioSite({}, SITE, input({ sitePostId: ISSUE7 }), deps);
  assert.equal(out.status, 201);
  assert.equal(saved[0].opts.postId, null);
});

test('no Newsletter page: the first page, and the answer says so; no page at all: refused with the way to add one', async () => {
  const a = fakeSite({ landings: [ARTICLES, HOWTO] });
  const out = await postToStudioSite({}, SITE, input({ status: 'draft' }), a.deps);
  assert.equal(a.saved[0].fields.landingId, ARTICLES.landingId);
  assert.equal(out.body.landing.fallback, true);
  assert.match(out.body.warning, /no Newsletter page, so the issue went on Articles \(\/articles\/\)/);
  const b = fakeSite({ landings: [] });
  const none = await postToStudioSite({}, SITE, input(), b.deps);
  assert.equal(none.status, 404);
  assert.equal(none.body.error, NO_LANDING.error);
  assert.match(none.body.message, /Digital Presence > Website > Posts/);
  assert.equal(b.saved.length, 0);
});

test('an address already taken on the page gets -2', async () => {
  const { deps, saved } = fakeSite({ posts: [{ ...issue7, postId: 'cccccccc-0000-4000-8000-000000000001', slug: 'intelligence-brief-november-2026-issue-008' }] });
  const out = await postToStudioSite({}, SITE, input(), deps);
  assert.equal(saved[0].fields.slug, 'intelligence-brief-november-2026-issue-008-2');
  assert.match(out.body.post_url, /issue-008-2\/$/);
});

test('the site with a Newsletter page, not the newest site; named: that one; none: the primary site', async () => {
  const seen = [];
  const pool = (rows) => ({ request() { const r = { input() { return r; }, query: async (q) => { seen.push(q); return { recordset: rows }; } }; return r; } });
  const primary = async (_p, _t, id) => ({ site_id: id || 'newest', domain: 'getida.ai', publish_mode: 'static' });
  assert.equal((await pickNewsletterSite(pool([SITE]), T, null, primary)).site_id, SITE.site_id);
  assert.match(seen[0], /kind = N'newsletter'/);
  assert.match(seen[0], /publish_mode = N'static'/);
  assert.equal((await pickNewsletterSite(pool([]), T, null, primary)).site_id, 'newest');
  assert.equal((await pickNewsletterSite(pool([SITE]), T, 'named-site', primary)).site_id, 'named-site');
});

const poolOf = (site) => ({ request() { const r = { input() { return r; }, query: async () => ({ recordset: [site] }) }; return r; } });

test('postToSite: a Website Studio site goes to its Newsletter page, never the WordPress writer', async () => {
  let composed = false; let got = null;
  const out = await postToSite(T, { title: 'Issue 8', content_html: '<p>x</p>', categories: ['The Intelligence Brief'], tags: ['Newsletter'], status: 'draft', site_post_id: ISSUE7, post_id: 4990 }, {
    getPool: async () => poolOf(SITE),
    compose: async () => { composed = true; return { ok: true, postId: 1 }; },
    studio: async (_pool, site, a) => { got = { site, a }; return { status: 201, body: { ok: true, site_post_id: 'x' } }; },
  });
  assert.equal(composed, false);
  assert.equal(out.status, 201);
  assert.equal(got.site.site_id, SITE.site_id);
  assert.equal(got.a.status, 'draft');
  assert.equal(got.a.sitePostId, ISSUE7);
  assert.equal(got.a.wpPostId, 4990);
  assert.deepEqual(got.a.categories, ['The Intelligence Brief']);
});

test('postToSite: a WordPress site is written exactly as before (the plugin composer, the INT post id)', async () => {
  let studio = false; let got = null;
  const wp = { site_id: 's1', domain: 'example.org', publish_mode: null };
  const out = await postToSite(T, { title: 'Issue 8', content_html: '<p>x</p>', post_id: 77, categories: ['News'] }, {
    getPool: async () => poolOf(wp),
    compose: async (a) => { got = a; return { ok: true, postId: 77, postUrl: 'https://example.org/i8/', updated: true }; },
    studio: async () => { studio = true; return { status: 201, body: {} }; },
  });
  assert.equal(studio, false);
  assert.equal(got.existingPostId, 77);
  assert.equal(got.status, 'publish');
  assert.equal(out.status, 200);
  assert.equal(out.body.post_id, 77);
  assert.equal(out.body.post_url, 'https://example.org/i8/');
});

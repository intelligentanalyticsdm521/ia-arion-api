// test/site-posts.test.mjs — posts on the platform (piece 5; lib/sitePosts/*,
// routes/arion/sitePosts.js): the body is cleaned (nothing that runs, no unsafe
// links or pictures), addresses, the landing page limit per plan, what is live,
// the WordPress import (from the site's own address only, never twice, renamed
// on a clash) and the routes (read-only members look, never change).
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { cleanPostHtml, excerptOf, slugify, safeHref, safeSrc } from '../lib/sitePosts/html.js';
import { checkLanding, checkLook, checkPost, checkTerm, landingLimit, landingLimitRefusal, isLive, publishView, LOOK_MAX_BYTES } from '../lib/sitePosts/store.js';
import { importBase, mapWordPressPost, importWordPressPosts, readWordPressPosts, isOwnPicture, keepPictures, pointOwnLinks, ownPath } from '../lib/sitePosts/wordpressImport.js';
import { isSignedStorageUrl, mediaPath, fetchImage, copySignedMedia, MAX_MEDIA_BYTES } from '../lib/sitePublish/media.js';
import router, { postsDeps } from '../routes/arion/sitePosts.js';

const SITE = '11111111-2222-4333-8444-555555555555';
const LANDING = '22222222-3333-4444-8555-666666666666';
const POST = '33333333-4444-4555-8666-777777777777';

test('a post body keeps words, links and pictures, and nothing that runs', () => {
  const dirty = '<h1 onclick="x()">Title</h1><p style="color:red">Hi <a href="javascript:alert(1)">bad</a> <a href="https://ok.example/x" target="_blank">ok</a></p>'
    + '<script>alert(1)</script><iframe src="https://evil.example"></iframe><img src="data:image/png;base64,AAA" alt="no"><img src="https://cdn.example/a.jpg" alt="A &quot;b&quot;" width="800" height="600" onerror="x()">'
    + '<div><p>kept text</p></div><p> </p><img src="//proto.example/x.png"><a href="mailto:a@b.example">mail</a><svg><script>1</script></svg>';
  const clean = cleanPostHtml(dirty);
  assert.match(clean, /^<h2>Title<\/h2>/, 'h1 becomes h2, attributes gone');
  assert.doesNotMatch(clean, /script|iframe|onclick|onerror|style=|javascript:|data:image|svg|\/\/proto/);
  assert.match(clean, /<a href="#">bad<\/a>/);
  assert.match(clean, /<a href="https:\/\/ok\.example\/x" target="_blank" rel="noopener">ok<\/a>/);
  assert.match(clean, /<img src="https:\/\/cdn\.example\/a\.jpg" alt="A &quot;b&quot;" width="800" height="600">/);
  assert.match(clean, /<p>kept text<\/p>/);
  assert.doesNotMatch(clean, /<\/?div>/, 'a tag outside the list goes; its words stay');
  assert.doesNotMatch(clean, /<p>\s*<\/p>/);
  assert.match(clean, /href="mailto:a@b\.example"/);
  assert.equal(safeHref('JaVa\nScript:alert(1)'), null);
  assert.equal(safeHref('ftp://x'), null);
  assert.equal(safeSrc('/media/a.png'), '/media/a.png');
  assert.equal(safeSrc('javascript:x'), null);
});

test('addresses and summaries', () => {
  assert.equal(slugify('  Spring Lawn Care & Mulch — 2026! '), 'spring-lawn-care-and-mulch-2026');
  assert.equal(slugify('Café déjà vu'), 'cafe-deja-vu');
  assert.equal(slugify('!!!'), '');
  const long = `<p>${Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ')}</p>`;
  assert.equal(excerptOf(long).split(' ').length, 30);
  assert.match(excerptOf(long), /\.\.\.$/);
  assert.equal(excerptOf('<p>Short &amp; sweet</p>'), 'Short & sweet');
});

test('landing pages: a name, an address the website does not keep for itself, a kind', () => {
  assert.throws(() => checkLanding({}), /name/);
  assert.deepEqual(checkLanding({ name: 'Lawn Tips' }), { name: 'Lawn Tips', slug: 'lawn-tips', kind: 'blog', intro: null });
  assert.throws(() => checkLanding({ name: 'x', slug: 'assets' }), (e) => e.code === 'RESERVED_ADDRESS');
  assert.throws(() => checkLanding({ name: 'x', slug: 'Category' }), (e) => e.code === 'RESERVED_ADDRESS');
  assert.equal(checkLanding({ name: 'N', kind: 'newsletter' }).kind, 'newsletter');
  assert.equal(checkLanding({ name: 'N', kind: 'weird' }).kind, 'blog');
});

test('the landing page limit per plan (IA Posts: Lite 0, Standard 1, Pro 3, Business 5); an unknown plan is not capped', () => {
  // Brandon, 12 Nov 2026: "Every plan gets 1 blog page" (Lite included; it was 0, so + New post never worked on Lite).
  assert.equal(landingLimit('lite'), 1);
  assert.equal(landingLimitRefusal(0, landingLimit('lite')), null, 'a Lite business makes its first blog page');
  assert.equal(landingLimitRefusal(1, landingLimit('lite')).code, 'LANDING_LIMIT', 'and only one');
  assert.equal(landingLimit('Standard'), 1);
  assert.equal(landingLimit('pro'), 3);
  assert.equal(landingLimit('business'), 5);
  assert.equal(landingLimit('enterprise'), null);
  assert.equal(landingLimit(null), null);
  assert.equal(landingLimit('mystery'), null);
  assert.match(landingLimitRefusal(0, 0).message, /Standard and up/);
  assert.equal(landingLimitRefusal(0, 1), null);
  assert.equal(landingLimitRefusal(1, 1).code, 'LANDING_LIMIT');
  assert.equal(landingLimitRefusal(1, 1).status, 403);
  assert.equal(landingLimitRefusal(2, 3), null);
  assert.equal(landingLimitRefusal(3, 3).code, 'LANDING_LIMIT');
  assert.equal(landingLimitRefusal(99, null), null);
});

test('a post: title and landing page needed; a published post gets a date; pictures checked; names once', () => {
  const now = new Date('2026-10-22T12:00:00Z');
  assert.throws(() => checkPost({ landingId: LANDING }), (e) => e.code === 'TITLE_REQUIRED');
  assert.throws(() => checkPost({ title: 'T' }), (e) => e.code === 'LANDING_REQUIRED');
  const p = checkPost({ title: 'Fall Cleanup', landingId: LANDING, status: 'published', bodyHtml: '<p onclick="x">Hi</p>', categories: ['Tips', 'tips ', 'Tips'], tags: ['a', ''] }, { now });
  assert.equal(p.slug, 'fall-cleanup');
  assert.equal(p.publishedAt.toISOString(), now.toISOString());
  assert.equal(p.bodyHtml, '<p>Hi</p>');
  assert.deepEqual(p.categories, ['Tips', 'tips']);
  assert.deepEqual(p.tags, ['a']);
  assert.equal(checkPost({ title: 'D', landingId: LANDING }, { now }).publishedAt, null, 'a draft has no date unless given');
  assert.equal(checkPost({ title: 'D', landingId: LANDING, status: 'bogus' }).status, 'draft');
  assert.throws(() => checkPost({ title: 'T', landingId: LANDING, image: { src: 'javascript:x' } }), (e) => e.code === 'BAD_IMAGE');
  assert.throws(() => checkPost({ title: 'T', landingId: LANDING, image: { src: '//x.example/a.png' } }), (e) => e.code === 'BAD_IMAGE');
  assert.throws(() => checkPost({ title: 'T', landingId: LANDING, publishedAt: 'not a date' }), (e) => e.code === 'BAD_DATE');
  assert.deepEqual(checkPost({ title: 'T', landingId: LANDING, image: { src: 'https://c.example/a.jpg', alt: 'A', width: '800' } }).image, { src: 'https://c.example/a.jpg', alt: 'A', width: 800 });
  assert.equal(checkTerm({ kind: 'tag', name: 'Spring Care' }).slug, 'spring-care');
  assert.throws(() => checkTerm({ kind: 'folder', name: 'x' }), (e) => e.code === 'BAD_KIND');
});

test('only a published post, out of the trash, whose date has come, is on the website', () => {
  const now = new Date('2026-10-22T12:00:00Z');
  assert.equal(isLive({ status: 'published', published_at: '2026-10-01T00:00:00Z' }, now), true);
  assert.equal(isLive({ status: 'published', published_at: '2026-11-01T00:00:00Z' }, now), false, 'a future date waits');
  assert.equal(isLive({ status: 'draft', published_at: '2026-10-01T00:00:00Z' }, now), false);
  assert.equal(isLive({ status: 'published', published_at: '2026-10-01T00:00:00Z', trashed_at: '2026-10-02T00:00:00Z' }, now), false);
  const all = {
    landings: [{ landingId: LANDING, name: 'Tips', slug: 'tips', kind: 'blog', intro: null, posts: 2 }],
    terms: [{ termId: 'C1', kind: 'category', name: 'Lawn', slug: 'lawn', posts: 1 }, { termId: 'T9', kind: 'tag', name: 'Unused', slug: 'unused', posts: 0 }],
    posts: [
      { postId: 'P1', landingId: LANDING, title: 'Live', slug: 'live', excerpt: null, bodyHtml: '<p>Words here</p>', status: 'published', publishedAt: '2026-10-01T00:00:00Z', trashed: false, trashedAt: null, termIds: ['c1'], updatedBy: 'x' },
      { postId: 'P2', landingId: LANDING, title: 'Draft', slug: 'draft', bodyHtml: '', status: 'draft', publishedAt: null, trashed: false, trashedAt: null, termIds: [] },
    ],
  };
  const v = publishView(all, now);
  assert.deepEqual(v.posts.map((p) => p.slug), ['live']);
  assert.equal(v.posts[0].excerpt, 'Words here', 'a summary from the body');
  assert.deepEqual(v.posts[0].categories, [{ name: 'Lawn', slug: 'lawn' }]);
  assert.equal('updatedBy' in v.posts[0], false, 'who edited never reaches the website');
  assert.deepEqual(v.terms.map((t) => t.slug), ['lawn'], 'only terms a live post uses get a page');
  assert.equal('posts' in v.landings[0], false);
});

test('the import reads the site\'s own address only (a loopback host only with the dev setting)', () => {
  const site = { domain: 'example.org' };
  assert.equal(importBase(site, null, {}), 'https://example.org');
  assert.equal(importBase(site, 'https://www.example.org/blog', {}), 'https://www.example.org');
  assert.throws(() => importBase(site, 'http://example.org', {}), (e) => e.code === 'ADDRESS_NOT_ALLOWED', 'never in the clear');
  assert.throws(() => importBase(site, 'https://169.254.169.254/latest', {}), (e) => e.code === 'ADDRESS_NOT_ALLOWED');
  assert.throws(() => importBase(site, 'https://10.0.0.5', {}), (e) => e.code === 'ADDRESS_NOT_ALLOWED');
  assert.throws(() => importBase(site, 'https://other.example', {}), (e) => e.code === 'ADDRESS_NOT_ALLOWED');
  assert.throws(() => importBase(site, 'http://localhost:8084', {}), (e) => e.code === 'ADDRESS_NOT_ALLOWED');
  assert.throws(() => importBase(site, 'http://localhost:8084', { SITE_POSTS_IMPORT_ALLOW_LOOPBACK: '1' }), (e) => e.code === 'ADDRESS_NOT_ALLOWED', 'only the exact word true');
  assert.equal(importBase(site, 'http://localhost:8084', { SITE_POSTS_IMPORT_ALLOW_LOOPBACK: 'true' }), 'http://localhost:8084');
  assert.throws(() => importBase({}, null, {}), (e) => e.code === 'NO_ADDRESS');
  assert.throws(() => importBase(site, 'not a url', {}), (e) => e.code === 'BAD_ADDRESS');
});

const wp = (id, slug, extra = {}) => ({
  id, slug, status: 'publish', date_gmt: '2026-03-04T05:06:07',
  title: { rendered: `Post &#8220;${id}&#8221;` }, excerpt: { rendered: '<p>Short summary [&hellip;]</p>' },
  content: { rendered: '<p>Body</p><script>x</script><img src="https://wp.example/up/a.jpg" alt="A">' },
  _embedded: {
    author: [{ name: 'Avery' }],
    'wp:featuredmedia': [{ source_url: 'https://wp.example/up/f.jpg', alt_text: 'F', media_details: { width: 1200, height: 800 } }],
    'wp:term': [[{ taxonomy: 'category', name: 'Lawn &amp; Garden', slug: 'lawn' }, { taxonomy: 'category', name: 'Uncategorized', slug: 'uncategorized' }], [{ taxonomy: 'post_tag', name: 'spring', slug: 'spring' }]],
  },
  ...extra,
});

test('a WordPress post becomes ours: words decoded, body cleaned, date in UTC, categories and tags, the picture', () => {
  const { sourceRef, fields } = mapWordPressPost(wp(7, 'hello'), { landingId: LANDING });
  assert.equal(sourceRef, '7');
  assert.equal(fields.title, 'Post "7"');
  assert.equal(fields.excerpt, 'Short summary');
  assert.equal(fields.bodyHtml, '<p>Body</p><img src="https://wp.example/up/a.jpg" alt="A">');
  assert.equal(fields.publishedAt, '2026-03-04T05:06:07Z');
  assert.equal(fields.status, 'published');
  assert.deepEqual(fields.categories, ['Lawn & Garden'], 'Uncategorized is not brought over');
  assert.deepEqual(fields.tags, ['spring']);
  assert.deepEqual(fields.image, { src: 'https://wp.example/up/f.jpg', alt: 'F', width: 1200, height: 800 });
  assert.equal(fields.authorName, 'Avery');
});

test('importing twice brings nothing twice; a clashing address is renamed', async () => {
  const saved = [];
  const deps = {
    read: async () => [wp(3, 'same'), wp(2, 'same'), wp(1, 'first')],
    existing: async () => new Set(['1']),
    takenSlugs: async () => new Set(['same']),
    save: async (f, ref) => saved.push([ref, f.slug]),
  };
  const r = await importWordPressPosts({ siteId: SITE, landingId: LANDING, base: 'https://example.org' }, deps);
  assert.deepEqual(r, { found: 3, imported: 2, skipped: 1, renamed: 2, pictures: 0, picturesMissed: 0, redirects: 0, linksPointed: 0, filesLeft: 0 });
  assert.deepEqual(saved, [['2', 'same-2'], ['3', 'same-3']]);
});

test('reading WordPress: page by page to the last; not WordPress or no answer is said plainly', async () => {
  const urls = [];
  const fetchImpl = async (u) => {
    urls.push(u);
    const page = Number(new URL(u).searchParams.get('page'));
    return new Response(JSON.stringify([{ id: page }]), { status: 200, headers: { 'x-wp-totalpages': '2' } });
  };
  const rows = await readWordPressPosts('https://example.org', { fetchImpl });
  assert.equal(rows.length, 2);
  assert.match(urls[0], /^https:\/\/example\.org\/wp-json\/wp\/v2\/posts\?per_page=100&page=1&_embed=1/);
  await assert.rejects(readWordPressPosts('https://example.org', { fetchImpl: async () => new Response('nope', { status: 404 }) }), (e) => e.code === 'NOT_WORDPRESS');
  await assert.rejects(readWordPressPosts('https://example.org', { fetchImpl: async () => { throw new TypeError('fetch failed'); } }), (e) => e.code === 'WORDPRESS_UNREACHABLE' && e.status === 502);
});

/* ── routes ── */

function app({ role = 'admin' } = {}) {
  const a = express();
  a.use(express.json());
  a.use((req, res, next) => { req.tenant = { tenantId: 'T1' }; req.tenantRole = role; next(); });
  a.use('/arion/sites/:siteId/site-posts', router);
  return a;
}
async function call(a, method, url, body) {
  const server = a.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}
const keep = { ...postsDeps };
test.afterEach(() => Object.assign(postsDeps, keep));

function fakes({ tier = 'standard', site = { site_id: SITE, domain: 'example.org' }, store = {} } = {}) {
  const calls = [];
  Object.assign(postsDeps, {
    getPool: async () => ({}),
    loadSite: async () => site,
    tierOf: async () => tier,
    now: () => new Date('2026-10-22T12:00:00Z'),
    env: {},
    store: {
      readAll: async () => ({ landings: [{ landingId: LANDING, name: 'Tips', slug: 'tips', posts: 0 }], posts: [], terms: [] }),
      getPost: async () => ({ postId: POST, title: 'T' }),
      savePost: async (pool, siteId, f, o) => { calls.push(['save', f.title, o.postId]); return POST; },
      setTrashed: async (pool, siteId, id, t) => { calls.push(['trash', t]); return true; },
      createLanding: async (pool, siteId, input, o) => { calls.push(['landing', input.slug, o.limit]); return LANDING; },
      deleteLanding: async () => true,
      createTerm: async () => 'TERM',
      forPublish: async () => ({ landings: [], posts: [], terms: [] }),
      ...store,
    },
    readWordPress: async () => [],
    importedRefs: async () => new Set(),
    pictureDeps: () => ({ fetchImage: async () => null, mediaPath: () => null, save: async () => {} }),
    siteRedirects: async () => [],
    pagePaths: async () => new Set(['/']),
  });
  return calls;
}

test('GET says the plan\'s landing page limit; a missing site is 404; ids are checked', async () => {
  fakes({ tier: 'pro' });
  const r = await call(app(), 'GET', `/arion/sites/${SITE}/site-posts`);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.landingLimit, 3);
  fakes({ site: null });
  assert.equal((await call(app(), 'GET', `/arion/sites/${SITE}/site-posts`)).status, 404);
  fakes();
  assert.equal((await call(app(), 'GET', '/arion/sites/not-a-guid/site-posts')).status, 400);
  assert.equal((await call(app(), 'GET', `/arion/sites/${SITE}/site-posts/posts/nope`)).status, 400);
});

test('a read-only member looks and never changes; anyone else writes', async () => {
  const calls = fakes();
  const ro = app({ role: 'read_only' });
  assert.equal((await call(ro, 'GET', `/arion/sites/${SITE}/site-posts`)).status, 200);
  for (const [m, u, b] of [['POST', '/posts', { title: 'T', landingId: LANDING }], ['PUT', `/posts/${POST}`, { title: 'T', landingId: LANDING }], ['POST', `/posts/${POST}/trash`], ['POST', '/landings', { name: 'N' }], ['POST', '/terms', { kind: 'tag', name: 'x' }], ['POST', '/import-wordpress', { landingId: LANDING }]]) {
    const r = await call(ro, m, `/arion/sites/${SITE}/site-posts${u}`, b);
    assert.equal(r.status, 403, `${m} ${u}`);
    assert.equal(r.body.error.code, 'READ_ONLY');
  }
  assert.equal(calls.length, 0, 'nothing was changed');
  const user = app({ role: 'user' });
  assert.equal((await call(user, 'POST', `/arion/sites/${SITE}/site-posts/posts`, { title: 'New', landingId: LANDING })).status, 201);
  assert.equal((await call(user, 'PUT', `/arion/sites/${SITE}/site-posts/posts/${POST}`, { title: 'Again', landingId: LANDING })).status, 200);
  assert.equal((await call(user, 'POST', `/arion/sites/${SITE}/site-posts/posts/${POST}/trash`)).status, 200);
  assert.deepEqual(calls, [['save', 'New', null], ['save', 'Again', POST], ['trash', true]]);
});

test('a new landing page carries the plan\'s limit to the store; a bad post is 400 in plain words', async () => {
  const calls = fakes({ tier: 'lite' });
  await call(app(), 'POST', `/arion/sites/${SITE}/site-posts/landings`, { name: 'Lawn Tips' });
  assert.deepEqual(calls[0], ['landing', 'lawn-tips', 1]);
  const r = await call(app(), 'POST', `/arion/sites/${SITE}/site-posts/posts`, { landingId: LANDING });
  assert.equal(r.status, 400);
  assert.equal(r.body.error.message, 'Give the post a title.');
});

test('the import needs a landing page of this site and the site\'s own address', async () => {
  fakes();
  assert.equal((await call(app(), 'POST', `/arion/sites/${SITE}/site-posts/import-wordpress`, {})).body.error.code, 'LANDING_REQUIRED');
  assert.equal((await call(app(), 'POST', `/arion/sites/${SITE}/site-posts/import-wordpress`, { landingId: POST })).body.error.code, 'LANDING_NOT_FOUND');
  const r = await call(app(), 'POST', `/arion/sites/${SITE}/site-posts/import-wordpress`, { landingId: LANDING, address: 'https://evil.example' });
  assert.equal(r.status, 400);
  assert.equal(r.body.error.code, 'ADDRESS_NOT_ALLOWED');
  const ok = await call(app(), 'POST', `/arion/sites/${SITE}/site-posts/import-wordpress`, { landingId: LANDING });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.from, 'https://example.org');
});

test("an import keeps the WordPress site's own pictures on the platform; other hosts are left alone", async () => {
  assert.equal(isOwnPicture('https://example.org/wp-content/uploads/a.jpg', 'https://example.org'), true);
  assert.equal(isOwnPicture('https://www.example.org/wp-content/uploads/a.jpg', 'https://example.org'), true);
  assert.equal(isOwnPicture('https://i2.wp.com/example.org/a.jpg', 'https://example.org'), true, "WordPress's picture service");
  assert.equal(isOwnPicture('https://169.254.169.254/a.jpg', 'https://example.org'), false);
  assert.equal(isOwnPicture('https://cdn.other.example/a.jpg', 'https://example.org'), false);
  assert.equal(isOwnPicture('http://localhost:8084/wp-content/uploads/a.jpg', 'http://localhost:8084'), true);
  assert.equal(isOwnPicture('http://localhost:9999/a.jpg', 'http://localhost:8084'), false, 'another port is another host');
  const saved = [];
  const fetched = [];
  const deps = {
    fetchImage: async (u) => { fetched.push(u); return u.includes('broken') ? null : { bytes: Buffer.from(u), type: 'image/jpeg' }; },
    mediaPath: (b) => `media/${b.toString().length}.jpg`,
    save: async (path, bytes, type, url) => saved.push([path, url]),
  };
  const fields = {
    image: { src: 'https://example.org/f.jpg', alt: 'F' },
    bodyHtml: '<p>x</p><img src="https://example.org/a.jpg?w=1&amp;h=2" alt=""><img src="https://example.org/a.jpg?w=1&amp;h=2" alt=""><img src="https://cdn.other.example/b.jpg" alt=""><img src="https://example.org/broken.jpg" alt="">',
  };
  const r = await keepPictures(fields, 'https://example.org', deps);
  assert.equal(r.fields.image.src, '/media/25.jpg');
  assert.doesNotMatch(r.fields.bodyHtml, /example\.org\/a\.jpg/);
  assert.match(r.fields.bodyHtml, /src="https:\/\/cdn\.other\.example\/b\.jpg"/, 'another host is left as it is');
  assert.match(r.fields.bodyHtml, /src="https:\/\/example\.org\/broken\.jpg"/, 'a picture that did not come keeps its address');
  assert.equal(r.kept, 2);
  assert.equal(r.missed, 1);
  assert.equal(fetched.filter((u) => u.includes('a.jpg')).length, 1, 'each picture fetched once');
  assert.equal(fetched.find((u) => u.includes('a.jpg')), 'https://example.org/a.jpg?w=1&h=2', 'fetched as the address, not as HTML');
});

test('library pictures (signed addresses that expire) are kept in the site at publish; nothing else is fetched', async () => {
  const sas = 'https://acct123.blob.core.windows.net/mybrand/t/a.png?sv=1&se=2026&sig=abc';
  assert.equal(isSignedStorageUrl(sas, {}), true);
  assert.equal(isSignedStorageUrl(sas.replace(/&/g, '&amp;'), {}), true);
  assert.equal(isSignedStorageUrl('https://acct123.blob.core.windows.net/mybrand/a.png', {}), false, 'unsigned: does not expire');
  assert.equal(isSignedStorageUrl('http://acct123.blob.core.windows.net/a.png?sig=x', {}), false);
  assert.equal(isSignedStorageUrl('https://evil.example/a.png?sig=x', {}), false);
  assert.equal(isSignedStorageUrl('https://x.blob.core.windows.net.evil.example/a.png?sig=x', {}), false);
  assert.equal(isSignedStorageUrl('http://127.0.0.1:10000/devstoreaccount1/a.png?sig=x', {}), false);
  assert.equal(isSignedStorageUrl('http://127.0.0.1:10000/devstoreaccount1/a.png?sig=x', { SITE_MEDIA_COPY_ALLOW_LOOPBACK: 'true' }), true);
  assert.match(mediaPath(Buffer.from('x'), 'image/png'), /^media\/[0-9a-f]{16}\.png$/);
  assert.equal(mediaPath(Buffer.from('x'), 'text/html'), null);
  const html = `<img src="${sas.replace(/&/g, '&amp;')}"><img src="https://cdn.example/b.png?sig=1">`;
  const css = `.h{background:url(${sas})}`;
  const asked = [];
  const fetchImpl = async (u) => { asked.push(u); return new Response(Buffer.from('PNGDATA'), { status: 200, headers: { 'content-type': 'image/png' } }); };
  const r = await copySignedMedia(new Map([['index.html', Buffer.from(html)], ['assets/p.css', Buffer.from(css)]]), { fetchImpl, env: {} });
  assert.deepEqual(asked, [sas], 'one fetch, the real address, only the signed storage one');
  const path = mediaPath(Buffer.from('PNGDATA'), 'image/png');
  assert.equal(r.copied, 1);
  assert.equal(r.files.get(path).toString(), 'PNGDATA');
  assert.match(r.files.get('index.html').toString(), new RegExp(`src="/${path}"`));
  assert.match(r.files.get('index.html').toString(), /cdn\.example\/b\.png/);
  assert.ok(r.files.get('assets/p.css').toString().includes(`url(/${path})`));
  const none = await copySignedMedia(new Map([['index.html', Buffer.from(html)]]), { fetchImpl: async () => new Response('x', { status: 403 }), env: {} });
  assert.equal(none.failed, 1);
  assert.match(none.files.get('index.html').toString(), /sig=abc/, 'a picture that did not come keeps its address; the publish goes on');
});

test('only pictures, never too big, never followed elsewhere', async () => {
  const ok = (type, body = 'x', headers = {}) => async () => new Response(body, { status: 200, headers: { 'content-type': type, ...headers } });
  assert.equal(await fetchImage('https://a.example/x', { fetchImpl: ok('text/html') }), null);
  assert.equal(await fetchImage('https://a.example/x', { fetchImpl: ok('image/svg+xml'), allowSvg: false }), null);
  assert.ok(await fetchImage('https://a.example/x', { fetchImpl: ok('image/svg+xml') }));
  assert.equal(await fetchImage('https://a.example/x', { fetchImpl: ok('image/png', 'x', { 'content-length': String(MAX_MEDIA_BYTES + 1) }) }), null);
  let opts;
  await fetchImage('https://a.example/x', { fetchImpl: async (u, o) => { opts = o; return new Response('', { status: 200, headers: { 'content-type': 'image/png' } }); } });
  assert.equal(opts.redirect, 'error', 'a redirect is not followed (it could point inside our network)');
});

test('saving a post keeps its library pictures (signed addresses) on the platform; other pictures are left alone', async () => {
  const saved = [];
  const kept = [];
  fakes({ store: { savePost: async (pool, siteId, f) => { saved.push(f); return POST; } } });
  postsDeps.pictureDeps = () => ({
    fetchImage: async () => ({ bytes: Buffer.from('IMG'), type: 'image/png' }),
    mediaPath: () => 'media/0123456789abcdef.png',
    save: async (path, bytes, type, url) => kept.push([path, url]),
  });
  const signed = 'https://acct123.blob.core.windows.net/mybrand/a.png?sv=1&sig=abc';
  const r = await call(app(), 'POST', `/arion/sites/${SITE}/site-posts/posts`, {
    title: 'With pictures', landingId: LANDING, image: { src: signed, alt: 'A' },
    bodyHtml: `<p>x</p><img src="${signed.replace(/&/g, '&amp;')}" alt=""><img src="https://cdn.example.org/b.png" alt="">`,
  });
  assert.equal(r.status, 201);
  assert.equal(saved[0].image.src, '/media/0123456789abcdef.png');
  assert.match(saved[0].bodyHtml, /src="\/media\/0123456789abcdef\.png"/);
  assert.match(saved[0].bodyHtml, /src="https:\/\/cdn\.example\.org\/b\.png"/);
  assert.equal(kept.length, 1, 'the same picture kept once');
  assert.equal(kept[0][1], signed);
});

test("a blog page keeps its look: the Posts widget's own settings, checked; absent leaves the saved look alone", () => {
  assert.equal('look' in checkLanding({ name: 'Blog' }), false, 'no look sent: the Edit pop-up never wipes the saved look');
  assert.equal(checkLanding({ name: 'Blog', look: null }).look, null, 'null clears it');
  const look = checkLanding({ name: 'Blog', look: { options: { post_skin: 'archive', show_subscribe: true, posts_per_page: 9, 'card_gap@tablet': 16 }, content: { hero_bg_image: { src: '/media/a.jpg' } } } }).look;
  assert.deepEqual(look.options, { post_skin: 'archive', show_subscribe: true, posts_per_page: 9, 'card_gap@tablet': 16 });
  assert.deepEqual(look.content, { hero_bg_image: { src: '/media/a.jpg' } });
  assert.throws(() => checkLook([]), (e) => e.code === 'BAD_LOOK');
  assert.throws(() => checkLook({ options: { 'Bad Key': 1 } }), (e) => e.code === 'BAD_LOOK');
  assert.throws(() => checkLook({ options: { post_skin: { nested: 1 } } }), (e) => e.code === 'BAD_LOOK');
  assert.throws(() => checkLook({ options: { hero_title: 'x'.repeat(1000) }, content: { big: 'y'.repeat(LOOK_MAX_BYTES) } }), (e) => e.code === 'LOOK_TOO_BIG' && e.status === 413);
});

test('a new blog page with its look reaches the store; the publish view carries the look to the Portal', async () => {
  const calls = fakes({ tier: 'lite', store: { createLanding: async (pool, siteId, input, o) => { calls.push(['landing', input.slug, o.limit, input.look]); return LANDING; } } });
  const r = await call(app(), 'POST', `/arion/sites/${SITE}/site-posts/landings`, { name: 'Lawn Tips', look: { options: { post_skin: 'horizon', show_stats: true } } });
  assert.equal(r.status, 201);
  assert.deepEqual(calls[0], ['landing', 'lawn-tips', 1, { options: { post_skin: 'horizon', show_stats: true } }]);
  const bad = await call(app(), 'POST', `/arion/sites/${SITE}/site-posts/landings`, { name: 'Lawn Tips', look: { options: { post_skin: [1] } } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'BAD_LOOK');
  const v = publishView({ landings: [{ landingId: LANDING, name: 'B', slug: 'blog', kind: 'blog', intro: null, look: { options: { post_skin: 'archive' } }, posts: 0 }], posts: [], terms: [] });
  assert.deepEqual(v.landings[0].look, { options: { post_skin: 'archive' } });
});

/* ── addresses (link audit 15 Nov 2026: the IA site's 95 posts lived at the root) ── */

const rootPost = (id, slug, body = '<p>x</p>') => wp(id, slug, {
  link: `https://www.example.org/${slug}/`,
  content: { rendered: body },
  _embedded: {
    author: [{ name: 'Avery', link: 'https://example.org/author/avery/' }],
    'wp:term': [[{ taxonomy: 'category', name: 'How-To &amp; Resources', slug: 'how-to-resources' }, { taxonomy: 'category', name: 'Uncategorized', slug: 'uncategorized' }], [{ taxonomy: 'post_tag', name: "Brandon's Take", slug: 'brandons-take' }]],
  },
});

test("a WordPress post's own address, its author's archive and its categories' and tags' WordPress addresses come with it", () => {
  const m = mapWordPressPost(rootPost(9, 'scope-a-project'), { landingId: LANDING, base: 'https://example.org' });
  assert.equal(m.oldPath, '/scope-a-project/', 'www or not, it is the site itself');
  assert.equal(m.authorPath, '/author/avery/');
  assert.deepEqual(m.terms, [{ kind: 'category', name: 'How-To & Resources', slug: 'how-to-resources' }, { kind: 'tag', name: "Brandon's Take", slug: 'brandons-take' }], "WordPress's slugs, not ours (how-to-and-resources, brandon-s-take)");
  assert.equal(mapWordPressPost(rootPost(9, 'x'), { landingId: LANDING, base: 'https://other.example' }).oldPath, null, "another site's address is not this site's");
  assert.equal(mapWordPressPost(rootPost(9, 'x'), { landingId: LANDING }).oldPath, null);
  assert.deepEqual(ownPath('/a/b/?q=1#h', 'https://example.org'), { path: '/a/b/', rest: '?q=1#h' });
  assert.equal(ownPath('https://evil.example/a/', 'https://example.org'), null);
  assert.equal(ownPath('javascript:alert(1)', 'https://example.org'), null);
});

test("links in a post to the site's own pages point at their new addresses; other sites and uploaded files are left alone", () => {
  const moved = new Map([['/other-post', '/insights/other-post/'], ['/platforms/x', 'https://ida.example/products/']]);
  const html = '<p><a href="https://example.org/other-post/">a</a> <a href="/other-post/#part">b</a> <a href="https://www.example.org/platforms/x/">c</a>'
    + ' <a href="https://example.org/contact/">d</a> <a href="https://example.org/wp-content/uploads/a.pdf">e</a> <a href="https://cdn.example/z/">f</a> <a href="#top">g</a> <a href="mailto:a@b.example">h</a></p>';
  const r = pointOwnLinks(html, 'https://example.org', (p) => moved.get(p) || null);
  assert.match(r.html, /<a href="\/insights\/other-post\/">a<\/a>/, 'a post brought over: its new address, no host');
  assert.match(r.html, /<a href="\/insights\/other-post\/#part">b<\/a>/, 'its anchor kept');
  assert.match(r.html, /<a href="https:\/\/ida\.example\/products\/">c<\/a>/, 'a redirected address: where it goes, no hop');
  assert.match(r.html, /<a href="\/contact\/">d<\/a>/, 'any other page of the site: the same path on the new site');
  assert.match(r.html, /<a href="https:\/\/example\.org\/wp-content\/uploads\/a\.pdf">e<\/a>/, 'an uploaded file keeps its address');
  assert.match(r.html, /<a href="https:\/\/cdn\.example\/z\/">f<\/a>/);
  assert.match(r.html, /<a href="#top">g<\/a>/);
  assert.equal(r.changed, 4);
  assert.equal(r.files, 1, 'counted: it goes when WordPress goes');
});

test('an import onto a landing page redirects every old address to the new one, the author archive to the landing page, and makes the WordPress categories first', async () => {
  const saved = []; const redirects = []; const termLists = [];
  const deps = {
    read: async () => [rootPost(2, 'second', '<p>See <a href="https://example.org/first/">the first</a> and <a href="/book-a-call/">book</a>.</p>'), rootPost(1, 'first')],
    existing: async () => new Set(),
    takenSlugs: async () => new Set(),
    siteRedirects: [{ from: '/book-a-call', to: 'https://book.example/ia/' }],
    ensureTerms: async (list) => termLists.push(list),
    redirect: async (from, to) => { redirects.push([from, to]); return true; },
    save: async (f, ref) => saved.push([ref, f.slug, f.bodyHtml]),
  };
  const r = await importWordPressPosts({ siteId: SITE, landingId: LANDING, landingSlug: 'insights', base: 'https://example.org' }, deps);
  assert.equal(r.imported, 2);
  assert.equal(r.redirects, 3, 'two posts and one author archive');
  assert.deepEqual(redirects, [['/first/', '/insights/first/'], ['/second/', '/insights/second/'], ['/author/avery/', '/insights/']]);
  assert.equal(r.linksPointed, 2);
  assert.match(saved[1][2], /href="\/insights\/first\/"/);
  assert.match(saved[1][2], /href="https:\/\/book\.example\/ia\/"/);
  assert.equal(termLists.length, 1, 'once, before the posts are saved');
  assert.deepEqual(termLists[0].map((t) => t.slug), ['how-to-resources', 'brandons-take']);
});

test('the import route: the redirects go to SEO > Redirects, never for a page or landing page of the website; categories keep their WordPress slugs', async () => {
  const redirected = []; const made = [];
  fakes({ store: {
    readAll: async () => ({ landings: [{ landingId: LANDING, name: 'Insights', slug: 'insights', posts: 0 }], posts: [], terms: [{ termId: 'T0', kind: 'tag', name: "Brandon's Take", slug: 'brandon-s-take', posts: 0 }] }),
    createTerm: async (pool, siteId, t) => { made.push([t.kind, t.name, t.slug]); return 'TERM'; },
  } });
  Object.assign(postsDeps, {
    readWordPress: async () => [rootPost(3, 'pricing'), rootPost(4, 'insights'), rootPost(5, 'real-post')],
    siteRedirects: async () => [],
    pagePaths: async () => new Set(['/', '/pricing']),
    redirect: async (pool, siteId, from, to) => { redirected.push([from, to]); return true; },
  });
  const r = await call(app(), 'POST', `/arion/sites/${SITE}/site-posts/import-wordpress`, { landingId: LANDING });
  assert.equal(r.status, 200);
  assert.deepEqual(redirected, [['/real-post/', '/insights/real-post/'], ['/author/avery/', '/insights/']], '/pricing/ is a page of the website and /insights/ its landing page: kept');
  assert.equal(r.body.data.redirects, 2);
  assert.deepEqual(made, [['category', 'How-To & Resources', 'how-to-resources']], "a tag the website already has is not made again");
});

// D-ARION-POSTS-TIER-LEGACY-ROWS (16 Nov 2026): the plan comes from the subscription first; the raise-only
// arion.tenant / arion.site rows are only the fallback, so a business moved down gets the lower plan's limit.
test('the landing page limit follows the plan the business pays for, not the raise-only rows', async () => {
  const rowsSay = (tiers) => ({ request: () => ({ input() { return this; }, query: async () => ({ recordset: tiers.map((t) => ({ t })) }) }) });
  const realTierOf = keep.tierOf;
  Object.assign(postsDeps, { purchased: async () => ({ state: 'owned', tier: 'standard' }) });
  assert.equal(await realTierOf(rowsSay(['business', 'pro']), SITE), 'standard', 'moved down from Business to Standard: Standard');
  Object.assign(postsDeps, { purchased: async () => ({ state: 'undecided', tier: null }) });
  assert.equal(await realTierOf(rowsSay(['lite', 'pro']), SITE), 'pro', 'subscription unreadable: the highest row, as before');
  Object.assign(postsDeps, { purchased: async () => ({ state: 'owned', tier: null }) });
  assert.equal(await realTierOf(rowsSay(['business']), SITE), 'business', 'owned with no tier word: the rows');
  Object.assign(postsDeps, { purchased: async () => ({ state: 'owned', tier: 'pro' }) });
  assert.equal(landingLimit(await realTierOf(rowsSay(['business']), SITE)), 3, 'Pro after Business: 3 landing pages, not 5');
});

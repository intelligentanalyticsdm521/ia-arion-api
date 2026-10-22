// test/site-redirects.test.mjs — the in-house SEO checker's redirects and 404s
// (piece 6; lib/siteRedirects/store.js, lib/sitePosts/moves.js,
// routes/arion/seoRedirects.js, routes/publicSite404.js, the automatic redirects
// in routes/arion/sitePosts.js) and staging kept out of search
// (lib/sitePublish/transforms.js forStaging).
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { bare, checkInput, worthTracking } from '../lib/siteRedirects/store.js';
import { postMoves, landingMoves, termMoves } from '../lib/sitePosts/moves.js';
import { forStaging, htaccess, STAGING_ROBOTS } from '../lib/sitePublish/transforms.js';
import redirectsRouter, { redirectDeps } from '../routes/arion/seoRedirects.js';
import site404Router, { site404Deps, underLimit } from '../routes/publicSite404.js';
import postsRouter, { postsDeps } from '../routes/arion/sitePosts.js';

const SITE = '11111111-2222-4333-8444-555555555555';
const RID = '22222222-3333-4444-8555-666666666666';
const L1 = '33333333-4444-4555-8666-777777777777';
const P1 = '44444444-5555-4666-8777-888888888888';
const T1 = '55555555-6666-4777-8888-999999999999';

test('a redirect: an old site address to a site path or an https address; never the home page, never itself', () => {
  assert.deepEqual(checkInput({ from: '/old-page/', to: '/new-page/' }), { from: '/old-page', to: '/new-page/', code: 301 });
  assert.deepEqual(checkInput({ from: '/promo', to: 'https://example.org/sale', code: 302 }), { from: '/promo', to: 'https://example.org/sale', code: 302 });
  assert.throws(() => checkInput({ from: 'old', to: '/x/' }), (e) => e.code === 'BAD_FROM' && e.message.includes('starts with /'));
  assert.throws(() => checkInput({ from: '/', to: '/x/' }), /home page/);
  assert.throws(() => checkInput({ from: '/a b', to: '/x/' }), (e) => e.code === 'BAD_FROM');
  assert.throws(() => checkInput({ from: '/a', to: 'http://insecure.example/' }), (e) => e.code === 'BAD_TO');
  assert.throws(() => checkInput({ from: '/a', to: 'javascript:alert(1)' }), (e) => e.code === 'BAD_TO');
  assert.throws(() => checkInput({ from: '/same/', to: '/same/' }), (e) => e.code === 'LOOP');
  assert.equal(bare('/x///'), '/x');
  assert.equal(bare('/'), '/');
});

test("a 404 worth showing: not the robots' usual noise", () => {
  for (const p of ['/old-page/', '/blog/spring-tips', '/services/mowing.html']) assert.equal(worthTracking(p), true, p);
  for (const p of ['/wp-login.php', '/wp-admin/', '/xmlrpc.php', '/.env', '/.git/config', '/index.php', '/backup.sql', '/a<script>', 'no-slash', `/${'x'.repeat(500)}`]) assert.equal(worthTracking(p), false, p);
});

test('what a change moves: a live post, a landing page and its live posts, a category or tag', () => {
  const now = new Date('2026-10-22T12:00:00Z');
  const L = { landingId: L1, slug: 'tips' };
  const L2 = { landingId: 'L2', slug: 'news' };
  const post = { postId: P1, landingId: L1, slug: 'old', status: 'published', publishedAt: '2026-10-01T00:00:00Z', trashed: false };
  assert.deepEqual(postMoves(post, L, { ...post, slug: 'new' }, L, now), [{ from: '/tips/old', to: '/tips/new/' }]);
  assert.deepEqual(postMoves(post, L, { ...post, landingId: 'L2' }, L2, now), [{ from: '/tips/old', to: '/news/old/' }]);
  assert.deepEqual(postMoves(post, L, post, L, now), [], 'nothing moved');
  assert.deepEqual(postMoves({ ...post, status: 'draft' }, L, { ...post, slug: 'new' }, L, now), [], 'a draft was never on the website');
  assert.deepEqual(postMoves({ ...post, publishedAt: '2026-11-01T00:00:00Z' }, L, { ...post, slug: 'new' }, L, now), [], 'a future post is not on the website yet');
  assert.deepEqual(postMoves({ ...post, trashed: true }, L, { ...post, slug: 'new' }, L, now), []);
  const posts = [post, { ...post, postId: 'P2', slug: 'draft', status: 'draft' }, { ...post, postId: 'P3', landingId: 'L2', slug: 'other' }];
  assert.deepEqual(landingMoves('tips', 'lawn-tips', posts, L1, now), [{ from: '/tips', to: '/lawn-tips/' }, { from: '/tips/old', to: '/lawn-tips/old/' }]);
  assert.deepEqual(landingMoves('tips', 'tips', posts, L1, now), []);
  assert.deepEqual(termMoves('category', 'lawn', 'lawn-care'), [{ from: '/category/lawn', to: '/category/lawn-care/' }]);
  assert.deepEqual(termMoves('tag', 'a', 'a'), []);
  assert.deepEqual(termMoves('folder', 'a', 'b'), []);
});

test('staging is never in search engines: robots keeps out, no sitemap, noindex on every page, the header on a static host', () => {
  const files = new Map([['index.html', Buffer.from('<html><head><title>x</title></head><body></body></html>')], ['sitemap.xml', Buffer.from('<urlset/>')], ['robots.txt', Buffer.from('User-agent: *\nAllow: /\n')], ['assets/a.css', Buffer.from('a{}')]]);
  const out = forStaging(files);
  assert.equal(out.get('robots.txt').toString(), STAGING_ROBOTS);
  assert.equal(out.has('sitemap.xml'), false);
  assert.match(out.get('index.html').toString(), /<meta name="robots" content="noindex, nofollow"><\/head>/);
  assert.equal(out.get('assets/a.css').toString(), 'a{}');
  assert.match(htaccess({ staging: true }), /X-Robots-Tag "noindex, nofollow"/);
  assert.doesNotMatch(htaccess({}), /X-Robots-Tag/);
});

/* ── routes ── */

function app(router, mount, role = 'admin') {
  const a = express();
  a.use(express.json());
  a.use((req, res, next) => { req.tenant = { tenantId: 'T1' }; req.tenantRole = role; next(); });
  a.use(mount, router);
  return a;
}
async function call(a, method, url, body, headers = {}) {
  const server = a.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body == null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  } finally { server.close(); }
}

const keepR = { ...redirectDeps };
const keep404 = { ...site404Deps };
const keepP = { ...postsDeps };
test.afterEach(() => { Object.assign(redirectDeps, keepR); Object.assign(site404Deps, keep404); Object.assign(postsDeps, keepP); });

test('Redirects routes: list, add checked, a read-only member never changes', async () => {
  const calls = [];
  Object.assign(redirectDeps, {
    getPool: async () => ({}), loadSite: async () => ({ site_id: SITE }),
    store: {
      list: async () => [{ redirectId: RID, from: '/a', to: '/b/', code: 301, source: 'manual' }],
      listNotFound: async () => [{ path: '/gone/', hits: 3 }],
      create: async (pool, s, r, o) => { calls.push(['create', r, o.source]); return RID; },
      update: async () => true, remove: async () => true, clearNotFound: async (pool, s, p) => { calls.push(['clear', p]); return true; },
    },
  });
  const a = app(redirectsRouter, '/arion/sites/:siteId/seo-redirects');
  const g = await call(a, 'GET', `/arion/sites/${SITE}/seo-redirects`);
  assert.equal(g.body.data.notFound[0].hits, 3);
  assert.equal((await call(a, 'POST', `/arion/sites/${SITE}/seo-redirects`, { from: 'x', to: '/y/' })).status, 400);
  assert.equal((await call(a, 'POST', `/arion/sites/${SITE}/seo-redirects`, { from: '/gone/', to: '/new/', fromNotFound: true })).status, 201);
  assert.deepEqual(calls[0], ['create', { from: '/gone', to: '/new/', code: 301 }, '404']);
  assert.equal((await call(a, 'DELETE', `/arion/sites/${SITE}/seo-redirects/not-found?path=/gone/`)).status, 200);
  const ro = app(redirectsRouter, '/arion/sites/:siteId/seo-redirects', 'read_only');
  assert.equal((await call(ro, 'GET', `/arion/sites/${SITE}/seo-redirects`)).status, 200);
  assert.equal((await call(ro, 'POST', `/arion/sites/${SITE}/seo-redirects`, { from: '/a', to: '/b/' })).status, 403);
  assert.equal((await call(ro, 'DELETE', `/arion/sites/${SITE}/seo-redirects/${RID}`)).status, 403);
  assert.equal(calls.length, 2);
});

test('the 404 beacon: only a site we know, never the noise, at most 30 a minute from one visitor, nothing comes back', async () => {
  const kept = [];
  Object.assign(site404Deps, { getPool: async () => ({}), siteExists: async (pool, id) => id === SITE, record: async (pool, s, p, ref) => kept.push([p, ref]), now: () => 1_000_000 });
  const a = express();
  a.use('/public/site-404', site404Router);
  const send = (id, body, ip = '198.51.100.1') => call(a, 'POST', `/public/site-404/${id}`, JSON.stringify(body), { 'content-type': 'text/plain', 'x-forwarded-for': ip });
  assert.equal((await send(SITE, { path: '/old-page/?utm=x', ref: 'https://google.com/search?q=a' })).status, 204);
  assert.deepEqual(kept[0], ['/old-page/', 'https://google.com/search?q=a']);
  await send(SITE, { path: '/wp-login.php' });
  await send('22222222-3333-4444-8555-000000000000', { path: '/x/' });
  await send('not-a-guid', { path: '/x/' });
  await send(SITE, { path: '/y/', ref: 'javascript:alert(1)' });
  assert.equal(kept.length, 2);
  assert.equal(kept[1][1], null, 'a referrer that is not an address is not kept');
  for (let i = 0; i < 40; i++) await send(SITE, { path: `/z${i}/` }, '203.0.113.9');
  assert.equal(kept.filter(([p]) => p.startsWith('/z')).length, 30);
  assert.equal(underLimit('fresh', 5_000_000), true);
});

test('changing a live post\'s address, a landing page\'s or a category\'s makes the redirect', async () => {
  const redirects = [];
  const post = { postId: P1, landingId: L1, slug: 'old', status: 'published', publishedAt: '2026-10-01T00:00:00Z', trashed: false, termIds: [] };
  Object.assign(postsDeps, {
    getPool: async () => ({}), loadSite: async () => ({ site_id: SITE, domain: 'example.org' }), tierOf: async () => 'business', now: () => new Date('2026-10-22T12:00:00Z'), env: {},
    pictureDeps: () => ({ fetchImage: async () => null, mediaPath: () => null, save: async () => {} }),
    redirect: async (pool, s, from, to) => redirects.push([from, to]),
    store: {
      readAll: async () => ({ landings: [{ landingId: L1, slug: 'tips', posts: 1 }], posts: [post], terms: [{ termId: T1, kind: 'category', slug: 'lawn', posts: 1 }] }),
      savePost: async () => P1,
      getPost: async () => ({ ...post, slug: 'new' }),
      updateLanding: async () => true,
      updateTerm: async () => true,
    },
  });
  const a = app(postsRouter, '/arion/sites/:siteId/site-posts');
  assert.equal((await call(a, 'PUT', `/arion/sites/${SITE}/site-posts/posts/${P1}`, { title: 'T', slug: 'new', landingId: L1, status: 'published' })).status, 200);
  assert.deepEqual(redirects.shift(), ['/tips/old', '/tips/new/']);
  assert.equal((await call(a, 'PUT', `/arion/sites/${SITE}/site-posts/landings/${L1}`, { name: 'Lawn tips', slug: 'lawn-tips' })).status, 200);
  assert.deepEqual(redirects.splice(0), [['/tips', '/lawn-tips/'], ['/tips/old', '/lawn-tips/old/']]);
  assert.equal((await call(a, 'PUT', `/arion/sites/${SITE}/site-posts/terms/${T1}`, { kind: 'category', name: 'Lawn care' })).status, 200);
  assert.deepEqual(redirects.splice(0), [['/category/lawn', '/category/lawn-care/']]);
  assert.equal((await call(a, 'POST', `/arion/sites/${SITE}/site-posts/posts`, { title: 'Brand new', landingId: L1 })).status, 201);
  assert.equal(redirects.length, 0, 'a new post moves nothing');
});

test('the 404 page: served as 404.html at any address (base /), noindex, the beacon when our API is known; /404/ is not a page', async () => {
  const { withNotFoundPage } = await import('../lib/sitePublish/transforms.js');
  const files = new Map([['404/index.html', Buffer.from('<html><head><title>Lost</title><link href="../assets/a.css"></head><body><h1>Lost</h1></body></html>')], ['index.html', Buffer.from('<html></html>')]]);
  const out = withNotFoundPage(files, { siteId: SITE, base: 'https://api.example' });
  assert.equal(out.has('404/index.html'), false);
  const html = out.get('404.html').toString();
  assert.match(html, /<head><base href="\/"><meta name="robots" content="noindex"><title>/);
  assert.match(html, /navigator\.sendBeacon\("https:\/\/api\.example\/public\/site-404\/11111111-2222-4333-8444-555555555555"/);
  assert.match(html, /<\/script><\/body>/);
  assert.doesNotMatch(withNotFoundPage(files, { siteId: SITE, base: '' }).get('404.html').toString(), /sendBeacon/, 'no API address, no beacon');
  assert.equal(withNotFoundPage(new Map([['index.html', Buffer.from('x')]]), { siteId: SITE, base: 'https://a' }).has('404.html'), false, 'no 404 page, nothing made up');
});

test("staging's forms carry the staging mark (they work, nothing is kept)", () => {
  const out = forStaging(new Map([['contact/index.html', Buffer.from('<html><head></head><body><form class="ds-form x" method="post" action="/a"><input name="email"></form></body></html>')]]));
  assert.match(out.get('contact/index.html').toString(), /<form class="ds-form x" method="post" action="\/a"><input type="hidden" name="ia_env" value="staging">/);
});

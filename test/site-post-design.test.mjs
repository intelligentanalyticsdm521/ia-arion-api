// test/site-post-design.test.mjs — a post's body built in Website Studio
// (Brandon, 6 Nov 2026, approving the website mockup: "posts use the same
// flow"; migration 111_site_post_design): PUT /site-posts/posts/:id/design
// keeps { sections, parts } on the post; the post reads it back; the publish
// view carries it (the Portal compiles it in place of the words body, with
// the post's own header and footer); and the WordPress host takes the
// compiled pages as they are, so each page keeps the header and footer the
// Portal resolved for it.
//
// Mutations (run by hand, 6 Nov 2026):
//   · checkPostDesign accepting any header id (no PART_ID check)      → "a header that is not a part id" fails
//   · the route skipping checkPostDesign (saving req.body.design raw) → "a body with no sections is refused" fails
//   · postView dropping design                                        → "the post reads it back" fails
//   · publishView dropping design                                     → "the publish view carries it" fails
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { checkPostDesign, DESIGN_MAX_BYTES, publishView } from '../lib/sitePosts/store.js';
import router, { postsDeps } from '../routes/arion/sitePosts.js';
import { publishWordpress } from '../lib/sitePublish/targets/wordpress.js';
import { buildManifest } from '../lib/sitePublish/manifest.js';

const SITE = '11111111-2222-4333-8444-555555555555';
const POST = '33333333-4444-4555-8666-777777777777';
const section = (id, text) => ({ id, columns: [{ id: `${id}-c1`, widgets: [{ id: `${id}-w`, type: 'text', content: { body: `<p>${text}</p>` } }] }] });

test('checkPostDesign keeps the sections and the post\'s own header and footer', () => {
  const r = checkPostDesign({ sections: [section('s1', 'hi')], parts: { header: 'header-landing', footer: 'none' }, extra: 'dropped' });
  assert.deepEqual(r.design, { sections: [section('s1', 'hi')], parts: { header: 'header-landing', footer: 'none' } });
  assert.equal(r.json, JSON.stringify(r.design));
  assert.deepEqual(checkPostDesign({ sections: [], parts: { header: '' } }).design, { sections: [] }, 'no choice: no parts');
});

test('a body with no sections is refused; so is a header that is not a part id; so is one too big', () => {
  assert.throws(() => checkPostDesign(null), (e) => e.code === 'BAD_DESIGN' && e.status === 400);
  assert.throws(() => checkPostDesign({ sections: 'x' }), (e) => e.code === 'BAD_DESIGN');
  assert.throws(() => checkPostDesign({ sections: [{ id: 's' }] }), (e) => e.code === 'BAD_DESIGN', 'a section needs its columns');
  assert.throws(() => checkPostDesign({ sections: [], parts: { header: '<script>' } }), (e) => e.code === 'BAD_DESIGN');
  assert.throws(() => checkPostDesign({ sections: [], parts: { footer: 7 } }), (e) => e.code === 'BAD_DESIGN');
  const big = { sections: [section('s', 'x'.repeat(DESIGN_MAX_BYTES))] };
  assert.throws(() => checkPostDesign(big), (e) => e.code === 'DESIGN_TOO_BIG' && e.status === 413);
});

test('the publish view carries the Studio body of a live post', () => {
  const all = {
    landings: [{ landingId: 'L1', name: 'Blog', slug: 'blog', kind: 'blog', intro: null, posts: 1 }],
    posts: [{ postId: 'P1', landingId: 'L1', title: 'A', slug: 'a', excerpt: 'e', bodyHtml: '', image: null, status: 'published', publishedAt: '2026-11-01T00:00:00Z', trashed: false, trashedAt: null, updatedBy: null, termIds: [], design: { sections: [section('s1', 'STUDIO')], parts: { header: 'none' } } }],
    terms: [],
  };
  const v = publishView(all, new Date('2026-11-06T00:00:00Z'));
  assert.deepEqual(v.posts[0].design, { sections: [section('s1', 'STUDIO')], parts: { header: 'none' } });
});

/* ── the route ── */

function app({ role = 'admin' } = {}) {
  const a = express();
  a.use(express.json({ limit: '4mb' }));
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
function fakes(store = {}) {
  const calls = [];
  const rows = new Map();
  Object.assign(postsDeps, {
    getPool: async () => ({}),
    loadSite: async () => ({ site_id: SITE }),
    now: () => new Date('2026-11-06T12:00:00Z'),
    store: {
      savePostDesign: async (pool, siteId, postId, json, by) => { calls.push([siteId, postId, json, by]); if (postId !== POST) return null; rows.set(postId, json); return { updatedAt: '2026-11-06T12:00:00Z' }; },
      getPost: async (pool, siteId, postId) => (rows.has(postId) ? { postId, design: JSON.parse(rows.get(postId)) } : null),
      ...store,
    },
  });
  return calls;
}

test('PUT /posts/:id/design keeps the body on the post, and the post reads it back', async () => {
  const calls = fakes();
  const design = { sections: [section('s1', 'Hello')], parts: { footer: 'main-footer' } };
  const r = await call(app(), 'PUT', `/arion/sites/${SITE}/site-posts/posts/${POST}/design`, { design });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data, { postId: POST, updatedAt: '2026-11-06T12:00:00Z' });
  assert.equal(calls[0][0], SITE);
  assert.deepEqual(JSON.parse(calls[0][2]), design);
  const g = await call(app(), 'GET', `/arion/sites/${SITE}/site-posts/posts/${POST}`);
  assert.deepEqual(g.body.data.design, design);
});

test('the route refuses what is not a body, a post that is not here, a bad id and a read-only member', async () => {
  fakes();
  assert.equal((await call(app(), 'PUT', `/arion/sites/${SITE}/site-posts/posts/${POST}/design`, { design: { nope: 1 } })).status, 400);
  assert.equal((await call(app(), 'PUT', `/arion/sites/${SITE}/site-posts/posts/${POST}/design`, {})).status, 400);
  assert.equal((await call(app(), 'PUT', `/arion/sites/${SITE}/site-posts/posts/44444444-4444-4444-8444-444444444444/design`, { design: { sections: [] } })).status, 404);
  assert.equal((await call(app(), 'PUT', `/arion/sites/${SITE}/site-posts/posts/nope/design`, { design: { sections: [] } })).status, 400);
  assert.equal((await call(app({ role: 'read_only' }), 'PUT', `/arion/sites/${SITE}/site-posts/posts/${POST}/design`, { design: { sections: [] } })).status, 403);
});

/* ── the WordPress host gets each page with the header and footer the Portal resolved ── */

test('a WordPress-hosted builder site: the plugin is sent each compiled page byte for byte, its own header and footer in it', async () => {
  // What the Portal's compileSite hands the publish: the offer page has the Landing header and no footer.
  const files = new Map([
    ['index.html', Buffer.from('<!doctype html><html><body><header class="ds-s"><p>MAIN-HEADER</p></header><main id="main"></main><footer class="ds-s"><p>MAIN-FOOTER</p></footer></body></html>')],
    ['spring-cleanup/index.html', Buffer.from('<!doctype html><html><body><header class="ds-s"><p>LANDING-HEADER</p></header><main id="main"></main></body></html>')],
  ]);
  const manifest = buildManifest(files);
  const sent = [];
  const r = await publishWordpress({ site: { site_id: SITE }, files, manifest, previous: null, version: 3 }, {
    pluginGet: async () => ({ ok: true, data: { manifest: {} } }),
    pluginPost: async (_site, path, body) => { sent.push(...body.files); return { ok: true }; },
  });
  assert.equal(r.uploaded, 2);
  const page = (p) => Buffer.from(sent.find((f) => f.path === p).base64, 'base64').toString('utf8');
  assert.match(page('index.html'), /MAIN-HEADER[\s\S]*MAIN-FOOTER/);
  assert.match(page('spring-cleanup/index.html'), /LANDING-HEADER/);
  assert.doesNotMatch(page('spring-cleanup/index.html'), /MAIN-HEADER|MAIN-FOOTER/);
});

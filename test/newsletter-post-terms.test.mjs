// Every newsletter post on the website carries a category AND a tag (Brandon
// 28 Oct 2026), through one writer for the Portal and the scheduler. The
// business's own Category and Tag (Newsletter settings) are what land;
// "Newsletter" only when the caller names none.
// MUTATION-TESTED: the default merged back in beside the business's terms ->
// "the business's own terms land, and only those"; NEWSLETTER_TERMS emptied ->
// "none configured: Newsletter"; the guard removed from the internal door ->
// "the internal door needs the token".
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { postToSite, newsletterTerms } from '../routes/arion/plugin.js';
import { createNewsletterPostRouter } from '../routes/internal/newsletterPost.js';

const fakePool = () => ({ request() { const r = { input() { return r; }, query: async () => ({ recordset: [{ site_id: 's1', domain: 'example.org' }] }) }; return r; } });

test("the business's own terms land, and only those, once each", async () => {
  let got = null;
  const out = await postToSite('8c9527b9-8999-4b31-a306-f3d4ccc39fbd', { title: 'Issue 7', content_html: '<p>x</p>', categories: ['Monthly Brief', ' Monthly Brief '], tags: ['October'] }, {
    getPool: async () => fakePool(),
    compose: async (a) => { got = a; return { ok: true, postId: 5, postUrl: 'https://example.org/i7/' }; },
  });
  assert.equal(out.status, 201);
  assert.deepEqual(got.categories, ['Monthly Brief']);
  assert.deepEqual(got.tags, ['October']);
  assert.deepEqual(out.body.categories, ['Monthly Brief'], 'the answer says what landed');
});

test('none configured: Newsletter, for the category and the tag', async () => {
  let got = null;
  assert.deepEqual(newsletterTerms(['', '  ', null]), ['Newsletter']);
  assert.deepEqual(newsletterTerms(undefined), ['Newsletter']);
  const bare = await postToSite('8c9527b9-8999-4b31-a306-f3d4ccc39fbd', { title: 'T', content_html: '<p>x</p>' }, {
    getPool: async () => fakePool(), compose: async (a) => { got = a; return { ok: true, postId: 6 }; },
  });
  assert.equal(bare.status, 201);
  assert.deepEqual(got.categories, ['Newsletter']);
  assert.deepEqual(got.tags, ['Newsletter']);
});

test('the internal door needs the token', async () => {
  const app = express();
  app.use('/internal/newsletter-post', createNewsletterPostRouter({ env: { PLATFORM_INTERNAL_TOKEN: 'secret-xyz' }, post: async () => ({ status: 201, body: { ok: true } }) }));
  const srv = app.listen(0); const port = srv.address().port;
  try {
    const body = JSON.stringify({ tenantId: '8c9527b9-8999-4b31-a306-f3d4ccc39fbd', title: 'T', content_html: '<p>x</p>' });
    const no = await fetch(`http://127.0.0.1:${port}/internal/newsletter-post`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(no.status, 401);
    const yes = await fetch(`http://127.0.0.1:${port}/internal/newsletter-post`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-internal-token': 'secret-xyz' }, body });
    assert.equal(yes.status, 201);
  } finally { srv.close(); }
});

test('a draft is made as a draft and answers the address it will have', async () => {
  let got = null;
  const out = await postToSite('8c9527b9-8999-4b31-a306-f3d4ccc39fbd', { title: 'Issue 7', content_html: '<p>x</p>', status: 'draft', slug: 'Intelligence Brief October 2026 Issue 007' }, {
    getPool: async () => fakePool(),
    compose: async (a) => { got = a; return { ok: true, postId: 9, postUrl: 'https://example.org/?p=9' }; },
  });
  assert.equal(got.status, 'draft');
  assert.equal(out.body.status, 'draft');
  assert.equal(out.body.post_url, 'https://example.org/intelligence-brief-october-2026-issue-007/');
  await postToSite('8c9527b9-8999-4b31-a306-f3d4ccc39fbd', { title: 'Issue 7', content_html: '<p>x</p>' }, {
    getPool: async () => fakePool(), compose: async (a) => { got = a; return { ok: true, postId: 9, postUrl: 'https://example.org/i7/' }; },
  });
  assert.equal(got.status, 'publish', 'publish stays the default');
});

// test/training-controls.test.mjs - the "pasted" signal on ARION's two editors (Brandon, 16 Nov 2026;
// Terms "Help improve IDA"; LUMEN migration 344; lib/argus/textOrigin.js, the twin of LUMEN's):
//   - Website Studio > Posts: a saved post's words are a person's own, or "pasted" when one paste brought most of them;
//   - the blog draft editor (Needs you > Edit, PATCH /arion/content-agent/output/:id): how the owner's edited words
//     arrived is noted on the draft's origin row.
//
// MUTATION CHECKS (each run by hand when this was written, each went red):
//   - sitePosts save dropping `entry:`                -> "the post's save passes the editor's count"
//   - contentAgentEdit not calling noteEntry          -> "the draft edit notes how the words arrived"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import router, { postsDeps } from '../routes/arion/sitePosts.js';
import { makeContentAgentEditRouter } from '../routes/arion/contentAgentEdit.js';
import { entryMethodOf, parseTextEntry } from '../lib/argus/textOrigin.js';

const SITE = '11111111-2222-4333-8444-555555555555';
const POST = '33333333-4444-4555-8666-777777777777';
const LANDING = '22222222-4444-4555-8666-777777777777';
const TENANT = '55555555-2222-4333-8444-555555555555';

function app(mount, r) {
  const a = express();
  a.use(express.json({ limit: '4mb' }));
  a.use((req, res, next) => { req.tenant = { tenantId: TENANT }; req.tenantRole = 'admin'; next(); });
  a.use(mount, r);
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

test('the twin helper reads the editor count the same way LUMEN does', () => {
  assert.deepEqual(parseTextEntry({ typed: 1, pasted: 900, largestPaste: 900 }), { typed: 1, pasted: 900, largestPaste: 900 });
  assert.equal(entryMethodOf({ typed: 1, pasted: 900, largestPaste: 900 }, 'x'.repeat(900)).method, 'pasted');
  assert.equal(parseTextEntry({ typed: '1', pasted: 0, largestPaste: 0 }), null);
});

test('Website Studio > Posts: the save passes the editor count and the words to the origin ledger', async () => {
  const tagged = [];
  Object.assign(postsDeps, {
    getPool: async () => ({}),
    loadSite: async () => ({ site_id: SITE }),
    now: () => new Date('2026-11-16T12:00:00Z'),
    pictureDeps: () => ({}),
    tagOrigin: async (pool, p) => { tagged.push(p); return null; },
    store: {
      savePost: async () => POST,
      getPost: async () => ({ postId: POST, landingId: LANDING, title: 'Roof day' }),
      readAll: async () => ({ landings: [], posts: [], terms: [] }),
    },
  });
  const textEntry = { typed: 4, pasted: 300, largestPaste: 300 };
  const r = await call(app('/arion/sites/:siteId/site-posts', router), 'POST', `/arion/sites/${SITE}/site-posts/posts`,
    { landingId: LANDING, title: 'Roof day', bodyHtml: '<p>We fixed six roofs.</p>', status: 'draft', categories: [], tags: [], textEntry });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(tagged.length, 1);
  const t = tagged[0];
  assert.equal(t.tenantId, TENANT);
  assert.equal(t.kind, 'website_post');
  assert.equal(t.refTable, 'arion.site_post');
  assert.equal(t.refId, POST);
  assert.equal(t.matchByText, false);
  assert.deepEqual(t.entry, textEntry);
  assert.match(t.text, /Roof day/);
  assert.match(t.text, /We fixed six roofs\./);
  assert.doesNotMatch(t.text, /<p>/, 'words, not markup');
});

test('the blog draft editor: an edit with a count notes how the words arrived on the draft row; one without does not', async () => {
  const noted = [];
  const r = makeContentAgentEditRouter({
    getPool: async () => ({}),
    save: async () => ({ ok: true, output_id: POST, changed: ['body_html'] }),
    rowOf: async () => [{ detail: null }],
    noteEntry: async (pool, p) => { noted.push(p); return 'pasted'; },
  });
  const a = app('/arion/content-agent', r);
  const text_entry = { typed: 0, pasted: 500, largestPaste: 500 };
  const out = await call(a, 'PATCH', `/arion/content-agent/output/${POST}`, { title: 'T', body_html: '<p>x</p>', text_entry });
  assert.equal(out.status, 200);
  assert.equal(noted.length, 1);
  assert.equal(noted[0].refTable, 'arion.content_agent_output');
  assert.equal(noted[0].refId, POST);
  assert.equal(noted[0].tenantId, TENANT);
  assert.deepEqual(noted[0].entry, text_entry);
  await call(a, 'PATCH', `/arion/content-agent/output/${POST}`, { title: 'T', body_html: '<p>x</p>' });
  assert.equal(noted.length, 1, 'no count, nothing claimed');
});

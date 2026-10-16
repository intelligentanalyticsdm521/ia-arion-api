// test/content-list.test.mjs - GET /internal/flow-actions/content: ARION's
// latest posts, read only, behind the flow door's platform internal token. The
// platform's other services (LUMEN's ARGUS Research) read ARION's posts here
// instead of reading ARION's tables through their own database connection.
// The database is stubbed; the router runs on an ephemeral local port.
//
// Tests named "MUTATION guard" go red when the guard they name is removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { contentList, limitOf, LIMIT_MAX } from '../lib/contentList.js';
import { makeFlowActionsRouter } from '../routes/internal/flowActions.js';

const T = 'a0000001-0000-4000-8000-000000000001';
const ROWS = [
  { output_id: 'B1C2D3E4-0000-4000-8000-000000000001', content_type: 'blog_post', title: 'Spring lawn care', review_status: 'approved', published_at: '2026-10-10T10:00:00Z', created_at: '2026-10-09T10:00:00Z', body_html: '<p>never sent</p>' },
];

function stubPool(rows = ROWS) {
  const seen = [];
  return {
    seen,
    request() {
      const inputs = {};
      const r = {
        input(k, _t, v) { inputs[k] = v; return r; },
        async query(text) { seen.push({ text, inputs: { ...inputs } }); return { recordset: rows }; },
      };
      return r;
    },
  };
}

async function serve(deps) {
  const app = express();
  app.use('/internal/flow-actions', makeFlowActionsRouter(deps));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/internal/flow-actions`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

test('contentList: one business, newest first, titles and status only (never the body), the limit kept within bounds', async () => {
  const pool = stubPool();
  const out = await contentList({ getPool: async () => pool, query: { tenant_id: T, limit: '5' } });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body, { ok: true, items: [{ output_id: ROWS[0].output_id, content_type: 'blog_post', title: 'Spring lawn care', review_status: 'approved', published_at: '2026-10-10T10:00:00Z', created_at: '2026-10-09T10:00:00Z' }] });
  assert.match(pool.seen[0].text, /FROM arion\.content_agent_output\s+WHERE tenant_id = @t\s+ORDER BY created_at DESC/);
  assert.doesNotMatch(pool.seen[0].text, /body/);
  assert.deepEqual([pool.seen[0].inputs.t, pool.seen[0].inputs.n], [T, 5]);
  assert.equal(limitOf('500'), LIMIT_MAX);
  assert.equal(limitOf('x'), 10);
  assert.equal(limitOf(0), 10);
});

test('MUTATION guard: contentList refuses anything but a business GUID, before the database is asked', async () => {
  for (const tenant of [undefined, '', 'acme', "1' OR 1=1 --"]) {
    const pool = stubPool();
    const out = await contentList({ getPool: async () => pool, query: { tenant_id: tenant } });
    assert.equal(out.status, 400, String(tenant));
    assert.equal(out.body.error, 'bad_request');
    assert.equal(pool.seen.length, 0);
  }
});

test('MUTATION guard: GET /internal/flow-actions/content sits behind the platform internal token: no token 401, wrong token 401, unset on arion-api 503, the right token reads', async () => {
  const pool = stubPool();
  const app = await serve({ env: { PLATFORM_INTERNAL_TOKEN: 'tok' }, getPool: async () => pool });
  try {
    const url = `${app.base}/content?tenant_id=${T}&limit=10`;
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers: { 'x-internal-token': 'nope' } })).status, 401);
    assert.equal(pool.seen.length, 0, 'nothing is read without the token');
    const ok = await fetch(url, { headers: { 'x-internal-token': 'tok' } });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.ok, true);
    assert.equal(body.items[0].title, 'Spring lawn care');
    assert.equal(body.items[0].body_html, undefined);
    assert.equal((await fetch(`${app.base}/content?tenant_id=acme`, { headers: { 'x-internal-token': 'tok' } })).status, 400);
  } finally {
    await app.close();
  }
  const unset = await serve({ env: {}, getPool: async () => pool });
  try {
    assert.equal((await fetch(`${unset.base}/content?tenant_id=${T}`, { headers: { 'x-internal-token': 'tok' } })).status, 503);
  } finally {
    await unset.close();
  }
});

test('a database that fails answers 500 with a plain sentence, never a stack', async () => {
  const quiet = console.error;
  console.error = () => {};
  const app = await serve({ env: { PLATFORM_INTERNAL_TOKEN: 'tok' }, getPool: async () => { throw new Error('Login failed for user'); } });
  try {
    const res = await fetch(`${app.base}/content?tenant_id=${T}`, { headers: { 'x-internal-token': 'tok' } });
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.equal(body.error, 'read_failed');
    assert.doesNotMatch(JSON.stringify(body), /Login failed/);
  } finally {
    console.error = quiet;
    await app.close();
  }
});

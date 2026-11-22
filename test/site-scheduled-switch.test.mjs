// test/site-scheduled-switch.test.mjs - D-SCHEDULED-POSTS-OFF-NO-OWNER-SWITCH (22 Nov 2026).
// Brandon, 20 Nov 2026 (verbatim): "The posts and everything should be able to be scheduled, right? Do we not have a
// scheduler for posts?" and "we need to be able to do exactly what I'm doing, write all my blog posts for the month of
// december and then schedule them to be published."
//   1. Scheduled posts is ON by default for a Website Studio site: new rows (migration 181 changes the column default),
//      existing static rows (backfill), and a site that BECOMES static (setPublishMode, markFreeSite, the AI build).
//      A site already static is never switched back on by a later save (the owner's Off stays Off).
//   2. The owner has a switch: GET /publishing says it, PUT /publishing/scheduled changes it (admin only, Website Studio
//      sites only, a yes or a no only).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import router, { publishDeps } from '../routes/arion/publish.js';
import { turnOnForNewStatic, setScheduledPublish } from '../lib/sitePublish/scheduledDefault.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// ---- 1. the default ----
test('migration 181: new sites default ON, existing Website Studio sites backfilled, nothing else touched', () => {
  const m = read('db/migrations/181_site_scheduled_publish_default_on.sql');
  assert.match(m, /DF_arion_site_scheduled_publish/);
  assert.match(m, /DEFAULT \(1\)/);
  assert.match(m, /UPDATE arion\.site SET scheduled_publish = 1[\s\S]*publish_mode = N''?static/);
  assert.doesNotMatch(m, /rolling|briarwood|moments|midwest/i, 'no business is named: the backfill is by mode');
  assert.match(m, /COL_LENGTH\('arion\.site', 'scheduled_publish'\)/, 'guarded: safe on a database without 180');
});

function fakePool({ column = true, log = [] } = {}) {
  return {
    log,
    request() {
      const q = { inputs: {}, input(n, _t, v) { q.inputs[n] = v === undefined ? _t : v; return q; },
        async query(text) {
          log.push(text.replace(/\s+/g, ' ').trim());
          if (/COL_LENGTH/.test(text)) return { recordset: [{ ok: column ? 1 : 0 }] };
          return { recordset: [], rowsAffected: [1] };
        } };
      return q;
    },
  };
}

test('a site that becomes static is switched on; one already static is left as the owner set it', async () => {
  const a = fakePool();
  assert.equal(await turnOnForNewStatic(a, 'S1', null), true);
  assert.ok(a.log.some((s) => /UPDATE arion\.site SET scheduled_publish = 1/.test(s)));
  const b = fakePool();
  assert.equal(await turnOnForNewStatic(b, 'S1', 'wordpress'), true);
  const c = fakePool();
  assert.equal(await turnOnForNewStatic(c, 'S1', 'static'), false);
  assert.ok(!c.log.some((s) => /UPDATE/.test(s)), 'already static: not touched (an owner who turned it off keeps it off)');
  const d = fakePool({ column: false });
  assert.equal(await turnOnForNewStatic(d, 'S1', null), false);
  assert.ok(!d.log.some((s) => /UPDATE/.test(s)), 'a database without migration 180 is left alone');
});

test('every path that makes a site static asks for the default', () => {
  assert.match(read('lib/sitePublish/store.js'), /turnOnForNewStatic/);
  assert.match(read('lib/freeSites/store.js'), /turnOnForNewStatic/);
  assert.match(read('routes/websiteBuild.js'), /turnOnForNewStatic/);
});

// ---- 2. the owner's switch ----
function app({ role = 'admin' } = {}) {
  const a = express();
  a.use(express.json());
  a.use((req, res, next) => { req.tenant = { tenantId: 'T1' }; req.tenantRole = role; next(); });
  a.use('/arion/sites/:siteId', router);
  return a;
}
async function call(a, method, url, body) {
  const server = a.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}
const saved = { ...publishDeps };
test.afterEach(() => Object.assign(publishDeps, saved));
function fakes(site = {}) {
  const calls = [];
  Object.assign(publishDeps, {
    getPool: async () => ({}),
    loadSite: async () => ({ site_id: 'S1', tenant_id: 'T1', publish_mode: 'static', scheduled_publish: true, tracking_json: null, ...site }),
    store: { listTargets: async () => [], lastLive: async () => null, setScheduledPublish: async (p, id, on) => { calls.push(['scheduled', on]); return true; } },
  });
  return calls;
}

test('GET /publishing says whether scheduled posts go live on their own', async () => {
  fakes();
  assert.equal((await call(app(), 'GET', '/arion/sites/S1/publishing')).body.data.scheduledPublish, true);
  fakes({ scheduled_publish: false });
  assert.equal((await call(app(), 'GET', '/arion/sites/S1/publishing')).body.data.scheduledPublish, false);
  fakes({ scheduled_publish: undefined });
  assert.equal((await call(app(), 'GET', '/arion/sites/S1/publishing')).body.data.scheduledPublish, false, 'no column yet: off, never a guess of on');
});

test('PUT /publishing/scheduled changes it: a yes or a no, an admin, a Website Studio site', async () => {
  const calls = fakes();
  const r = await call(app(), 'PUT', '/arion/sites/S1/publishing/scheduled', { on: false });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.scheduledPublish, false);
  assert.equal((await call(app(), 'PUT', '/arion/sites/S1/publishing/scheduled', { on: true })).status, 200);
  assert.deepEqual(calls, [['scheduled', false], ['scheduled', true]]);
  assert.equal((await call(app(), 'PUT', '/arion/sites/S1/publishing/scheduled', { on: 'maybe' })).status, 400);
  assert.equal((await call(app(), 'PUT', '/arion/sites/S1/publishing/scheduled', {})).status, 400);
  assert.equal((await call(app({ role: 'user' }), 'PUT', '/arion/sites/S1/publishing/scheduled', { on: true })).status, 403);
  assert.equal(calls.length, 2, 'the refused calls changed nothing');
  fakes({ publish_mode: 'wordpress' });
  const wp = await call(app(), 'PUT', '/arion/sites/S1/publishing/scheduled', { on: true });
  assert.equal(wp.status, 409);
  assert.match(wp.body.error.message, /Website Studio/);
});

test('setScheduledPublish refuses a database without migration 180 instead of pretending', async () => {
  await assert.rejects(() => setScheduledPublish(fakePool({ column: false }), 'S1', true), /not ready|migration/i);
  const p = fakePool();
  assert.equal(await setScheduledPublish(p, 'S1', false), true);
  assert.ok(p.log.some((s) => /UPDATE arion\.site SET scheduled_publish = @on/.test(s)));
});

// ---- 3. the Posts page can tell a Website Studio site from a WordPress one ----
import postsRouter, { postsDeps } from '../routes/arion/sitePosts.js';
test('GET site-posts says scheduledPublish and websiteStudio, so the editor words never send a WordPress owner to a switch they do not have', async () => {
  const keep = { ...postsDeps };
  try {
    const mk = (site) => Object.assign(postsDeps, {
      getPool: async () => ({}), loadSite: async () => site, tierOf: async () => 'pro', now: () => new Date(), env: {},
      store: { readAll: async () => ({ landings: [], posts: [], terms: [] }) },
    });
    const get = async () => {
      const a = express(); a.use(express.json());
      a.use((req, res, next) => { req.tenant = { tenantId: 'T1' }; req.tenantRole = 'admin'; next(); });
      a.use('/arion/sites/:siteId/site-posts', postsRouter);
      return (await call(a, 'GET', '/arion/sites/11111111-2222-4333-8444-555555555555/site-posts')).body.data;
    };
    mk({ site_id: 'S', publish_mode: 'static', scheduled_publish: true });
    let d = await get();
    assert.equal(d.scheduledPublish, true); assert.equal(d.websiteStudio, true);
    mk({ site_id: 'S', publish_mode: 'static', scheduled_publish: false });
    d = await get();
    assert.equal(d.scheduledPublish, false); assert.equal(d.websiteStudio, true);
    mk({ site_id: 'S', publish_mode: null, scheduled_publish: false });
    d = await get();
    assert.equal(d.websiteStudio, false);
  } finally { Object.assign(postsDeps, keep); }
});

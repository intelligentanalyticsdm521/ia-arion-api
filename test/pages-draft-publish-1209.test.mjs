// test/pages-draft-publish-1209.test.mjs — Pages draft + Publish (approved 9 Dec 2026, decision M4).
// arion-api's half: what is live (GET /publish/live-design), and the snapshot keeping when each page went live.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import router, { publishDeps, checkSnapshot, cleanPublished, pagePathsOf } from '../routes/arion/publish.js';

function app() {
  const a = express();
  a.use(express.json());
  a.use((req, res, next) => { req.tenant = { tenantId: 'T1' }; req.tenantRole = 'admin'; next(); });
  a.use('/arion/sites/:siteId', router);
  return a;
}

async function call(a, method, url) {
  const server = a.listen(0);
  const port = server.address().port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, { method });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}

const saved = { ...publishDeps };
test.afterEach(() => Object.assign(publishDeps, saved));

const site = { schema: 'ia-design-site', version: 1, id: 's', name: 'x', theme: {}, header: [], footer: [], pages: [{ id: 'home', title: 'Home', sections: [] }] };

function fakes(store) {
  Object.assign(publishDeps, {
    getPool: async () => ({}),
    loadSite: async () => ({ site_id: 'S1', tenant_id: 'T1', publish_mode: 'static' }),
    store,
  });
}

test('live-design: no live publish yet answers nothing live (every page is a draft)', async () => {
  fakes({ lastLive: async () => null });
  const r = await call(app(), 'GET', '/arion/sites/S1/publish/live-design');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data, { live: null, site: null, published: {}, paths: [] });
});

test('live-design: the last live release, its snapshot design, when each page went live and its page paths', async () => {
  const snaps = { sha1: { v: 1, site, published: { home: '2026-12-03T10:00:00.000Z' } } };
  fakes({
    lastLive: async () => ({ release_id: 'R2', version: 7, finished_at: '2026-12-03T10:00:01Z', snapshot_sha256: 'sha1', manifest_json: JSON.stringify({ 'index.html': {}, 'services/index.html': {}, 'sitemap.xml': {}, 'assets/a.css': {} }) }),
    loadSnapshot: async (pool, sha) => snaps[sha] ?? null,
    getRelease: async () => null,
  });
  const r = await call(app(), 'GET', '/arion/sites/S1/publish/live-design?env=production');
  assert.equal(r.status, 200);
  assert.equal(r.body.data.live.version, 7);
  assert.equal(r.body.data.site.pages[0].id, 'home');
  assert.deepEqual(r.body.data.published, { home: '2026-12-03T10:00:00.000Z' });
  assert.deepEqual(r.body.data.paths, ['/', '/services/']);
});

test('live-design: a put-back release reads the snapshot of the release it put back', async () => {
  fakes({
    lastLive: async () => ({ release_id: 'R3', version: 8, finished_at: 'x', snapshot_sha256: null, restored_from: 'R1', manifest_json: '{}' }),
    getRelease: async (pool, sid, id) => (id === 'R1' ? { release_id: 'R1', snapshot_sha256: 'old' } : null),
    loadSnapshot: async (pool, sha) => (sha === 'old' ? { v: 1, site, published: {} } : null),
  });
  const r = await call(app(), 'GET', '/arion/sites/S1/publish/live-design');
  assert.equal(r.body.data.site.pages.length, 1);
});

test('live-design: a live release without a snapshot still says it is live and which pages it holds', async () => {
  fakes({
    lastLive: async () => ({ release_id: 'R4', version: 2, started_at: 'y', snapshot_sha256: null, manifest_json: { 'index.html': {}, 'about/index.html': {} } }),
    loadSnapshot: async () => null,
    getRelease: async () => null,
  });
  const r = await call(app(), 'GET', '/arion/sites/S1/publish/live-design');
  assert.equal(r.body.data.site, null);
  assert.deepEqual(r.body.data.paths, ['/', '/about/']);
  assert.equal(r.body.data.live.version, 2);
});

test('live-design: a bad env is refused', async () => {
  fakes({ lastLive: async () => null });
  assert.equal((await call(app(), 'GET', '/arion/sites/S1/publish/live-design?env=x')).status, 400);
});

test('checkSnapshot keeps the published map, cleaned; staging keeps no snapshot', () => {
  const json = checkSnapshot({ v: 1, site, published: { home: '2026-12-09T05:00:00Z', 'part:main-header': '2026-12-09T05:00:00Z', bad: 'not a date', ['x'.repeat(200)]: '2026-12-09T05:00:00Z' } }, 'production');
  const kept = JSON.parse(json);
  assert.deepEqual(Object.keys(kept.published).sort(), ['home', 'part:main-header']);
  assert.equal(checkSnapshot({ v: 1, site, published: {} }, 'staging'), null);
  assert.deepEqual(JSON.parse(checkSnapshot({ v: 1, site }, 'production')).published, {});
});

test('cleanPublished and pagePathsOf are pure and forgiving', () => {
  assert.deepEqual(cleanPublished(null), {});
  assert.deepEqual(cleanPublished([1, 2]), {});
  assert.deepEqual(pagePathsOf('not json'), []);
  assert.deepEqual(pagePathsOf({ 'a/b/index.html': {}, 'a/b/style.css': {} }), ['/a/b/']);
});

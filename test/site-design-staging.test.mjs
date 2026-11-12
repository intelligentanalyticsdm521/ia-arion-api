// test/site-design-staging.test.mjs — the design per environment and staging
// on our own data (lib/siteDesign/store.js, routes/arion/siteDesign.js;
// SCOPE_ARION_REDESIGN step 5, piece 3): create copies production, sync copies
// production over staging, push copies staging over production, out of sync
// when production changed after the copy, staging needs its plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import * as D from '../lib/siteDesign/store.js';
import router, { designDeps } from '../routes/arion/siteDesign.js';

const SITE = (o = {}) => ({ schema: 'ia-design-site', version: 1, id: 'site', name: 'Acme', pages: [{ id: 'home' }], ...o });

test('a design is checked: a builder site, with pages, at most 4 MB', () => {
  assert.throws(() => D.checkDesign(null), /not a website design/);
  assert.throws(() => D.checkDesign({ schema: 'other', pages: [] }), /from the Design Builder/);
  assert.throws(() => D.checkDesign({ schema: 'ia-design-site' }), /no pages/);
  assert.throws(() => D.checkDesign(SITE({ blob: 'x'.repeat(4 * 1024 * 1024) })), /4 MB/);
  assert.equal(typeof D.checkDesign(SITE()), 'string');
});

test('out of sync: production changed after staging was copied from it', () => {
  const site = { staging_created_at: '2026-10-22T10:00:00Z' };
  const prod = { updated_at: '2026-10-22T11:00:00Z', content_hash: 'a' };
  const inSync = D.stagingStatus({ site, production: prod, staging: { updated_at: '2026-10-22T11:30:00Z', synced_from_at: '2026-10-22T11:00:00Z', content_hash: 'b' } });
  assert.equal(inSync.exists, true);
  assert.equal(inSync.outOfSync, false);
  const behind = D.stagingStatus({ site, production: { ...prod, updated_at: '2026-10-22T12:00:00Z' }, staging: { updated_at: '2026-10-22T11:30:00Z', synced_from_at: '2026-10-22T11:00:00Z', content_hash: 'b' } });
  assert.equal(behind.outOfSync, true);
  assert.equal(D.stagingStatus({ site: {}, production: prod, staging: null }).exists, false);
  assert.equal(D.stagingStatus({ site, production: prod, staging: { updated_at: 'x', synced_from_at: null, content_hash: 'a' } }).same, true);
});

/* ── The routes on a fake store ───────────────────────────────────────────── */

function world() {
  const rows = new Map();
  const site = { site_id: 'S1', tenant_id: 'T1', staging_created_at: null };
  let clock = Date.parse('2026-10-22T10:00:00Z');
  const tick = () => new Date((clock += 60_000)).toISOString();
  const store = {
    ...D,
    getDesign: async (pool, siteId, env) => rows.get(env) || null,
    putDesign: async (pool, { env, text, by, syncedFrom }) => {
      const hash = D.hashOf(text);
      const old = rows.get(env);
      const row = { design_json: text, content_hash: hash, updated_by: by, updated_at: old && old.content_hash === hash ? old.updated_at : tick(), synced_from_at: syncedFrom === undefined ? old?.synced_from_at || null : syncedFrom };
      rows.set(env, row);
      return row;
    },
    markStagingCreated: async () => { site.staging_created_at = site.staging_created_at || tick(); },
  };
  return { rows, site, store };
}

function app(w, { role = 'admin', staging = 'run' } = {}) {
  Object.assign(designDeps, {
    getPool: async () => ({}),
    loadSite: async () => w.site,
    store: w.store,
    featureDecision: async (t, key) => (staging === 'run' ? { action: 'run' } : { action: 'refuse', feature: key, body: { error: 'feature_not_in_plan', feature: key } }),
    // Staging's address and host stand in here (test/staging-static-host.test.mjs has them).
    stagingHost: { plan: async () => ({ kind: 'static', mode: 'stub' }), setUp: async () => ({ steps: [], url: 'http://127.0.0.1:5190/__site/x-staging', address: 'staging', https: 'stand-in' }), view: async () => ({ kind: 'static', ready: true, address: null, url: null, note: null }) },
  });
  const a = express();
  a.use(express.json({ limit: '10mb' }));
  a.use((req, res, next) => { req.tenant = { tenantId: 'T1' }; req.tenantRole = role; next(); });
  a.use('/arion/sites/:siteId', router);
  return a;
}

async function call(a, method, url, body) {
  const server = a.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}

const saved = { ...designDeps };
test.afterEach(() => Object.assign(designDeps, saved));

test('create copies production; edits in staging do not touch production; push copies staging over production', async () => {
  const w = world();
  const a = app(w);
  assert.equal((await call(a, 'POST', '/arion/sites/S1/staging/create')).status, 409, 'nothing to copy yet');
  assert.equal((await call(a, 'PUT', '/arion/sites/S1/design?env=production', { design: SITE({ name: 'One' }) })).status, 200);
  assert.equal((await call(a, 'PUT', '/arion/sites/S1/design?env=staging', { design: SITE() })).status, 409, 'no staging yet');
  const c = await call(a, 'POST', '/arion/sites/S1/staging/create');
  assert.equal(c.status, 200);
  assert.equal(c.body.data.exists, true);
  assert.equal(c.body.data.outOfSync, false);
  assert.equal(JSON.parse(w.rows.get('staging').design_json).name, 'One');

  await call(a, 'PUT', '/arion/sites/S1/design?env=staging', { design: SITE({ name: 'Two' }) });
  assert.equal(JSON.parse(w.rows.get('production').design_json).name, 'One', 'staging edits stay in staging');

  const p = await call(a, 'POST', '/arion/sites/S1/staging/push');
  assert.equal(p.status, 200);
  assert.equal(p.body.data.design.name, 'Two');
  assert.equal(JSON.parse(w.rows.get('production').design_json).name, 'Two');
  assert.equal(p.body.data.outOfSync, false, 'after a push the two agree');
  assert.equal(p.body.data.same, true);
});

test('production changed after the copy: out of sync until Sync copies it over', async () => {
  const w = world();
  const a = app(w);
  await call(a, 'PUT', '/arion/sites/S1/design?env=production', { design: SITE({ name: 'One' }) });
  await call(a, 'POST', '/arion/sites/S1/staging/create');
  await call(a, 'PUT', '/arion/sites/S1/design?env=production', { design: SITE({ name: 'Hotfix' }) });
  const s = await call(a, 'GET', '/arion/sites/S1/staging');
  assert.equal(s.body.data.outOfSync, true);
  const sync = await call(a, 'POST', '/arion/sites/S1/staging/sync');
  assert.equal(sync.body.data.outOfSync, false);
  assert.equal(JSON.parse(w.rows.get('staging').design_json).name, 'Hotfix');
});

test('the staging design needs the plan that has staging; a non-admin cannot write', async () => {
  const w = world();
  const off = app(w, { staging: 'refuse' });
  assert.equal((await call(off, 'GET', '/arion/sites/S1/design?env=staging')).status, 403);
  assert.equal((await call(off, 'PUT', '/arion/sites/S1/design?env=staging', { design: SITE() })).status, 403);
  assert.equal((await call(off, 'PUT', '/arion/sites/S1/design?env=production', { design: SITE() })).status, 200, 'production never asks');
  const user = app(w, { role: 'user' });
  assert.equal((await call(user, 'PUT', '/arion/sites/S1/design?env=production', { design: SITE() })).status, 403);
  assert.equal((await call(user, 'POST', '/arion/sites/S1/staging/push')).status, 403);
  assert.equal((await call(user, 'GET', '/arion/sites/S1/design?env=production')).status, 200, 'reading is allowed');
  assert.equal((await call(app(w), 'PUT', '/arion/sites/S1/design?env=qa', { design: SITE() })).status, 400);
  assert.equal((await call(app(w), 'PUT', '/arion/sites/S1/design', { design: { nope: 1 } })).status, 400);
});

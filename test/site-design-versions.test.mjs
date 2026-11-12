// test/site-design-versions.test.mjs — the website design on the ACCOUNT
// (2 Nov 2026, D-WEBSITE-DESIGN-BROWSER-ONLY): the Design Builder autosaves to
// arion.site_design with a condition (baseHash), and every save is kept as a
// version (migration 109) so a bad save can be undone.
//
// The store's real SQL (conditional MERGE, merge window, prune, restore) runs
// against the dev database in scripts/dev/site-design-versions-check.mjs.
// Here: the pure version rule and the routes on a fake store.
//
// Mutations that turn this red: versionDecision always 'insert' (the merge
// test), or never 'skip' (same-design test); the PUT dropping baseHash (the
// conflict tests); the restore forgetting its kind; versions served without
// the staging plan check.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import * as D from '../lib/siteDesign/store.js';
import router, { designDeps } from '../routes/arion/siteDesign.js';

const SITE = (o = {}) => ({ schema: 'ia-design-site', version: 1, id: 'site', name: 'Acme', pages: [{ id: 'home' }], ...o });
const T0 = Date.parse('2026-11-02T10:00:00Z');

test('versions: a new design is kept, the same one is not kept twice', () => {
  assert.equal(D.versionDecision(null, { hash: 'a', kind: 'autosave', by: 'x', now: T0 }), 'insert');
  assert.equal(D.versionDecision({ content_hash: 'a', kind: 'save', saved_by: 'x', saved_at: new Date(T0) }, { hash: 'a', kind: 'save', by: 'x', now: T0 }), 'skip');
  // A browser copy kept on purpose is its own row even when it matches.
  assert.equal(D.versionDecision({ content_hash: 'a', kind: 'save', saved_by: 'x', saved_at: new Date(T0) }, { hash: 'a', kind: 'browser', by: 'x', now: T0 }), 'insert');
});

test('versions: one person\'s autosaves within five minutes share a version; anything else is its own', () => {
  const newest = { content_hash: 'a', kind: 'autosave', saved_by: 'x', saved_at: new Date(T0).toISOString() };
  assert.equal(D.versionDecision(newest, { hash: 'b', kind: 'autosave', by: 'x', now: T0 + 60_000 }), 'update');
  assert.equal(D.versionDecision(newest, { hash: 'b', kind: 'autosave', by: 'x', now: T0 + D.VERSION_MERGE_MS }), 'insert', 'five minutes on: a new version');
  assert.equal(D.versionDecision(newest, { hash: 'b', kind: 'autosave', by: 'y', now: T0 + 60_000 }), 'insert', 'another person');
  assert.equal(D.versionDecision(newest, { hash: 'b', kind: 'save', by: 'x', now: T0 + 60_000 }), 'insert', 'an explicit Save');
  assert.equal(D.versionDecision({ ...newest, kind: 'save' }, { hash: 'b', kind: 'autosave', by: 'x', now: T0 + 60_000 }), 'insert', 'never merged into a Save');
  assert.equal(D.versionDecision({ ...newest, kind: 'restore' }, { hash: 'b', kind: 'autosave', by: 'x', now: T0 + 60_000 }), 'insert', 'never merged into a restore');
  assert.equal(D.KEEP_VERSIONS, 30);
});

test('a version knows its pages and size', () => {
  assert.deepEqual(D.designStats(JSON.stringify(SITE({ pages: [{}, {}, {}] }))), { pages: 3, bytes: JSON.stringify(SITE({ pages: [{}, {}, {}] })).length });
  assert.equal(D.designStats('not json').pages, null);
});

/* ── The routes on a fake store that keeps the conditional rule ─────────── */

function world() {
  const rows = new Map(); // env -> row
  const versions = []; // { version_id, env, design_json, content_hash, kind, saved_by, saved_at }
  const site = { site_id: 'S1', tenant_id: 'T1', staging_created_at: null };
  let seq = 0;
  let clock = T0;
  const store = {
    ...D,
    getDesign: async (pool, siteId, env) => rows.get(env) || null,
    putDesign: async (pool, { env, text, by, syncedFrom, kind = 'save', baseHash }) => {
      const hash = D.hashOf(text);
      const old = rows.get(env) || null;
      if (baseHash !== undefined && (baseHash === null ? !!old : old?.content_hash !== baseHash)) return { conflict: true, current: old };
      const row = { design_json: text, content_hash: hash, updated_by: by, updated_at: new Date((clock += 60_000)).toISOString(), synced_from_at: syncedFrom === undefined ? old?.synced_from_at || null : syncedFrom };
      rows.set(env, row);
      const mine = versions.filter((v) => v.env === env);
      const d = D.versionDecision(mine[mine.length - 1] || null, { hash, kind, by, now: clock });
      if (d === 'insert') versions.push({ version_id: ++seq, env, design_json: text, content_hash: hash, kind, saved_by: by, saved_at: new Date(clock).toISOString(), page_count: 1, bytes: text.length });
      if (d === 'update') Object.assign(mine[mine.length - 1], { design_json: text, content_hash: hash });
      return row;
    },
    listVersions: async (pool, siteId, env) => versions.filter((v) => v.env === env).slice().reverse(),
    getVersion: async (pool, siteId, env, id) => versions.find((v) => v.env === env && String(v.version_id) === String(id)) || null,
    keepVersion: async (pool, { env, text, by }) => { versions.push({ version_id: ++seq, env, design_json: text, content_hash: D.hashOf(text), kind: 'browser', saved_by: by, saved_at: new Date(clock).toISOString() }); return { decision: 'insert', versionId: seq }; },
    markStagingCreated: async () => { site.staging_created_at = site.staging_created_at || new Date(clock).toISOString(); },
  };
  return { rows, versions, site, store };
}

function app(w, { staging = 'run' } = {}) {
  Object.assign(designDeps, {
    getPool: async () => ({}),
    loadSite: async (pool, tenantId, siteId) => (siteId === 'S1' && tenantId === 'T1' ? w.site : null),
    store: w.store,
    featureDecision: async (t, key) => (staging === 'run' ? { action: 'run' } : { action: 'refuse', feature: key, body: { error: 'feature_not_in_plan', feature: key } }),
    // Staging's address and host stand in here (test/staging-static-host.test.mjs has them).
    stagingHost: { plan: async () => ({ kind: 'static', mode: 'stub' }), setUp: async () => ({ steps: [], url: null, address: 'staging', https: 'stand-in' }), view: async () => ({ kind: 'static', ready: true, address: null, url: null, note: null }) },
  });
  const a = express();
  a.use(express.json({ limit: '10mb' }));
  a.use((req, res, next) => { req.tenant = { tenantId: req.header('x-t') || 'T1' }; req.tenantRole = 'admin'; req.user = { email: 'owner@acme.test' }; next(); });
  a.use('/arion/sites/:siteId', router);
  return a;
}

async function call(a, method, url, body, headers = {}) {
  const server = a.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}

const saved = { ...designDeps };
test.afterEach(() => Object.assign(designDeps, saved));

test('the first autosave says "no design yet" (baseHash null); a second browser saying the same is refused', async () => {
  const w = world();
  const a = app(w);
  const first = await call(a, 'PUT', '/arion/sites/S1/design?env=production', { design: SITE({ name: 'One' }), kind: 'autosave', baseHash: null });
  assert.equal(first.status, 200);
  assert.equal(first.body.data.design.name, 'One');
  const second = await call(a, 'PUT', '/arion/sites/S1/design?env=production', { design: SITE({ name: 'Two' }), kind: 'autosave', baseHash: null });
  assert.equal(second.status, 409);
  assert.equal(second.body.error.code, 'DESIGN_CHANGED');
  assert.equal(second.body.data.design.name, 'One', 'the answer carries the account copy');
  assert.equal(w.rows.get('production').content_hash, D.hashOf(JSON.stringify(SITE({ name: 'One' }))), 'never written over');
});

test('an autosave from the copy the builder has goes in; a stale one is refused with the current copy', async () => {
  const w = world();
  const a = app(w);
  const one = await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ name: 'One' }), kind: 'save', baseHash: null });
  const two = await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ name: 'Two' }), kind: 'autosave', baseHash: one.body.data.hash });
  assert.equal(two.status, 200);
  const stale = await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ name: 'Old tab' }), kind: 'autosave', baseHash: one.body.data.hash });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.data.hash, two.body.data.hash);
  assert.equal(stale.body.data.updatedBy, 'owner@acme.test');
});

test('a PUT without baseHash saves whatever is there (Publish, Sync and Push are unchanged)', async () => {
  const w = world();
  const a = app(w);
  await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ name: 'One' }) });
  const r = await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ name: 'Two' }) });
  assert.equal(r.status, 200);
  assert.equal(w.versions[w.versions.length - 1].kind, 'save');
});

test('a PUT names autosave or save, and a baseHash is a sha256 or null', async () => {
  const a = app(world());
  assert.equal((await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE(), kind: 'restore' })).status, 400);
  assert.equal((await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE(), baseHash: 'abc' })).status, 400);
});

test('Versions lists the saves newest first, marks the current one, and restores one (itself a version)', async () => {
  const w = world();
  const a = app(w);
  const one = await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ name: 'Good' }), kind: 'save', baseHash: null });
  await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ name: 'Bad' }), kind: 'save', baseHash: one.body.data.hash });
  const list = await call(a, 'GET', '/arion/sites/S1/design/versions?env=production');
  assert.equal(list.status, 200);
  assert.equal(list.body.data.versions.length, 2);
  assert.equal(list.body.data.versions[0].hash, list.body.data.currentHash, 'the newest is the current design');
  assert.equal(list.body.data.keep, 30);
  assert.equal(list.body.data.versions[0].design, undefined, 'the list carries no designs');
  const good = list.body.data.versions[1];
  const got = await call(a, 'GET', `/arion/sites/S1/design/versions/${good.id}`);
  assert.equal(got.body.data.design.name, 'Good');
  const back = await call(a, 'POST', `/arion/sites/S1/design/versions/${good.id}/restore`);
  assert.equal(back.status, 200);
  assert.equal(back.body.data.design.name, 'Good');
  assert.equal(w.versions[w.versions.length - 1].kind, 'restore');
  assert.equal(w.versions.length, 3, '"Bad" is still kept, so the restore can be undone');
});

test('a browser copy can be kept as a version without changing the design', async () => {
  const w = world();
  const a = app(w);
  await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ name: 'Account' }), baseHash: null });
  const kept = await call(a, 'POST', '/arion/sites/S1/design/versions', { design: SITE({ name: 'Browser' }) });
  assert.equal(kept.status, 201);
  assert.equal(w.versions[w.versions.length - 1].kind, 'browser');
  assert.equal(JSON.parse(w.rows.get('production').design_json).name, 'Account');
  assert.equal((await call(a, 'POST', '/arion/sites/S1/design/versions', { design: { not: 'a site' } })).status, 400);
});

test('versions belong to the business\'s own site; an unknown version is 404', async () => {
  const w = world();
  const a = app(w);
  await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE(), baseHash: null });
  assert.equal((await call(a, 'GET', '/arion/sites/S1/design/versions', null, { 'x-t': 'OTHER' })).status, 404);
  assert.equal((await call(a, 'GET', '/arion/sites/S1/design/versions/999')).status, 404);
  assert.equal((await call(a, 'GET', '/arion/sites/S1/design/versions/abc')).status, 404);
  assert.equal((await call(a, 'POST', '/arion/sites/S1/design/versions/999/restore')).status, 404);
});

test('staging versions need the plan that has staging, and staging itself', async () => {
  const w = world();
  const refused = app(w, { staging: 'refuse' });
  assert.equal((await call(refused, 'GET', '/arion/sites/S1/design/versions?env=staging')).status, 403);
  const a = app(w);
  assert.equal((await call(a, 'POST', '/arion/sites/S1/design/versions?env=staging', { design: SITE() })).status, 409);
});

test('staging create, sync and push keep their saves as versions of their own kind', async () => {
  const w = world();
  const a = app(w);
  await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ name: 'Prod' }), baseHash: null });
  await call(a, 'POST', '/arion/sites/S1/staging/create');
  await call(a, 'PUT', '/arion/sites/S1/design?env=staging', { design: SITE({ name: 'Stg' }) });
  await call(a, 'POST', '/arion/sites/S1/staging/push');
  const kinds = w.versions.map((v) => `${v.env}:${v.kind}`);
  assert.deepEqual(kinds, ['production:save', 'staging:create', 'staging:save', 'production:push']);
});

/* ── ARION Free: up to 5 pages (SCOPE_ARION_CATALOG_2026-11-10; catalog arion_pages_limit) ── */
function appWithPages(w, limit) {
  const a = app(w);
  designDeps.featureDecision = async (t, key) => (key === 'arion_pages_limit'
    ? { action: 'run', feature: key, entry: { allowed: true, limit } }
    : { action: 'run' });
  return a;
}
const pages = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}` }));

test('Free: a save that adds a 6th page is refused with the plan words; 5 pages save', async () => {
  const w = world();
  const a = appWithPages(w, 5);
  const five = await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ pages: pages(5) }) });
  assert.equal(five.status, 200);
  const six = await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ pages: pages(6) }) });
  assert.equal(six.status, 403);
  assert.equal(six.body.error.code, 'PAGE_LIMIT_REACHED');
  assert.equal(six.body.error.message, 'Your Free plan includes up to 5 pages. Move up to ARION Standard for unlimited pages.');
  assert.deepEqual(six.body.error.details, { pages: 6, limit: 5 });
  assert.equal(JSON.parse(w.rows.get('production').design_json).pages.length, 5, 'nothing written');
});

test('Free: a site that already has more pages than the plan is never stuck (same or fewer pages save)', async () => {
  const w = world();
  w.rows.set('production', { design_json: JSON.stringify(SITE({ pages: pages(8) })), content_hash: 'x' });
  const a = appWithPages(w, 5);
  assert.equal((await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ pages: pages(8), name: 'Edit' }) })).status, 200);
  assert.equal((await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ pages: pages(7) }) })).status, 200);
  assert.equal((await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ pages: pages(9) }) })).status, 403, 'adding past what it had is refused');
});

test('Standard and up (no limit) and an answer we could not get never refuse pages', async () => {
  const w = world();
  assert.equal((await call(appWithPages(w, null), 'PUT', '/arion/sites/S1/design', { design: SITE({ pages: pages(40) }) })).status, 200);
  const w2 = world();
  const a = app(w2);
  designDeps.featureDecision = async () => ({ action: 'run', undecided: true, entry: null });
  assert.equal((await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ pages: pages(40) }) })).status, 200);
});

/* ── ARION Free websites (lib/freeSites): no Raw HTML block, 5 pages even when the plan answer is not there ── */
test('a free website: a Raw HTML block is refused; a 6th page is refused even when the plan could not be read', async () => {
  const w = world();
  Object.assign(w.site, { free_site: true, arion_tier: 'lite' });
  const a = app(w);
  designDeps.featureDecision = async () => ({ action: 'run', undecided: true, entry: null });
  const raw = SITE({ pages: [{ id: 'home', sections: [{ columns: [{ widgets: [{ id: 'w1', type: 'html', content: { code: '<script>x()</script>' } }] }] }] }] });
  const r = await call(a, 'PUT', '/arion/sites/S1/design', { design: raw });
  assert.equal(r.status, 403);
  assert.equal(r.body.error.code, 'FREE_PLAN_LIMIT');
  assert.equal(w.rows.get('production'), undefined, 'nothing written');
  assert.equal((await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ pages: pages(5) }) })).status, 200);
  const six = await call(a, 'PUT', '/arion/sites/S1/design', { design: SITE({ pages: pages(6) }) });
  assert.equal(six.status, 403);
  assert.equal(six.body.error.code, 'PAGE_LIMIT_REACHED');
  const paid = world();
  const b = app(paid);
  designDeps.featureDecision = async () => ({ action: 'run', undecided: true, entry: null });
  assert.equal((await call(b, 'PUT', '/arion/sites/S1/design', { design: raw })).status, 200, 'a paid website keeps its Raw HTML block');
});

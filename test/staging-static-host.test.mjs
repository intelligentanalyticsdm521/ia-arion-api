// test/staging-static-host.test.mjs - Create staging for a STATIC website does it
// all in one click (lib/sitePublish/stagingHost.js, routes/arion/siteDesign.js;
// 12 Nov 2026): the copy, staging.<domain> on the website's own Hostinger
// hosting, the staging publish target with production's SFTP connection, and
// HTTPS. A failure leaves nothing half made, or says exactly what is left and
// Retry carries on. A WordPress website behaves as before. Hostinger is a mock
// here: no test ever calls the real API.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import * as D from '../lib/siteDesign/store.js';
import router, { designDeps } from '../routes/arion/siteDesign.js';
import {
  planStagingHost, setUpStagingHost, stagingHostView, hostingerWebsiteOf, isInside, StagingSetupError, WORDPRESS_NOTE,
} from '../lib/sitePublish/stagingHost.js';
import { resolveTarget, PublishError } from '../lib/sitePublish/publisher.js';

const PROD_ENV = { NODE_ENV: 'production', SERVICES_SQL_SERVER: 'sql-iadm-prod.database.windows.net' };
const ROOT = '/home/u111/domains/acme.com/public_html';
const STG_ROOT = '/home/u111/domains/staging.acme.com/public_html';
const PROD = { env: 'production', kind: 'sftp', host: 'ssh.hostinger.example', port: 65002, username: 'u111', secret_ref: 'kv:ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM', root_path: ROOT, public_url: 'https://acme.com/' };

/** A Hostinger mock that records every call. `o` changes how it answers. */
function hostinger(o = {}) {
  const calls = [];
  let made = !!o.alreadyThere;
  const row = () => ({ username: 'u111', domain: 'staging.acme.com', parent_domain: 'acme.com', root_directory: o.root === undefined ? STG_ROOT : o.root, subdomain: 'staging' });
  let lists = 0;
  return {
    calls,
    api: {
      listSubdomains: async (u, d) => {
        calls.push(['list', u, d]);
        lists += 1;
        if (o.listFails) return { ok: false, error: 'HTTP 500', status: 500 };
        const visible = made && !(o.pending && lists > 1);
        return { ok: true, data: visible ? [row()] : [] };
      },
      createSubdomain: async (u, d, p) => {
        calls.push(['create', u, d, p]);
        if (o.createFails) return { ok: false, error: 'HTTP 422', status: 422, body: JSON.stringify({ message: 'The subdomain limit of this plan is reached.' }) };
        made = true;
        return { ok: true, data: { message: 'Request accepted' } };
      },
      deleteSubdomain: async (u, d, p) => {
        calls.push(['delete', u, d, p]);
        if (o.deleteFails) return { ok: false, error: 'HTTP 500', status: 500 };
        made = false;
        return { ok: true, data: { message: 'Request accepted' } };
      },
      sslStatus: async (u, d) => { calls.push(['sslStatus', u, d]); return { ok: true, data: { status: o.ssl || 'not_installed', provider: null } }; },
      sslSetup: async (u, d) => {
        calls.push(['sslSetup', u, d]);
        return o.sslFails ? { ok: false, error: 'HTTP 422', status: 422, body: JSON.stringify({ message: 'An installation is already running.' }) } : { ok: true, data: { message: 'Request accepted' } };
      },
    },
  };
}

function targetStore(initial = [PROD], o = {}) {
  const rows = initial.map((r) => ({ ...r }));
  const writes = [];
  return {
    rows, writes,
    api: {
      listTargets: async () => rows.map((r) => ({ ...r })),
      getTarget: async (pool, siteId, env) => rows.find((r) => r.env === env) || null,
      upsertTarget: async (pool, t) => {
        writes.push(t);
        if (o.upsertFails) throw new Error('the database did not answer');
        const i = rows.findIndex((r) => r.env === t.env);
        const row = { env: t.env, kind: t.kind, host: t.host || null, port: t.port || null, username: t.username || null, secret_ref: t.secretRef || null, root_path: t.rootPath, public_url: t.publicUrl, switch_mode: t.switchMode };
        if (i >= 0) rows[i] = row; else rows.push(row);
      },
    },
  };
}

const deps = (h, s) => ({ store: s.api, hostinger: h.api, sleep: async () => {}, waits: [0, 1, 1] });
const SITE = { site_id: 'S1', tenant_id: 'T1', publish_mode: 'static', domain: 'acme.com' };

/* ── Pure pieces ─────────────────────────────────────────────────────────── */

test('a Hostinger website folder names its account and domain; anything else is not one', () => {
  assert.deepEqual(hostingerWebsiteOf(ROOT), { username: 'u111', domain: 'acme.com' });
  assert.equal(hostingerWebsiteOf('/var/www/acme'), null);
  assert.equal(hostingerWebsiteOf('/home/u111/public_html/sites/acme'), null);
  assert.equal(isInside(`${ROOT}/staging`, ROOT), true);
  assert.equal(isInside(ROOT, ROOT), true);
  assert.equal(isInside(STG_ROOT, ROOT), false);
  assert.equal(isInside('/home/u111/domains/acme.com/public_html2', ROOT), false, 'a neighbor with the same start is not inside');
});

/* ── What staging can be (reads only) ────────────────────────────────────── */

test('a WordPress website is not made here: the plan says wordpress and Hostinger is never asked', async () => {
  const h = hostinger();
  const plan = await planStagingHost({}, { site_id: 'S1', publish_mode: 'wordpress' }, { env: PROD_ENV }, deps(h, targetStore([])));
  assert.deepEqual(plan, { kind: 'wordpress' });
  const wpTarget = await planStagingHost({}, { site_id: 'S1', publish_mode: 'wordpress' }, { env: PROD_ENV }, deps(h, targetStore([{ env: 'production', kind: 'wordpress' }])));
  assert.equal(wpTarget.kind, 'wordpress');
  assert.equal(h.calls.length, 0);
});

test('a static website with no host, a host that is not a Hostinger website, or a dev copy without the stand-in: refused before anything is made', async () => {
  const h = hostinger();
  await assert.rejects(planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, targetStore([]))), (e) => e instanceof StagingSetupError && e.code === 'NO_PRODUCTION_HOST');
  await assert.rejects(planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, targetStore([{ ...PROD, root_path: '/var/www/acme' }]))), (e) => e.code === 'STAGING_HOST_UNSUPPORTED' && /IA sets staging up/.test(e.message));
  await assert.rejects(planStagingHost({}, SITE, { env: { SERVICES_SQL_SERVER: 'localhost' } }, deps(h, targetStore())), (e) => e.code === 'DEV_NO_REAL_HOST');
  assert.equal(h.calls.length, 0);
  const plan = await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, targetStore()));
  assert.equal(plan.mode, 'hostinger');
  assert.equal(plan.stagingDomain, 'staging.acme.com');
  assert.equal(plan.username, 'u111');
});

/* ── The one click on Hostinger ──────────────────────────────────────────── */

test('one click: makes staging.<domain>, registers its target with production\'s SFTP connection, asks for HTTPS', async () => {
  const h = hostinger();
  const s = targetStore();
  const plan = await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, s));
  const out = await setUpStagingHost({}, SITE, plan, deps(h, s));
  assert.deepEqual(h.calls.find((c) => c[0] === 'create'), ['create', 'u111', 'acme.com', 'staging']);
  assert.equal(s.writes.length, 1);
  const t = s.writes[0];
  assert.equal(t.env, 'staging');
  assert.equal(t.kind, 'sftp');
  assert.equal(t.host, PROD.host);
  assert.equal(t.port, PROD.port);
  assert.equal(t.username, PROD.username);
  assert.equal(t.secretRef, PROD.secret_ref, 'the same key reference, never a key');
  assert.equal(t.rootPath, STG_ROOT, 'the folder Hostinger says the subdomain uses');
  assert.equal(t.publicUrl, 'https://staging.acme.com/');
  assert.deepEqual(h.calls.find((c) => c[0] === 'sslStatus'), ['sslStatus', 'u111', 'staging.acme.com']);
  assert.deepEqual(h.calls.find((c) => c[0] === 'sslSetup'), ['sslSetup', 'u111', 'staging.acme.com']);
  assert.deepEqual(out.steps.map((x) => [x.key, x.status]), [['address', 'done'], ['host', 'done'], ['https', 'done']]);
  assert.equal(out.url, 'https://staging.acme.com/');
  assert.equal(out.https, 'starting');
  assert.equal(h.calls.some((c) => c[0] === 'delete'), false);
});

test('HTTPS already on: it is only read, never asked for again', async () => {
  const h = hostinger({ ssl: 'active' });
  const s = targetStore();
  const out = await setUpStagingHost({}, SITE, await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, s)), deps(h, s));
  assert.equal(out.https, 'on');
  assert.equal(h.calls.some((c) => c[0] === 'sslSetup'), false);
});

test('Hostinger will not make the subdomain: nothing is made, its words are shown', async () => {
  const h = hostinger({ createFails: true });
  const s = targetStore();
  await assert.rejects(setUpStagingHost({}, SITE, await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, s)), deps(h, s)), (e) => {
    assert.equal(e.code, 'SUBDOMAIN_NOT_MADE');
    assert.match(e.message, /subdomain limit of this plan is reached/);
    assert.match(e.message, /Nothing was made/);
    assert.deepEqual(e.made, []);
    assert.deepEqual(e.steps.map((x) => [x.key, x.status]), [['address', 'failed'], ['host', 'not_started'], ['https', 'not_started']]);
    return true;
  });
  assert.equal(s.writes.length, 0);
});

test('Hostinger accepted it but has not shown it yet: says the subdomain was asked for, registers nothing, Retry carries on without making it twice', async () => {
  const h = hostinger({ pending: true });
  const s = targetStore();
  await assert.rejects(setUpStagingHost({}, SITE, await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, s)), deps(h, s)), (e) => e.code === 'SUBDOMAIN_PENDING' && e.made[0] === 'staging.acme.com' && /Retry/.test(e.message));
  assert.equal(s.writes.length, 0);
  // Retry: Hostinger shows it now; the same subdomain is used, not made again.
  const h2 = hostinger({ alreadyThere: true });
  const out = await setUpStagingHost({}, SITE, await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h2, s)), deps(h2, s));
  assert.equal(h2.calls.some((c) => c[0] === 'create'), false);
  assert.equal(s.writes.length, 1);
  assert.match(out.steps[0].text, /already on your hosting/);
});

test('the subdomain landed inside the live website\'s folder: removed again, nothing registered', async () => {
  const h = hostinger({ root: `${ROOT}/staging` });
  const s = targetStore();
  await assert.rejects(setUpStagingHost({}, SITE, await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, s)), deps(h, s)), (e) => e.code === 'SUBDOMAIN_FOLDER' && /removed again/.test(e.message) && e.made.length === 0);
  assert.deepEqual(h.calls.find((c) => c[0] === 'delete'), ['delete', 'u111', 'acme.com', 'staging']);
  assert.equal(s.writes.length, 0);
});

test('the target cannot be saved: the subdomain this click made is removed; when Hostinger refuses, the error says exactly what is left', async () => {
  const h = hostinger();
  const s = targetStore([PROD], { upsertFails: true });
  await assert.rejects(setUpStagingHost({}, SITE, await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, s)), deps(h, s)), (e) => e.code === 'TARGET_NOT_SAVED' && e.made.length === 0 && /removed again/.test(e.message));
  assert.ok(h.calls.some((c) => c[0] === 'delete'));

  const h2 = hostinger({ deleteFails: true });
  const s2 = targetStore([PROD], { upsertFails: true });
  await assert.rejects(setUpStagingHost({}, SITE, await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h2, s2)), deps(h2, s2)), (e) => {
    assert.deepEqual(e.made, ['staging.acme.com']);
    assert.match(e.message, /still on your Hostinger hosting/);
    assert.match(e.message, /Retry uses it/);
    return true;
  });
});

test('a subdomain that was already on the hosting is never removed by a failed click', async () => {
  const h = hostinger({ alreadyThere: true });
  const s = targetStore([PROD], { upsertFails: true });
  await assert.rejects(setUpStagingHost({}, SITE, await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, s)), deps(h, s)), (e) => e.code === 'TARGET_NOT_SAVED');
  assert.equal(h.calls.some((c) => c[0] === 'create' || c[0] === 'delete'), false);
});

test('HTTPS cannot be asked for: reported on its step with Retry, the address and host are kept', async () => {
  const h = hostinger({ sslFails: true });
  const s = targetStore();
  const out = await setUpStagingHost({}, SITE, await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, s)), deps(h, s));
  const https = out.steps.find((x) => x.key === 'https');
  assert.equal(https.status, 'failed');
  assert.match(https.text, /An installation is already running/);
  assert.match(https.text, /Retry/);
  assert.equal(out.https, 'off');
  assert.equal(s.writes.length, 1, 'the target stays');
  assert.equal(h.calls.some((c) => c[0] === 'delete'), false);
});

test('staging already has its host: Hostinger is not asked for a subdomain again, HTTPS is checked again', async () => {
  const h = hostinger({ ssl: 'active' });
  const s = targetStore([PROD, { env: 'staging', kind: 'sftp', public_url: 'https://staging.acme.com/', root_path: STG_ROOT }]);
  const out = await setUpStagingHost({}, SITE, await planStagingHost({}, SITE, { env: PROD_ENV }, deps(h, s)), deps(h, s));
  assert.deepEqual(h.calls.map((c) => c[0]), ['sslStatus']);
  assert.equal(s.writes.length, 0);
  assert.equal(out.url, 'https://staging.acme.com/');
});

test('development: with the Hostinger stand-in, staging is a folder on this computer and Hostinger is never called', async () => {
  const h = hostinger();
  const s = targetStore();
  const env = { ARION_HOSTINGER_DEV_STUB: '1', SERVICES_SQL_SERVER: 'localhost', DESIGN_PUBLISH_BASE: 'http://127.0.0.1:5190' };
  const plan = await planStagingHost({}, SITE, { env }, deps(h, s));
  assert.equal(plan.mode, 'stub');
  const out = await setUpStagingHost({}, SITE, plan, deps(h, s));
  assert.equal(h.calls.length, 0);
  assert.equal(s.writes[0].kind, 'folder');
  assert.equal(s.writes[0].env, 'staging');
  assert.equal(s.writes[0].rootPath, 'acme-com-staging');
  assert.equal(out.url, 'http://127.0.0.1:5190/__site/acme-com-staging');
  // A production folder target (the dev free address) gets a folder next to it.
  const s2 = targetStore([{ env: 'production', kind: 'folder', root_path: 'ai-acme', public_url: 'http://127.0.0.1:5190/__site/ai-acme' }]);
  const out2 = await setUpStagingHost({}, SITE, await planStagingHost({}, SITE, { env: {} }, deps(h, s2)), deps(h, s2));
  assert.equal(s2.writes[0].rootPath, 'ai-acme-staging');
  assert.equal(out2.url, 'http://127.0.0.1:5190/__site/ai-acme-staging');
  assert.equal(h.calls.length, 0);
});

test('Website > Staging is told whether staging has its address', async () => {
  const s = targetStore([PROD, { env: 'staging', kind: 'sftp', public_url: 'https://staging.acme.com/' }]);
  assert.deepEqual(await stagingHostView({}, SITE, { store: s.api }), { kind: 'static', ready: true, address: 'staging.acme.com', url: 'https://staging.acme.com/', note: null });
  const none = await stagingHostView({}, SITE, { store: targetStore().api });
  assert.equal(none.ready, false);
  assert.equal(none.kind, 'static');
  const wp = await stagingHostView({}, { site_id: 'S1', publish_mode: 'wordpress' }, { store: targetStore([]).api });
  assert.equal(wp.kind, 'wordpress');
  assert.equal(wp.note, WORDPRESS_NOTE);
});

test('publishing staging without its address says where to set it up (static) and keeps the IA words for WordPress', async () => {
  const store = { getTarget: async () => null };
  await assert.rejects(resolveTarget({}, SITE, 'staging', store), (e) => e instanceof PublishError && /Set up staging address/.test(e.message));
  await assert.rejects(resolveTarget({}, { ...SITE, publish_mode: 'wordpress' }, 'staging', store), (e) => /IA sets it up when staging is created/.test(e.message));
});

/* ── The route: Website > Staging > Create staging ───────────────────────── */

function world({ site = { ...SITE, staging_created_at: null }, h = hostinger(), s = targetStore() } = {}) {
  const rows = new Map();
  let clock = Date.parse('2026-11-12T10:00:00Z');
  const tick = () => new Date((clock += 60_000)).toISOString();
  const store = {
    ...D,
    getDesign: async (pool, siteId, env) => rows.get(env) || null,
    putDesign: async (pool, { env, text, by, syncedFrom }) => {
      const row = { design_json: text, content_hash: D.hashOf(text), updated_by: by, updated_at: tick(), synced_from_at: syncedFrom ?? null };
      rows.set(env, row);
      return row;
    },
    markStagingCreated: async () => { site.staging_created_at = site.staging_created_at || tick(); },
  };
  const d = deps(h, s);
  Object.assign(designDeps, {
    getPool: async () => ({}),
    loadSite: async () => site,
    store,
    featureDecision: async () => ({ action: 'run' }),
    stagingHost: { plan: (pool, st) => planStagingHost(pool, st, { env: PROD_ENV }, d), setUp: (pool, st, plan) => setUpStagingHost(pool, st, plan, d), view: (pool, st) => stagingHostView(pool, st, d) },
  });
  const a = express();
  a.use(express.json({ limit: '10mb' }));
  a.use((req, res, next) => { req.tenant = { tenantId: 'T1' }; req.tenantRole = 'admin'; next(); });
  a.use('/arion/sites/:siteId', router);
  return { a, rows, site, h, s };
}

async function call(a, method, url, body) {
  const server = a.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}

const DESIGN = (name) => ({ schema: 'ia-design-site', version: 1, id: 'site', name, pages: [{ id: 'home' }] });
const saved = { ...designDeps };
test.afterEach(() => Object.assign(designDeps, saved));

test('route: a static website gets its copy, address, host and HTTPS in one click, and the page is told the address', async () => {
  const w = world();
  await call(w.a, 'PUT', '/arion/sites/S1/design?env=production', { design: DESIGN('One') });
  const r = await call(w.a, 'POST', '/arion/sites/S1/staging/create');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data.steps.map((x) => [x.key, x.status]), [['copy', 'done'], ['address', 'done'], ['host', 'done'], ['https', 'done']]);
  assert.equal(r.body.data.exists, true);
  assert.equal(r.body.data.retry, false);
  assert.deepEqual(r.body.data.host, { kind: 'static', ready: true, address: 'staging.acme.com', url: 'https://staging.acme.com/', note: null });
  assert.equal(JSON.parse(w.rows.get('staging').design_json).name, 'One');
  const g = await call(w.a, 'GET', '/arion/sites/S1/staging');
  assert.equal(g.body.data.host.url, 'https://staging.acme.com/');
});

test('route: the address cannot be made, so staging is not made; Retry after it is fixed makes it from the latest production', async () => {
  const w = world({ h: hostinger({ createFails: true }) });
  await call(w.a, 'PUT', '/arion/sites/S1/design?env=production', { design: DESIGN('One') });
  const r = await call(w.a, 'POST', '/arion/sites/S1/staging/create');
  assert.equal(r.status, 502);
  assert.equal(r.body.error.code, 'SUBDOMAIN_NOT_MADE');
  assert.deepEqual(r.body.error.steps.map((x) => [x.key, x.status]), [['copy', 'done'], ['address', 'failed'], ['host', 'not_started'], ['https', 'not_started']]);
  assert.deepEqual(r.body.error.made, []);
  assert.equal(w.site.staging_created_at, null, 'staging is not made without its host');
  assert.equal((await call(w.a, 'GET', '/arion/sites/S1/staging')).body.data.exists, false);
  assert.equal(w.s.rows.some((x) => x.env === 'staging'), false);

  // Hostinger is fixed and production changed: Retry makes staging from the latest production.
  await call(w.a, 'PUT', '/arion/sites/S1/design?env=production', { design: DESIGN('Two') });
  const h2 = hostinger();
  const d = deps(h2, w.s);
  designDeps.stagingHost = { plan: (pool, st) => planStagingHost(pool, st, { env: PROD_ENV }, d), setUp: (pool, st, plan) => setUpStagingHost(pool, st, plan, d), view: (pool, st) => stagingHostView(pool, st, d) };
  const again = await call(w.a, 'POST', '/arion/sites/S1/staging/create');
  assert.equal(again.status, 200);
  assert.equal(again.body.data.exists, true);
  assert.equal(JSON.parse(w.rows.get('staging').design_json).name, 'Two');
});

test('route: a static website with no host is refused before anything is copied or made', async () => {
  const w = world({ s: targetStore([]) });
  await call(w.a, 'PUT', '/arion/sites/S1/design?env=production', { design: DESIGN('One') });
  const r = await call(w.a, 'POST', '/arion/sites/S1/staging/create');
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'NO_PRODUCTION_HOST');
  assert.equal(w.rows.has('staging'), false);
  assert.equal(w.h.calls.length, 0);
});

test('route: a WordPress website behaves as before (the copy) and says IA sets up its staging', async () => {
  const w = world({ site: { site_id: 'S1', tenant_id: 'T1', publish_mode: 'wordpress', staging_created_at: null }, s: targetStore([]) });
  await call(w.a, 'PUT', '/arion/sites/S1/design?env=production', { design: DESIGN('One') });
  const r = await call(w.a, 'POST', '/arion/sites/S1/staging/create');
  assert.equal(r.status, 200);
  assert.equal(r.body.data.exists, true);
  assert.equal(r.body.data.note, WORDPRESS_NOTE);
  assert.match(WORDPRESS_NOTE, /set up by IA/);
  assert.deepEqual(r.body.data.steps.map((x) => x.key), ['copy']);
  assert.equal(w.h.calls.length, 0);
  assert.equal(w.s.writes.length, 0);
});

test('route: pressed again after HTTPS failed, the copy is kept and only HTTPS is asked again', async () => {
  const w = world({ h: hostinger({ sslFails: true }) });
  await call(w.a, 'PUT', '/arion/sites/S1/design?env=production', { design: DESIGN('One') });
  const r = await call(w.a, 'POST', '/arion/sites/S1/staging/create');
  assert.equal(r.status, 200);
  assert.equal(r.body.data.retry, true);
  assert.equal(r.body.data.exists, true);
  await call(w.a, 'PUT', '/arion/sites/S1/design?env=staging', { design: DESIGN('Staging work') });
  const h2 = hostinger({ ssl: 'installing' });
  const d = deps(h2, w.s);
  designDeps.stagingHost = { plan: (pool, st) => planStagingHost(pool, st, { env: PROD_ENV }, d), setUp: (pool, st, plan) => setUpStagingHost(pool, st, plan, d), view: (pool, st) => stagingHostView(pool, st, d) };
  const again = await call(w.a, 'POST', '/arion/sites/S1/staging/create');
  assert.equal(again.status, 200);
  assert.equal(again.body.data.retry, false);
  assert.equal(JSON.parse(w.rows.get('staging').design_json).name, 'Staging work', 'work in staging is never replaced by Retry');
  assert.deepEqual(h2.calls.map((c) => c[0]), ['sslStatus']);
});

test('gating as today: Create staging and the staging page need the plan that has staging', async () => {
  const { featureForPath } = await import('../middleware/arionRouteFeatures.js');
  for (const p of ['/arion/sites/S1/staging/create', '/arion/sites/S1/staging']) assert.equal(featureForPath(p)?.key || featureForPath(p), 'arion_website_staging');
});

/* ── The Hostinger calls themselves (fetch is a mock: the real API is never called) ── */

test('the Hostinger client calls the documented paths with the documented body', async () => {
  process.env.HOSTINGER_API_TOKEN = 'test-token-not-real';
  process.env.HOSTINGER_API_BASE = 'https://hostinger.invalid';
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : undefined, auth: init.headers.Authorization });
    return new Response(JSON.stringify(String(url).endsWith('/subdomains') && init.method === 'GET' ? [] : { message: 'Request accepted' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const H = await import(`../lib/hostinger.js?staging-test=${Date.now()}`);
    await H.listWebsiteSubdomains('u111', 'acme.com');
    await H.createWebsiteSubdomain('u111', 'acme.com', 'staging');
    await H.deleteWebsiteSubdomain('u111', 'acme.com', 'staging');
    await H.getWebsiteSslStatus('u111', 'staging.acme.com');
    await H.installWebsiteSsl('u111', 'staging.acme.com');
  } finally { globalThis.fetch = realFetch; }
  const base = 'https://hostinger.invalid/api/hosting/v1/accounts/u111/websites';
  assert.deepEqual(sent.map((x) => [x.method, x.url]), [
    ['GET', `${base}/acme.com/subdomains`],
    ['POST', `${base}/acme.com/subdomains`],
    ['DELETE', `${base}/acme.com/subdomains/staging`],
    ['GET', `${base}/staging.acme.com/ssl/status`],
    ['POST', `${base}/staging.acme.com/ssl/setup`],
  ]);
  assert.deepEqual(sent[1].body, { subdomain: 'staging', is_using_public_directory: false }, 'its own folder, never the live website\'s public folder');
  assert.ok(sent.every((x) => x.auth === 'Bearer test-token-not-real'));
});

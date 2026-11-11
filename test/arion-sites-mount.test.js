// test/arion-sites-mount.test.js
//
// DEFECT 11 Nov 2026: routes/arion/sites.js was never mounted (April to November), so the
// Portal's Add a website (POST /arion/sites/provision), its setup progress, Apple's Mark as
// claimed and the editor link all answered 404 while their handler code sat there. These tests
// send real requests through the real /arion router:
//   - POST /arion/sites/provision reaches its handler (a 400 for a bad body, not the 404),
//     and only a business admin may add a website;
//   - "provision" and "storage" are not read as a site id by the /sites/:siteId routers;
//   - GET /arion/sites stays the list the Portal reads (routes/arion.js), never shadowed;
//   - the deleted bare POST /arion/sites (plan from the request body) stays unreachable.

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import arionRouter from '../routes/arion.js';
import sitesRouter, { TIER_SITE_LIMITS } from '../routes/arion/sites.js';

function appAs(role) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.tenant = { tenantId: '00000000-0000-0000-0000-0000000000a1' };
    req.tenantRole = role;
    next();
  });
  app.use('/arion', arionRouter);
  app.use((req, res) => res.status(404).json({ error: 'not_found', method: req.method, path: req.path }));
  return app;
}

async function send(app, method, path, body) {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  } finally {
    server.close();
  }
}

test('Add a website: POST /arion/sites/provision reaches its handler (not the 404)', async () => {
  const r = await send(appAs('admin'), 'POST', '/arion/sites/provision', {});
  assert.equal(r.status, 400, `expected the handler's own validation answer, got ${r.status} ${JSON.stringify(r.body)}`);
  assert.equal(r.body?.error?.code, 'VALIDATION_ERROR');
});

test('Add a website is a business admin action', async () => {
  const r = await send(appAs('user'), 'POST', '/arion/sites/provision', {});
  assert.equal(r.status, 403);
  assert.equal(r.body?.error, 'tenant_admin_required');
});

test('the deleted bare POST /arion/sites (plan from the request body) is not reachable', async () => {
  const r = await send(appAs('admin'), 'POST', '/arion/sites', { domain: 'x.example', arion_tier: 'enterprise' });
  assert.equal(r.status, 404);
  assert.equal(r.body?.error, 'not_found');
});

test('sites.js carries no list and no site-scoped sub-routers (routes/arion.js owns them)', () => {
  const routes = sitesRouter.stack.filter((l) => l.route).map((l) => `${Object.keys(l.route.methods)[0]} ${l.route.path}`);
  assert.ok(!routes.includes('get /'), 'a GET / here would shadow the list every ARION page reads');
  assert.ok(!routes.includes('post /'), 'the bare create took the plan from the request body');
  for (const r of ['post /provision', 'get /:siteId/provisioning-status', 'get /storage', 'post /:siteId/apple/mark-claimed', 'get /:siteId/editor-link']) {
    assert.ok(routes.includes(r), `missing ${r} (have ${routes.join(', ')})`);
  }
  assert.equal(sitesRouter.stack.filter((l) => !l.route).length, 0, 'no sub-router mounts: forms, bookings, Google profile and integrations are mounted once, in routes/arion.js');
});

test('the /arion router: sites.js before every /sites/:siteId router, the list still its own handler', () => {
  const stack = arionRouter.stack;
  const sitesAt = stack.findIndex((l) => !l.route && l.handle === sitesRouter);
  assert.ok(sitesAt >= 0, 'routes/arion/sites.js must be mounted');
  const firstSiteScoped = stack.findIndex((l) => !l.route && l.regexp && l.regexp.test('/sites/provision/x') && l.handle !== sitesRouter && l.keys?.some((k) => k.name === 'siteId'));
  assert.ok(firstSiteScoped === -1 || sitesAt < firstSiteScoped,
    `sites.js (layer ${sitesAt}) must come before the first /sites/:siteId router (layer ${firstSiteScoped}), or "provision" is read as a site id`);
  const list = stack.find((l) => l.route && l.route.path === '/sites' && l.route.methods.get);
  assert.ok(list, 'GET /arion/sites (the Portal list) must stay routes/arion.js\'s handler');
});

test('the site limit still comes from the catalog (1 / 1 / 1 / 3, Enterprise uncapped)', () => {
  assert.deepEqual({ ...TIER_SITE_LIMITS }, { lite: 1, standard: 1, pro: 1, business: 3, enterprise: null });
});

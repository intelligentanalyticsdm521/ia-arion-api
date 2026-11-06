// The page-view beacon is public: a client's website on its own domain may post
// it, and the Portal-only CORS rule never refuses it (6 Nov 2026).
// MUTATION: isPublicBeacon always false -> RED; origin not true -> RED.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cors from 'cors';
import { PUBLIC_BEACON_PATH, publicBeaconCors, skipForPublicBeacon, isPublicBeacon } from '../lib/publicCors.js';

function app() {
  const a = express();
  const portalOnly = cors({ origin: (o, cb) => (!o || o === 'https://portal.example' ? cb(null, true) : cb(new Error('CORS blocked for origin: ' + o))) });
  a.use(PUBLIC_BEACON_PATH, cors(publicBeaconCors));
  a.use(skipForPublicBeacon(portalOnly));
  a.options(/.*/, skipForPublicBeacon(portalOnly));
  a.use(express.json());
  a.post(PUBLIC_BEACON_PATH, (req, res) => res.json({ ok: true }));
  a.get('/arion/sites', (req, res) => res.json({ ok: true }));
  a.use((err, req, res, next) => res.status(500).json({ error: err.message }));
  return a;
}
async function call(a, method, path, origin, body) {
  const srv = a.listen(0); const port = srv.address().port;
  try {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { origin, 'content-type': 'application/json', 'access-control-request-method': 'POST' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, allow: r.headers.get('access-control-allow-origin') };
  } finally { srv.close(); }
}

test('a client website may post its page view from its own domain', async () => {
  const r = await call(app(), 'POST', PUBLIC_BEACON_PATH, 'https://midwestagservices.com', { site_id: 'x', page_url: '/' });
  assert.equal(r.status, 200);
  assert.equal(r.allow, 'https://midwestagservices.com');
});

test('the beacon preflight is answered for any origin', async () => {
  const r = await call(app(), 'OPTIONS', PUBLIC_BEACON_PATH, 'https://briarwoodsmiles.com');
  assert.ok(r.status === 204 || r.status === 200, String(r.status));
  assert.equal(r.allow, 'https://briarwoodsmiles.com');
});

test('everything else still answers only the Portal', async () => {
  const r = await call(app(), 'GET', '/arion/sites', 'https://midwestagservices.com');
  assert.equal(r.status, 500);
  assert.equal(isPublicBeacon('/arion/sites'), false);
  assert.equal(isPublicBeacon('/webhooks/beacon/'), true);
});

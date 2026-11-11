// test/site-publish-route.test.mjs — routes/arion/publish.js: never a
// credential out, staging needs the plan that has it, only an admin writes,
// the mode and the tracking are checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import router, { publishDeps } from '../routes/arion/publish.js';

function app({ role = 'admin' } = {}) {
  const a = express();
  a.use(express.json());
  a.use((req, res, next) => { req.tenant = { tenantId: 'T1' }; req.tenantRole = role; next(); });
  a.use('/arion/sites/:siteId', router);
  return a;
}

async function call(a, method, url, body) {
  const server = a.listen(0);
  const port = server.address().port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}

const saved = { ...publishDeps };
test.afterEach(() => Object.assign(publishDeps, saved));

function fakes(extra = {}) {
  const calls = [];
  Object.assign(publishDeps, {
    getPool: async () => ({}),
    loadSite: async () => ({ site_id: 'S1', tenant_id: 'T1', publish_mode: 'static', tracking_json: null }),
    store: {
      listTargets: async () => [{ env: 'production', kind: 'sftp', host: 'h', public_url: 'https://x.org/', switch_mode: 'swap', secret_ref: 'kv:SECRET-NAME' }],
      lastLive: async () => null,
      setPublishMode: async (pool, id, m) => calls.push(['mode', m]),
      setTracking: async (pool, id, t) => calls.push(['tracking', t]),
      getRelease: async () => ({ release_id: 'R1', env: 'staging' }),
    },
    featureDecision: async () => ({ action: 'run' }),
    publishSite: async (a) => { calls.push(['publish', a.env, a.files.size]); return { status: 'live' }; },
    restoreRelease: async () => ({ status: 'live' }),
    ...extra,
  });
  return calls;
}

test('GET /publishing names where the credential is kept, never the credential or its name', async () => {
  fakes();
  const r = await call(app(), 'GET', '/arion/sites/S1/publishing');
  assert.equal(r.status, 200);
  assert.equal(r.body.data.mode, 'static');
  assert.equal(r.body.data.targets[0].credential, 'Stored in Key Vault');
  assert.doesNotMatch(JSON.stringify(r.body), /SECRET-NAME|secret_ref/);
});

test('mode and tracking are checked; a non-admin cannot write', async () => {
  const calls = fakes();
  assert.equal((await call(app(), 'PUT', '/arion/sites/S1/publishing/mode', { mode: 'ftp' })).status, 400);
  assert.equal((await call(app(), 'PUT', '/arion/sites/S1/publishing/mode', { mode: 'wordpress' })).status, 200);
  assert.equal((await call(app(), 'PUT', '/arion/sites/S1/publishing/tracking', { ga4: 'nope' })).status, 400);
  assert.equal((await call(app(), 'PUT', '/arion/sites/S1/publishing/tracking', { ga4: 'G-ABCDE12' })).status, 200);
  assert.deepEqual(calls.map((c) => c[0]), ['mode', 'tracking']);
  assert.equal((await call(app({ role: 'user' }), 'PUT', '/arion/sites/S1/publishing/mode', { mode: 'static' })).status, 403);
  assert.equal((await call(app({ role: 'user' }), 'POST', '/arion/sites/S1/publish', { env: 'production', files: { 'index.html': 'x' } })).status, 403);
});

test('a staging publish or restore needs the plan that has staging; production does not ask', async () => {
  const asked = [];
  const calls = fakes({ featureDecision: async (t, key) => { asked.push(key); return { action: 'refuse', feature: key, body: { error: 'feature_not_in_plan', feature: key } }; } });
  const s = await call(app(), 'POST', '/arion/sites/S1/publish', { env: 'staging', files: { 'index.html': 'x' } });
  assert.equal(s.status, 403);
  assert.equal((await call(app(), 'POST', '/arion/sites/S1/publish/R1/restore')).status, 403);
  assert.deepEqual(asked, ['arion_website_staging', 'arion_website_staging']);
  const p = await call(app(), 'POST', '/arion/sites/S1/publish', { env: 'production', files: { 'index.html': 'x' } });
  assert.equal(p.status, 200);
  assert.deepEqual(calls.at(-1), ['publish', 'production', 1]);
  assert.equal((await call(app(), 'POST', '/arion/sites/S1/publish', { env: 'qa', files: { 'index.html': 'x' } })).status, 400);
  assert.equal((await call(app(), 'POST', '/arion/sites/S1/publish', { env: 'production', files: { 'index.html': 7 } })).status, 400);
});

test('hotfix 10 Nov 2026: server code and host settings files are refused at the door with a 400; nothing reaches the publisher', async () => {
  const calls = fakes();
  for (const bad of ['x.php', 'shell.PHP5', 'run.cgi', 'x.pl', 'x.py', 'x.sh', 'x.asp', 'x.aspx', 'x.jsp', 'shell.php.jpg', 'x.php.', '.htaccess', 'blog/.htaccess', '.htpasswd', '.user.ini', 'web.config', 'php.ini']) {
    const r = await call(app(), 'POST', '/arion/sites/S1/publish', { env: 'production', files: { 'index.html': 'x', [bad]: 'x' } });
    assert.equal(r.status, 400, bad);
    assert.equal(r.body.error.code, 'FILE_NOT_ALLOWED', bad);
    assert.match(r.body.error.message, /cannot be on a website we host/, bad);
  }
  assert.equal(calls.filter((c) => c[0] === 'publish').length, 0, 'nothing reached the publisher');
  const ok = await call(app(), 'POST', '/arion/sites/S1/publish', { env: 'production', files: { 'index.html': 'x', 'assets/p-1.css': 'a', 'strings.pl.json': '{}', 'media/0123456789abcdef.png': 'p' } });
  assert.equal(ok.status, 200, 'a normal site still publishes');
  assert.deepEqual(calls.at(-1), ['publish', 'production', 4]);
});

test('ARION Free: own head/body code is refused on a free website; its measurement ID still saves (lib/freeSites)', async () => {
  const calls = fakes({ loadSite: async () => ({ site_id: 'S1', tenant_id: 'T1', publish_mode: 'static', free_site: true, arion_tier: 'lite' }) });
  const refused = await call(app(), 'PUT', '/arion/sites/S1/publishing/tracking', { ga4: 'G-ABC1234', headHtml: '<script>x()</script>' });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error.code, 'FREE_PLAN_LIMIT');
  const ok = await call(app(), 'PUT', '/arion/sites/S1/publishing/tracking', { ga4: 'G-ABC1234' });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls.filter((c) => c[0] === 'tracking').length, 1);
});

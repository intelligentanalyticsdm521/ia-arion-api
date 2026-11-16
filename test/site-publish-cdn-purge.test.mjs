// test/site-publish-cdn-purge.test.mjs — after a live publish on a Hostinger site the CDN cache is
// purged (16 Nov 2026: the IA site's CDN kept serving the old home page until it was purged by hand).
// A failed purge never fails the publish: it is logged and handed back as a note.
// Run: node --test --test-force-exit test/site-publish-cdn-purge.test.mjs   (explicit path only)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { publishSite } from '../lib/sitePublish/publisher.js';
import { purgeCdnAfterPublish } from '../lib/sitePublish/cdnPurge.js';

const files = (o) => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
const PAGE = '<!doctype html><html><head><title>x</title></head><body><main>Hi</main></body></html>';
const ROOT = '/home/u142423944/domains/intelligentanalyticsdm.com/public_html';
const SITE = { site_id: 'S1', tenant_id: 'T1', publish_mode: 'static' };

function fakeStore(target) {
  const releases = [];
  return {
    releases,
    getTarget: async (pool, siteId, env) => (env === 'production' ? target : null),
    runningRelease: async () => null,
    lastLive: async () => null,
    startRelease: async () => { releases.push({ status: 'publishing' }); return { releaseId: 'R1', version: 1 }; },
    finishRelease: async (pool, { ok }) => { releases[0].status = ok ? 'live' : 'failed'; },
    saveBlobs: async () => {},
    saveStorage: async () => {},
  };
}
const hostinger = (answer, calls) => ({ purge: async (u, d) => { calls.push([u, d]); if (answer instanceof Error) throw answer; return answer; } });
const base = (calls, answer, extra = {}) => ({
  resolveSecret: async () => ({ password: 'p' }),
  targets: { sftp: async (p) => ({ uploaded: p.files.size, removed: 0, skipped: 0 }) },
  cdn: { hostinger: hostinger(answer, calls), stubActive: () => false, ...extra },
  cdnWarn: () => {},
});
const run = (store, deps, env = 'production') => publishSite({ pool: {}, site: SITE, env, files: files({ 'index.html': PAGE }) }, { store, ...deps });
const TARGET = { kind: 'sftp', secret_ref: 'env:PW', public_url: 'https://intelligentanalyticsdm.com/', root_path: ROOT };

test('a live publish on a Hostinger site purges that website\'s CDN, for the account and domain in its folder', async () => {
  const calls = [];
  const r = await run(fakeStore(TARGET), base(calls, { ok: true, data: {} }));
  assert.deepEqual(calls, [['u142423944', 'intelligentanalyticsdm.com']]);
  assert.equal(r.status, 'live');
  assert.deepEqual(r.cdn, { status: 'purged', note: null });
});

test('the purge runs after the files are live, so a failed one cannot fail the publish: it is logged and noted', async () => {
  const warned = [];
  const store = fakeStore(TARGET);
  const deps = base([], { ok: false, status: 500, error: 'HTTP 500', body: '{"message":"Hosting is busy"}' });
  deps.cdnWarn = (m) => warned.push(m);
  const r = await run(store, deps);
  assert.equal(r.status, 'live');
  assert.equal(store.releases[0].status, 'live', 'the release stays live');
  assert.equal(r.cdn.status, 'failed');
  assert.match(r.cdn.note, /Your website is live, but its cache could not be cleared \(Hosting is busy\)/);
  assert.match(warned[0], /cdn purge FAILED for intelligentanalyticsdm\.com: Hosting is busy/);
});

test('a purge that throws is also only a note', async () => {
  const r = await run(fakeStore(TARGET), base([], new Error('socket hang up')));
  assert.equal(r.status, 'live');
  assert.equal(r.cdn.status, 'failed');
  assert.match(r.cdn.note, /socket hang up/);
});

test('422 (the CDN is not on for this website) is not a failure and shows no note', async () => {
  const r = await run(fakeStore(TARGET), base([], { ok: false, status: 422, error: 'HTTP 422' }));
  assert.deepEqual(r.cdn, { status: 'no_cdn', note: null });
});

test('staging, a non-Hostinger folder, the dev stand-in and other hosts never call Hostinger', async () => {
  const calls = [];
  const stagingTarget = { ...TARGET, root_path: '/home/u142423944/domains/staging.example.com/public_html' };
  const store = { ...fakeStore(TARGET), getTarget: async () => stagingTarget };
  await run(store, base(calls, { ok: true }), 'staging');
  assert.equal(calls.length, 0, 'staging');
  const other = await run(fakeStore({ ...TARGET, root_path: '/var/www/site' }), base(calls, { ok: true }));
  assert.equal(other.cdn.status, 'skipped');
  const stub = await run(fakeStore(TARGET), base(calls, { ok: true }, { stubActive: () => true }));
  assert.equal(stub.cdn.status, 'skipped');
  const folder = await run(fakeStore({ kind: 'folder', root_path: ROOT }), { ...base(calls, { ok: true }), targets: { folder: async () => ({ uploaded: 1, removed: 0, skipped: 0 }) } });
  assert.equal(folder.cdn, null, 'a folder target has no CDN');
  assert.equal(calls.length, 0);
});

test('purgeCdnAfterPublish alone: production sftp only', async () => {
  const calls = [];
  const d = { hostinger: hostinger({ ok: true }, calls), stubActive: () => false };
  assert.equal(await purgeCdnAfterPublish({ env: 'production', target: { kind: 'wordpress' } }, d), null);
  assert.equal(await purgeCdnAfterPublish({ env: 'staging', target: TARGET }, d), null);
  assert.equal((await purgeCdnAfterPublish({ env: 'production', target: TARGET }, d)).status, 'purged');
});

test('the Hostinger client calls the current endpoint: DELETE .../websites/{domain}/cdn/purge', () => {
  const src = fs.readFileSync(new URL('../lib/hostinger.js', import.meta.url), 'utf8');
  assert.match(src, /export async function purgeCdnCache\(username, domain\) \{\s*return request\('DELETE', `\$\{websitePath\(username, domain\)\}\/cdn\/purge`, undefined, \{ surfaceErrors: true \}\);/);
});

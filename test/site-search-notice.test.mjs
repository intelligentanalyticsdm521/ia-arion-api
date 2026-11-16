// test/site-search-notice.test.mjs: Website Studio search build B5 (MOCKUP_IA_SEO_PAGE_2026-11-15, approved
// 15 Nov 2026). After Publish now goes live on a static host: the sitemap to Google (Search Console) and Bing, the
// changed pages to IndexNow (its key file hosted by the publish), one plain line back; a failure is a failure,
// never "sent", and never a failed publish. Never staging, a WordPress site, a free website or a private address.
// lib/sitePublish/searchNotice.js, publisher.js. No network: every call is a stub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicOrigin, changedAddresses, keyFor, noticeLine, noticeSearchEngines } from '../lib/sitePublish/searchNotice.js';
import { publishSite } from '../lib/sitePublish/publisher.js';

const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const page = (b = 'x', head = '') => Buffer.from(`<html><head>${head}</head><body><main>${b}</main></body></html>`);
const SITE = { site_id: 'S1', tenant_id: 'T1', publish_mode: 'static', gsc_site_url: 'https://ia.example/', bing_connected: false };

function seam(over = {}) {
  const calls = { google: [], bing: [], indexNow: [], logs: [], verified: 0, saved: [] };
  const s = {
    googleToken: async () => 'tok',
    resolveProperty: async (_t, host, pref) => pref || `sc-domain:${host}`,
    submitToGoogle: async (...a) => { calls.google.push(a); return { submitted: true }; },
    submitToBing: async (...a) => { calls.bing.push(a); return { submitted: true }; },
    fetchImpl: async (url, init) => { calls.indexNow.push({ url, body: JSON.parse(init.body) }); return { status: 202, text: async () => '' }; },
    logIndexNow: async (_p, _s, urls, status) => { calls.logs.push({ urls, status }); },
    markVerified: async () => { calls.verified += 1; },
    saveKey: async (_p, _s, key) => { calls.saved.push(key); },
    newKey: () => KEY,
    ...over,
  };
  return { s, calls };
}

test('publicOrigin: a public https address only', () => {
  assert.equal(publicOrigin('https://ia.example/'), 'https://ia.example');
  for (const u of ['http://ia.example/', 'https://intelligentanalyticsdm-com.localhost:5190/', 'https://localhost/', 'https://x.test/', 'nonsense', null]) assert.equal(publicOrigin(u), null, String(u));
});

test('changedAddresses: new or changed pages only, never noindex or the 404 page', () => {
  const files = new Map([['index.html', page()], ['about/index.html', page()], ['hidden/index.html', page('x', '<meta name="robots" content="noindex">')], ['404/index.html', page()], ['assets/p.css', Buffer.from('')]]);
  const manifest = { 'index.html': { sha: 'same' }, 'about/index.html': { sha: 'new' }, 'hidden/index.html': { sha: 'n' }, '404/index.html': { sha: 'n' }, 'assets/p.css': { sha: 'n' } };
  assert.deepEqual(changedAddresses({ 'index.html': { sha: 'same' }, 'about/index.html': { sha: 'old' } }, manifest, 'https://ia.example', files), ['https://ia.example/about/']);
  assert.deepEqual(changedAddresses(null, { 'index.html': { sha: 'a' } }, 'https://ia.example', new Map([['index.html', page()]])), ['https://ia.example/']);
});

test('all three sent: the sitemap to the Search Console property and Bing, the changed pages to IndexNow with the hosted key', async () => {
  const { s, calls } = seam();
  const site = { ...SITE, bing_connected: true, bing_api_key: 'bk' };
  const r = await noticeSearchEngines({ pool: {}, site, env: 'production', target: { kind: 'sftp' }, origin: 'https://ia.example/', manifest: { 'index.html': { sha: 'a' }, 'about/index.html': { sha: 'b' } }, previous: { 'index.html': { sha: 'a' } }, files: new Map([['about/index.html', page()]]), key: KEY, runEnv: {} }, s);
  assert.deepEqual(calls.google[0], ['tok', 'https://ia.example/', 'https://ia.example/sitemap.xml']);
  assert.deepEqual(calls.bing[0], ['bk', 'https://ia.example/', 'https://ia.example/sitemap.xml']);
  assert.equal(calls.indexNow[0].url, 'https://api.indexnow.org/indexnow');
  assert.deepEqual(calls.indexNow[0].body, { host: 'ia.example', key: KEY, keyLocation: `https://ia.example/${KEY}.txt`, urlList: ['https://ia.example/about/'] });
  assert.deepEqual(calls.logs[0], { urls: ['https://ia.example/about/'], status: 'accepted' });
  assert.equal(calls.verified, 1, 'the key file went out with the publish');
  assert.equal(r.line, 'Sent to Google. Sent to Bing. 1 changed page sent to IndexNow.');
});

test('the line as the plan words it: Bing not connected, Google read-only, IndexNow refused, nothing changed', async () => {
  const { s } = seam({ submitToGoogle: async () => ({ submitted: false, error: 'HTTP 403: Request had insufficient authentication scopes.' }), fetchImpl: async () => ({ status: 403, text: async () => 'Key not valid' }) });
  const r = await noticeSearchEngines({ pool: {}, site: SITE, env: 'production', target: { kind: 'sftp' }, origin: 'https://ia.example', manifest: { 'index.html': { sha: 'a' } }, previous: null, files: new Map([['index.html', page()]]), key: KEY, runEnv: {} }, s);
  assert.equal(r.google.status, 'read_only');
  assert.equal(r.bing.status, 'not_connected');
  assert.equal(r.indexNow.status, 'failed');
  assert.equal(r.line, 'Not sent to Google: reconnect Google Search Console in Search so it can take your sitemap. Bing is not connected (connect it in Search). 1 changed page not sent to IndexNow: Key not valid.');
  assert.equal(noticeLine({ google: { status: 'sent' }, bing: { status: 'not_connected' }, indexNow: { status: 'sent', count: 6 } }), 'Sent to Google. Bing is not connected (connect it in Search). 6 changed pages sent to IndexNow.', 'the plan\'s example line');
  assert.equal(noticeLine({ google: { status: 'not_connected' }, bing: { status: 'not_connected' }, indexNow: { status: 'none_changed', count: 0 } }), 'Google Search Console is not connected (connect it in Search). Bing is not connected (connect it in Search). No changed pages to send to IndexNow.');
});

test('a failure is never "sent": a thrown token, a Bing error, an IndexNow network error', async () => {
  const { s, calls } = seam({ googleToken: async () => { throw new Error('token unreadable'); }, submitToBing: async () => ({ submitted: false, error: 'Site is not registered' }), fetchImpl: async () => { throw new Error('ECONNRESET'); } });
  const r = await noticeSearchEngines({ pool: {}, site: { ...SITE, bing_connected: true, bing_api_key: 'k' }, env: 'production', target: { kind: 'sftp' }, origin: 'https://ia.example', manifest: { 'index.html': { sha: 'a' } }, previous: null, files: new Map([['index.html', page()]]), key: KEY, runEnv: {} }, s);
  assert.deepEqual([r.google.status, r.bing.status, r.indexNow.status], ['failed', 'failed', 'failed']);
  assert.doesNotMatch(r.line, /Sent to|sent to IndexNow\./);
  assert.equal(calls.logs[0].status, 'error');
});

test('never staging, a WordPress host, or a private address; no key = IndexNow not set up', async () => {
  const { s, calls } = seam();
  const base = { pool: {}, site: SITE, manifest: {}, previous: null, files: new Map(), key: KEY, runEnv: {} };
  assert.equal(await noticeSearchEngines({ ...base, env: 'staging', target: { kind: 'sftp' }, origin: 'https://ia.example' }, s), null);
  assert.equal(await noticeSearchEngines({ ...base, env: 'production', target: { kind: 'wordpress' }, origin: 'https://ia.example' }, s), null);
  assert.equal(await noticeSearchEngines({ ...base, env: 'production', target: { kind: 'folder' }, origin: 'http://intelligentanalyticsdm-com.localhost:5190' }, s), null);
  assert.equal(calls.google.length, 0);
  const r = await noticeSearchEngines({ ...base, key: null, env: 'production', target: { kind: 'sftp' }, origin: 'https://ia.example' }, s);
  assert.equal(r.indexNow.status, 'no_key');
  assert.equal(calls.verified, 0);
});

test('keyFor: the site\'s own key, else a new one saved', async () => {
  const { s, calls } = seam();
  assert.equal(await keyFor({}, { ...SITE, indexnow_key: 'existing-key-1234' }, s), 'existing-key-1234');
  assert.equal(calls.saved.length, 0);
  assert.equal(await keyFor({}, { ...SITE }, s), KEY);
  assert.deepEqual(calls.saved, [KEY]);
});

test('a live publish hosts the key file, tells the engines and hands the line back; staging does neither; a failure never fails it', async () => {
  const seen = [];
  const store = {
    getTarget: async (_p, _id, env) => ({ kind: 'sftp', env, secret_ref: 'env:PW', public_url: env === 'staging' ? 'https://staging.ia.example/' : 'https://ia.example/' }),
    runningRelease: async () => null, lastLive: async () => null,
    startRelease: async () => ({ releaseId: 'R1', version: 3 }), finishRelease: async () => {}, saveBlobs: async () => {}, saveStorage: async () => {},
  };
  const files = new Map([['index.html', page('Home')]]);
  const { s, calls } = seam();
  const deps = { store, resolveSecret: async () => ({}), env: {}, searchNotice: s, targets: { sftp: async (p) => { seen.push(p); return { uploaded: 1, removed: 0, skipped: 0 }; } } };
  const live = await publishSite({ pool: {}, site: { ...SITE }, env: 'production', files }, deps);
  assert.equal(seen[0].files.get(`${KEY}.txt`).toString(), KEY);
  assert.equal(live.search.line, 'Sent to Google. Bing is not connected (connect it in Search). 1 changed page sent to IndexNow.');
  const staged = await publishSite({ pool: {}, site: { ...SITE }, env: 'staging', files }, deps);
  assert.equal(staged.search, null);
  assert.equal(seen[1].files.has(`${KEY}.txt`), false);
  assert.equal(calls.google.length, 1, 'staging never tells Google');
  const broken = seam({ googleToken: async () => { throw new Error('x'); }, saveKey: async () => { throw new Error('db down'); }, fetchImpl: async () => { throw new Error('down'); } }).s;
  const r = await publishSite({ pool: {}, site: { ...SITE }, env: 'production', files }, { ...deps, searchNotice: broken });
  assert.equal(r.status, 'live');
  assert.equal(r.search.indexNow.status, 'no_key', 'no key saved, no key file, IndexNow not set up');
  assert.equal([...seen[2].files.keys()].some((k) => k.endsWith('.txt')), false);
});

// test/site-publish.test.mjs — publishing ARION sites (lib/sitePublish/*,
// routes/arion/publish.js; SCOPE_ARION_REDESIGN step 5, piece 2): the manifest
// and changed-files-only, the static switch, the WordPress target, the dev
// folder, tracking & scripts, .htaccess, credentials as references, releases
// and restore.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as M from '../lib/sitePublish/manifest.js';
import * as T from '../lib/sitePublish/transforms.js';
import { resolveSecretRef, describeRef } from '../lib/sitePublish/secretRef.js';
import { publishSftp } from '../lib/sitePublish/targets/sftp.js';
import { publishWordpress } from '../lib/sitePublish/targets/wordpress.js';
import { publishFolder } from '../lib/sitePublish/targets/folder.js';
import { publishSite, restoreRelease, resolveTarget, PublishError } from '../lib/sitePublish/publisher.js';

const files = (o) => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
const PAGE = '<!doctype html><html><head><title>x</title></head><body><main>Hi</main></body></html>';

test('safe paths only; the manifest file is ours; a site needs a home page', () => {
  for (const ok of ['index.html', 'about/index.html', 'assets/p-1a2b.css', '.htaccess', 'assets/.htaccess', '.well-known/security.txt']) assert.equal(M.safePath(ok), true, ok);
  for (const bad of ['', '/index.html', '../x', 'a/../b', 'a//b', 'a\\b', '.env', 'wp-config.php?', '.ia-manifest.json', 'a b.html']) assert.equal(M.safePath(bad), false, bad);
  assert.throws(() => M.checkFiles(files({ 'about/index.html': PAGE })), /no home page/);
  assert.throws(() => M.checkFiles(new Map()), /nothing to publish/);
  assert.throws(() => M.checkFiles(files({ 'index.html': PAGE, '../evil': 'x' })), /not a file name/);
  M.checkFiles(files({ 'index.html': PAGE }));
});

test('manifest diff: changed and new upload, gone removes, same stays', () => {
  const a = M.buildManifest(files({ 'index.html': 'A', 'x.css': 'X', 'old.html': 'O' }));
  const b = M.buildManifest(files({ 'index.html': 'A2', 'x.css': 'X', 'new.html': 'N' }));
  const d = M.diffManifest(a, b);
  assert.deepEqual(d.upload.sort(), ['index.html', 'new.html']);
  assert.deepEqual(d.remove, ['old.html']);
  assert.deepEqual(d.same, ['x.css']);
  assert.deepEqual(M.diffManifest(null, b).upload.length, 3);
  assert.deepEqual(M.toBuffers({ 'a.txt': 'hi', 'b.png': { base64: Buffer.from('png').toString('base64') } }).get('b.png').toString(), 'png');
  assert.throws(() => M.toBuffers({ 'a.txt': 5 }), /no content/);
});

test('tracking & scripts: checked, then into every page before the last </head> and </body>', () => {
  assert.throws(() => T.normalizeTracking({ ga4: 'UA-1234' }), /G-XXXXXXXXXX/);
  assert.throws(() => T.normalizeTracking({ metaPixel: 'abc' }), /6 to 20 digits/);
  assert.throws(() => T.normalizeTracking({ headHtml: 'x'.repeat(20_001) }), /20,000/);
  const t = T.normalizeTracking({ ga4: 'g-abc123xyz', metaPixel: '1234567', headHtml: '<meta name="x">', bodyHtml: '<script>end()</script>' });
  assert.equal(t.ga4, 'G-ABC123XYZ');
  const out = T.transformPages(files({ 'index.html': PAGE, 'a.css': 'body{}' }), { tracking: t });
  const html = out.get('index.html').toString();
  assert.match(html, /googletagmanager\.com\/gtag\/js\?id=G-ABC123XYZ.*<\/head>/s);
  assert.match(html, /fbq\('init','1234567'\)/);
  assert.match(html, /<meta name="x"><\/head>/);
  assert.match(html, /<script>end\(\)<\/script><\/body>/);
  assert.equal(out.get('a.css').toString(), 'body{}', 'only pages change');
  assert.equal(T.injectTracking(PAGE, null), PAGE);
});

test('.htaccess: our 404, redirects (only safe ones), the manifest private, assets cached for a year', () => {
  const h = T.htaccess({ has404: true, redirects: [{ from: '/old-page/', to: '/new-page/' }, { from: '/promo', to: 'https://shop.example.org/x', code: 302 }, { from: '/x', to: 'javascript:alert(1)' }, { from: '/', to: '/y' }] });
  assert.match(h, /ErrorDocument 404 \/404\.html/);
  assert.match(h, /RewriteRule \^old-page\/\?\$ \/new-page\/ \[R=301,L\]/);
  assert.match(h, /RewriteRule \^promo\/\?\$ https:\/\/shop\.example\.org\/x \[R=302,L\]/);
  assert.doesNotMatch(h, /javascript/);
  assert.equal((h.match(/RewriteRule/g) || []).length, 2, 'the home page is never redirected');
  assert.match(h, /<Files "\.ia-manifest\.json">\s*Require all denied/);
  const out = T.withStaticHostFiles(files({ 'index.html': PAGE, 'assets/p-1.css': 'a' }));
  assert.ok(out.has('.htaccess'));
  assert.match(out.get('assets/.htaccess').toString(), /max-age=31536000, immutable/);
  assert.doesNotMatch(out.get('.htaccess').toString(), /ErrorDocument/, 'no 404 line without a 404 page');
});

test('credentials are references: env: only off production, kv: only in production; a key is told from a password', async () => {
  await assert.rejects(() => resolveSecretRef('env:X', { env: { NODE_ENV: 'production', X: 'pw' } }), /never reads/);
  await assert.rejects(() => resolveSecretRef('kv:ARION-KEY', { env: { NODE_ENV: 'development' } }), /only in production/);
  await assert.rejects(() => resolveSecretRef('plainpassword', { env: {} }), /no credential/);
  assert.deepEqual(await resolveSecretRef('env:X', { env: { NODE_ENV: 'development', X: 'pw' } }), { password: 'pw' });
  const key = await resolveSecretRef('kv:ARION-KEY', { env: { NODE_ENV: 'production' }, readVault: async () => ({ value: '-----BEGIN OPENSSH PRIVATE KEY----- AAAA BBBB -----END OPENSSH PRIVATE KEY-----' }) });
  assert.match(key.privateKey, /^-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\nBBBB\n-----END/);
  assert.equal(describeRef('kv:x'), 'Stored in Key Vault');
});

/* ── The static target, on an in-memory SFTP host ────────────────────────── */

function fakeHost({ posix = true } = {}) {
  const fsMap = new Map(); // path -> Buffer
  const dirs = new Set(['/']);
  const ops = [];
  const sftp = {
    readFile: async (f) => { if (!fsMap.has(f)) throw new Error('ENOENT'); return fsMap.get(f); },
    writeFile: async (f, d) => { ops.push(['write', f]); fsMap.set(f, Buffer.from(d)); },
    mkdir: async (d) => { dirs.add(d); },
    stat: async (f) => { if (!fsMap.has(f) && !dirs.has(f)) throw new Error('ENOENT'); return {}; },
    unlink: async (f) => { if (!fsMap.has(f)) throw new Error('ENOENT'); ops.push(['unlink', f]); fsMap.delete(f); },
    rmdir: async (d) => { dirs.delete(d); },
    readdir: async (d) => [...fsMap.keys()].filter((k) => path.posix.dirname(k) === d).map((k) => ({ filename: path.posix.basename(k), attrs: { isDirectory: () => false } })),
    rename: async (a, b) => {
      if (fsMap.has(b)) throw new Error('exists');
      ops.push(['rename', a, b]);
      if (dirs.has(a)) { // a folder
        for (const k of [...fsMap.keys()]) if (k.startsWith(`${a}/`)) { fsMap.set(b + k.slice(a.length), fsMap.get(k)); fsMap.delete(k); }
        dirs.delete(a); dirs.add(b);
        return;
      }
      fsMap.set(b, fsMap.get(a)); fsMap.delete(a);
    },
    posixRename: posix ? async (a, b) => { ops.push(['rename', a, b]); fsMap.set(b, fsMap.get(a)); fsMap.delete(a); } : null,
  };
  return { fsMap, dirs, ops, connect: async () => ({ sftp, end: () => {} }) };
}

const CFG = { host: 'h', port: 22, username: 'u', root_path: '/www/html', switch_mode: 'swap' };

test('static swap: the first publish sends everything, the next only what changed; pages switch last; gone files removed', async () => {
  const host = fakeHost();
  const v1 = files({ 'index.html': PAGE, 'about/index.html': PAGE, 'assets/p-1.css': 'a{}' });
  const m1 = M.buildManifest(v1);
  const r1 = await publishSftp({ files: v1, manifest: m1, previous: null, version: 1, config: CFG, secret: { password: 'x' } }, { connect: host.connect });
  assert.deepEqual([r1.uploaded, r1.removed, r1.skipped], [3, 0, 0]);
  assert.equal(host.fsMap.get('/www/html/about/index.html').toString(), PAGE);
  assert.ok(!['/www/html/index.html.ia-next-1'].some((k) => host.fsMap.has(k)), 'no temp file left');
  const renames = host.ops.filter((o) => o[0] === 'rename').map((o) => o[2]);
  assert.ok(renames.indexOf('/www/html/assets/p-1.css') < renames.indexOf('/www/html/index.html'), 'CSS before the page');
  assert.equal(JSON.parse(host.fsMap.get('/www/html/.ia-manifest.json')).version, 1);

  host.ops.length = 0;
  const v2 = files({ 'index.html': PAGE.replace('Hi', 'Hello'), 'assets/p-1.css': 'a{}' });
  const r2 = await publishSftp({ files: v2, manifest: M.buildManifest(v2), previous: null, version: 2, config: CFG, secret: { password: 'x' } }, { connect: host.connect });
  assert.deepEqual([r2.uploaded, r2.removed, r2.skipped], [1, 1, 1], 'the host manifest, not "previous", decides');
  assert.equal(host.fsMap.has('/www/html/about/index.html'), false);
  assert.match(host.fsMap.get('/www/html/index.html').toString(), /Hello/);
  assert.equal(host.ops.filter((o) => o[0] === 'write' && o[1].includes('p-1.css')).length, 0, 'the unchanged CSS was not sent');
});

test('static swap without posix-rename: remove then rename; no root refuses', async () => {
  const host = fakeHost({ posix: false });
  const v1 = files({ 'index.html': PAGE });
  await publishSftp({ files: v1, manifest: M.buildManifest(v1), previous: null, version: 1, config: CFG, secret: {} }, { connect: host.connect });
  const v2 = files({ 'index.html': `${PAGE} ` });
  await publishSftp({ files: v2, manifest: M.buildManifest(v2), previous: null, version: 2, config: CFG, secret: {} }, { connect: host.connect });
  assert.equal(host.fsMap.get('/www/html/index.html').toString(), `${PAGE} `);
  await assert.rejects(() => publishSftp({ files: v1, manifest: M.buildManifest(v1), previous: null, version: 3, config: { ...CFG, root_path: '' }, secret: {} }, { connect: host.connect }), /folder on the host is not set/);
  await assert.rejects(() => publishSftp({ files: v1, manifest: M.buildManifest(v1), previous: null, version: 3, config: { ...CFG, root_path: '/www/../etc' }, secret: {} }, { connect: host.connect }), /not set/);
});

test('static folder switch: the whole release in a new folder, renamed into the root; the previous kept aside', async () => {
  const host = fakeHost();
  const v1 = files({ 'index.html': 'one' });
  await publishSftp({ files: v1, manifest: M.buildManifest(v1), previous: null, version: 1, config: { ...CFG, switch_mode: 'folder' }, secret: {} }, { connect: host.connect });
  assert.equal(host.fsMap.get('/www/html/index.html').toString(), 'one');
  const v2 = files({ 'index.html': 'two' });
  const r = await publishSftp({ files: v2, manifest: M.buildManifest(v2), previous: null, version: 2, config: { ...CFG, switch_mode: 'folder' }, secret: {} }, { connect: host.connect });
  assert.equal(r.switched, 'folder');
  assert.equal(host.fsMap.get('/www/html/index.html').toString(), 'two');
  assert.equal(host.fsMap.get('/www/html.ia-prev/index.html').toString(), 'one');
});

test('WordPress target: the plugin\'s manifest decides what is sent; the switch rides the last post; an old plugin is named', async () => {
  const v = files({ 'index.html': PAGE, 'about/index.html': PAGE, 'assets/p-1.css': 'a{}' });
  const manifest = M.buildManifest(v);
  const posts = [];
  const onSite = { 'index.html': manifest['index.html'], 'gone/index.html': { sha: 'x', size: 1 } };
  const r = await publishWordpress({ site: {}, files: v, manifest, previous: null, version: 4, redirects: [{ from: '/a', to: '/b' }] }, {
    pluginGet: async () => ({ ok: true, data: { manifest: onSite } }),
    pluginPost: async (site, p, body) => { posts.push(body); return { ok: true }; },
  });
  assert.deepEqual([r.uploaded, r.removed, r.skipped], [2, 1, 1]);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].commit, true);
  assert.deepEqual(posts[0].remove, ['gone/index.html']);
  assert.deepEqual(posts[0].files.map((f) => f.path).sort(), ['about/index.html', 'assets/p-1.css']);
  assert.equal(Buffer.from(posts[0].files.find((f) => f.path === 'assets/p-1.css').base64, 'base64').toString(), 'a{}');
  await assert.rejects(() => publishWordpress({ site: {}, files: v, manifest, previous: null, version: 1 }, { pluginGet: async () => ({ ok: false, status: 404 }), pluginPost: async () => ({ ok: true }) }), /needs version 2\.0\.6/);
  await assert.rejects(() => publishWordpress({ site: {}, files: v, manifest, previous: null, version: 1 }, { pluginGet: async () => ({ ok: true, data: {} }), pluginPost: async () => ({ ok: false, pluginStatus: 'token_invalid', status: 403 }) }), /site key/);
});

test('dev folder target: writes changed files beside the builder\'s dev folders; refused in production', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-pub-'));
  const env = { SITE_PUBLISH_FOLDER: base, NODE_ENV: 'development' };
  const v = files({ 'index.html': 'one', 'a/index.html': 'a' });
  const r = await publishFolder({ files: v, manifest: M.buildManifest(v), previous: null, version: 1, config: { root_path: 'site-1' }, env });
  assert.equal(r.uploaded, 2);
  assert.equal(fs.readFileSync(path.join(base, 'site-1', 'a', 'index.html'), 'utf8'), 'a');
  const v2 = files({ 'index.html': 'one' });
  const r2 = await publishFolder({ files: v2, manifest: M.buildManifest(v2), previous: null, version: 2, config: { root_path: 'site-1' }, env });
  assert.deepEqual([r2.uploaded, r2.removed], [0, 1]);
  await assert.rejects(() => publishFolder({ files: v, manifest: M.buildManifest(v), previous: null, version: 1, config: { root_path: 'x' }, env: { NODE_ENV: 'production' } }), /development only/);
  fs.rmSync(base, { recursive: true, force: true });
});

/* ── The publisher, on a fake store ───────────────────────────────────────── */

function fakeStore(targets = {}) {
  const releases = [];
  const blobs = new Map();
  return {
    releases, blobs,
    getTarget: async (pool, siteId, env) => targets[env] || null,
    runningRelease: async () => releases.find((r) => r.status === 'publishing') || null,
    lastLive: async (pool, siteId, env) => [...releases].reverse().find((r) => r.env === env && r.status === 'live') || null,
    startRelease: async (pool, a) => { const v = releases.filter((r) => r.env === a.env).length + 1; const rel = { release_id: `R${releases.length + 1}`, env: a.env, version: v, status: 'publishing', manifest_json: JSON.stringify(a.manifest), restored_from: a.restoredFrom || null }; releases.push(rel); return { releaseId: rel.release_id, version: v }; },
    finishRelease: async (pool, { releaseId, ok, error }) => { const r = releases.find((x) => x.release_id === releaseId); r.status = ok ? 'live' : 'failed'; r.error = error || null; if (ok) for (const o of releases) if (o !== r && o.env === r.env && o.status === 'live') o.status = 'replaced'; },
    saveBlobs: async (pool, f, m) => { for (const [p, b] of f) blobs.set(m[p].sha, b); },
    loadFiles: async (pool, m) => new Map(Object.entries(m).map(([p, x]) => [p, blobs.get(x.sha)])),
    getRelease: async (pool, siteId, id) => releases.find((r) => r.release_id === id) || null,
    saveStorage: async () => {},
  };
}

const SITE = { site_id: 'S1', tenant_id: 'T1', publish_mode: 'static', tracking_json: JSON.stringify({ ga4: 'G-ABC1234' }) };

test('publisher: tracking goes on, the static host files are added, the release goes live, the last one is replaced', async () => {
  const store = fakeStore({ production: { kind: 'sftp', secret_ref: 'env:PW', public_url: 'https://example.org/' } });
  const seen = [];
  const deps = { store, resolveSecret: async () => ({ password: 'p' }), targets: { sftp: async (p) => { seen.push(p); return { uploaded: p.files.size, removed: 0, skipped: 0 }; } } };
  const r1 = await publishSite({ pool: {}, site: SITE, env: 'production', files: files({ 'index.html': PAGE }) }, deps);
  assert.equal(r1.status, 'live');
  assert.equal(r1.url, 'https://example.org/');
  assert.match(seen[0].files.get('index.html').toString(), /G-ABC1234/);
  assert.ok(seen[0].files.has('.htaccess'));
  assert.equal(seen[0].secret.password, 'p');
  await publishSite({ pool: {}, site: SITE, env: 'production', files: files({ 'index.html': PAGE }) }, deps);
  assert.deepEqual(store.releases.map((r) => r.status), ['replaced', 'live']);
  assert.ok(seen[1].previous, 'the last release\'s manifest is handed on');
});

test('publisher: production carries the analytics check; a staging publish carries no analytics at all (D-INSIGHTS-INTERNAL-TRAFFIC)', async () => {
  const sent = {};
  for (const env of ['production', 'staging']) {
    const store = fakeStore({ [env]: { kind: 'sftp', secret_ref: 'env:PW', public_url: 'https://example.org/' } });
    const deps = { store, resolveSecret: async () => ({}), targets: { sftp: async (p) => { sent[env] = p.files.get('index.html').toString(); return { uploaded: 1, removed: 0, skipped: 0 }; } } };
    await publishSite({ pool: {}, site: SITE, env, files: files({ 'index.html': PAGE }) }, deps);
  }
  assert.match(sent.production, /navigator\.webdriver.*googletagmanager\.com\/gtag\/js\?id=G-ABC1234/s);
  assert.match(sent.production, /ia_exclude/);
  assert.ok(!/G-ABC1234|googletagmanager/.test(sent.staging), 'staging is never counted');
});

test('publisher: a failed target leaves a failed release and says why; no host and the wrong kind are refused; one at a time', async () => {
  const store = fakeStore({ production: { kind: 'sftp', secret_ref: 'env:PW' } });
  const deps = { store, resolveSecret: async () => ({}), targets: { sftp: async () => { throw Object.assign(new Error('The host refused the connection (auth)'), { code: 'SFTP_CONNECT' }); } } };
  await assert.rejects(() => publishSite({ pool: {}, site: SITE, env: 'production', files: files({ 'index.html': PAGE }) }, deps), (e) => e instanceof PublishError && /could not be published: The host refused/.test(e.message));
  assert.equal(store.releases[0].status, 'failed');
  assert.match(store.releases[0].error, /refused/);

  await assert.rejects(() => resolveTarget({}, { site_id: 'S', publish_mode: 'static' }, 'production', fakeStore()), /no host to publish to/);
  await assert.rejects(() => resolveTarget({}, { site_id: 'S', publish_mode: 'static' }, 'staging', fakeStore()), /Staging has no address yet. Open Website > Staging and press Set up staging address/);
  assert.equal((await resolveTarget({}, { site_id: 'S', publish_mode: null }, 'production', fakeStore())).kind, 'wordpress', 'a WordPress site publishes to itself');
  await assert.rejects(() => resolveTarget({}, { site_id: 'S', publish_mode: 'wordpress' }, 'production', fakeStore({ production: { kind: 'sftp' } })), /set to WordPress/);
  await assert.rejects(() => resolveTarget({}, { site_id: 'S', publish_mode: 'static' }, 'production', fakeStore({ production: { kind: 'wordpress' } })), /set to Static/);

  const busy = fakeStore({ production: { kind: 'folder', root_path: 'x' } });
  busy.releases.push({ status: 'publishing', env: 'production' });
  await assert.rejects(() => publishSite({ pool: {}, site: SITE, env: 'production', files: files({ 'index.html': PAGE }) }, { store: busy }), /already running/);
});

test('restore: the stored bytes of an older release go live again as a new release, untouched', async () => {
  const store = fakeStore({ production: { kind: 'sftp', secret_ref: 'env:PW' } });
  const sent = [];
  const deps = { store, resolveSecret: async () => ({}), targets: { sftp: async (p) => { sent.push(p.files); return { uploaded: 1, removed: 0, skipped: 0 }; } } };
  await publishSite({ pool: {}, site: SITE, env: 'production', files: files({ 'index.html': PAGE.replace('Hi', 'One') }) }, deps);
  await publishSite({ pool: {}, site: SITE, env: 'production', files: files({ 'index.html': PAGE.replace('Hi', 'Two') }) }, deps);
  const r = await restoreRelease({ pool: {}, site: SITE, releaseId: 'R1' }, deps);
  assert.equal(r.version, 3);
  assert.equal(store.releases[2].restored_from, 'R1');
  assert.equal(sent[2].get('index.html').toString(), sent[0].get('index.html').toString(), 'byte for byte, tracking not added twice');
  assert.equal((sent[2].get('index.html').toString().match(/G-ABC1234/g) || []).length, 2, 'the one tag (src + config) as first published');
  store.releases[1].status = 'failed';
  await assert.rejects(() => restoreRelease({ pool: {}, site: SITE, releaseId: 'R2' }, deps), /went live/);
  await assert.rejects(() => restoreRelease({ pool: {}, site: SITE, releaseId: 'nope' }, deps), /not in this website/);
});

test('folders a publish leaves empty are removed (an empty folder answers Forbidden, not the 404 page)', async () => {
  const { emptiedDirs } = await import('../lib/sitePublish/manifest.js');
  const kept = { 'index.html': {}, 'tips/index.html': {}, 'tips/b/index.html': {}, 'category/lawn/index.html': {} };
  assert.deepEqual(emptiedDirs(['tips/a/index.html', 'category/old/index.html', 'tag/x/index.html', 'top.html'], kept), ['category/old', 'tag/x', 'tips/a', 'tag']);
  assert.deepEqual(emptiedDirs([], kept), []);
});

test('publisher: the pictures the platform keeps go with every publish; library pictures (signed, they expire) are kept in the site', async () => {
  const store = { ...fakeStore({ production: { kind: 'sftp', secret_ref: 'env:PW' } }), loadSiteMedia: async () => new Map([['media/0123456789abcdef.png', Buffer.from('KEPT')]]) };
  const seen = [];
  const sas = 'https://acct123.blob.core.windows.net/mybrand/a.png?sv=1&sig=abc';
  const deps = {
    store, resolveSecret: async () => ({}), env: {},
    mediaFetch: async () => new Response(Buffer.from('LIB'), { status: 200, headers: { 'content-type': 'image/png' } }),
    targets: { sftp: async (p) => { seen.push(p); return { uploaded: p.files.size, removed: 0, skipped: 0 }; } },
  };
  const r = await publishSite({ pool: {}, site: SITE, env: 'production', files: files({ 'index.html': `<html><body><img src="${sas.replace(/&/g, '&amp;')}"></body></html>` }) }, deps);
  const out = seen[0].files;
  assert.equal(out.get('media/0123456789abcdef.png').toString(), 'KEPT');
  assert.doesNotMatch(out.get('index.html').toString(), /sig=abc/);
  assert.ok([...out.keys()].some((p) => /^media\/[0-9a-f]{16}\.png$/.test(p) && out.get(p).toString() === 'LIB'));
  assert.deepEqual(r.media, { copied: 1, failed: 0 });
});

test('publisher: a kept picture wins at its own path over anything a page sent there', async () => {
  const store = { ...fakeStore({ production: { kind: 'sftp', secret_ref: 'env:PW' } }), loadSiteMedia: async () => new Map([['media/0123456789abcdef.png', Buffer.from('REAL')]]) };
  const seen = [];
  const deps = { store, resolveSecret: async () => ({}), env: {}, targets: { sftp: async (p) => { seen.push(p); return { uploaded: 1, removed: 0, skipped: 0 }; } } };
  await publishSite({ pool: {}, site: SITE, env: 'production', files: files({ 'index.html': PAGE, 'media/0123456789abcdef.png': '<!doctype html>' }) }, deps);
  assert.equal(seen[0].files.get('media/0123456789abcdef.png').toString(), 'REAL');
});

/* ── Hotfix 10 Nov 2026: server code and host settings never go on a website ── */

test('file guard: server code and host settings anywhere in the path, any case, the encoding tricks; page files pass', async () => {
  const { refusedFile, incomingProblem } = await import('../lib/sitePublish/fileGuard.js');
  const code = ['x.php', 'X.PHP', 'a/b/shell.php5', 'x.php3', 'x.php4', 'x.php7', 'x.php8', 'x.phtml', 'x.phar', 'x.pht', 'x.phps', 'run.cgi', 'x.fcgi', 'x.pl', 'x.py', 'x.sh', 'x.rb', 'x.asp', 'x.aspx', 'x.jsp', 'x.shtml',
    'shell.php.jpg', 'shell.PhP.png', 'a.php5.gif', 'x.phtml.css', 'x.asp.txt', 'x.php.', 'x.php. . ', 'x.php%20', 'x.php%2e', 'x%2ephp', 'x%252ephp', 'x.php%00.jpg', 'x.php\u0000.jpg', 'x.asp;.jpg', 'x.php::$DATA', 'a\\x.php', 'x.php/index.html'];
  const host = ['.htaccess', 'blog/.htaccess', 'BLOG/.HTACCESS', '.htpasswd', '.htgroup', '.htaccess.bak', '.user.ini', 'sub/.USER.INI', 'web.config', 'a/Web.Config', 'php.ini', 'php5.ini', '.htaccess.', '.ht%61ccess'];
  for (const p of code) assert.equal(refusedFile(p), 'server code', p);
  for (const p of host) assert.equal(refusedFile(p), 'host settings', p);
  for (const p of ['index.html', 'about/index.html', 'assets/p-1a2b.css', 'assets/altcha-3.3.0.min.js', 'media/0123456789abcdef.png', 'strings.pl.json', 'jquery.min.js',
    'robots.txt', 'sitemap.xml', '404.html', '.well-known/security.txt', 'photo.jpeg', 'php/index.html', 'phpinfo-guide/index.html', 'fonts/x.woff2', 'video.mp4', 'manifest.webmanifest', 'shop.html', 'docs/menu.pdf']) {
    assert.equal(refusedFile(p), null, p);
  }
  assert.equal(incomingProblem(files({ 'index.html': PAGE, 'a.css': 'x' })), null);
  assert.equal(incomingProblem(files({ 'index.html': PAGE, 'x.php': 'x' })).path, 'x.php');
  assert.equal(incomingProblem(files({ 'index.html': PAGE, '.htaccess': 'x' }), { allow: ['.htaccess'] }), null, 'only a path the publisher wrote is allowed');
  assert.equal(incomingProblem({ 'index.html': PAGE, 'web.config': 'x' }).why, 'host settings', 'the route\'s plain object too');
});

test('publisher: the caller\'s server code or host settings file is refused before a release starts or a byte is sent, on every target', async () => {
  for (const kind of ['sftp', 'folder', 'wordpress']) {
    const store = fakeStore({ production: { kind, secret_ref: 'env:PW', root_path: 'x' } });
    const sent = [];
    const run = async (p) => { sent.push(p); return { uploaded: 1, removed: 0, skipped: 0 }; };
    const deps = { store, resolveSecret: async () => ({}), env: {}, targets: { sftp: run, folder: run, wordpress: run } };
    const site = { ...SITE, publish_mode: kind === 'wordpress' ? 'wordpress' : 'static' };
    for (const bad of ['x.php', 'img/shell.php.jpg', 'run.cgi', 'x.aspx', 'x.jsp', 'x.py', '.htaccess', 'assets/.htaccess', 'blog/.htaccess', 'web.config', 'php.ini']) {
      await assert.rejects(() => publishSite({ pool: {}, site, env: 'production', files: files({ 'index.html': PAGE, 'assets/p-1.css': 'a', [bad]: 'x' }) }, deps),
        (e) => e instanceof PublishError && e.code === 'FILE_NOT_ALLOWED' && e.status === 400, `${kind} ${bad}`);
    }
    assert.equal(store.releases.length, 0, `${kind}: no release started`);
    assert.equal(sent.length, 0, `${kind}: nothing sent`);
  }
});

test('publisher: our own generated .htaccess files still go out on a static host; a normal site is unchanged', async () => {
  const store = fakeStore({ production: { kind: 'sftp', secret_ref: 'env:PW', public_url: 'https://example.org/' } });
  const seen = [];
  const deps = { store, resolveSecret: async () => ({}), env: {}, loadRedirects: async () => [{ from: '/old/', to: '/new/' }], targets: { sftp: async (p) => { seen.push(p); return { uploaded: p.files.size, removed: 0, skipped: 0 }; } } };
  const r = await publishSite({ pool: {}, site: SITE, env: 'production', files: files({ 'index.html': PAGE, '404.html': PAGE, 'assets/p-1.css': 'a', 'strings.pl.json': '{}' }) }, deps);
  assert.equal(r.status, 'live');
  const out = seen[0].files;
  assert.match(out.get('.htaccess').toString(), /ErrorDocument 404 \/404\.html/);
  assert.match(out.get('.htaccess').toString(), /RewriteRule \^old\/\?\$ \/new\/ \[R=301,L\]/);
  assert.match(out.get('assets/.htaccess').toString(), /max-age=31536000, immutable/);
  assert.equal(out.get('assets/p-1.css').toString(), 'a');
  assert.ok(out.has('strings.pl.json'));
  const back = await restoreRelease({ pool: {}, site: SITE, releaseId: 'R1' }, deps);
  assert.equal(back.status, 'live', 'a restore of a release with our .htaccess goes live');
  assert.ok(seen[1].files.has('.htaccess') && seen[1].files.has('assets/.htaccess'));
});

test('publisher, second net: a refused file that did not come from the caller (a kept file, a stored release) never reaches the host', async () => {
  const sent = [];
  const run = async (p) => { sent.push(p); return { uploaded: 1, removed: 0, skipped: 0 }; };
  const kept = { ...fakeStore({ production: { kind: 'sftp', secret_ref: 'env:PW' } }), loadSiteMedia: async () => new Map([['media/x.php', Buffer.from('<?php echo 1;')]]) };
  await assert.rejects(() => publishSite({ pool: {}, site: SITE, env: 'production', files: files({ 'index.html': PAGE }) }, { store: kept, resolveSecret: async () => ({}), env: {}, targets: { sftp: run } }),
    (e) => e.code === 'FILE_NOT_ALLOWED');
  assert.equal(kept.releases.length, 0);

  // A release stored before the fix with server code or a folder .htaccess in it: the restore is refused.
  for (const [kind, bad] of [['sftp', 'x.php'], ['sftp', 'blog/.htaccess'], ['sftp', 'web.config'], ['wordpress', '.htaccess']]) {
    const store = fakeStore({ production: { kind, secret_ref: 'env:PW' } });
    const stored = files({ 'index.html': PAGE, [bad]: 'x' });
    const manifest = M.buildManifest(stored);
    await store.saveBlobs({}, stored, manifest);
    store.releases.push({ release_id: 'OLD', env: 'production', version: 1, status: 'replaced', manifest_json: JSON.stringify(manifest) });
    const site = { ...SITE, publish_mode: kind === 'wordpress' ? 'wordpress' : 'static' };
    await assert.rejects(() => restoreRelease({ pool: {}, site, releaseId: 'OLD' }, { store, resolveSecret: async () => ({}), env: {}, targets: { sftp: run, wordpress: run } }),
      (e) => e instanceof PublishError && e.code === 'FILE_NOT_ALLOWED', `${kind} ${bad}`);
    assert.equal(store.releases.length, 1, `${kind} ${bad}: no new release`);
  }
  assert.equal(sent.length, 0, 'nothing was sent');
});

// 12 Nov 2026 (register F1, found reading the code): a WordPress target always writes to the live
// website, so a 'wordpress' row under staging would have put staging pages on the live site.
test('a WordPress target under staging is refused, in the publisher and in the target script', async () => {
  await assert.rejects(
    () => resolveTarget({}, { site_id: 'S', publish_mode: 'wordpress' }, 'staging', fakeStore({ staging: { kind: 'wordpress' } })),
    (e) => e instanceof PublishError && e.code === 'STAGING_WORDPRESS_REFUSED' && /change the live website/.test(e.message),
  );
  // production on WordPress still works
  assert.equal((await resolveTarget({}, { site_id: 'S', publish_mode: 'wordpress' }, 'production', fakeStore({ production: { kind: 'wordpress' } }))).kind, 'wordpress');
  const script = fs.readFileSync(path.join(process.cwd(), 'scripts', 'site-publish-target.mjs'), 'utf8');
  assert.match(script, /if \(t\.env === 'staging' && t\.kind === 'wordpress'\) problems\.push\(/);
});

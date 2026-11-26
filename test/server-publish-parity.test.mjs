// test/server-publish-parity.test.mjs - a scheduled publish makes the SAME files as Publish now
// (D-NEWSLETTER-STUDIO-POST-WAITS-FOR-PUBLISH + D-SCHEDULED-POSTS-WORDPRESS-ONLY, 20 Nov 2026).
//
// vendor/portal-site-publish is the Portal's compiler, bundled by Portal scripts/build-server-publish.mjs, which
// also wrote parity-fixture.json: one design + its posts + a kit + an icon, and the files the Portal's OWN
// compileForPublish (from source) made of them. This file runs the bundle through lib/sitePublish/serverCompile.js
// (the way the scheduled publish calls it) and must make exactly those files. It fails when the bundle and the
// fixture drift (built from different Portal source) or when serverCompile hands the compiler other inputs than
// the Portal does. The Portal's test/server-publish-bundle fails when the compiler changes and was not built again.
//
// MUTATION-CHECKED (broken on purpose, red, restored):
//   compileSnapshot drops brandIcon                       -> "the bundle makes the Portal's files"
//   snapshotFor ignores the design's date                 -> "pages changed since the last publish: refused"
//   portalKit keeps arion's cache flags                   -> "the kit as the Portal holds it"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { compileSnapshot, compileForSchedule, snapshotFor, portalKit, iconFromRelease, originOf, CompileRefused, ICON_FILES, loadCompiler } from '../lib/sitePublish/serverCompile.js';

const dir = new URL('../vendor/portal-site-publish/', import.meta.url);
const fixture = JSON.parse(fs.readFileSync(new URL('parity-fixture.json', dir), 'utf8'));
const meta = JSON.parse(fs.readFileSync(new URL('meta.json', dir), 'utf8'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const snapshotOf = (i) => ({ v: 1, site: i.site, kit: i.kit, brandIcon: i.brandIcon, origin: i.origin, formAction: i.formAction });

test('the bundle and the fixture come from the same Portal source', () => {
  assert.match(meta.sourceHash, /^[0-9a-f]{64}$/);
  assert.equal(fixture.sourceHash, meta.sourceHash, 'build the bundle again with Portal scripts/build-server-publish.mjs');
  const head = fs.readFileSync(new URL('site-publish.mjs', dir), 'utf8').slice(0, 400);
  assert.ok(head.includes(`Source hash ${meta.sourceHash}`), 'the bundle names the same source hash');
});

test("the bundle makes the Portal's files: same paths, same bytes (design, posts, kit, icon, address)", async () => {
  const i = fixture.input;
  const files = await compileSnapshot({ snapshot: snapshotOf(i), posts: i.posts, now: new Date(i.now), env: {}, fetchImpl: async () => ({ ok: false }) });
  const got = Object.fromEntries(Object.keys(files).sort().map((k) => [k, sha(typeof files[k] === 'string' ? Buffer.from(files[k], 'utf8') : Buffer.from(files[k].base64, 'base64'))]));
  assert.deepEqual(Object.keys(got), Object.keys(fixture.expected), 'the same files');
  for (const k of Object.keys(got)) assert.equal(got[k], fixture.expected[k], k);
  assert.ok(got['intelligence-brief/post-5/index.html'], 'the newsletter issue has its page');
  assert.ok(got['favicon.ico'], 'the Brand kit icon went in');
});

test("pictures the pages name on the Portal are fetched from the Portal's own address", async () => {
  const c = await loadCompiler();
  const asked = [];
  const files = { 'index.html': '<img src="/design-sample/a.png">' };
  const env = { PORTAL_BASE_URL: 'https://portal.example.org/' };
  const out = await compileSnapshot({
    snapshot: snapshotOf(fixture.input), posts: fixture.input.posts, now: new Date(fixture.input.now), env,
    compiler: { ...c, compileForPublish: () => files },
    fetchImpl: async (u) => { asked.push(u); return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }; },
  });
  assert.deepEqual(asked, ['https://portal.example.org/design-sample/a.png']);
  assert.equal(out['design-sample/a.png'].base64, Buffer.from([1, 2, 3]).toString('base64'));
});

const SITE = { site_id: 'S1', tenant_id: 'T1', domain: 'example.org', publish_mode: 'static' };
const REL = { release_id: 'R9', version: 9, started_at: new Date('2026-11-17T01:05:56Z'), manifest_json: JSON.stringify({ 'index.html': { sha: 'a', size: 1 }, 'favicon-16x16.png': { sha: 'p16', size: 3 }, 'android-chrome-512x512.png': { sha: 'p512', size: 3 } }) };
const design = (updatedAt) => ({ design_json: JSON.stringify({ schema: 'ia-design-site', pages: [{ id: 'home' }] }), updated_at: new Date(updatedAt) });
const storeWith = (o = {}) => ({
  loadSnapshot: async () => null,
  getTarget: async () => ({ public_url: 'https://example.org/' }),
  loadFiles: async (_p, m) => new Map(Object.keys(m).map((k) => [k, Buffer.from(k)])),
  ...o,
});

test('a release that kept its snapshot: the pages as last published, nothing read from the account', async () => {
  const kept = { v: 1, site: { schema: 'ia-design-site', pages: [] }, kit: { colours: {} }, brandIcon: null, origin: 'https://example.org', formAction: null };
  const out = await snapshotFor({ pool: {}, site: SITE, release: { ...REL, snapshot_sha256: 'x'.repeat(64) }, deps: { store: storeWith({ loadSnapshot: async () => kept }), getDesign: async () => { throw new Error('must not read the account'); } } });
  assert.equal(out.from, 'snapshot');
  assert.equal(out.snapshot, kept);
});

test('no snapshot: the account design only when unchanged since the last publish; the kit now; the icon from the release', async () => {
  const kit = { colours: { primary: '#0C4A60' }, fonts: {}, logo_url: null, source: 'live', neutral: false };
  const out = await snapshotFor({ pool: {}, site: SITE, release: REL, deps: { store: storeWith(), getDesign: async () => design('2026-11-17T00:15:00Z'), getBrandKit: async () => kit } });
  assert.equal(out.from, 'design');
  assert.equal(out.snapshot.origin, 'https://example.org', "the host's public address, as Publish now's originFor");
  assert.deepEqual(out.snapshot.kit, { colours: { primary: '#0C4A60' }, fonts: {}, logo_url: null });
  assert.equal(out.snapshot.brandIcon.png['16'], `data:image/png;base64,${Buffer.from('favicon-16x16.png').toString('base64')}`);
  assert.equal(out.snapshot.brandIcon.src, out.snapshot.brandIcon.png['512']);
});

test('pages changed since the last publish: refused (never publishes what the owner is still changing)', async () => {
  await assert.rejects(
    snapshotFor({ pool: {}, site: SITE, release: REL, deps: { store: storeWith(), getDesign: async () => design('2026-11-18T09:00:00Z'), getBrandKit: async () => ({ colours: {} }) } }),
    (e) => e instanceof CompileRefused && e.code === 'DESIGN_CHANGED' && /changes you have not published/.test(e.message));
});

test('never published, no pages, or a kit that cannot be read: refused with words', async () => {
  await assert.rejects(snapshotFor({ pool: {}, site: SITE, release: null, deps: {} }), (e) => e.code === 'NEVER_PUBLISHED');
  await assert.rejects(snapshotFor({ pool: {}, site: SITE, release: REL, deps: { store: storeWith(), getDesign: async () => null } }), (e) => e.code === 'NO_DESIGN');
  for (const kit of [{ source: 'unavailable', neutral: true }, { stale: true, colours: {} }, null]) {
    await assert.rejects(snapshotFor({ pool: {}, site: SITE, release: REL, deps: { store: storeWith(), getDesign: async () => design('2026-11-17T00:15:00Z'), getBrandKit: async () => kit } }), (e) => e.code === 'KIT_UNREADABLE');
  }
});

test('the kit as the Portal holds it; the icon files; the address', async () => {
  assert.deepEqual(portalKit({ colours: { a: 1 }, neutral: false, source: 'live', stale: false }), { colours: { a: 1 } });
  assert.equal(await iconFromRelease({}, { manifest_json: JSON.stringify({ 'index.html': { sha: 'a' } }) }, storeWith()), null, 'no icon published, none now');
  assert.deepEqual(Object.values(ICON_FILES), ['favicon-16x16.png', 'favicon-32x32.png', 'favicon-48x48.png', 'apple-touch-icon.png', 'android-chrome-192x192.png', 'android-chrome-512x512.png']);
  assert.equal(originOf({ public_url: 'https://iagamelab.com/' }), 'https://iagamelab.com');
  assert.equal(originOf(null), null);
});

test('the posts reach the compiler as the Portal receives them (through JSON: dates as text)', async () => {
  let seen = null;
  const c = await loadCompiler();
  await compileForSchedule({
    pool: {}, site: SITE, now: new Date('2026-11-26T14:01:00Z'), env: {},
    deps: {
      store: { ...storeWith(), lastLive: async () => ({ ...REL, snapshot_sha256: 'x'.repeat(64) }), loadSnapshot: async () => snapshotOf(fixture.input) },
      forPublish: async () => ({ landings: [], posts: [{ postId: 'P', publishedAt: new Date('2026-11-26T14:00:00Z') }], terms: [] }),
      shopFor: async () => null,
      compiler: { ...c, compileForPublish: (s, o) => { o.extraPages(s); return { 'index.html': 'x' }; }, withPostPages: (s, posts) => { seen = posts; return s; } },
      fetchImpl: async () => ({ ok: false }),
    },
  });
  assert.equal(seen.posts[0].publishedAt, '2026-11-26T14:00:00.000Z');
});

// test/site-migration-run.test.js — Bring your current site over (12 Nov 2026):
// addresses and redirects, the safe re-run, the pictures, what may be read,
// finding the pages, one whole run, and the route.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

import { planPaths, slugOf, mergeImport, fingerprint, emptySite, pageIdFor, HEADER_ID } from '../lib/siteMigration/assemble.js';
import { picturesIn, rewritePictures, copyPictures } from '../lib/siteMigration/media.js';
import { checkAddress, isPrivateIp, sameSite, getUrl, guardHost } from '../lib/siteMigration/fetcher.js';
import { sitemapLocs, fromSitemap, fromWordPress, keyOf, discover } from '../lib/siteMigration/discover.js';
import { runMigration } from '../lib/siteMigration/runner.js';
import router, { migrationDeps, pluginFor } from '../routes/arion/siteMigration.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'siteMigration');
const text = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

/* ── addresses ───────────────────────────────────────────────────────── */

test('every old address is kept; one Website Studio cannot write gets the nearest and a redirect', () => {
  const p = planPaths(['/', '/about', '/ia-consulting/build-your-brand', '/About Us.html', '/about-us', '/page', '/services/mowing.html']);
  assert.equal(p.paths.get('/'), '/');
  assert.equal(p.paths.get('/about'), '/about/');
  assert.equal(p.paths.get('/ia-consulting/build-your-brand'), '/ia-consulting/build-your-brand/', 'nested addresses kept');
  assert.equal(p.paths.get('/about-us'), '/about-us/', 'an address that stays as it was claims it first');
  assert.equal(p.paths.get('/About Us.html'), '/about-us-2/');
  assert.equal(p.paths.get('/page'), '/page-page/', 'a reserved name');
  assert.deepEqual(p.redirects, [{ from: '/About Us.html', to: '/about-us-2/' }, { from: '/page', to: '/page-page/' }, { from: '/services/mowing.html', to: '/services/mowing/' }]);
  assert.equal(slugOf('/Services/Snow Removal.HTML'), 'services/snow-removal');
  const t = planPaths(['/about'], new Set(['about']));
  assert.equal(t.paths.get('/about'), '/about-2/', 'a page of the owner\'s keeps its address');
});

/* ── the safe re-run ─────────────────────────────────────────────────── */

const page = (key, words, extra = {}) => ({
  schema: 'ia-design', version: 1, mode: 'website', id: pageIdFor(key), title: words, theme: { skin: 'signal', scheme: 'light', preset: 'simple', useBrandColors: true },
  meta: key === '/' ? {} : { slug: slugOf(key) }, sections: [{ id: `${pageIdFor(key)}-s1`, columns: [{ id: `${pageIdFor(key)}-c1`, widgets: [{ id: `${pageIdFor(key)}-w1`, type: 'text', content: { body: `<p>${words}</p>` } }] }] }], ...extra,
});

test('first import: pages added, home first; parents kept; header and footer become parts on the entire site', () => {
  const base = emptySite({ id: 'site-1', name: 'X' });
  const r = mergeImport({ base, pages: [{ key: '/', doc: page('/', 'Home') }, { key: '/a', doc: page('/a', 'A') }, { key: '/a/b', doc: page('/a/b', 'B', { meta: { slug: 'a/b', parent: pageIdFor('/a') } }) }], parts: { header: [{ id: 'hd-s1', columns: [{ id: 'hd-c1', widgets: [] }] }] }, now: '2026-11-12T00:00:00Z' });
  assert.deepEqual(r.design.pages.map((p) => p.id), ['home', pageIdFor('/a'), pageIdFor('/a/b')]);
  assert.equal(r.design.pages[2].meta.parent, pageIdFor('/a'));
  assert.deepEqual(r.design.parts.map((p) => [p.id, p.kind, p.rules[0].place]), [[HEADER_ID, 'header', 'site']]);
  assert.ok(r.outcomes.every((o) => o.status === 'added'));
  assert.equal(r.track.length, 4);
});

test('a re-run replaces a page still as imported, keeps one the owner changed or removed, asks before replacing', () => {
  const first = mergeImport({ base: emptySite({ id: 's' }), pages: [{ key: '/', doc: page('/', 'Home') }, { key: '/a', doc: page('/a', 'A') }, { key: '/b', doc: page('/b', 'B') }], now: 'n' });
  const tracking = new Map(first.track.map((t) => [t.key, t]));
  const owner = JSON.parse(JSON.stringify(first.design));
  owner.pages[1].sections[0].columns[0].widgets[0].content.body = '<p>A, changed by the owner</p>';
  owner.pages.splice(2, 1); // the owner removed B
  const again = [{ key: '/', doc: page('/', 'Home v2') }, { key: '/a', doc: page('/a', 'A v2') }, { key: '/b', doc: page('/b', 'B v2') }];
  const r = mergeImport({ base: owner, pages: again, tracking, now: 'n2' });
  const st = Object.fromEntries(r.outcomes.map((o) => [o.key, o.status]));
  assert.deepEqual(st, { '/': 'updated', '/a': 'kept_yours', '/b': 'removed_by_you' });
  assert.match(JSON.stringify(r.design.pages[0]), /Home v2/);
  assert.match(JSON.stringify(r.design.pages[1]), /changed by the owner/, 'the owner\'s change is kept');
  assert.equal(r.design.pages.length, 2, 'a removed page is not brought back');
  const asked = mergeImport({ base: owner, pages: again, tracking, overwrite: new Set([pageIdFor('/a'), pageIdFor('/b')]), now: 'n3' });
  assert.match(JSON.stringify(asked.design.pages), /A v2/);
  assert.equal(asked.design.pages.length, 3);
  const same = mergeImport({ base: first.design, pages: [{ key: '/', doc: page('/', 'Home') }], tracking, now: 'n4' });
  assert.equal(same.outcomes[0].status, 'unchanged');
});

test('a page of the owner\'s at the same address is never replaced without asking', () => {
  const base = emptySite({ id: 's' });
  base.pages = [{ ...page('/', 'Owner home'), id: 'owner-home' }, { ...page('/about', 'Owner about'), id: 'owner-about' }];
  const r = mergeImport({ base, pages: [{ key: '/', doc: page('/', 'Old home') }, { key: '/about', doc: page('/about', 'Old about') }], now: 'n' });
  assert.deepEqual(r.outcomes.map((o) => o.status), ['address_taken', 'address_taken']);
  assert.deepEqual(r.design.pages.map((p) => p.id), ['owner-home', 'owner-about']);
  const ok = mergeImport({ base, pages: [{ key: '/about', doc: page('/about', 'Old about') }], overwrite: new Set(['owner-about']), now: 'n' });
  assert.deepEqual(ok.design.pages.map((p) => p.id), ['owner-home', pageIdFor('/about')]);
});

test('fingerprint: a Media Library picture\'s refreshed address is not a change; a word is', () => {
  const a = page('/x', 'X');
  a.sections[0].columns[0].widgets.push({ id: 'i', type: 'image', content: { image: { src: 'https://lib/a.png?sig=1', assetId: 'abc', alt: '' } } });
  const b = JSON.parse(JSON.stringify(a));
  b.sections[0].columns[0].widgets[1].content.image.src = 'https://lib/a.png?sig=2';
  b.sections[0].columns[0].widgets[1].label = 'the builder\'s own name';
  assert.equal(fingerprint(a), fingerprint(b));
  b.sections[0].columns[0].widgets[0].content.body = '<p>Y</p>';
  assert.notEqual(fingerprint(a), fingerprint(b));
});

/* ── pictures ────────────────────────────────────────────────────────── */

test('pictures: found in widgets, backgrounds and HTML blocks; copied once; every use pointed at the copy', async () => {
  const design = { a: { image: { src: 'https://x.com/wp-content/uploads/a.jpg', alt: '', origin: 'url' } }, code: '<img src="https://x.com/wp-content/uploads/b.png"><div style="background:url(https://x.com/c.webp)"></div><img src="https://cdn.other.com/d.jpg">' };
  const urls = picturesIn(design);
  assert.deepEqual([...urls].sort(), ['https://cdn.other.com/d.jpg', 'https://x.com/c.webp', 'https://x.com/wp-content/uploads/a.jpg', 'https://x.com/wp-content/uploads/b.png']);
  const remembered = [];
  const r = await copyPictures(urls, 'https://x.com', {
    known: new Map([['https://x.com/c.webp', { assetId: 'k1', url: 'https://lib/k1.png' }]]),
    fetchPicture: async (u) => (u.endsWith('b.png') ? null : { bytes: Buffer.from('x'), type: 'image/jpeg' }),
    upload: async ({ filename }) => ({ assetId: `id-${filename}`, url: `https://lib/${filename}` }),
    remember: async (u) => remembered.push(u),
  });
  assert.deepEqual({ copied: r.copied, reused: r.reused, failed: r.failed, elsewhere: r.elsewhere }, { copied: 1, reused: 1, failed: ['https://x.com/wp-content/uploads/b.png'], elsewhere: ['https://cdn.other.com/d.jpg'] });
  assert.deepEqual(remembered, ['https://x.com/wp-content/uploads/a.jpg']);
  const out = rewritePictures(design, r.moved);
  assert.deepEqual(out.a.image, { src: 'https://lib/a.jpg', alt: '', origin: 'library', assetId: 'id-a.jpg' });
  assert.match(out.code, /url\(https:\/\/lib\/k1\.png\)/);
  assert.match(out.code, /b\.png/, 'one that could not be copied keeps its address');
});

/* ── what may be read ────────────────────────────────────────────────── */

test('the address: the website\'s own domain only (www or not), never a private network', async () => {
  const site = { domain: 'intelligentanalyticsdm.com' };
  assert.deepEqual(checkAddress(site, ''), { origin: 'https://intelligentanalyticsdm.com', host: 'intelligentanalyticsdm.com' });
  assert.equal(checkAddress(site, 'www.intelligentanalyticsdm.com/about').origin, 'https://www.intelligentanalyticsdm.com');
  assert.throws(() => checkAddress(site, 'https://someone-else.com'), /its own address only/);
  assert.throws(() => checkAddress(site, 'http://localhost:8084'), /not a public website/);
  assert.equal(checkAddress({ domain: 'localhost:8084' }, 'http://localhost:8084', { SITE_MIGRATION_ALLOW_LOOPBACK: 'true' }).origin, 'http://localhost:8084');
  assert.throws(() => checkAddress({ domain: '' }, ''), /Enter the address/);
  for (const ip of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '192.168.1.2', '172.20.0.1', '::1', 'fd00::1', '::ffff:10.1.1.1']) assert.equal(isPrivateIp(ip), true, ip);
  assert.equal(isPrivateIp('191.101.104.242'), false);
  await assert.rejects(guardHost('internal.example', {}, async () => [{ address: '10.1.2.3' }]), /not a public website/);
  assert.equal(sameSite('https://www.x.com/a', 'https://x.com'), true);
  assert.equal(sameSite('https://i0.wp.com/x.com/a.jpg', 'https://x.com', { pictures: true }), true);
  assert.equal(sameSite('https://i0.wp.com/x.com/a.jpg', 'https://x.com'), false);
});

test('getUrl: a redirect to another website is not followed; only GET is sent', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([url, init.method]);
    if (url === 'https://x.com/a') return new Response(null, { status: 301, headers: { location: 'https://evil.example/steal' } });
    return new Response('ok', { status: 200, headers: { 'content-type': 'text/html' } });
  };
  const r = await getUrl('https://x.com/a', { allow: (u) => sameSite(u, 'https://x.com'), fetchImpl, lookup: async () => [{ address: '191.101.104.242' }] });
  assert.equal(r.status, 0);
  assert.equal(r.error, 'not this website');
  assert.deepEqual(calls, [['https://x.com/a', 'GET']]);
});

/* ── finding the pages ───────────────────────────────────────────────── */

test('sitemap: an index is followed to its page sitemap; posts and taxonomies are not pages', async () => {
  assert.deepEqual(sitemapLocs('<sitemapindex><sitemap><loc>https://x.com/page-sitemap.xml</loc></sitemap></sitemapindex>'), { index: true, locs: ['https://x.com/page-sitemap.xml'] });
  const files = {
    'https://x.com/robots.txt': 'Sitemap: https://x.com/sitemap_index.xml',
    'https://x.com/sitemap_index.xml': '<sitemapindex><sitemap><loc>https://x.com/post-sitemap.xml</loc></sitemap><sitemap><loc>https://x.com/page-sitemap.xml</loc></sitemap></sitemapindex>',
    'https://x.com/page-sitemap.xml': '<urlset><url><loc>https://x.com/about/</loc></url><url><loc>https://x.com/brochure.pdf</loc></url><url><loc>https://other.com/x</loc></url></urlset>',
  };
  const read = async (u) => (files[u] ? { status: 200, text: files[u] } : { status: 404 });
  const r = await fromSitemap('https://x.com', read);
  assert.deepEqual(r.pages.map((p) => p.key), ['/', '/about'], 'home always first; a file and another website left out');
  assert.equal(keyOf('https://x.com/index.html'), '/');
});

test('WordPress pages list: published pages only, parents from their addresses, posts counted', async () => {
  const read = async (u) => {
    if (u.includes('/wp/v2/pages')) return { status: 200, headers: { wpTotalPages: '1' }, text: JSON.stringify([{ id: 1, link: 'https://x.com/', title: { rendered: 'Home' } }, { id: 2, link: 'https://x.com/a/', title: { rendered: 'A &amp; B' } }, { id: 3, link: 'https://x.com/a/b/', title: { rendered: 'B' } }]) };
    if (u.includes('/wp/v2/posts')) return { status: 200, headers: { wpTotal: '95' }, text: '[]' };
    return { status: 404 };
  };
  const r = await fromWordPress('https://x.com', read);
  assert.deepEqual(r.pages.map((p) => [p.key, p.title, p.parentKey ?? null]), [['/', 'Home', null], ['/a', 'A & B', null], ['/a/b', 'B', '/a']]);
  assert.equal(r.postsFound, 95);
});

/* ── one whole run ───────────────────────────────────────────────────── */

function fakeSite() {
  const about = text('plain-site-about.html');
  const home = about.replace('<h1>About Prairie Lawn Care</h1>', '<h1>Welcome</h1>');
  const files = {
    'https://prairielawn.example/robots.txt': '',
    'https://prairielawn.example/sitemap.xml': '<urlset><url><loc>https://prairielawn.example/index.html</loc></url><url><loc>https://prairielawn.example/about.html</loc></url><url><loc>https://prairielawn.example/gone.html</loc></url></urlset>',
    'https://prairielawn.example/index.html': home,
    'https://prairielawn.example/': home,
    'https://prairielawn.example/about.html': about,
    'https://prairielawn.example/css/site.css': '.hero{padding:0}',
  };
  return async (u) => (files[u] !== undefined ? { status: 200, url: u, type: 'text/html', text: files[u], headers: {} } : { status: 404, url: u });
}

function fakeDeps(state) {
  return {
    read: fakeSite(),
    pluginGet: null,
    fetchPicture: async () => ({ bytes: Buffer.from('p'), type: 'image/png' }),
    upload: async ({ filename }) => ({ assetId: `a-${filename}`, url: `https://lib.example/${filename}` }),
    store: {
      setProgress: async () => {}, trackedPages: async () => new Map(state.track), trackPages: async (rows) => { for (const r of rows) state.track.set(r.key, r); },
      knownMedia: async () => new Map(state.media), rememberMedia: async (u, row) => state.media.set(u, row),
    },
    design: {
      get: async (env) => state.design[env] || null,
      put: async (text) => { state.puts.push('staging'); state.design.staging = { design_json: text, updated_at: 'now' }; },
      markStaging: async () => { state.staged = true; },
      check: (d) => JSON.stringify(d),
    },
    redirect: async (from, to) => { state.redirects.push([from, to]); return true; },
    now: () => '2026-11-12T00:00:00Z',
    pauseMs: 0,
  };
}

test('a whole run: pages into Staging only, addresses kept or redirected, pictures copied, the report says it all', async () => {
  const state = { design: { production: null, staging: null }, track: new Map(), media: new Map(), puts: [], redirects: [] };
  const report = await runMigration({ site: { site_id: 's1', name: 'Prairie' }, origin: 'https://prairielawn.example', overwrite: [] }, fakeDeps(state));
  assert.deepEqual(state.puts, ['staging'], 'staging only, never production');
  assert.equal(state.design.production, null);
  assert.equal(state.staged, true);
  const design = JSON.parse(state.design.staging.design_json);
  assert.equal(design.pages[0].id, 'home');
  assert.ok(design.pages.some((p) => p.meta?.slug === 'about'));
  assert.deepEqual(state.redirects, [['/about.html', '/about/']], 'the .html address now redirects');
  assert.deepEqual(report.summary, { pages: 3, imported: 0, importedHtml: 2, kept: 0, notImported: 1, empty: 0, morePages: 0 });
  assert.equal(report.pages.find((p) => p.key === '/gone.html').why, 'The page answered 404.');
  assert.ok(report.media.copied >= 2);
  assert.ok(JSON.stringify(design).includes('https://lib.example/crew.jpg'), 'pictures point at the Media Library copy');
  assert.equal(report.forms.length, 2);
  assert.equal(report.header.status, 'imported');
  assert.ok(design.parts.some((p) => p.id === HEADER_ID));
  // Again, untouched: nothing kept, nothing copied twice.
  const again = await runMigration({ site: { site_id: 's1' }, origin: 'https://prairielawn.example', overwrite: [] }, fakeDeps(state));
  assert.equal(again.media.copied, 0);
  assert.ok(again.media.reused >= 2);
  assert.ok(again.pages.filter((p) => p.pageId).every((p) => p.change === 'unchanged'), JSON.stringify(again.pages.map((p) => p.change)));
});

/* ── the route ───────────────────────────────────────────────────────── */

function app(over = {}) {
  const a = express();
  a.use(express.json());
  a.use((req, res, next) => { req.tenant = { tenantId: 't1' }; req.tenantRole = over.role || 'admin'; next(); });
  a.use('/arion/sites/:siteId', router);
  return a;
}
async function call(a, method, url, body) {
  const srv = a.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  } finally { srv.close(); }
}

test('route: needs the plan with Staging and a business admin; one run at a time; the run is bound to staging', async (t) => {
  const saved = { ...migrationDeps };
  t.after(() => Object.assign(migrationDeps, saved));
  let ran = null;
  let allow = false;
  Object.assign(migrationDeps, {
    getPool: async () => ({}),
    loadSite: async (pool, tenantId, siteId) => (siteId === 's1' ? { site_id: 's1', domain: 'intelligentanalyticsdm.com' } : null),
    featureDecision: async () => (allow ? { action: 'allow', feature: 'arion_website_staging' } : { action: 'refuse', feature: 'arion_website_staging' }),
    store: { ...saved.store, startRun: async () => 'run-1', getRun: async () => ({ migrationId: 'run-1', status: 'running' }), latestRun: async () => null, finishRun: async (p, id, r) => { ran.finished = r; } },
    run: async (job, deps) => { ran = { job, deps }; return { summary: {} }; },
    later: (fn) => fn(),
  });
  assert.equal((await call(app(), 'POST', '/arion/sites/s1/migration', {})).status, 403, 'no Staging on the plan');
  allow = true;
  assert.equal((await call(app({ role: 'user' }), 'POST', '/arion/sites/s1/migration', {})).status, 403, 'a business admin only');
  assert.equal((await call(app(), 'POST', '/arion/sites/s1/migration', { address: 'https://other.com' })).body.error.code, 'ADDRESS_NOT_ALLOWED');
  assert.equal((await call(app(), 'POST', '/arion/sites/nope/migration', {})).status, 404);
  const ok = await call(app(), 'POST', '/arion/sites/s1/migration', { overwrite: ['p-1', '<bad>'] });
  assert.equal(ok.status, 202);
  assert.deepEqual(ran.job.overwrite, ['p-1']);
  assert.equal(ran.job.origin, 'https://intelligentanalyticsdm.com');
  assert.equal(ran.deps.pluginGet, null, 'no plugin token: the public pages are read');
  assert.ok(ran.finished.ok);
  // The design writer is bound to staging.
  const puts = [];
  migrationDeps.designStore = { ...saved.designStore, putDesign: async (pool, o) => { puts.push(o.env); return {}; } };
  await ran.deps.design.put('{}', {});
  assert.deepEqual(puts, ['staging']);
  migrationDeps.store.startRun = async () => null;
  assert.equal((await call(app(), 'POST', '/arion/sites/s1/migration', {})).status, 409);
  assert.equal((await call(app(), 'GET', '/arion/sites/s1/migration')).body.data.address, 'https://intelligentanalyticsdm.com');
});

test('the plugin is read only for this website, connected, with its token', () => {
  assert.equal(pluginFor({ site_token_raw: 't', domain: 'x.com', plugin_status: 'connected' }, 'https://www.x.com') !== null, true);
  assert.equal(pluginFor({ site_token_raw: 't', domain: 'x.com', plugin_status: 'token_invalid' }, 'https://x.com'), null);
  assert.equal(pluginFor({ domain: 'x.com' }, 'https://x.com'), null);
  assert.equal(pluginFor({ site_token_raw: 't', domain: 'x.com' }, 'https://y.com'), null);
});

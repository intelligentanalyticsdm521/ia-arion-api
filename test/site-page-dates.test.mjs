// test/site-page-dates.test.mjs: Website Studio search build B4 (MOCKUP_IA_SEO_PAGE_2026-11-15, approved 15 Nov 2026).
// Each page's date is the day its content last changed: sitemap.xml's <lastmod>, the "Page updated" line, kept in
// the manifest for the next publish. lib/sitePublish/pageDates.js, publisher.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageDates, withPageDates, stampManifest, contentHash, fileOfLoc, monthYear } from '../lib/sitePublish/pageDates.js';
import { publishSite } from '../lib/sitePublish/publisher.js';

const LINE = '<p class="ds-updated">Page updated <time data-ds-updated datetime="2026-11-16">November 2026</time></p>';
const html = (main, { nav = 'Home', line = false } = {}) => Buffer.from(`<html><head></head><body><header>${nav}</header><main id="main">${main}${line ? LINE : ''}</main></body></html>`);
const SITEMAP = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://s.example/</loc></url><url><loc>https://s.example/about/</loc></url><url><loc>https://s.example/tips/fall/</loc></url></urlset>');
const CONTENT = { landings: [{ landingId: 'L1', slug: 'tips' }], posts: [{ landingId: 'L1', slug: 'fall', publishedAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-02T08:00:00Z' }] };
const files = (aboutWords = 'About us', nav = 'Home') => new Map([
  ['index.html', html('Welcome', { nav })], ['about/index.html', html(aboutWords, { nav, line: true })], ['tips/fall/index.html', html('Leaves', { nav })], ['sitemap.xml', SITEMAP],
]);

test('the content hash is the page\'s own: the dated line and the header do not count', () => {
  assert.equal(contentHash(html('A', { nav: 'One' })), contentHash(html('A', { nav: 'Two', line: true })));
  assert.notEqual(contentHash(html('A')), contentHash(html('B')));
  assert.equal(monthYear('2026-11-16'), 'November 2026');
  assert.equal(fileOfLoc('https://s.example/about/', 'https://s.example'), 'about/index.html');
  assert.equal(fileOfLoc('https://s.example/'), 'index.html');
});

test('first publish: every page dated today, a post its own last update', () => {
  const d = pageDates(files(), { previous: null, content: CONTENT, today: '2026-11-16' });
  assert.deepEqual([...d.keys()].sort(), ['about/index.html', 'index.html', 'tips/fall/index.html']);
  assert.equal(d.get('about/index.html').mod, '2026-11-16');
  assert.equal(d.get('tips/fall/index.html').mod, '2026-10-02');
});

test('the next publish keeps a page\'s date while its content is the same, even when the menu changed; a changed page gets the new day', () => {
  const first = pageDates(files(), { previous: null, content: CONTENT, today: '2026-11-16' });
  const manifest = stampManifest({ 'index.html': { sha: 'a', size: 1 }, 'about/index.html': { sha: 'b', size: 1 }, 'sitemap.xml': { sha: 'c', size: 1 } }, first);
  assert.equal(manifest['about/index.html'].mod, '2026-11-16');
  assert.equal('ch' in manifest['sitemap.xml'], false);
  const next = pageDates(files('About us, now longer', 'Home | Blog'), { previous: manifest, content: CONTENT, today: '2027-02-03' });
  assert.equal(next.get('index.html').mod, '2026-11-16', 'same words, new menu: same date');
  assert.equal(next.get('about/index.html').mod, '2027-02-03', 'words changed');
});

test('into the files: sitemap lastmod per page and the dated line\'s real date; nothing else changes', () => {
  const f = files();
  const d = pageDates(f, { previous: { 'about/index.html': { sha: 'x', size: 1, ch: contentHash(f.get('about/index.html').toString()), mod: '2026-09-30' } }, content: CONTENT, today: '2026-11-16' });
  const out = withPageDates(f, d);
  const sm = out.get('sitemap.xml').toString();
  assert.match(sm, /<url><loc>https:\/\/s\.example\/<\/loc><lastmod>2026-11-16<\/lastmod><\/url>/);
  assert.match(sm, /<url><loc>https:\/\/s\.example\/about\/<\/loc><lastmod>2026-09-30<\/lastmod><\/url>/);
  assert.match(sm, /<url><loc>https:\/\/s\.example\/tips\/fall\/<\/loc><lastmod>2026-10-02<\/lastmod><\/url>/);
  assert.match(out.get('about/index.html').toString(), /Page updated <time data-ds-updated datetime="2026-09-30">September 2026<\/time>/);
  assert.equal(out.get('index.html'), f.get('index.html'), 'a page without the line is the same bytes');
  // Twice is the same as once (a lastmod already there is replaced, not doubled).
  assert.equal(withPageDates(out, d).get('sitemap.xml').toString(), sm);
  assert.equal(withPageDates(f, new Map()), f);
});

test('a publish dates the pages and keeps the dates in its manifest; a bad date never stops a publish', async () => {
  const started = [];
  const seen = [];
  const store = {
    getTarget: async () => ({ kind: 'sftp', secret_ref: 'env:PW', public_url: 'https://s.example/' }),
    runningRelease: async () => null,
    lastLive: async () => ({ manifest_json: JSON.stringify({ 'about/index.html': { sha: 'z', size: 1, ch: contentHash(files().get('about/index.html').toString()), mod: '2026-01-15' } }) }),
    startRelease: async (_p, r) => { started.push(r); return { releaseId: 'R1', version: 2 }; }, finishRelease: async () => {}, saveBlobs: async () => {}, saveStorage: async () => {},
  };
  const deps = { store, resolveSecret: async () => ({}), env: {}, today: () => '2026-11-16', structuredFacts: async () => ({ brand: {}, content: CONTENT }),
    targets: { sftp: async (p) => { seen.push(p); return { uploaded: 1, removed: 0, skipped: 0 }; } } };
  await publishSite({ pool: {}, site: { site_id: 'S1', tenant_id: 'T1', publish_mode: 'static' }, env: 'production', files: files() }, deps);
  assert.match(seen[0].files.get('about/index.html').toString(), /datetime="2026-01-15">January 2026</);
  assert.match(seen[0].files.get('sitemap.xml').toString(), /about\/<\/loc><lastmod>2026-01-15</);
  assert.equal(started[0].manifest['about/index.html'].mod, '2026-01-15');
  assert.equal(started[0].manifest['index.html'].mod, '2026-11-16');
  assert.equal(seen[0].manifest['about/index.html'].mod, '2026-01-15', 'the target gets the same manifest');
  await publishSite({ pool: {}, site: { site_id: 'S1', tenant_id: 'T1', publish_mode: 'static' }, env: 'production', files: files() }, { ...deps, today: () => { throw new Error('clock'); } });
  assert.equal(seen.length, 2, 'published anyway');
});

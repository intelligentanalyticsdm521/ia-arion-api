// test/site-export.test.mjs — take your website with you (piece 7;
// lib/sitePublish/zip.js, lib/sitePosts/wxr.js, routes/arion/siteExport.js):
// the zip holds exactly the live version's files and opens; WordPress's import
// file holds every post not in the trash with its categories, tags, pictures
// and search fields; nothing to download is said plainly.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { zip, unzip, crc32 } from '../lib/sitePublish/zip.js';
import { toWxr } from '../lib/sitePosts/wxr.js';
import router, { exportDeps } from '../routes/arion/siteExport.js';

const SITE = '11111111-2222-4333-8444-555555555555';

test('the zip: every file, deflated or stored, names in UTF-8, checksums right; the same files make the same bytes', () => {
  assert.equal(crc32(Buffer.from('123456789')).toString(16), 'cbf43926');
  const files = [{ name: 'index.html', data: Buffer.from('<h1>Hello</h1>'.repeat(100)) }, { name: 'media/café.png', data: Buffer.from([0, 1, 2, 3]) }, { name: 'empty.txt', data: Buffer.alloc(0) }];
  const date = new Date('2026-10-22T12:00:00Z');
  const a = zip(files, { date });
  const back = unzip(a);
  assert.deepEqual([...back.keys()], ['index.html', 'media/café.png', 'empty.txt']);
  assert.equal(back.get('index.html').toString(), '<h1>Hello</h1>'.repeat(100));
  assert.deepEqual([...back.get('media/café.png')], [0, 1, 2, 3]);
  assert.ok(a.length < 600, 'the page was deflated');
  assert.deepEqual(zip(files, { date }), a);
  assert.equal(a.readUInt32LE(0), 0x04034b50);
});

const L = { landingId: 'L1', name: 'Lawn Tips', slug: 'tips' };
const T = [{ termId: 'C1', kind: 'category', name: 'Lawn & Garden', slug: 'lawn' }, { termId: 'G1', kind: 'tag', name: 'spring', slug: 'spring' }];
const P = (o) => ({ postId: 'P1', landingId: 'L1', title: 'Fall cleanup', slug: 'fall', excerpt: 'Leaves', bodyHtml: '<p>Rake ]]> it</p><img src="/media/a.png" alt="A">', image: { src: '/media/f.png', alt: 'F' }, status: 'published', publishedAt: '2026-10-01T10:00:00Z', authorName: 'Avery', seoTitle: 'Fall cleanup checklist', seoDescription: 'What to do', focusKeyword: 'fall cleanup', noindex: false, trashed: false, termIds: ['C1', 'G1'], ...o });

test("WordPress's import file: posts with categories (the landing page too), tags, pictures to download, Rank Math's fields; drafts stay drafts; the trash stays out", () => {
  const now = new Date('2026-10-22T12:00:00Z');
  const xml = toWxr({ origin: 'https://example.org/', name: 'example.org', landings: [L], terms: T, posts: [P({}), P({ postId: 'P2', title: 'Draft', slug: 'draft', status: 'draft', image: null, bodyHtml: '<p>d</p>' }), P({ postId: 'P3', title: 'Binned', slug: 'binned', trashed: true }), P({ postId: 'P4', title: 'Later', slug: 'later', publishedAt: '2026-12-01T00:00:00Z', image: null, bodyHtml: '' })], now });
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8" \?>/);
  assert.match(xml, /<wp:wxr_version>1.2<\/wp:wxr_version>/);
  assert.match(xml, /<wp:cat_name><!\[CDATA\[Lawn Tips\]\]><\/wp:cat_name>/, 'the landing page is a category');
  assert.match(xml, /<wp:cat_name><!\[CDATA\[Lawn & Garden\]\]><\/wp:cat_name>/);
  assert.match(xml, /<wp:tag_name><!\[CDATA\[spring\]\]><\/wp:tag_name>/);
  assert.match(xml, /<category domain="post_tag" nicename="spring">/);
  assert.match(xml, /<content:encoded><!\[CDATA\[<p>Rake \]\]\]\]><!\[CDATA\[> it<\/p><img src="https:\/\/example\.org\/media\/a\.png" alt="A">\]\]><\/content:encoded>/, 'a ]]> in the words cannot end the block; pictures get the full address');
  assert.match(xml, /<wp:attachment_url><!\[CDATA\[https:\/\/example\.org\/media\/f\.png\]\]><\/wp:attachment_url>/);
  assert.match(xml, /<wp:meta_key><!\[CDATA\[_thumbnail_id\]\]><\/wp:meta_key>/);
  assert.match(xml, /<wp:meta_key><!\[CDATA\[rank_math_focus_keyword\]\]><\/wp:meta_key><wp:meta_value><!\[CDATA\[fall cleanup\]\]><\/wp:meta_value>/);
  assert.match(xml, /<wp:post_date_gmt><!\[CDATA\[2026-10-01 10:00:00\]\]><\/wp:post_date_gmt>/);
  assert.match(xml, /<title><!\[CDATA\[Draft\]\]><\/title>[\s\S]*?<wp:status><!\[CDATA\[draft\]\]><\/wp:status>/);
  assert.match(xml, /<title><!\[CDATA\[Later\]\]><\/title>[\s\S]*?<wp:status><!\[CDATA\[future\]\]><\/wp:status>/);
  assert.doesNotMatch(xml, /Binned/);
  assert.equal((xml.match(/<wp:post_type><!\[CDATA\[post\]\]><\/wp:post_type>/g) || []).length, 3);
  assert.equal((xml.match(/<wp:post_type><!\[CDATA\[attachment\]\]><\/wp:post_type>/g) || []).length, 2, 'the featured picture and the one in the body');
});

/* ── routes ── */

function app() {
  const a = express();
  a.use((req, res, next) => { req.tenant = { tenantId: 'T1' }; next(); });
  a.use('/arion/sites/:siteId/export', router);
  return a;
}
async function get(url) {
  const server = app().listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition'), buf };
  } finally { server.close(); }
}
const keep = { ...exportDeps };
test.afterEach(() => Object.assign(exportDeps, keep));

test('Download your site: the live version as a zip with its name and date; nothing published is said plainly', async () => {
  Object.assign(exportDeps, {
    getPool: async () => ({}), loadSite: async () => ({ site_id: SITE, domain: 'example.org' }), now: () => new Date('2026-10-22T12:00:00Z'),
    lastLive: async (pool, id, env) => (env === 'production' ? { manifest_json: JSON.stringify({ 'index.html': { sha: 'a' }, 'tips/index.html': { sha: 'b' } }) } : null),
    loadFiles: async (pool, m) => new Map(Object.keys(m).map((k) => [k, Buffer.from(`file ${k}`)])),
  });
  const r = await get(`/arion/sites/${SITE}/export/site.zip`);
  assert.equal(r.status, 200);
  assert.equal(r.type, 'application/zip');
  assert.equal(r.disposition, 'attachment; filename="example.org-2026-10-22.zip"');
  assert.deepEqual([...unzip(r.buf).keys()], ['index.html', 'tips/index.html']);
  const none = await get(`/arion/sites/${SITE}/export/site.zip?env=staging`);
  assert.equal(none.status, 404);
  assert.match(JSON.parse(none.buf.toString()).error.message, /Staging has not been published yet/);
});

test('Export to WordPress: the posts as XML from the live address; no posts is said plainly', async () => {
  Object.assign(exportDeps, {
    getPool: async () => ({}), loadSite: async () => ({ site_id: SITE, domain: 'example.org' }), now: () => new Date('2026-10-22T12:00:00Z'),
    getTarget: async () => ({ public_url: 'https://www.example.org/' }),
    readPosts: async () => ({ landings: [L], terms: T, posts: [P({})] }),
  });
  const r = await get(`/arion/sites/${SITE}/export/wordpress.xml`);
  assert.equal(r.status, 200);
  assert.match(r.type, /application\/xml/);
  assert.equal(r.disposition, 'attachment; filename="example.org-posts-2026-10-22.xml"');
  assert.match(r.buf.toString(), /<wp:base_site_url>https:\/\/www\.example\.org<\/wp:base_site_url>/);
  exportDeps.readPosts = async () => ({ landings: [L], terms: [], posts: [P({ trashed: true })] });
  const none = await get(`/arion/sites/${SITE}/export/wordpress.xml`);
  assert.equal(none.status, 404);
  assert.match(JSON.parse(none.buf.toString()).error.message, /no posts to export/);
});

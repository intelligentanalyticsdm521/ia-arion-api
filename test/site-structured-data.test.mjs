// test/site-structured-data.test.mjs — structured data on a published website
// (piece 6; lib/sitePublish/structuredData.js): the business on the home page
// only from facts we hold, each post as a BlogPosting with its breadcrumbs,
// nothing a page could be broken out of, and a publish that carries it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonLdTag, businessNode, homeGraph, postGraph, withStructuredData } from '../lib/sitePublish/structuredData.js';
import { publishSite } from '../lib/sitePublish/publisher.js';

const ORIGIN = 'https://example.org';
const BRAND = { business_name: 'Summit Lawn', business_name_status: 'set', location: 'Ankeny, IA', logo_url: '/media/logo.png', description: 'Lawn care', email: 'hi@example.org' };
const L = { landingId: 'L1', name: 'Lawn Tips', slug: 'tips' };
const P = { postId: 'P1', landingId: 'L1', title: 'Fall cleanup', slug: 'fall', excerpt: 'Leaves', publishedAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-02T00:00:00Z', image: { src: '/media/f.png' }, authorName: 'Avery', categories: [{ name: 'Lawn', slug: 'lawn' }], tags: [] };

test('the business: LocalBusiness when we know where it works, else Organization; only facts we hold', () => {
  const b = businessNode(ORIGIN, BRAND);
  assert.equal(b['@type'], 'LocalBusiness');
  assert.equal(b.logo, 'https://example.org/media/logo.png');
  assert.equal(b.areaServed, 'Ankeny, IA');
  assert.equal(businessNode(ORIGIN, { business_name: 'X', business_name_status: 'set' })['@type'], 'Organization');
  assert.equal('telephone' in b, false, 'no phone is held, so none is said');
  assert.equal(businessNode(ORIGIN, { business_name: 'Your business', business_name_status: 'not_set' }), null, 'no recorded name, no business node');
  const g = homeGraph(ORIGIN, {});
  assert.deepEqual(g['@graph'].map((n) => n['@type']), ['WebSite']);
});

test('a post: BlogPosting with its dates, picture, author and publisher; breadcrumbs home > landing page > post', () => {
  const g = postGraph(ORIGIN, BRAND, P, L)['@graph'];
  const post = g.find((n) => n['@type'] === 'BlogPosting');
  assert.equal(post.headline, 'Fall cleanup');
  assert.equal(post.datePublished, '2026-10-01T00:00:00.000Z');
  assert.equal(post.image, 'https://example.org/media/f.png');
  assert.deepEqual(post.author, { '@type': 'Person', name: 'Avery' });
  assert.equal(post.mainEntityOfPage, 'https://example.org/tips/fall/');
  const crumbs = g.find((n) => n['@type'] === 'BreadcrumbList').itemListElement.map((i) => i.item);
  assert.deepEqual(crumbs, ['https://example.org/', 'https://example.org/tips/', 'https://example.org/tips/fall/']);
});

test('nothing can break out of the script tag', () => {
  const tag = jsonLdTag({ name: '</script><script>alert(1)</script>' });
  assert.equal((tag.match(/<\/script>/g) || []).length, 1);
  assert.match(tag, /\\u003c\/script>/);
});

test('into the pages: the home page and each live post; nothing without an address', () => {
  const files = new Map([['index.html', Buffer.from('<html><head><title>H</title></head><body></body></html>')], ['tips/fall/index.html', Buffer.from('<html><head></head><body></body></html>')], ['about/index.html', Buffer.from('<html><head></head></html>')]]);
  const out = withStructuredData(files, { origin: ORIGIN, brand: BRAND, content: { landings: [L], posts: [P] } });
  assert.match(out.get('index.html').toString(), /"@type":"LocalBusiness".*<\/script><\/head>/);
  assert.match(out.get('tips/fall/index.html').toString(), /"@type":"BlogPosting"/);
  assert.doesNotMatch(out.get('about/index.html').toString(), /ld\+json/);
  assert.equal(withStructuredData(files, { origin: null, brand: BRAND }), files);
});

test('a publish carries it; a failure to read the facts never stops a publish', async () => {
  const seen = [];
  const store = {
    getTarget: async () => ({ kind: 'sftp', secret_ref: 'env:PW', public_url: 'https://example.org/' }),
    runningRelease: async () => null, lastLive: async () => null,
    startRelease: async () => ({ releaseId: 'R1', version: 1 }), finishRelease: async () => {}, saveBlobs: async () => {}, saveStorage: async () => {},
  };
  const base = { store, resolveSecret: async () => ({}), env: {}, targets: { sftp: async (p) => { seen.push(p); return { uploaded: 1, removed: 0, skipped: 0 }; } } };
  const files = new Map([['index.html', Buffer.from('<html><head></head><body></body></html>')]]);
  await publishSite({ pool: {}, site: { site_id: 'S1', tenant_id: 'T1', publish_mode: 'static' }, env: 'production', files }, { ...base, structuredFacts: async () => ({ brand: BRAND, content: null }) });
  assert.match(seen[0].files.get('index.html').toString(), /"url":"https:\/\/example\.org\/"/);
  await publishSite({ pool: {}, site: { site_id: 'S1', tenant_id: 'T1', publish_mode: 'static' }, env: 'production', files }, { ...base, structuredFacts: async () => { throw new Error('db down'); } });
  assert.equal(seen.length, 2, 'published anyway');
});

test('another brand of the business speaks for itself: getida.ai under Intelligent Analytics is IDA AI to search engines (15 Nov 2026)', async () => {
  const { brandForSite, homeGraph } = await import('../lib/sitePublish/structuredData.js');
  const ia = { business_name: 'Intelligent Analytics', location: 'Urbandale, Iowa', email: 'x@ia.example', description: 'consulting', logo_url: '/ia.png' };
  const ida = brandForSite(ia, { who: 'brand', brand_choice: 'new', site_name: 'IDA AI' });
  const g = JSON.stringify(homeGraph('https://getida.ai', ida));
  assert.match(g, /"name":"IDA AI"/);
  assert.doesNotMatch(g, /Intelligent Analytics|Urbandale|ia\.example|LocalBusiness/);
  // A location of the same business, or the same brand, keeps the business.
  assert.equal(brandForSite(ia, { who: 'location', brand_choice: 'same', site_name: 'Ankeny' }), ia);
  assert.equal(brandForSite(ia, { who: 'brand', brand_choice: 'same', site_name: 'Shop' }), ia);
  assert.equal(brandForSite(ia, null), ia);
});

test('the business email stays out of search data unless the business chose to show it (IA shows no email, 15 Nov 2026)', async () => {
  const { homeGraph } = await import('../lib/sitePublish/structuredData.js');
  const brand = { business_name: 'Intelligent Analytics', email: 'info@example.com' };
  assert.doesNotMatch(JSON.stringify(homeGraph('https://x.example', brand)), /info@example\.com/);
  assert.match(JSON.stringify(homeGraph('https://x.example', { ...brand, email_public: true })), /info@example\.com/);
});

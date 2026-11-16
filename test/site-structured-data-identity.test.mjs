// test/site-structured-data-identity.test.mjs: a website's own name and logo for search engines (SCOPE_GETIDA_PRODUCT_
// PAGES_2026-11-15, question 10 = yes). getida.ai is IDA AI's site, filed as a second site of the Intelligent Analytics
// business; its design's Brand kit for this site names it IDA AI, and the home page's structured data says so. Every
// site that sets no name keeps what it had, byte for byte. lib/sitePublish/structuredData.js, publisher.js, store.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteIdentity, brandWithIdentity, withStructuredData, homeGraph } from '../lib/sitePublish/structuredData.js';
import { publishSite } from '../lib/sitePublish/publisher.js';
import { buildSite } from '../scripts/dev/getida-site/design.mjs';

const IA = { business_name: 'Intelligent Analytics', business_name_status: 'set', location: 'Urbandale, Iowa', email: 'x@ia.example', email_public: true, description: 'consulting', logo_url: '/ia.png' };
const home = () => new Map([['index.html', Buffer.from('<html><head></head><body></body></html>')]]);
const ldOf = (files) => JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(files.get('index.html').toString())[1].replace(/\\u003c/g, '<'));

test('siteIdentity: the design\'s Brand kit for this site names the site; no name, no identity', () => {
  assert.deepEqual(siteIdentity({ settings: { brand: { name: ' IDA AI ', logo: { src: 'data:image/webp;base64,AA' } } } }), { name: 'IDA AI', logo: null }, 'a data: picture is not a logo address');
  assert.deepEqual(siteIdentity(JSON.stringify({ settings: { brand: { name: 'IDA AI', logo: 'https://getida.ai/logo.png' } } })), { name: 'IDA AI', logo: 'https://getida.ai/logo.png' }, 'the saved JSON works too');
  assert.deepEqual(siteIdentity({ settings: { brand: { name: 'IDA AI', logo: { src: '/media/logo.png' } } } }).logo, '/media/logo.png');
  assert.equal(siteIdentity({ settings: { brand: { name: 'X', logo: '//evil.example/x.png' } } }).logo, null);
  for (const d of [null, undefined, '', 'not json', {}, { settings: {} }, { settings: { brand: { primary: '#000' } } }, { settings: { brand: { name: '   ' } } }]) assert.equal(siteIdentity(d), null, JSON.stringify(d));
});

test('the getida.ai design names its site IDA AI', () => {
  const IMG = { mark: { src: 'data:image/webp;base64,MARK', alt: 'IDA AI' }, hero: { src: 'data:x' }, icon: { src: 'data:x' }, cta: { src: 'data:x' } };
  assert.deepEqual(siteIdentity(buildSite(IMG)), { name: 'IDA AI', logo: null });
});

test('with an identity: the home page says IDA AI, with the site\'s own icon as the logo, and nothing of the owning business', () => {
  const files = home();
  files.set('android-chrome-512x512.png', Buffer.from('png'));
  const out = withStructuredData(files, { origin: 'https://getida.ai', brand: IA, identity: { name: 'IDA AI', logo: null } });
  const g = ldOf(out);
  const t = JSON.stringify(g);
  assert.match(t, /"name":"IDA AI"/);
  assert.doesNotMatch(t, /Intelligent Analytics|Urbandale|ia\.example|consulting|LocalBusiness|ia\.png/);
  const org = g['@graph'].find((x) => x['@type'] === 'Organization');
  assert.equal(org.logo, 'https://getida.ai/android-chrome-512x512.png');
  assert.equal(g['@graph'].find((x) => x['@type'] === 'WebSite').name, 'IDA AI');
  // A logo address the site set wins over its icon.
  const own = ldOf(withStructuredData(files, { origin: 'https://getida.ai', brand: IA, identity: { name: 'IDA AI', logo: '/media/ida.png' } }));
  assert.equal(own['@graph'].find((x) => x['@type'] === 'Organization').logo, 'https://getida.ai/media/ida.png');
  // No icon, no logo: left out, never guessed.
  const none = brandWithIdentity(IA, { name: 'IDA AI', logo: null }, home());
  assert.equal(none.logo_url, null);
});

test('every other site is unchanged: no identity gives the same bytes as before', () => {
  const before = withStructuredData(home(), { origin: 'https://example.org', brand: IA });
  const after = withStructuredData(home(), { origin: 'https://example.org', brand: IA, identity: null });
  assert.equal(after.get('index.html').toString(), before.get('index.html').toString());
  assert.equal(brandWithIdentity(IA, null), IA);
  assert.equal(brandWithIdentity(IA, { name: '' }), IA);
  assert.match(before.get('index.html').toString(), /Intelligent Analytics/, 'the business, as before');
  // Its email is not on any page of this site, so it is not in the search data (studio build B3, D-SD-EMAIL, 16 Nov 2026).
  assert.deepEqual(ldOf(before), homeGraph('https://example.org', { ...IA, email_public: false }));
});

test('publish: the facts\' identity reaches the home page, and the facts are read for the env being published', async () => {
  const seen = [];
  const asked = [];
  const store = {
    getTarget: async () => ({ kind: 'sftp', env: 'production', public_url: 'https://getida.ai', config_json: '{}', switch_mode: 'swap' }),
    runningRelease: async () => null, lastLive: async () => null,
    startRelease: async () => ({ releaseId: 'R1', version: 1 }), finishRelease: async () => {}, saveBlobs: async () => {}, loadRedirects: async () => [],
  };
  const deps = {
    store, resolveSecret: async () => ({}), env: {},
    targets: { sftp: async (p) => { seen.push(p); return { uploaded: 1, removed: 0, skipped: 0 }; } },
    structuredFacts: async (pool, site, env) => { asked.push(env); return { brand: IA, content: null, identity: { name: 'IDA AI', logo: null } }; },
  };
  await publishSite({ pool: {}, site: { site_id: 'S1', tenant_id: 'T1', publish_mode: 'static' }, env: 'production', files: home() }, deps);
  assert.deepEqual(asked, ['production']);
  const t = seen[0].files.get('index.html').toString();
  assert.match(t, /"name":"IDA AI"/);
  assert.doesNotMatch(t, /Intelligent Analytics/);
  // Facts without an identity (an older store) keep the business.
  seen.length = 0;
  await publishSite({ pool: {}, site: { site_id: 'S1', tenant_id: 'T1', publish_mode: 'static' }, env: 'production', files: home() }, { ...deps, structuredFacts: async () => ({ brand: IA, content: null }) });
  assert.match(seen[0].files.get('index.html').toString(), /Intelligent Analytics/);
});

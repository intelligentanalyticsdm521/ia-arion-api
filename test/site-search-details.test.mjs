// test/site-search-details.test.mjs: Website Studio build B3 (MOCKUP_IA_SEO_PAGE_2026-11-15, approved 15 Nov 2026;
// register D-SD-EMAIL). Site settings > Business details for search (settings.search.business) puts the phone, hours,
// city and state, area served and social profiles in the home page's business data; the email only with "Show our
// email to search engines" on; and the email and phone only when a page of the website itself shows them. Builds on
// the defect sweep's a535395 (email only when email_public === true). lib/sitePublish/structuredData.js, store.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchDetails, brandWithSearchDetails, siteShows, onlyWhatTheSiteShows, withStructuredData, postAddress, postGraph } from '../lib/sitePublish/structuredData.js';
import { publishSite } from '../lib/sitePublish/publisher.js';

const IA = { business_name: 'Intelligent Analytics', business_name_status: 'set', location: 'Urbandale, Iowa', email: 'hello@ia.example', description: 'consulting' };
const page = (body) => Buffer.from(`<html><head></head><body>${body}</body></html>`);
const ldOf = (files) => JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(files.get('index.html').toString())[1].replace(/\\u003c/g, '<'));
const bizOf = (files) => ldOf(files)['@graph'].find((n) => n['@id'] === 'https://ia.example/#business');
const DESIGN = { settings: { search: { business: {
  phone: '515-200-2100', city: 'Urbandale', state: 'IA', country: 'US', areaServed: 'Des Moines metro, Iowa, United States',
  hours: [{ days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], opens: '09:00', closes: '17:00' }],
  sameAs: ['https://www.linkedin.com/company/ia-example', 'javascript:alert(1)', 'http://plain.example'], showEmail: false,
} } } };

test('searchDetails: only clean facts from the design; no setting = null', () => {
  const d = searchDetails(DESIGN);
  assert.equal(d.phone, '515-200-2100');
  assert.deepEqual(d.sameAs, ['https://www.linkedin.com/company/ia-example'], 'https profile links only');
  assert.equal(d.hours.length, 1);
  assert.equal(d.showEmail, false);
  assert.equal(searchDetails(JSON.stringify(DESIGN)).city, 'Urbandale', 'the saved JSON works too');
  const bad = searchDetails({ settings: { search: { business: { phone: '12', hours: [{ days: ['Funday'], opens: '9', closes: '17:00' }], showEmail: 'yes' } } } });
  assert.equal(bad.phone, '');
  assert.deepEqual(bad.hours, []);
  assert.equal(bad.showEmail, false, 'only true turns it on');
  for (const x of [null, undefined, '', 'not json', {}, { settings: {} }, { settings: { search: {} } }]) assert.equal(searchDetails(x), null, JSON.stringify(x));
  assert.equal('street' in searchDetails(DESIGN), false, 'there is no street field');
});

test('siteShows: an email or a phone counts only when a page of the site shows it, in any common writing', () => {
  const files = new Map([['index.html', page('Call (515) 200-2100')], ['contact/index.html', page('<a href="tel:+15152002100">Call</a> or write hello@IA.example')], ['logo.svg', Buffer.from('5152002100')]]);
  assert.deepEqual(siteShows(files, { email: 'hello@ia.example', phone: '515-200-2100' }), { email: true, phone: true });
  for (const w of ['515-200-2100', '515.200.2100', '(515) 200-2100', '+1 515 200 2100', 'tel:+15152002100']) {
    assert.equal(siteShows(new Map([['a/index.html', page(w)]]), { phone: '5152002100' }).phone, true, w);
  }
  assert.equal(siteShows(new Map([['index.html', page('Order 95152002100777')]]), { phone: '515-200-2100' }).phone, false, 'not inside a longer number');
  assert.equal(siteShows(new Map([['logo.svg', Buffer.from('hello@ia.example 5152002100')]]), { email: 'hello@ia.example', phone: '5152002100' }).email, false, 'only pages count');
  assert.deepEqual(siteShows(new Map([['index.html', page('Book a call')]]), { email: 'hello@ia.example', phone: '515-200-2100' }), { email: false, phone: false });
});

test('the IA home page: phone, hours, Urbandale IA, area served, profiles; NO email (D-SD-EMAIL), even with the switch on but no email on the site', () => {
  const files = new Map([['index.html', page('<footer>Call 515-200-2100</footer>')]]);
  const out = withStructuredData(files, { origin: 'https://ia.example', brand: IA, details: searchDetails(DESIGN) });
  const b = bizOf(out);
  assert.equal(b['@type'], 'LocalBusiness');
  assert.equal(b.telephone, '515-200-2100');
  assert.deepEqual(b.address, { '@type': 'PostalAddress', addressLocality: 'Urbandale', addressRegion: 'IA', addressCountry: 'US' });
  assert.equal(b.areaServed, 'Des Moines metro, Iowa, United States', 'the setting wins over the business profile area');
  assert.deepEqual(b.openingHoursSpecification[0].dayOfWeek[0], 'https://schema.org/Monday');
  assert.equal(b.openingHoursSpecification[0].opens, '09:00');
  assert.deepEqual(b.sameAs, ['https://www.linkedin.com/company/ia-example']);
  assert.doesNotMatch(out.get('index.html').toString(), /hello@ia\.example/);
  assert.equal('streetAddress' in b.address, false);
  const on = { settings: { search: { business: { ...DESIGN.settings.search.business, showEmail: true } } } };
  assert.doesNotMatch(withStructuredData(files, { origin: 'https://ia.example', brand: IA, details: searchDetails(on) }).get('index.html').toString(), /hello@ia\.example/, 'switch on, but no page shows it');
});

test('the email is written only with the switch on AND a page showing it; the phone only when a page shows it', () => {
  const shown = new Map([['index.html', page('<a href="mailto:hello@ia.example">hello@ia.example</a>')]]);
  const on = searchDetails({ settings: { search: { business: { showEmail: true, phone: '515-200-2100' } } } });
  const b = bizOf(withStructuredData(shown, { origin: 'https://ia.example', brand: IA, details: on }));
  assert.equal(b.email, 'hello@ia.example');
  assert.equal('telephone' in b, false, 'the phone is not on any page');
  const off = searchDetails({ settings: { search: { business: { showEmail: false } } } });
  assert.equal('email' in bizOf(withStructuredData(shown, { origin: 'https://ia.example', brand: IA, details: off })), false, 'switch off');
  assert.equal('email' in bizOf(withStructuredData(shown, { origin: 'https://ia.example', brand: IA })), false, 'no setting: no email (a535395 kept)');
  // An email_public brand from elsewhere still needs the page.
  assert.equal(onlyWhatTheSiteShows({ ...IA, email_public: true }, new Map([['index.html', page('x')]])).email_public, false);
});

test('a site with no details keeps its home page data byte for byte', () => {
  const files = new Map([['index.html', page('x')]]);
  assert.equal(withStructuredData(files, { origin: 'https://ia.example', brand: IA }).get('index.html').toString(), withStructuredData(files, { origin: 'https://ia.example', brand: IA, details: null }).get('index.html').toString());
  assert.equal(brandWithSearchDetails(IA, null), IA);
});

test('a publish reads the details from the saved design (store.loadStructuredFacts hands them on)', async () => {
  const seen = [];
  const store = {
    getTarget: async () => ({ kind: 'sftp', secret_ref: 'env:PW', public_url: 'https://ia.example/' }),
    runningRelease: async () => null, lastLive: async () => null,
    startRelease: async () => ({ releaseId: 'R1', version: 1 }), finishRelease: async () => {}, saveBlobs: async () => {}, saveStorage: async () => {},
  };
  const files = new Map([['index.html', page('Call 515-200-2100')]]);
  await publishSite({ pool: {}, site: { site_id: 'S1', tenant_id: 'T1', publish_mode: 'static' }, env: 'production', files },
    { store, resolveSecret: async () => ({}), env: {}, targets: { sftp: async (p) => { seen.push(p); return { uploaded: 1, removed: 0, skipped: 0 }; } }, structuredFacts: async () => ({ brand: IA, content: null, details: searchDetails(DESIGN) }) });
  assert.match(seen[0].files.get('index.html').toString(), /"telephone":"515-200-2100"/);
  assert.doesNotMatch(seen[0].files.get('index.html').toString(), /hello@ia\.example/);
});

test('B6: a post\'s address in its search data is the address the Portal publishes it at, never with an empty part', () => {
  assert.equal(postAddress('https://ia.example', { slug: 'insights' }, { slug: 'scope-software-project' }), 'https://ia.example/insights/scope-software-project/');
  assert.equal(postAddress('https://ia.example', { slug: '/insights/' }, { slug: 'x' }), 'https://ia.example/insights/x/');
  assert.equal(postAddress('https://ia.example', { slug: '' }, { slug: 'x' }), 'https://ia.example/x/', 'no //');
  assert.equal(postAddress('https://ia.example', { slug: 'insights' }), 'https://ia.example/insights/');
  const g = postGraph('https://ia.example', IA, { slug: 'x', title: 'X', categories: [], tags: [] }, { slug: '/insights/', name: 'Insights' })['@graph'];
  assert.deepEqual(g.find((n) => n['@type'] === 'BreadcrumbList').itemListElement.map((i) => i.item), ['https://ia.example/', 'https://ia.example/insights/', 'https://ia.example/insights/x/']);
  const files = new Map([['index.html', page('')], ['insights/x/index.html', page('')]]);
  const out = withStructuredData(files, { origin: 'https://ia.example', brand: IA, content: { landings: [{ landingId: 'L', slug: '/insights/', name: 'Insights' }], posts: [{ landingId: 'L', slug: 'x', title: 'X', categories: [], tags: [] }] } });
  assert.match(out.get('insights/x/index.html').toString(), /"@type":"BlogPosting"/);
});

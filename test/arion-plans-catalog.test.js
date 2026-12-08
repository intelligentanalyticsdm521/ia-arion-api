// test/arion-plans-catalog.test.js - ARION_PLANS and SPARK_PLANS (the signup and pricing copy) carry
// the approved catalogs (Brandon, 10 Nov 2026: SCOPE_ARION_CATALOG_2026-11-10 with both amendments,
// SCOPE_SPARK_CATALOG_2026-11-10), and every number in the copy is the catalog's (lib/arionCatalog.json,
// platform-api's seed). Also: the site limits, the Free page limit, the shop words.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCatalog, getPlan } from '../lib/pricing.js';
import { ARION_CATALOG, arionCapability, arionLimit } from '../lib/arionCatalog.js';
import { TIER_SITE_LIMITS, EXTRA_WEBSITE_USD } from '../routes/arion/sites.js';
import { pageCountOf, PAGE_LIMIT_WORDS } from '../routes/arion/siteDesign.js';
import { shopAllowed, SHOP_LOCKED } from '../lib/websiteBuilder/studioAdapter.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIERS = ['lite', 'standard', 'pro', 'business'];
const plans = (p) => Object.fromEntries(getCatalog(p).map((x) => [x.key, x]));
const copy = (p) => [p.name, p.description, ...(p.features || [])].join(' | ');
const gb = (n) => `${n} GB storage`;
const fmt = (n) => n.toLocaleString('en-US');

test('ARION prices: Free / $49.99 / $99.99 / $199.99; the free plan keeps its key', () => {
  assert.deepEqual(TIERS.map((k) => getPlan('arion', k).monthly_usd), [0, 49.99, 99.99, 199.99]);
  assert.equal(getPlan('arion', 'lite').name, 'Free');
  assert.equal(getPlan('arion', 'business').annual_usd, 2159.89, 'annual = monthly x 12 x 0.90');
});

test('SPARK prices: Free / $49.99 / $99.99 / $199.99', () => {
  assert.deepEqual(TIERS.map((k) => getPlan('spark', k).monthly_usd), [0, 49.99, 99.99, 199.99]);
  assert.equal(getPlan('spark', 'lite').name, 'Free');
});

test('ARION copy carries the catalog numbers: websites, pages, storage, mailboxes, extra website', () => {
  const a = plans('arion');
  assert.deepEqual(TIERS.map((k) => a[k].features.find((f) => / GB storage$/.test(f))), TIERS.map((t) => gb(arionLimit('arion_storage', t))));
  assert.match(copy(a.lite), new RegExp(`Up to ${arionLimit('arion_pages_limit', 'lite')} pages`));
  assert.match(copy(a.standard), /unlimited pages/);
  assert.equal(arionLimit('arion_pages_limit', 'standard'), null);
  assert.match(copy(a.business), new RegExp(`${arionLimit('arion_websites', 'business')} websites included \\(\\+\\$${(arionCapability('arion_extra_website').limit_by_tier.price_cents_business / 100).toFixed(2)} a month each extra\\)`));
  assert.match(copy(a.standard), new RegExp(`^.*${arionLimit('arion_mailboxes', 'standard')} business mailbox`, 'm'));
  assert.match(copy(a.pro), new RegExp(`${arionLimit('arion_mailboxes', 'pro')} business mailboxes`));
  assert.match(copy(a.business), new RegExp(`${arionLimit('arion_mailboxes', 'business')} business mailboxes`));
  assert.match(copy(a.lite), /custom domain add-on \(\$9\.99 a month\)/);
  assert.equal(arionCapability('arion_custom_domain_addon').limit_by_tier.price_cents, 999);
});

// 8 Dec 2026 (Brandon's ARION Free decisions, platform-api 216): no Google Business Profile line on Free (F1);
// Creative Studio (Social Hub, Canvas Studio, Media Studio) from Pro (F2). test/arion-free-decisions-1208.test.js.
test('ARION copy follows the gates: Google profile from Standard; shop add-on below Pro; social and Creative Studio from Pro', () => {
  const a = plans('arion');
  assert.doesNotMatch(copy(a.lite), /Google Business Profile/);
  assert.match(copy(a.standard), /Google Business Profile: locations, posts, services and performance/);
  assert.match(copy(a.standard), /reviews/i);
  assert.doesNotMatch(copy(a.lite), /social|Design Studio/i);
  assert.doesNotMatch(copy(a.standard), /Facebook|Instagram|Media Library/);
  assert.match(copy(a.pro), /Creative Studio: Social Hub, Canvas Studio and Media Studio/);
  assert.match(copy(a.pro), /Facebook, Instagram and LinkedIn/);
  assert.match(copy(a.pro), /scheduled 90 days ahead/);
  assert.match(copy(a.lite), /IDA Shop add-on available/);
  assert.match(copy(a.standard), /IDA Shop add-on available/);
  assert.match(copy(a.pro), /IDA Shop included/);
  assert.match(copy(a.lite), /AI: pay as you go/);
  assert.match(copy(a.pro), /ARION agent add-on \(\$10 a month\)/);
  assert.match(copy(a.business), /ARION agent included/);
});

// 22 Nov 2026 (D-TESTS-RED-ON-MAIN-1122): the LUMEN beside this repo (named like this one, then LUMEN-API) is looked for first; the old fixed names stay as the last choices.
const LUMEN_SPARK_CATALOG = [path.basename(ROOT).replace(/arion(-api)?$/i, (m) => (/-api$/i.test(m) ? 'LUMEN-API' : 'lumen')), 'LUMEN-API', 'ic-lumen', 'cB-lumen'].map((d) => path.join(ROOT, '..', d, 'src', 'lib', 'sparkCatalog.json')).find((p) => fs.existsSync(p)) || path.join(ROOT, '..', 'cB-lumen', 'src', 'lib', 'sparkCatalog.json');
test('SPARK copy carries the catalog numbers: contacts, emails and texts included; the overage prices', () => {
  const s = plans('spark');
  const sc = JSON.parse(fs.readFileSync(LUMEN_SPARK_CATALOG, 'utf8').toString() || '{}');
  const lim = (key, t) => sc.capabilities.find((c) => c.key === key).limit_by_tier[t];
  for (const t of TIERS) {
    assert.match(copy(s[t]), new RegExp(`${fmt(lim('spark_contacts_included', t))} contacts`), `${t} contacts`);
    assert.match(copy(s[t]), new RegExp(`${fmt(lim('spark_emails_month', t))} emails`), `${t} emails`);
  }
  assert.match(copy(s.pro), new RegExp(`${fmt(lim('spark_texts_month', 'pro'))} texts`));
  assert.match(copy(s.business), new RegExp(`${fmt(lim('spark_texts_month', 'business'))} texts`));
  assert.doesNotMatch(copy(s.standard), /texts a month/, 'Standard: texting is an add-on');
  assert.match(copy(s.standard), /More contacts \$2 per 1,000 a month, more emails \$1 per 1,000/);
  assert.match(copy(s.lite), /Newsletter Studio: \$9\.99 a month add-on/);
  assert.match(copy(s.standard), /Newsletter Studio/);
  assert.match(copy(s.lite), /Own sending domain with a mailbox: \$9\.99 a month add-on/);
  assert.match(copy(s.pro), /SPARK agent add-on \(\$10 a month\)/);
  assert.match(copy(s.business), /SPARK agent included/);
}, { skip: !fs.existsSync(LUMEN_SPARK_CATALOG) && 'LUMEN (with lib/sparkCatalog.json) is not beside this repo' });

test('copy rules: no em dashes, no "tenant" or "credits", no SEO claims in a base plan, no percentage of ad spend', () => {
  for (const product of ['arion', 'spark']) for (const p of getCatalog(product)) {
    assert.doesNotMatch(copy(p), /—/, `${product} ${p.key}: no em dash`);
    assert.doesNotMatch(copy(p), /tenant|credits/i, `${product} ${p.key}`);
    assert.doesNotMatch(copy(p), /\d+(\.\d+)?%/, `${product} ${p.key}: no percentage`);
  }
  for (const p of getCatalog('arion')) assert.doesNotMatch(copy(p), /\bSEO\b|keyword|ranking|SE Ranking/i, p.key);
});

test('site limits are the catalog\'s arion_websites (1 / 1 / 1 / 3) and the extra website is $29.99', () => {
  assert.deepEqual(TIER_SITE_LIMITS, { lite: 1, standard: 1, pro: 1, business: 3, enterprise: null });
  assert.equal(EXTRA_WEBSITE_USD, 29.99);
  const src = fs.readFileSync(path.join(ROOT, 'routes', 'arion', 'sites.js'), 'utf8');
  assert.doesNotMatch(src.slice(src.indexOf('SITE_LIMIT_REACHED'), src.indexOf('details: { current: siteCount')), /—/, 'the refusal words carry no em dash');
});

test('Free page limit: 5 pages; the words name the number and the way up', () => {
  assert.equal(pageCountOf(JSON.stringify({ pages: [1, 2, 3] })), 3);
  assert.equal(pageCountOf('not json'), null);
  assert.equal(pageCountOf({ pages: 'x' }), null);
  assert.equal(PAGE_LIMIT_WORDS(5), 'Your Free plan includes up to 5 pages. Move up to ARION Standard for unlimited pages.');
});

test('the shop: included from Pro, the Online Store add-on below it (and the words say it is coming soon)', () => {
  assert.equal(shopAllowed('lite'), false);
  assert.equal(shopAllowed('standard'), false);
  assert.equal(shopAllowed('pro'), true);
  assert.equal(shopAllowed('lite', { onlineStore: true }), true);
  assert.equal(shopAllowed('standard', { onlineStore: true }), true);
  assert.match(SHOP_LOCKED.text, /ARION Pro/);
  assert.match(SHOP_LOCKED.text, /IDA Shop add-on for Free and Standard, \$9\.99 a month, is coming soon/);
  assert.match(arionCapability('arion_online_store').name, /^IDA Shop add-on/, 'the Online Store add-on, renamed IDA Shop (Brandon, 10 Nov 2026)');
  assert.equal(arionCapability('arion_online_store').limit_by_tier.price_cents, 999, 'Brandon, 10 Nov 2026 (T5): $9.99 a month');
});

// The copy is platform-api's seed, exported (scripts/_export-product-catalog.mjs arion).
// Which platform-api: PLATFORM_API_DIR when set; else a sibling checkout on THIS repo's branch (a catalog change
// is made on both lines together, 15 Nov 2026: Add a website's prices by plan); else the release candidate.
const hasSeedLib = (d) => fs.existsSync(path.join(d, 'lib', 'featureCatalogSeed.js'));
const branchOf = (d) => { try { return execFileSync('git', ['-C', d, 'branch', '--show-current'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
function platformDir() {
  if (process.env.PLATFORM_API_DIR && hasSeedLib(process.env.PLATFORM_API_DIR)) return process.env.PLATFORM_API_DIR;
  const mine = branchOf(ROOT);
  const parent = path.resolve(ROOT, '..');
  let names = [];
  try { names = fs.readdirSync(parent).filter((n) => /platform/i.test(n)); } catch { names = []; }
  const same = mine ? names.map((n) => path.join(parent, n)).find((d) => hasSeedLib(d) && branchOf(d) === mine) : null;
  return same || ['ic-platform', 'cB-platform', 'platform-api'].map((d) => path.resolve(ROOT, '..', d)).find(hasSeedLib);
}
const PLATFORM = platformDir();
test('lib/arionCatalog.json is exactly platform-api\'s ARION rows, My Brand\'s included (when platform-api is beside this repo)', async (t) => {
  if (!PLATFORM) { t.skip('platform-api is not beside this repo'); return; }
  const seedLib = await import(new URL(`file:///${path.join(PLATFORM, 'lib', 'featureCatalogSeed.js').replace(/\\/g, '/')}`).href);
  const want = seedLib.productCatalog(seedLib.loadSeed(path.join(PLATFORM, 'db', 'seed', 'feature_catalog.json')), 'arion');
  assert.deepEqual(ARION_CATALOG, want, 'run node scripts/_export-product-catalog.mjs arion <arion-api>/lib/arionCatalog.json in platform-api');
});

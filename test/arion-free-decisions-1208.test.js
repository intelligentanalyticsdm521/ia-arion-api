// test/arion-free-decisions-1208.test.js - Brandon's ARION Free decisions (8 Dec 2026; platform-api 216).
//
//   F1 "Keep locked, fix the line": Google Business Profile is Standard and up, so the Free plan's line
//      "Google Business Profile: connect and view" is gone from the published copy.
//   F2 "Lock them; Creative Studio from Pro": Social Hub, Canvas Studio (Design Studio) and Media Studio
//      (Media Library) are ARION Pro: no social or Design Studio line on Free, no Facebook / Instagram or
//      Media Library line on Standard; Pro names Creative Studio. The catalog copy says the same tiers.
//   F3 "Lock Insights, keep Redirects": IA Insights Reports (GET /analytics/insights) is Standard and up;
//      Redirects & 404s stays every plan.
//
// MUTATIONS (by hand, 8 Dec 2026): the Free line put back turns F1 red; my_brand_calendar back to null in
// lib/arionCatalog.json turns F2 red; restored, green.
import test from 'node:test';
import assert from 'node:assert/strict';
import { getCatalog } from '../lib/pricing.js';
import { ARION_CATALOG, arionCapability } from '../lib/arionCatalog.js';
import { ROUTE_FEATURES } from '../middleware/arionRouteFeatures.js';

const plans = Object.fromEntries(getCatalog('arion').map((x) => [x.key, x]));
const copy = (p) => [p.name, p.description, ...(p.features || [])].join(' | ');
const tierOf = (k) => arionCapability(k)?.min_tier;

test('F1: the Free plan does not promise Google Business Profile; Standard does', () => {
  assert.doesNotMatch(copy(plans.lite), /Google Business Profile|connect and view/);
  assert.match(copy(plans.standard), /Google Business Profile: locations, posts, services and performance/);
  for (const k of ['arion_business_overview', 'arion_business_locations', 'arion_business_reviews', 'arion_business_insights', 'arion_business_services']) {
    assert.equal(tierOf(k), 'standard', k);
  }
});

test('F2: Creative Studio from Pro, in the catalog copy and in the plan words', () => {
  for (const k of ['my_brand_calendar', 'my_brand_templates', 'my_brand_assets', 'my_brand_compose', 'my_brand_social_content', 'my_brand_social_channels', 'my_brand_social_report']) {
    assert.equal(tierOf(k), 'pro', k);
  }
  assert.equal(tierOf('my_brand_designs'), null, 'saved designs and QR codes: every plan');
  assert.doesNotMatch(copy(plans.lite), /social|Design Studio|posts a month/i);
  assert.doesNotMatch(copy(plans.standard), /social|Facebook|Instagram|Media Library/i);
  assert.match(copy(plans.standard), /Brand voice/);
  assert.match(copy(plans.pro), /Creative Studio: Social Hub, Canvas Studio and Media Studio/);
  assert.ok(ARION_CATALOG.capabilities.some((c) => c.key === 'my_brand_designs' && c.product === 'my_brand'));
});

test('F3: IA Insights Reports is Standard and up; Redirects & 404s every plan', () => {
  for (const k of ['arion_ia_insights_health', 'arion_ia_insights_trends', 'arion_ia_insights_reports']) assert.equal(tierOf(k), 'standard', k);
  assert.equal(tierOf('arion_seo_redirects'), null);
  const rowFor = (p) => ROUTE_FEATURES.find((r) => r.re.test(p))?.key;
  assert.equal(rowFor('/arion/analytics/insights'), 'arion_ia_insights_reports');
  assert.equal(rowFor('/arion/seo-redirects'), 'arion_seo_redirects');
});

// The getida.ai pricing (scripts/dev/getida-site/design.mjs, the site seed-getida-site.mjs publishes) says the same.
test('getida.ai ARION pricing: no Free Google profile or social lines; Creative Studio Pro; Insights from Standard', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../scripts/dev/getida-site/design.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Google profile: connect and view/);
  assert.doesNotMatch(src, /Social: 1 network, 10 posts a month/);
  assert.match(src, /\['Social Hub, Canvas Studio and Media Studio', null, '-', '-', 'Y', 'Y'\]/);
  assert.match(src, /\['Overview, Trends and Reports', null, '-', 'Y', 'Y', 'Y'\]/);
  assert.match(src, /'Creative Studio: Social Hub, Canvas Studio and Media Studio'/);
});

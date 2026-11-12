// getida.ai launch pieces (T19, 11 Nov 2026): the launch script's guards, the hero logo's faded
// background (gap G6), the tab icon head code, and the sister-company links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readArgs, targetKind, ASK_IDA_DEFAULT } from '../scripts/getida-site/launch-getida-site.mjs';
import { heroLogoSvg, faviconHead, headCode, DEFAULT_BRAND_DIR } from '../scripts/dev/getida-site/images.mjs';

const IA_ID = '1a1a1a1a-0000-4000-8000-00000001a1a1';

test('the launch script knows production, dev and anything else from what the server says', () => {
  assert.equal(targetKind({ srv: 'sql-iadm-prod-cus', login: 'brandon@intelligentanalyticsdm.com', db: 'iadm_services' }), 'production');
  assert.equal(targetKind({ srv: 'd1bdf76aaa44', login: 'sa', db: 'iadm_services' }), 'dev');
  // UAT, a prod name with a SQL login, a local server named like Azure: never production, never dev.
  assert.equal(targetKind({ srv: 'sql-iadm-uat-cus', login: 'brandon@intelligentanalyticsdm.com', db: 'iadm_services_uat' }), 'other');
  assert.equal(targetKind({ srv: 'sql-iadm-prod-cus', login: 'sa', db: 'iadm_services' }), 'other');
  assert.equal(targetKind({ srv: 'sql-iadm-prod-cus', login: 'sa', db: 'iadm_services' }), 'other');
});

test('a production write needs the business id and --confirm-production getida.ai', () => {
  assert.match(readArgs(['--apply']).problems.join(' '), /--tenant/);
  assert.match(readArgs(['--tenant', IA_ID, '--apply']).problems.join(' '), /--confirm-production getida\.ai/);
  assert.match(readArgs(['--tenant', IA_ID, '--apply', '--confirm-production', 'example.com']).problems.join(' '), /--confirm-production getida\.ai/);
  assert.deepEqual(readArgs(['--tenant', IA_ID, '--apply', '--confirm-production', 'getida.ai']).problems, []);
  // A dry run needs no confirmation; --dev needs none either.
  assert.deepEqual(readArgs(['--tenant', IA_ID]).problems, []);
  assert.deepEqual(readArgs(['--tenant', IA_ID, '--dev', '--apply', '--ask-ida-api', 'http://localhost:4111/api/v1/ida-demo']).problems, []);
});

test('the bubble points at the public demo API over https on production', () => {
  assert.equal(readArgs(['--tenant', IA_ID]).o.askIdaApi, 'https://demo-api.getida.ai/api/v1/ida-demo');
  assert.equal(ASK_IDA_DEFAULT, 'https://demo-api.getida.ai/api/v1/ida-demo');
  assert.match(readArgs(['--tenant', IA_ID, '--ask-ida-api', 'http://localhost:4111/api/v1/ida-demo']).problems.join(' '), /https/);
  assert.match(readArgs(['--tenant', IA_ID, '--ga4', 'UA-123']).problems.join(' '), /G-XXXXXXX/);
  assert.match(readArgs(['--tenant', IA_ID, '--hostinger', 'cpanel']).problems.join(' '), /hpanel\|api/);
});

test('the hero logo keeps its picture and fades its square background to clear (G6)', () => {
  const src = '<svg><defs><radialGradient id="bg" gradientUnits="userSpaceOnUse" cx="16" cy="16.5" r="31"><stop offset="0" stop-color="#06206a"/><stop offset="1" stop-color="#010813"/></radialGradient></defs><rect fill="url(#bg)"/><circle r="1"/></svg>';
  const out = heroLogoSvg(src);
  assert.match(out, /<radialGradient id="bg"[^>]*>.*stop-opacity="0"\/><\/radialGradient>/);
  assert.ok(out.includes('<rect fill="url(#bg)"/><circle r="1"/>'), 'everything but the background gradient is unchanged');
  assert.throws(() => heroLogoSvg('<svg><rect/></svg>'), /background gradient/);
});

test('head code: Sora, the tab icon as SVG and PNG, the Midnight bar color, inside the 20,000 limit', { skip: !existsSync(DEFAULT_BRAND_DIR) && 'IDA_brand folder not on this computer' }, () => {
  const fav = faviconHead();
  assert.match(fav, /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml;base64,/);
  assert.match(fav, /<link rel="icon" type="image\/png" sizes="32x32" href="data:image\/png;base64,/);
  assert.match(fav, /<meta name="theme-color" content="#0F1630">/);
  const head = headCode();
  assert.match(head, /family=Sora/);
  assert.ok(head.length < 20_000, `head code ${head.length} characters`);
});

test('every page links to Intelligent Analytics as the sister consulting company', { skip: !existsSync(DEFAULT_BRAND_DIR) && 'IDA_brand folder not on this computer' }, async () => {
  const { buildSite, IA_SITE } = await import('../scripts/dev/getida-site/design.mjs');
  const { loadImages } = await import('../scripts/dev/getida-site/images.mjs');
  const site = buildSite(loadImages());
  assert.equal(IA_SITE, 'https://intelligentanalyticsdm.com/');
  const footer = JSON.stringify(site.footer);
  assert.match(footer, /Intelligent Analytics.*Our sister company/);
  assert.match(footer, /A sister company of <a href=\\"https:\/\/intelligentanalyticsdm\.com\/\\">Intelligent Analytics<\/a>, the consulting agency/);
  const about = JSON.stringify(site.pages.find((p) => p.id === 'about'));
  assert.match(about, /Our sister company\./);
  const text = JSON.stringify(site);
  assert.ok(!/add-on|addon|tenant|credits/i.test(text.replace(/data:[^"]+/g, '')), 'no add-on, tenant or credits wording');
  assert.ok(!text.includes('\u2014'), 'no em dashes');
});

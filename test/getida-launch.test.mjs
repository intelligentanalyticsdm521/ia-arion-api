// getida.ai launch pieces (T19, 11 Nov 2026): the launch script's guards, the v4 logos (15 Nov 2026),
// the fonts and bar color head code (the tab icon is the Site icon: test/seed-site-icons.test.mjs), and the
// sister-company links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readArgs, targetKind, ASK_IDA_DEFAULT } from '../scripts/getida-site/launch-getida-site.mjs';
import { headCode, loadImages, HERO_FILE, MARK_FILE, DEFAULT_BRAND_DIR } from '../scripts/dev/getida-site/images.mjs';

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

test('v4 logos: the 900 px HD hologram (clear background) in the hero, the 264 px HD logo in the menu, footer and About', { skip: !existsSync(DEFAULT_BRAND_DIR) && 'IDA_brand folder not on this computer' }, () => {
  assert.equal(HERO_FILE, 'IDA_logo_HD_900_clear_v2.webp', 'the HD hologram with its edge feathered clear (no square on Midnight, 15 Nov)');
  assert.equal(MARK_FILE, 'IDA_logo_HD_264.webp');
  const img = loadImages();
  assert.match(img.hero.src, /^data:image\/webp;base64,/);
  assert.deepEqual([img.hero.width, img.hero.height], [900, 900]);
  const hero = Buffer.from(img.hero.src.split(',')[1], 'base64');
  assert.equal(hero.toString('ascii', 0, 4), 'RIFF');
  assert.equal(hero.toString('ascii', 12, 16), 'VP8X', 'an extended WebP (it can carry a clear background)');
  assert.ok(hero[20] & 0x10, 'the WebP has an alpha channel: its background is clear');
  assert.equal(hero.readUIntLE(24, 3) + 1, 900);
  assert.match(img.mark.src, /^data:image\/webp;base64,/);
  assert.equal(img.icon.src, img.mark.src, 'About uses the same 264 px HD logo');
});

test('head code: Sora, Manrope and the Midnight bar color, no tab icon (that is the Site icon now), inside the 20,000 limit', () => {
  const head = headCode();
  assert.match(head, /family=Sora/);
  assert.match(head, /family=Manrope/, 'the sister company blocks are in Manrope (v4)');
  assert.match(head, /<meta name="theme-color" content="#0F1630">/);
  assert.doesNotMatch(head, /rel="icon"|apple-touch-icon/, 'the tab icon is Site settings > Site icon');
  assert.ok(head.length < 20_000, `head code ${head.length} characters`);
});

test('every page links to Intelligent Analytics as the sister consulting company', { skip: !existsSync(DEFAULT_BRAND_DIR) && 'IDA_brand folder not on this computer' }, async () => {
  const { buildSite, IA_SITE } = await import('../scripts/dev/getida-site/design.mjs');
  const { loadImages } = await import('../scripts/dev/getida-site/images.mjs');
  const site = buildSite(loadImages());
  assert.equal(IA_SITE, 'https://intelligentanalyticsdm.com/');
  const footer = JSON.stringify(site.footer);
  assert.match(footer, /Intelligent Analytics.*Our sister company/);
  // v4: the legal line says it in plain words, the way the Intelligent Analytics footer mentions IDA AI.
  // Intelligent Analytics was founded in 2017 (Brandon, 15 Nov 2026: "the footer says 2026"): the line says so, and the
  // contact placeholder that followed it is gone.
  assert.match(footer, /&copy; 2026 IDA AI &middot; Sister company of Intelligent Analytics, founded 2017<\/p>/);
  assert.doesNotMatch(footer, /placeholder/i);
  const about = JSON.stringify(site.pages.find((p) => p.id === 'about'));
  assert.match(about, /Our sister company/);
  assert.match(about, /Business consulting since 2017 &middot; Urbandale, Iowa/, 'the sister company block says when IA started');
  assert.match(about, /Two companies\. One team behind your business\./);
  const text = JSON.stringify(site);
  assert.ok(!/add-on|addon|tenant|credits/i.test(text.replace(/data:[^"]+/g, '')), 'no add-on, tenant or credits wording');
  assert.ok(!text.includes('\u2014'), 'no em dashes');
});

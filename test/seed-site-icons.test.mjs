// test/seed-site-icons.test.mjs — the two sites' Site icons (Website Studio > Site settings > Site icon,
// 15 Nov 2026). Brandon: "for IA it would just be the IA ... IDA AI would obviously be the nodes the IDA
// Presence piece". The dev seeds and the production setup read the same design builders, so the icon
// is in the design (settings.icon), and the tab icon is no longer head code.
//   IA          the IA mark on Core Blue: ia-favicon.svg, its PNGs drawn from that vector
//   getida.ai   IDA's six-node mark: drawn from IDA_logo_HD_vector_mark_only_2048.png
// Reads the brand folders in the knowledge base (skipped on a computer without them).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import * as IA from '../scripts/dev/ia-site/images.mjs';
import * as IDA from '../scripts/dev/getida-site/images.mjs';

const SIZES = [16, 32, 48, 180, 192, 512];
const png = (url) => {
  assert.match(url, /^data:image\/png;base64,/);
  const b = Buffer.from(url.split(',')[1], 'base64');
  assert.equal(b.toString('hex', 0, 8), '89504e470d0a1a0a', 'a PNG');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), alpha: b[25] === 6 };
};

function checkIcon(icon) {
  assert.deepEqual(Object.keys(icon.png).map(Number), SIZES);
  for (const s of SIZES) {
    const p = png(icon.png[String(s)]);
    assert.deepEqual([p.w, p.h], [s, s], `${s} px square`);
    assert.ok(p.alpha, `${s} px keeps a clear background`);
  }
}

test('the IA site: its Site icon is the IA mark (the vector and its PNGs), in the design; head code has no tab icon', { skip: !existsSync(IA.DEFAULT_BRAND_DIR) && 'IA brand folder not on this computer' }, async () => {
  const icon = IA.siteIcon();
  checkIcon(icon);
  assert.match(icon.src, /^data:image\/svg\+xml;base64,/);
  const svg = Buffer.from(icon.src.split(',')[1], 'base64').toString('utf8');
  assert.match(svg, /aria-label="Intelligent Analytics app icon"/, 'ia-favicon.svg: the mark, never the wordmark');
  assert.doesNotMatch(svg, /<text|Intelligent Analytics<\/tspan>/);
  const { buildSite } = await import('../scripts/dev/ia-site/design.mjs');
  const site = buildSite(IA.loadImages());
  assert.deepEqual(site.settings.icon, icon);
  const head = IA.headCode();
  assert.doesNotMatch(head, /rel="icon"|apple-touch-icon/);
  assert.match(head, /google-site-verification/);
  assert.match(head, /family=Manrope/);
  assert.match(head, /<meta name="theme-color" content="#0C4A60">/);
});

test('getida.ai: its Site icon is the six-node mark drawn from the HD mark, in the design; head code has no tab icon', { skip: !existsSync(IDA.DEFAULT_BRAND_DIR) && 'IDA_brand folder not on this computer' }, async () => {
  const icon = IDA.siteIcon();
  checkIcon(icon);
  assert.equal(icon.src, icon.png['512'], 'PNG only: the HD vector carries filters a tab icon cannot draw');
  assert.equal(icon.alt, 'IDA AI');
  const { buildSite } = await import('../scripts/dev/getida-site/design.mjs');
  const site = buildSite(IDA.loadImages());
  assert.deepEqual(site.settings.icon, icon);
  assert.doesNotMatch(IDA.headCode(), /rel="icon"|apple-touch-icon/);
});

test('the seeds and the production setup no longer put a tab icon in head code', async () => {
  const fs = await import('node:fs');
  for (const f of ['../scripts/dev/ia-site/seed-ia-site.mjs', '../scripts/dev/getida-site/seed-getida-site.mjs', '../scripts/ia-site-cutover/setup-ia-site-prod.mjs']) {
    const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /faviconHead/, f);
    assert.match(src, /headCode\(\)/, f);
  }
});

// test/getida-design-calls.test.mjs: the getida.ai design (scripts/dev/getida-site/design.mjs) uses the
// five Website Studio builder changes Brandon chose to build before launch (12 Nov 2026, Portal branch
// feat/getida-calls-1113): G2 the site's own Brand kit, G5 gradient words in the headlines, G7 radial
// glows on the dark bands, G10 Pricing's product tabs that hold widgets, G15 the phone header.
// The JSON is what a person sets in the builder; the Portal's compiler draws it (its own tests).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSite } from '../scripts/dev/getida-site/design.mjs';

const IMG = { mark: { src: 'data:image/svg+xml;base64,PHN2Zy8+', alt: 'IDA' }, hero: { src: 'data:image/svg+xml;base64,PHN2Zy8+', alt: 'IDA' }, icon: { src: 'data:image/svg+xml;base64,PHN2Zy8+', alt: '' } };
const site = buildSite(IMG);
const pageOf = (slug) => site.pages.find((p) => (p.meta?.slug ?? '') === slug);
const widgets = (sections) => { const out = []; const walk = (l) => l.forEach((w) => { out.push(w); walk(w.children ?? []); }); sections.forEach((s) => s.columns.forEach((c) => walk(c.widgets))); return out; };

test('G2: getida.ai has its own Brand kit (IDA colors and the IDA mark)', () => {
  assert.deepEqual(site.settings.brand, { primary: '#8B3DFF', secondary: '#22C3D6', accent: '#22C3D6', text: '#0B1020', background: '#FFFFFF', logo: { src: IMG.mark.src, alt: 'IDA' } });
});

test('G5: the two headlines carry their gradient words (the mockup .grad)', () => {
  const h = widgets(site.pages[0].sections).find((w) => w.type === 'heading' && w.content.text === 'Your business, run with AI.');
  assert.equal(h.content.highlight, 'run with AI.');
  assert.deepEqual([h.options.hlLook, h.options.hlFrom, h.options.hlVia, h.options.hlTo, h.options.hlAngle], ['gradient', '#B9F5FF', '#22C3D6', '#8B3DFF', 90]);
  const a = widgets(pageOf('agencies').sections).find((w) => w.type === 'heading' && w.content.text === 'Sell IDA as your own software.');
  assert.equal(a.content.highlight, 'your own software.');
});

test('G7: every dark band is Midnight with the two radial glows, no straight gradient', () => {
  const dark = site.pages.flatMap((p) => p.sections).filter((s) => s.invert);
  assert.ok(dark.length >= 5);
  for (const s of dark) {
    assert.equal(s.style.base.background, '#0F1630');
    assert.equal(s.style.base.gradient, undefined);
    assert.deepEqual(s.style.base.glows.map((g) => [g.color, g.x, g.y, g.width, g.height, g.fade]), [['rgba(139,61,255,.34)', 82, 18, 900, 460, 62], ['rgba(34,195,214,.16)', 10, 95, 700, 400, 60]]);
  }
});

test('G10: Pricing shows one product at a time in tabs that hold its plans', () => {
  const pr = pageOf('pricing');
  const tabs = widgets(pr.sections).filter((w) => w.type === 'tabs');
  assert.equal(tabs.length, 1);
  const t = tabs[0];
  assert.deepEqual(t.content.items.map((r) => r.title), ['ARION', 'SPARK', 'OLIVER', 'STELLA']);
  assert.deepEqual(t.content.items.map((r) => r.panel), t.children.map((c) => c.id), 'each tab names its panel');
  assert.deepEqual(t.children.map((c) => c.type), ['group', 'group', 'group', 'group']);
  assert.deepEqual(t.children.map((c) => c.style.cssId), ['arion', 'spark', 'oliver', 'stella'], '/pricing/#arion opens the ARION tab');
  for (const c of t.children) assert.equal(widgets([{ columns: [{ widgets: c.children }] }]).filter((w) => w.type === 'price-table').length >= 4, true);
  const seo = t.children[0].children.find((c) => c.style?.cssId === 'seo');
  assert.ok(seo, 'the SEO levels sit in the ARION tab, at #seo');
  assert.ok(!pr.sections.some((s) => /plan cards|compare all features|Product picker/.test(s.label ?? '')), 'no more stacked product bands or jump buttons');
});

test('G15: the phone header keeps one row and Log in is in the phone menu', () => {
  const h = site.header[0];
  assert.equal(h.phoneLayout, 'fit');
  assert.equal(h.perRowPhone, undefined);
  const login = widgets([h]).find((w) => w.type === 'button' && w.content.label === 'Log in');
  assert.equal(login.options.phoneMenu, true);
  assert.equal(login.style.hideOn.phone, true);
  assert.equal(h.columns[0].flex.wrap, false, 'the mark stays beside "IDA AI"');
});

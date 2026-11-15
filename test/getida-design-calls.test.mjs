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
  // name: the site's own name for search engines (structuredData.js siteIdentity; getida.ai is IDA AI, not Intelligent Analytics).
  assert.deepEqual(site.settings.brand, { name: 'IDA AI', primary: '#8B3DFF', secondary: '#22C3D6', accent: '#22C3D6', text: '#0B1020', background: '#FFFFFF', logo: { src: IMG.mark.src, alt: 'IDA' } });
});

test('G5: the headlines carry their gradient words (the mockup .grad; v4 headlines, 15 Nov 2026)', () => {
  const h = widgets(site.pages[0].sections).find((w) => w.type === 'heading' && w.content.text === 'The tools to run your business. The tools to grow it.');
  assert.equal(h.content.highlight, 'The tools to grow it.');
  assert.deepEqual([h.options.hlLook, h.options.hlFrom, h.options.hlVia, h.options.hlTo, h.options.hlAngle], ['gradient', '#B9F5FF', '#22C3D6', '#8B3DFF', 90]);
  const a = widgets(pageOf('agencies').sections).find((w) => w.type === 'heading' && w.content.text === 'Sell IDA as your own software.');
  assert.equal(a.content.highlight, 'your own software.');
  // v4: Products, Pricing and About have their gradient words too.
  for (const [slug, words, hl] of [['products', 'Six products. One place.', 'One place.'], ['pricing', 'Start free. Pay for what you use. AI on every plan.', 'AI on every plan.'], ['about', 'A smarter way to do business.', 'smarter way']]) {
    const x = widgets(pageOf(slug).sections).find((w) => w.type === 'heading' && w.content.text === words);
    assert.equal(x?.content.highlight, hl, slug);
    assert.equal(x.options.hlLook, 'gradient');
  }
});

test('G7: every dark band is Midnight with its two radial glows, or the v4 deeper band with its own two, no straight gradient', () => {
  const dark = site.pages.flatMap((p) => p.sections).filter((s) => s.invert);
  assert.ok(dark.length >= 5);
  const MIDNIGHT = [['rgba(139,61,255,.34)', 82, 18, 900, 460, 62], ['rgba(34,195,214,.16)', 10, 95, 700, 400, 60]];
  const DEEP = [['rgba(34,195,214,.14)', 15, 10, 800, 420, 60], ['rgba(139,61,255,.28)', 90, 90, 900, 500, 62]];
  for (const s of dark) {
    assert.ok(['#0F1630', '#0B1020'].includes(s.style.base.background), s.label);
    assert.equal(s.style.base.gradient, undefined);
    assert.deepEqual(s.style.base.glows.map((g) => [g.color, g.x, g.y, g.width, g.height, g.fade]), s.style.base.background === '#0F1630' ? MIDNIGHT : DEEP, s.label);
  }
  assert.ok(dark.some((s) => s.style.base.background === '#0B1020'), 'v4 uses the deeper band (.dark.deep)');
});

test('G10: Pricing shows one product at a time in tabs that hold its plans', () => {
  const pr = pageOf('pricing');
  // Two Tabs widgets on Pricing since v4: the product tabs, and the IDA AI grid's model picker on a phone.
  const tabs = widgets(pr.sections).filter((w) => w.type === 'tabs' && w.content.items.some((r) => r.title === 'ARION'));
  assert.equal(tabs.length, 1);
  const t = tabs[0];
  // ARGUS and FORGE have their own tabs since 15 Nov 2026 (pricing v5), in place of the placeholder box.
  assert.deepEqual(t.content.items.map((r) => r.title), ['ARION', 'SPARK', 'OLIVER', 'STELLA', 'ARGUS', 'FORGE']);
  assert.deepEqual(t.content.items.map((r) => r.panel), t.children.map((c) => c.id), 'each tab names its panel');
  assert.deepEqual(t.children.map((c) => c.type), ['group', 'group', 'group', 'group', 'group', 'group']);
  assert.deepEqual(t.children.map((c) => c.style.cssId), ['arion', 'spark', 'oliver', 'stella', 'argus', 'forge'], '/pricing/#arion opens the ARION tab');
  // SPARK's plans are the approved picker (the Plan calculator, 15 Nov 2026); every other tab holds its Price tables.
  for (const c of t.children) {
    const ws = widgets([{ columns: [{ widgets: c.children }] }]);
    if (c.style.cssId === 'spark') assert.ok(ws.some((w) => w.type === 'plan-calculator' && w.options.layout === 'calculator'), 'SPARK: the Plan calculator');
    else assert.equal(ws.filter((w) => w.type === 'price-table').length >= 4, true, c.style.cssId);
  }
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

test('every page description fits a search result (160 characters at most; Website Studio Pages flagged Home 165 and Pricing 180, 15 Nov)', () => {
  for (const pg of site.pages) {
    const d = pg.meta?.description || '';
    assert.ok(d.length > 50 && d.length <= 160, `${pg.meta?.slug ?? pg.id}: ${d.length} characters`);
  }
});

test('the AI price cells size the price and "a month" to their words (a phone drew them past the card, the Pricing page scrolled sideways, 15 Nov)', () => {
  const pricing = site.pages.find((p) => p.meta?.slug === 'pricing');
  const rows = [];
  const see = (n) => { if (n.type === 'group' && n.children?.length === 2 && n.children[1].type === 'text' && /a month<\/p>/.test(n.children[1].content?.body || '')) rows.push(n); for (const c of n.children ?? []) see(c); };
  for (const s of pricing.sections) for (const c of s.columns) for (const wd of c.widgets) see(wd);
  assert.ok(rows.length >= 10, `${rows.length} price rows`);
  for (const r of rows) for (const c of r.children) assert.equal(c.style.base.widthMode, 'inline', JSON.stringify(c.content).slice(0, 40));
});

test("About leads with why IDA AI was started; no logo section (Brandon 15 Nov 2026: no one cares about the logo)", () => {
  const ab = pageOf('about');
  const all = JSON.stringify(ab.sections);
  assert.match(all, /Why we started IDA AI/);
  assert.match(all, /all your tools in one place/);
  assert.doesNotMatch(all, /The logo|bright center|Logo story/, 'MUTATION guard: the logo story is gone');
  assert.ok(ab.meta.description.length <= 160);
});

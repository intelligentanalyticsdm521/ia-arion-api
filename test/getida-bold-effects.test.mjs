// test/getida-bold-effects.test.mjs: what getida.ai sets of the bold effects Brandon approved on 15 Nov 2026 ("yeah lets
// go with your recommendation ... everything else for your recommendation is approved. Then the other pages not the home
// page just get a subtler version of this"; knowledge-base walks/MOCKUP_GETIDA_BOLD_EFFECTS_2026-11-15.html). The
// Website Studio settings themselves are tested in the Portal (test/design-getida-bold-effects.test.mjs).
//   Home: Aurora Bold behind the hero; signal paths into the logo's core; the headline word by word, then the gradient
//   words draw in; the Ask IDA example under the logo; Start free glows (Bold, Aqua ring; NO magnetic lean); product
//   cards' spinning border. Other pages: the first band's Aurora Subtle and its gradient words drawn in; the spinning
//   border on product cards; every Start free glows Subtle; no Ask IDA example, signal paths or word by word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSite, SIGNALS } from '../scripts/dev/getida-site/design.mjs';

const IMG = { mark: { src: 'data:image/webp;base64,MARK', alt: 'IDA AI' }, hero: { src: 'data:image/webp;base64,HERO', width: 900, height: 900 }, icon: { src: 'data:image/webp;base64,ICON' }, cta: { src: 'data:image/webp;base64,CTA', alt: 'IDA AI' }, orb: { src: 'data:image/png;base64,ORB', alt: '', width: 48, height: 48 } };
const site = buildSite(IMG);
const pageOf = (id) => site.pages.find((p) => p.id === id);
const walk = (list, out = []) => { (list ?? []).forEach((x) => { out.push(x); walk(x.children, out); }); return out; };
const widgetsOf = (sections) => sections.flatMap((s) => s.columns.flatMap((c) => walk(c.widgets)));
const UV = '#8B3DFF', AQUA = '#22C3D6', LILAC = '#C9A4FF', ICE = '#B9F5FF';
const AURORA = (strength) => ({ name: 'aurora', strength, colors: [UV, AQUA, LILAC] });
const isStart = (x) => x.type === 'button' && x.content?.label === 'Start free';
const headerSections = () => (Array.isArray(site.header) ? site.header : site.header?.sections ?? site.headers?.flatMap((h) => h.sections) ?? []);

test('Home hero: Aurora Bold in Ultraviolet, Aqua and Lilac (dim behind the words on the left)', () => {
  assert.deepEqual(pageOf('home').sections[0].style.ambient, AURORA('bold'));
});

test('Home headline: word by word once on load, then "The tools to grow it." draws in; the shimmer stays', () => {
  const h = widgetsOf([pageOf('home').sections[0]]).find((x) => x.type === 'heading' && x.content.highlight === 'The tools to grow it.');
  assert.deepEqual(h.style.animation, { name: 'words', trigger: 'load', duration: 600 });
  assert.equal(h.options.hlWipe, true);
  assert.deepEqual(h.style.ambient, { name: 'shimmer', strength: 'bold' });
});

test("Home logo: signal paths on the mockup's six lines into the core (450, 425 on 900), and it still floats", () => {
  const img = widgetsOf([pageOf('home').sections[0]]).find((x) => x.type === 'image');
  assert.equal(img.content.signals, SIGNALS);
  const px = SIGNALS.map((l) => [l.x0, l.y0, l.x1, l.y1].map((v) => Math.round(v * 9)));
  assert.deepEqual(px, [[450, 192, 450, 327], [656, 293, 537, 369], [656, 559, 537, 482], [450, 653, 450, 526], [244, 558, 364, 482], [244, 292, 364, 369]]);
  assert.deepEqual(SIGNALS.map((l) => l.color), ['#4FC3F7', '#FF5A2E', '#FFC21A', '#FF3FA4', '#25E39A', '#C6F21A']);
  assert.deepEqual(SIGNALS.map((l) => l.delay ?? 0), [0, 0.25, 0.1, 0.3, 0.15, 0.05]);
  assert.equal(Math.round(img.options.sigY * 9), 425);
  assert.equal(img.options.sigX, 50);
  assert.equal(img.options.sigFlare, ICE);
  assert.equal(img.options.sigGlow, UV);
  assert.deepEqual(img.style.ambient, { name: 'float', strength: 'bold' });
});

test("Home: the Ask IDA example under the logo, the mockup's words, marked as a sample", () => {
  const col = pageOf('home').sections[0].columns[1];
  assert.deepEqual(col.widgets.map((x) => x.type), ['image', 'ask-example']);
  const ax = col.widgets[1].content;
  assert.equal(ax.question, 'Who owes me money?');
  assert.equal(ax.answer, 'Three customers owe you $4,180. The oldest is Billy Joe, 34 days late. Want me to send him a reminder?');
  assert.equal(ax.sample, 'Sample business');
  assert.equal(ax.level, 'IDA Basic');
  assert.deepEqual(ax.buttons.map((b) => b.label), ['Allow once', 'Change something', 'No']);
  assert.deepEqual(ax.used.map((u) => u.words), ['Invoices › Unpaid', 'Customers › Billy Joe']);
  assert.equal(ax.icon.src, IMG.orb.src);
});

test("Start free: Glow pulse with an Aqua ring; Bold in Home's hero and closing band, Subtle everywhere else (and the shared header); no lean", () => {
  const home = widgetsOf(pageOf('home').sections).filter(isStart);
  assert.equal(home.length, 2);
  for (const b of home) assert.deepEqual(b.style.ambient, { name: 'glow', strength: 'bold', color: AQUA });
  const header = widgetsOf(headerSections()).filter(isStart);
  assert.equal(header.length, 1, 'the header has its Start free');
  assert.deepEqual(header[0].style.ambient, { name: 'glow', strength: 'subtle', color: AQUA });
  let others = 0;
  for (const p of site.pages.filter((x) => x.id !== 'home')) {
    for (const b of widgetsOf(p.sections).filter(isStart)) { others++; assert.deepEqual(b.style.ambient, { name: 'glow', strength: 'subtle', color: AQUA }, p.id); }
  }
  assert.ok(others >= 3, `other pages' Start free buttons (${others})`);
  assert.doesNotMatch(JSON.stringify(site), /magnetic/i);
});

test('product cards on Home and Products: the spinning border in their own color with Ultraviolet, Aqua and Ice', () => {
  for (const id of ['home', 'products']) {
    const cols = pageOf(id).sections.flatMap((s) => s.columns).filter((c) => c.style?.hoverSpin);
    assert.equal(cols.length, 6, id);
    for (const c of cols) assert.deepEqual(c.style.hoverSpin, { colors: [UV, AQUA, ICE] });
  }
  assert.ok(pageOf('home').sections.find((s) => s.label === 'Product cards').columns.every((c) => c.style.hoverSpin));
});

test("other pages: their first dark band gets the Aurora Subtle and its gradient words draw in; How-to's white band keeps none (contrast)", () => {
  for (const id of ['products', 'pricing', 'agencies', 'about', 'terms', 'privacy']) {
    const first = pageOf(id).sections[0];
    assert.deepEqual(first.style.ambient, AURORA('subtle'), id);
    const hl = widgetsOf([first]).find((x) => x.type === 'heading' && x.content.highlight);
    if (hl) assert.equal(hl.options.hlWipe, true, id);
  }
  assert.equal(pageOf('how-to').sections[0].style.ambient, undefined);
});

test('away from Home: no Ask IDA example, no signal paths, no word by word, no Bold aurora', () => {
  for (const p of site.pages.filter((x) => x.id !== 'home')) {
    const ws = widgetsOf(p.sections);
    assert.equal(ws.some((x) => x.type === 'ask-example'), false, p.id);
    assert.equal(ws.some((x) => x.content?.signals), false, p.id);
    assert.equal(ws.some((x) => x.style?.animation?.name === 'words'), false, p.id);
    assert.equal(p.sections.some((s) => s.style?.ambient?.name === 'aurora' && s.style.ambient.strength === 'bold'), false, p.id);
  }
});

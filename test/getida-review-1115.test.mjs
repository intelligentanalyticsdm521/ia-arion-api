// test/getida-review-1115.test.mjs: Brandon's review of getida.ai on dev (15 Nov 2026): no placeholders on any page,
// the IDA AI HD logo on every Start free band, what an Intelligence Layer is, the videos' posters and preload, the dev
// Ask IDA bubble on the review LUMEN (4011, which serves IDA AI's mark), the Products words, and real ARGUS and FORGE
// pricing (the pricing v5 mockup's numbers, knowledge-base walks/MOCKUP_GETIDA_PRICING_v5_2026-11-15.html).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite, ASK_IDA_DEV_API, IA_FOUNDED, ARGUS, FORGE, PRICE_BOOK } from '../scripts/dev/getida-site/design.mjs';
import { CTA_FILE, HERO_FILE, DEFAULT_BRAND_DIR, loadImages } from '../scripts/dev/getida-site/images.mjs';
import { videoFiles } from '../scripts/dev/getida-site/videos.mjs';
import { copyToFolder } from '../scripts/getida-site/upload-getida-videos.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMG = { mark: { src: 'data:image/webp;base64,MARK', alt: 'IDA AI' }, hero: { src: 'data:image/webp;base64,HERO' }, icon: { src: 'data:image/webp;base64,ICON' }, cta: { src: 'data:image/webp;base64,CTA', alt: 'IDA AI' } };
const site = buildSite(IMG);
const pageOf = (id) => site.pages.find((p) => p.id === id);
const walk = (list, out = []) => { (list ?? []).forEach((x) => { out.push(x); walk(x.children, out); }); return out; };
const widgetsOf = (sections) => sections.flatMap((s) => s.columns.flatMap((c) => walk(c.widgets)));
const words = (x) => JSON.stringify(x).replace(/data:[^"]+/g, '');
const tabsOf = () => widgetsOf(pageOf('pricing').sections).find((x) => x.type === 'tabs' && x.label === 'Product tabs');
const panel = (id) => tabsOf().children.find((c) => c.style.cssId === id);
const cardsIn = (g) => walk([g]).filter((x) => x.type === 'price-table');

test('no placeholder on any page, the header or the footer (Brandon 15 Nov: "Remove anything where there is a placeholder")', () => {
  for (const part of [site.header, site.footer, ...site.pages]) {
    const t = words(part);
    assert.doesNotMatch(t, /placeholder|\[Brandon|\[Contact|\bTBD\b|lorem ipsum/i, part.id ?? 'header/footer');
  }
  // No dashed stand-in boxes: a dashed edge is only on the small Coming soon chips and the sample meter's label.
  const dashed = widgetsOf(site.pages.flatMap((p) => p.sections)).filter((x) => x.style?.base?.border?.style === 'dashed');
  for (const x of dashed) assert.match(x.content.body ?? '', /Coming soon|Illustration|planned for early 2027/, x.content.body);
  // The links that opened the old contact placeholder still land on a real way to reach us.
  const about = words(pageOf('about'));
  assert.match(about, /"name":"contact"/);
  assert.match(about, /Ask IDA in the chat at the bottom right of any page/);
  assert.match(about, /https:\/\/intelligentanalyticsdm\.com\/contact\//);
});

test('every Start free closing band has the IDA AI HD logo centered above its heading', () => {
  const bands = site.pages.flatMap((p) => p.sections.filter((s) => s.label === 'Start free').map((s) => [p.id, s]));
  const startFree = bands.filter(([, s]) => widgetsOf([s]).some((x) => x.type === 'button' && x.content.label === 'Start free'));
  // With the product pages on (GETIDA_PRODUCT_PAGES=on), they close with Start free too (FORGE's is Book a discovery call).
  const on = site.pages.some((p) => p.id.startsWith('product-'));
  assert.deepEqual(startFree.map(([id]) => id), ['home', 'products', ...(on ? ['product-arion', 'product-spark', 'product-oliver', 'product-stella', 'product-argus'] : []), 'pricing']);
  for (const [id, s] of startFree) {
    const [first, second] = s.columns[0].widgets;
    assert.equal(first.type, 'image', `${id}: the logo comes first`);
    assert.equal(first.content.image.src, IMG.cta.src, `${id}: the CTA logo`);
    assert.equal(first.style.base.alignSelf, 'center');
    assert.equal(second.type, 'heading', `${id}: then the heading`);
  }
  // The logo file is the HD hologram with a clear background, made from the hero's clear art, never the flat lockup.
  assert.match(CTA_FILE, /^IDA_logo_HD_\d+_clear\.webp$/);
  assert.match(HERO_FILE, /^IDA_logo_HD_900_clear/);
  assert.doesNotMatch(words(site), /lockup/i);
});

test('the Start free logo is a real, small, clear WebP in the IDA_brand folder', { skip: !fs.existsSync(DEFAULT_BRAND_DIR) && 'IDA_brand folder not on this computer' }, () => {
  const img = loadImages();
  assert.match(img.cta.src, /^data:image\/webp;base64,/);
  const bytes = fs.statSync(path.join(DEFAULT_BRAND_DIR, CTA_FILE)).size;
  assert.ok(bytes < 60_000, `${bytes} bytes`);
  assert.equal(fs.readFileSync(path.join(DEFAULT_BRAND_DIR, CTA_FILE)).subarray(12, 16).toString(), 'VP8X', 'extended WebP (it carries a clear background)');
});

test('Home explains what an Intelligence Layer is, right under the AI models, and the mentions link to it', () => {
  const home = pageOf('home').sections;
  const at = home.findIndex((s) => s.anchor === 'intelligence-layer');
  assert.ok(at > 0, 'the section, at /#intelligence-layer');
  assert.equal(home[at - 1].label, 'See IDA AI pricing', 'it follows the AI models band');
  assert.equal(home[at + 1].label, 'Intelligence Layer cards');
  assert.equal(home[at + 1].columns.length, 3);
  assert.match(words(home[at]), /What is an Intelligence Layer\?/);
  assert.match(words(home[at]), /IDA's own AI for one part of your business/);
  const links = (p) => (words(pageOf(p)).match(/href=\\"\/#intelligence-layer\\"/g) ?? []).length;
  assert.ok(links('home') >= 1, 'the IDA Basic card links to it');
  assert.ok(links('products') >= 1, 'Products links to it');
  assert.ok(links('pricing') >= 1, 'Pricing links to it');
});

test('every demo video has its poster picture and loads only its length before it plays (preload metadata)', () => {
  const vids = site.pages.flatMap((p) => widgetsOf(p.sections)).filter((x) => x.type === 'video');
  // Home: the first of each series; How-to: every video; each product page: its own series (FORGE: its two HESTIA videos, 17 Nov 2026).
  const on = site.pages.some((p) => p.id.startsWith('product-'));
  const onProductPages = on ? ['website-seo', 'marketing', 'get-paid', 'your-numbers', 'automations'].reduce((n, k) => n + videoFiles().filter((v) => v.series === k).length, 0) + 2 : 0;
  assert.equal(vids.length, 6 + videoFiles().length + onProductPages, 'Home, How-to and the product pages');
  for (const v of vids) {
    assert.match(v.content.poster?.src ?? '', /^\/videos\/[a-z-]+\/\d\d_\w+\.jpg$/, v.content.file);
    assert.equal(v.content.poster.src, v.content.file.replace(/\.mp4$/, '.jpg'));
    assert.equal(v.content.preload, 'metadata', v.content.file);
  }
});

test('the dev seed points the Ask IDA bubble at the review LUMEN (4011, it serves /mark.svg); launch uses demo-api.getida.ai', () => {
  assert.equal(ASK_IDA_DEV_API, 'http://localhost:4011/api/v1/ida-demo');
  const seed = fs.readFileSync(path.join(ROOT, 'scripts/dev/getida-site/seed-getida-site.mjs'), 'utf8');
  assert.match(seed, /const ASK_IDA_API = String\(flag\('ask-ida-api', ASK_IDA_DEV_API\)\);/);
  assert.doesNotMatch(seed, /localhost:4111/);
  const embed = fs.readFileSync(path.join(ROOT, 'scripts/dev/getida-site/ask-ida-embed.mjs'), 'utf8');
  assert.match(embed, /flag\('api', ASK_IDA_DEV_API\)/);
  const launch = fs.readFileSync(path.join(ROOT, 'scripts/getida-site/launch-getida-site.mjs'), 'utf8');
  assert.match(launch, /export const ASK_IDA_DEFAULT = 'https:\/\/demo-api\.getida\.ai\/api\/v1\/ida-demo';/);
});

test('Products says what the products do together, never their colors (Brandon 15 Nov)', () => {
  const lead = widgetsOf(pageOf('products').sections.filter((s) => s.label === 'Page title')).find((x) => x.type === 'text' && /Intelligence Layer/.test(x.content.body));
  assert.ok(lead, 'the lead names the Intelligence Layers');
  assert.doesNotMatch(lead.content.body, /color|in the middle/i);
  assert.match(lead.content.body, /work together/);
  assert.doesNotMatch(words(pageOf('products')), /its own color/);
});

test('Intelligent Analytics was founded in 2017, said in the footer and the sister company block', () => {
  assert.equal(IA_FOUNDED, 2017);
  assert.match(words(site.footer), /Sister company of Intelligent Analytics, founded 2017/);
  assert.match(words(pageOf('home')), /Business consulting since 2017/);
});

test('ARGUS on Pricing: its own tab with the v5 prices, included with Pro and Business, outside apps coming soon, no placeholder', () => {
  const g = panel('argus');
  assert.ok(g, '/pricing/#argus');
  const cards = cardsIn(g);
  assert.deepEqual(cards.map((c) => [c.content.name, c.content.price]), [['Free', '$0'], ['Standard', '$19.99'], ['Pro', '$49.99'], ['Business', '$99.99']]);
  assert.deepEqual(cards.map((c) => c.content.subtitle), ['With every IDA account', '3 workflows switched on', '10 workflows switched on · Included with any Pro plan', '50 workflows switched on · Included with any Business plan']);
  const t = words(g);
  for (const wd of ['1 outside app (coming soon)', '3 outside apps (coming soon)', '10 outside apps (coming soon)', '$15/mo each.', 'Runs are not counted. Fair use applies.', 'No task counting', '$49.99, or with any Pro plan', '$99.99, or with any Business plan']) assert.ok(t.includes(wd), wd);
  assert.deepEqual(cards.map((c) => c.content.button), ['Start free', 'Choose ARGUS Standard', 'Choose ARGUS Pro', 'Choose ARGUS Business']);
  assert.doesNotMatch(t, /placeholder|proposal/i);
  assert.deepEqual(Object.keys(PRICE_BOOK.ARGUS), ['free', 'standard', 'pro', 'business']);
});

test('FORGE on Pricing: HESTIA, Custom Data Solutions and IDA Visual Analytics at the v5 prices; IT Solutions off; no placeholder', () => {
  const g = panel('forge');
  assert.ok(g, '/pricing/#forge');
  const line = (id) => walk([g]).find((x) => x.style?.cssId === id);
  const prices = (id) => cardsIn(line(id)).map((c) => [c.content.name, c.content.price, c.content.period]);
  // Monthly or Yearly (15 Nov 2026): the yearly price shows on Yearly, a month with the yearly amount.
  assert.deepEqual(prices('hestia'), [['Standard', '$175', 'a month'], ['Pro', '$275', 'a month'], ['Premium', '$395', 'a month']]);
  assert.deepEqual(cardsIn(line('hestia')).map((c) => [c.content.yearPrice, c.content.yearPeriod]), [['$157.50', 'a month, billed $1,890 a year'], ['$247.50', 'a month, billed $2,970 a year'], ['$355.50', 'a month, billed $4,266 a year']]);
  assert.deepEqual(cardsIn(line('hestia')).map((c) => c.content.subtitle), ['5 staff users, volunteers free', '10 staff users, volunteers free', '25 staff users, volunteers free']);
  assert.match(words(line('hestia')), /More staff users: \$15 a month each\./);
  // 19 Nov 2026 (Brandon: "remove Coming soon from Pro fundraising on getida.ai"): HESTIA phase 3 ships fundraising.
  assert.match(words(line('hestia')), /Fundraising: people and donations/);
  assert.doesNotMatch(words(line('hestia')), /Fundraising: people and donations \(coming soon\)/);
  assert.deepEqual(prices('data'), [['Starter', '$19', 'a month'], ['Standard', '$79', 'a month'], ['Pro', '$299', 'a month'], ['Data setup', 'from $2,500', 'one time'], ['Data care', 'from $299', 'a month']]);
  assert.match(words(line('data')), /FORGE Database.*Coming soon/);
  assert.deepEqual(cardsIn(line('data')).slice(3).map((c) => [c.content.button, c.content.link.href]), [['Book a discovery call', 'https://intelligentanalyticsdm.com/contact/'], ['Book a discovery call', 'https://intelligentanalyticsdm.com/contact/']]);
  assert.deepEqual(prices('visual-analytics'), [['Standard', '$49.99', 'a month'], ['Pro', '$149.99', 'a month'], ['Business', '$399.99', 'a month']]);
  assert.match(words(line('visual-analytics')), /IDA Visual Analytics.*Coming soon/);
  const t = words(g);
  assert.doesNotMatch(t, /placeholder|proposal|IT Solutions|free call/i);
  assert.match(t, /Custom builds with our sister company Intelligent Analytics/);
  assert.equal(FORGE.lines.length, 3);
  assert.doesNotMatch(words(pageOf('pricing')), /argus-forge|IT Solutions/, 'the old box and its anchor are gone');
});

test('the Products and Home cards match: ARGUS and FORGE say what they are and what they cost', () => {
  const prod = words(pageOf('products'));
  for (const wd of ['Free with every account, Standard $19.99 a month', 'HESTIA for Nonprofits, from $175 a month', 'data setup from $2,500, data care from $299 a month', 'IDA Visual Analytics, from $49.99 a month (coming soon)', '/pricing/#argus', '/pricing/#forge']) assert.ok(prod.includes(wd), wd);
  assert.doesNotMatch(prod, /IT Solutions|Agents that work inside each product/);
  assert.doesNotMatch(words(pageOf('home')), /IT Solutions/);
});

test('dev videos: copyToFolder copies only what is missing or a different size, inside the folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'getida-videos-'));
  try {
    const src = path.join(dir, 'src');
    fs.mkdirSync(src);
    fs.writeFileSync(path.join(src, 'a.mp4'), 'abc');
    fs.writeFileSync(path.join(src, 'a.jpg'), 'jp');
    const plan = { files: [{ local: path.join(src, 'a.mp4'), remote: 'videos/s/a.mp4', bytes: 3 }, { local: path.join(src, 'a.jpg'), remote: 'videos/s/a.jpg', bytes: 2 }] };
    const out = path.join(dir, 'site');
    assert.deepEqual(copyToFolder(plan, out), { copied: ['videos/s/a.mp4', 'videos/s/a.jpg'], same: [] });
    assert.equal(fs.readFileSync(path.join(out, 'videos', 's', 'a.jpg'), 'utf8'), 'jp');
    assert.deepEqual(copyToFolder(plan, out), { copied: [], same: ['videos/s/a.mp4', 'videos/s/a.jpg'] });
    assert.throws(() => copyToFolder({ files: [{ local: path.join(src, 'a.mp4'), remote: '../escape.mp4', bytes: 3 }] }, out), /bad path/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

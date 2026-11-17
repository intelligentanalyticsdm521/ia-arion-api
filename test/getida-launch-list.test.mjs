// test/getida-launch-list.test.mjs: getida.ai launch-ready (LAUNCH_LIST_IDA_2026-11-13 items A and B):
// app.getida.ai for Log in / Start free, the 13 Nov IDA levels and data plans on Pricing, the Terms and
// Privacy in plain words, and the self-hosted demo videos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite, PORTAL, START, ULTRA_LIVE } from '../scripts/dev/getida-site/design.mjs';
import { LEGAL_BRANDS, termsSections, privacySections, legalWords, legalMarkdown, SMS_NO_SHARING } from '../scripts/dev/getida-site/legal.mjs';
import { VIDEO_SERIES, ALL_SERIES, HELD, videoFiles, runtime } from '../scripts/dev/getida-site/videos.mjs';
import { uploadPlan, targetFor, PUBLIC_ROOT } from '../scripts/getida-site/upload-getida-videos.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMG = { mark: { src: 'data:image/svg+xml,x', alt: 'IDA' }, hero: { src: 'data:image/png,y' }, icon: { src: 'data:image/png,z' } };
const site = buildSite(IMG);
const pageOf = (id) => JSON.stringify(site.pages.find((p) => p.id === id));
const all = JSON.stringify(site).replace(/data:[^"]+/g, '');

test('Log in and Start free go to app.getida.ai (Brandon, 13 Nov 2026)', () => {
  assert.equal(PORTAL, 'https://app.getida.ai');
  assert.equal(START, 'https://app.getida.ai/pricing');
  assert.ok(!all.includes('portal.getida.ai'), 'no link to the old name');
  const src = fs.readFileSync(path.join(ROOT, 'scripts/dev/getida-site/design.mjs'), 'utf8');
  const re = new RegExp(src.match(/if \(!(\/\^https:.*?\$\/)\.test\(PORTAL\)\)/)[1].slice(1, -1));
  for (const ok of ['https://app.getida.ai', 'https://uat-app.getida.ai', 'https://uat-portal.getida.ai', 'https://portal.getida.ai', 'https://portal.intelligentanalyticsdm.com']) assert.ok(re.test(ok), ok);
  for (const bad of ['https://app.getida.ai.evil.example', 'http://app.getida.ai', 'https://evil.example']) assert.ok(!re.test(bad), bad);
});

// v4 (approved 15 Nov 2026): the IDA AI grid replaces v3's IDA level cards and the data-plan ladder.
const pricingPage = site.pages.find((p) => p.id === 'pricing');
const idaBand = pricingPage.sections.find((s) => s.anchor === 'ida-pricing');
const allIn = (s) => widgetsIn(s);
const textOf = (x) => (x.type === 'heading' ? x.content.text : x.type === 'text' ? x.content.body.replace(/<[^>]+>/g, '') : '');

test('Pricing: the old IDA level cards and data-plan ladder are gone; every plan card and table names its model and level', () => {
  const pricing = pageOf('pricing');
  assert.doesNotMatch(pricing, /"anchor":"data-plans"/);
  assert.doesNotMatch(pricing, /"anchor":"ida"[,}]/);
  assert.doesNotMatch(pricing, /data plan/i, 'no "data plan" wording left on Pricing');
  assert.doesNotMatch(pricing, /Extra \$59|"price":"\$59"/, 'the old ladder price is gone');
  // The plan cards: each product's four cards end with the plan's model and usage level (ARION, OLIVER and STELLA;
  // ARGUS and FORGE are priced on their own, pricing v5). SPARK's Free card and plans on top say the same in the Plan
  // calculator (its AI lines, 15 Nov 2026).
  const tabs = allIn(pricingPage.sections.find((s) => s.label === 'Plans by product')).find((x) => x.type === 'tabs');
  const threeTabs = tabs.children.filter((c) => ['arion', 'oliver', 'stella'].includes(c.style.cssId));
  const cards = threeTabs.flatMap((c) => allIn({ columns: [{ widgets: [c] }] })).filter((x) => x.type === 'price-table' && ['Free', 'Standard', 'Pro', 'Business'].includes(x.content.name));
  assert.equal(cards.length, 12);
  const want = { Free: 'IDA Basic, Free usage', Standard: 'IDA Basic, Free usage', Pro: 'IDA Advanced, Lite usage', Business: 'IDA Ultra (coming soon), Standard usage' };
  for (const c of cards) assert.equal(c.content.features.at(-1).text, want[c.content.name], c.content.name);
  const calc = allIn({ columns: [{ widgets: tabs.children.filter((c) => c.style.cssId === 'spark') }] }).find((x) => x.type === 'plan-calculator' && x.options.layout === 'calculator');
  assert.equal(calc.content.freeAi, want.Free);
  for (const p of calc.content.plans) assert.equal(p.ai, want[p.name], p.name);
  // The compare tables: the three models and the usage level each plan includes.
  for (const w of ['IDA Basic: reads your data and content, answers and basic insights', 'IDA Advanced: writes your content, runs agents you schedule', 'IDA Ultra: deep analysis, comes to you, your full AI consultant', 'AI usage included', 'class=\\"lvcell\\">Lite<', 'Switch on IDA Advanced for your whole business any time, from $29/mo (Advanced Lite).', 'Coming soon. IDA Ultra for your whole business, from $149/mo (Ultra Standard).']) assert.ok(pricing.includes(w), w);
});

test('Pricing: the IDA AI grid, models across and levels down, built from Containers (no Raw HTML)', () => {
  assert.ok(idaBand, 'the IDA AI pricing band, at /pricing/#ida-pricing');
  assert.equal(idaBand.style.base.background, '#0B1020', 'a deep dark band');
  const ws = allIn(idaBand);
  assert.ok(!ws.some((x) => x.type === 'html'), 'no Raw HTML in the IDA AI band');
  const grid = ws.find((x) => x.type === 'group' && x.label === 'IDA AI grid: models across, levels down');
  assert.equal(grid.options.direction, 'grid');
  assert.equal(grid.options.columns, 4);
  assert.equal(grid.style.hideOn.phone, true, 'a phone gets the one-model-at-a-time picker instead');
  assert.equal(grid.children.length, 4 * 6, 'a heading row and five levels, four cells each');
  const cellWords = grid.children.map((c) => allIn({ columns: [{ widgets: [c] }] }).map(textOf).filter(Boolean).join(' | '));
  assert.deepEqual(cellWords.slice(1, 4).map((t) => t.split(' | ')[0]), ['IDA Basic', 'IDA Advanced', 'IDA Ultra'], 'models across');
  assert.deepEqual([4, 8, 12, 16, 20].map((i) => cellWords[i].split(' | ')[0]), ['Free', 'Lite', 'Standard', 'Extra', 'Max'], 'levels down');
  const row = (i) => cellWords.slice(i + 1, i + 4);
  assert.deepEqual(row(4).map((t) => t.split(' | ')[0]), ['$0', 'Not offered', 'Not offered']);
  assert.deepEqual(row(8).map((t) => t.split(' | ')[0]), ['$5', '$29', 'Not offered']);
  assert.deepEqual(row(12).map((t) => t.split(' | ')[0]), ['$10', '$49', '$149']);
  assert.deepEqual(row(16).map((t) => t.split(' | ')[0]), ['$19', '$79', '$179']);
  assert.deepEqual(row(20).map((t) => t.split(' | ')[0]), ['$39', '$119', '$219']);
  // Which plans include what: on the grid and in words above it.
  assert.match(row(4)[0], /Included on Free and Standard plans/);
  assert.match(row(8)[1], /Included on Pro plans/);
  assert.match(row(12)[2], /Included on Business plans/);
  assert.match(cellWords[3], /Coming soon/, 'Ultra is marked coming soon');
  const incl = ws.find((x) => x.label === 'What your plans include');
  assert.deepEqual(allIn({ columns: [{ widgets: [incl] }] }).map(textOf).filter(Boolean), ['Free and Standard plans', 'IDA Basic, Free usage', 'Pro plans', 'IDA Advanced, Lite usage', 'Business plans', 'IDA Ultra (coming soon), Standard usage']);
  assert.ok(ws.some((x) => /Your highest plan on any product sets both/.test(textOf(x))));
  // No units: levels are described by what they fit, never by points, tokens or the ladder's numbers.
  const words = ws.map(textOf).join(' ');
  for (const n of ['300', '1,500', '3,000', '6,000', '15,000', 'tokens a', 'points a', 'credits', 'units']) assert.ok(!words.includes(n), n);
  // The phone picker: one model at a time.
  const phone = ws.find((x) => x.type === 'tabs');
  assert.deepEqual(phone.content.items.map((r) => r.title), ['Basic', 'Advanced', 'Ultra']);
  assert.deepEqual(phone.style.hideOn, { desktop: true, tablet: true });
  assert.equal(phone.children.length, 3);
});

test('Pricing: the sample usage meter is labeled as a sample, and the two discounts show', () => {
  const meter = pricingPage.sections.find((s) => s.label === 'Sample usage meter');
  const ws = allIn(meter);
  const bar = ws.find((x) => x.type === 'progress-bar');
  assert.equal(bar.content.value, 84);
  assert.match(bar.content.label, /sample/);
  assert.ok(ws.some((x) => textOf(x) === 'Illustration · sample, not real data' || /Illustration &middot; sample, not real data/.test(x.content?.body ?? '')), 'labeled as a sample');
  assert.ok(ws.some((x) => x.type === 'alert' && /run out on November 27/.test(x.content.body)));
  const pricing = pageOf('pricing');
  assert.match(pricing, /<strong>5% off<\/strong> with two or more products, automatically/);
  assert.match(pricing, /<strong>10% off<\/strong> when you pay yearly/);
});

test('IDA Ultra is not built yet: coming soon unless GETIDA_ULTRA_LIVE=1', () => {
  assert.equal(ULTRA_LIVE, false);
  const home = site.pages.find((p) => p.id === 'home');
  const models = home.sections.find((s) => s.label === 'IDA AI models');
  const ultra = models.columns[2].widgets.map(textOf);
  assert.equal(ultra[0], 'IDA Ultra');
  assert.equal(ultra[1], 'Included on Business');
  assert.ok(ultra.includes('Coming soon'), 'the Ultra card says coming soon');
  assert.match(pageOf('pricing'), /IDA Ultra \(coming soon\), Standard usage/);
});

// Brandon's one change to v4 (15 Nov 2026): "For the platforms list them in two rows of 3 columns so there isn't
// a bunch of white space": every list or grid of the six products is two rows of three.
test('the six products sit in two rows of three wherever they are a grid', () => {
  const six = ['ARION', 'SPARK', 'OLIVER', 'STELLA', 'ARGUS', 'FORGE'];
  const nameOf = (c) => c.widgets.find((x) => x.type === 'icon-box')?.content.title;
  for (const [pid, label] of [['home', 'Product cards'], ['products', 'Product cards']]) {
    const s = sectionOf(pid, label);
    assert.equal(s.perRow, 3, `${pid}: three across`);
    assert.deepEqual(s.columns.map(nameOf), six, `${pid}: six cards, two rows`);
  }
  const chips = widgetsIn(sectionOf('home', 'Ask IDA')).find((x) => x.label === 'Products, two rows of three');
  assert.equal(chips.options.direction, 'grid');
  for (const k of ['columns', 'columns@tablet', 'columns@phone']) assert.equal(chips.options[k], 3, k);
  assert.deepEqual(chips.children.map((c) => c.content.title), six);
});

test('Intelligent Analytics, our sister company, in its own look on Home and About; small tags on FORGE and ARGUS and FORGE pricing', () => {
  for (const id of ['home', 'about']) {
    const s = site.pages.find((p) => p.id === id).sections.find((x) => x.label === 'Our sister company: Intelligent Analytics');
    assert.ok(s, `${id}: the block`);
    const j = JSON.stringify(s);
    assert.equal(s.style.base.background, '#F7F4F1', 'Sand behind it');
    for (const c of ['#0C4A60', '#0B1C24', '#EF6C33', 'Manrope']) assert.ok(j.includes(c), `${id}: ${c}`);
    assert.doesNotMatch(j, /#8B3DFF|"fontFamily":"heading"/, `${id}: no IDA Ultraviolet or Sora inside it`);
    assert.match(j, /Our sister company/);
    assert.match(j, /"href":"https:\/\/intelligentanalyticsdm\.com\/","newTab":true/);
  }
  assert.match(pageOf('products'), /Built with our sister company Intelligent Analytics/);
  assert.match(pageOf('pricing'), /Custom builds with our sister company Intelligent Analytics/);
  assert.match(pageOf('pricing'), /"cssId":"forge"/, 'the tag sits in the FORGE tab');
});

test('Terms and Privacy: real pages in plain words, indexed, with every data term Brandon set', () => {
  for (const id of ['terms', 'privacy']) {
    const p = site.pages.find((x) => x.id === id);
    assert.ok(!p.meta.noindex, `${id} is indexed now that it is real text`);
    assert.ok(!JSON.stringify(p).includes('Placeholder'), `${id} has no placeholder`);
  }
  const terms = pageOf('terms');
  const privacy = pageOf('privacy');
  const want = [
    [terms, ["Your business's data is yours", 'We never sell your data', 'unique ID number', "never learns from your customers' names, email addresses or phone numbers", 'Addresses are used only to understand places', 'patient details are left out', 'Opt out of IDA Learning', 'Cancel any time', 'billed by use', 'Your current price stays until then']],
    [privacy, ['We never sell your data', 'unique ID numbers', 'Patient details of dental and medical businesses', 'Mobile numbers and texting consent are never shared or sold', 'Stripe', 'Plaid']],
  ];
  for (const [where, words] of want) for (const w of words) assert.ok(where.includes(w), w);
  for (const s of [terms, privacy]) assert.ok(s.includes(SMS_NO_SHARING.slice(0, 60)), 'the carriers sentence, word for word');
  assert.match(JSON.stringify(site.footer), /Terms of Service/);
});

test('the legal words keep the rules: no em dash, never tenant, credits or add-on, no invented numbers of days', () => {
  for (const b of Object.values(LEGAL_BRANDS)) {
    const words = legalWords([...termsSections(b), ...privacySections(b)]);
    assert.doesNotMatch(words, /—/);
    assert.doesNotMatch(words, /tenant|credits|add-on|addon/i);
    assert.doesNotMatch(words, /\b\d+ days\b/, 'no retention day counts nobody decided');
  }
  assert.match(termsSections(LEGAL_BRANDS.ia)[1].ps[0], /Intelligent Analytics is a consulting agency.*sister company IDA AI/);
  const md = legalMarkdown('Terms of Service (Intelligent Analytics)', termsSections(LEGAL_BRANDS.ia));
  assert.match(md, /^## Terms of Service \(Intelligent Analytics\)/);
  assert.ok(!md.includes('<a href'), 'Markdown links, not HTML');
});

// The demo videos are Website Studio Video widgets, Source: Self hosted (15 Nov 2026), in place of the
// Raw HTML block they were: Home "Videos" has the first of each series, How-to "Every video" every one.
const sectionOf = (pageId, label) => site.pages.find((p) => p.id === pageId).sections.find((s) => s.label === label);
const widgetsIn = (s) => { const out = []; const walk = (ws) => (ws ?? []).forEach((x) => { out.push(x); walk(x.children); }); s.columns.forEach((c) => walk(c.widgets)); return out; };
const videosIn = (s) => widgetsIn(s).filter((x) => x.type === 'video');
const isEpisode = (v, f) => v.content.source === 'self' && v.content.file === f.mp4 && v.content.poster?.src === f.poster && v.content.captions === undefined; // burned-in captions: no second track (Brandon 15 Nov)

test('the demo videos: Video widgets, self hosted under /videos, with poster and captions; no Raw HTML', () => {
  assert.deepEqual(VIDEO_SERIES.map((s) => s.title), ['Meet IDA', 'Website & SEO', 'Marketing', 'Get paid', 'Your numbers', 'Automations']);
  const home = sectionOf('home', 'Videos');
  const every = sectionOf('how-to', 'Every video');
  for (const s of [home, every]) assert.ok(!widgetsIn(s).some((x) => x.type === 'html'), `${s.label}: no Raw HTML`);
  // Home: the first of each series, in order.
  const firsts = videoFiles(VIDEO_SERIES).filter((f) => VIDEO_SERIES.find((s) => s.key === f.series).episodes[0].file === f.file);
  const hv = videosIn(home);
  assert.equal(hv.length, VIDEO_SERIES.length, 'Home: the first of each series');
  hv.forEach((v, i) => assert.ok(isEpisode(v, firsts[i]), `${v.content.file} is ${firsts[i].mp4} with its poster and captions`));
  assert.equal(hv[0].content.title, 'Meet IDA 1: Ask IDA');
  // How-to: every series and every episode, each self hosted with its file, poster and captions.
  const ev = videosIn(every);
  assert.equal(ev.length, videoFiles().length);
  videoFiles().forEach((f, i) => assert.ok(isEpisode(ev[i], f), `${f.series}/${f.file}`));
  assert.ok(videoFiles().every((v) => v.poster === v.mp4.replace(/\.mp4$/, '.jpg')));
  for (const v of ev) assert.match(v.content.file, /^\/videos\/[a-z-]+\/\d\d_[A-Za-z0-9_]+\.mp4$/);
  // Every episode keeps its title (for screen readers, and in its card's caption).
  for (const s of ALL_SERIES) for (const e of s.episodes) assert.ok(ev.some((v) => v.content.title.endsWith(`: ${e.title}`)), e.title);
  assert.equal(runtime(133), '2:13');
});

test('the video layout: cards in a grid (one column on a phone), series headings and blurbs, the #videos anchor', () => {
  const home = sectionOf('home', 'Videos');
  const every = sectionOf('how-to', 'Every video');
  const grids = (s) => widgetsIn(s).filter((x) => x.type === 'group' && x.options?.direction === 'grid');
  assert.equal(grids(home).length, 1);
  assert.equal(grids(every).length, ALL_SERIES.length, 'one grid per series (Custom software after the six, 17 Nov 2026)');
  // The Container's grid is one column on a phone on its own (no phone override that would undo it).
  for (const g of [...grids(home), ...grids(every)]) { assert.equal(g.options.columns, 3); assert.equal(g.options['columns@phone'], undefined); }
  // Each video is a card: the video over its name.
  for (const g of [...grids(home), ...grids(every)]) for (const c of g.children) {
    assert.equal(c.type, 'group');
    assert.equal(c.children[0].type, 'video');
    assert.equal(c.children[1].type, 'text');
    assert.ok(c.style.base.border && c.style.base.radius, 'a card look');
  }
  // How-to: each series has its heading and its blurb before its videos.
  const ws = widgetsIn(every);
  for (const s of ALL_SERIES) {
    assert.ok(ws.some((x) => x.type === 'heading' && x.content.text === s.title), s.title);
    assert.ok(ws.some((x) => x.type === 'text' && x.content.body.includes(s.blurb.replace(/&/g, '&amp;'))), s.blurb);
  }
  assert.match(pageOf('how-to'), /"anchor":"videos"/);
  assert.match(pageOf('home'), /"anchor":"videos"/);
  assert.match(pageOf('home'), /Watch IDA work/);
  assert.match(pageOf('home'), /href=\\"\/how-to\/#videos\\"/);
  assert.doesNotMatch(JSON.stringify([home, every]), /\u2014/);
  // 17 Nov 2026 (Brandon): How-to never says the demo business is made up.
  assert.doesNotMatch(JSON.stringify(sectionOf('how-to', 'Video series')), /made[- ]up|fictional|not a real/i);
});

test('the only Raw HTML left on the site is the Pricing compare table (and one structured-data block on each product page)', () => {
  const htmls = site.pages.flatMap((p) => p.sections.flatMap((s) => widgetsIn(s).filter((x) => x.type === 'html').map((x) => [p.id, x])));
  const other = htmls.filter(([id]) => id !== 'pricing');
  assert.ok(htmls.some(([id]) => id === 'pricing'));
  // A product page's Raw HTML is its JSON-LD script and nothing a visitor sees (SCOPE_GETIDA_PRODUCT_PAGES_2026-11-15, Q4 = A).
  for (const [id, x] of other) {
    assert.match(id, /^product-(arion|spark|oliver|stella|argus|forge)$/, id);
    assert.match(x.content.code, /^<script type="application\/ld\+json">[^<]*<\/script>$/, id);
  }
  // The product pages are on the site only when switched on (GETIDA_PRODUCT_PAGES=on); the live build has none.
  assert.equal(other.length, site.pages.some((p) => p.id.startsWith('product-')) ? 6 : 0, 'one block on each product page, when they are on');
});

test('the video list: the approved episodes and the new ones; HESTIA as the approved Custom software 4 and Starting Out 1 (17 Nov 2026), Custom software 1 held', () => {
  const listed = videoFiles().map((v) => `${v.series}/${v.file}`);
  assert.deepEqual(listed, [
    'meet-ida/01_Ask_IDA', 'meet-ida/02_Talking_to_IDA', 'meet-ida/03_What_IDA_does_for_you',
    'website-seo/01_Website_in_minutes', 'website-seo/02_Blog_page_with_IDA', 'website-seo/03_SEO_basics',
    'marketing/01_Your_first_campaign', 'marketing/02_Leads', 'marketing/03_Journeys',
    'get-paid/01_Quotes_to_invoices', 'get-paid/02_Who_owes_me_money',
    'your-numbers/01_Your_books', 'your-numbers/02_Insights', 'your-numbers/03_Q4_plan_vs_actual',
    'automations/01_What_IDA_may_do', 'automations/02_The_invoice_makes_itself',
    'custom-software/04_HESTIA_demo', 'nonprofit-starting-out/01_Getting_to_know_HESTIA',
  ]);
  // Brandon 17 Nov 2026: the approved HESTIA demo goes on FORGE's page and the How-to list; never on Home's six.
  // Later 17 Nov ("Forge hestia video is approved"): Starting Out 1 beside it, from its own folder.
  assert.deepEqual(listed.filter((x) => /hestia|custom-software/i.test(x)), ['custom-software/04_HESTIA_demo', 'nonprofit-starting-out/01_Getting_to_know_HESTIA']);
  assert.ok(!VIDEO_SERIES.some((s) => s.key === 'custom-software'), 'Home and the IA site keep the six series');
  assert.deepEqual([...HELD], ['custom-software/01_HESTIA_for_nonprofits']);
});

test('the upload plan: listed files only, missing ones refuse, recorded-but-unlisted ones are named', () => {
  const have = new Set(videoFiles().flatMap((v) => [`S/${v.series}/${v.file}.mp4`, `S/${v.series}/${v.file}.vtt`, `S/${v.series}/${v.file}.jpg`]).map((p) => path.normalize(p)));
  const dirs = { S: ['meet-ida', 'custom-software'], [path.normalize('S/custom-software')]: ['01_HESTIA_for_nonprofits.mp4'] };
  const io = { seriesDir: 'S', exists: (p) => have.has(path.normalize(p)), size: () => 1048576, listDir: (p) => dirs[path.normalize(p)] || ['01_Ask_IDA.mp4', '04_New_one.mp4'] };
  const plan = uploadPlan(io);
  assert.equal(plan.missing.length, 0);
  assert.equal(plan.files.length, videoFiles().length * 3);
  assert.ok(plan.files.every((f) => /^videos\/[a-z-]+\/\d\d_[A-Za-z0-9_]+\.(mp4|vtt|jpg)$/.test(f.remote)));
  assert.equal(plan.files.filter((f) => f.remote.endsWith('.jpg')).length, videoFiles().length, 'a poster per video');
  assert.deepEqual(plan.unlisted, ['meet-ida/04_New_one'], 'a held episode (HESTIA) is not named as unlisted');
  have.delete(path.normalize('S/meet-ida/01_Ask_IDA.vtt'));
  assert.equal(uploadPlan(io).missing.length, 1);
  have.delete(path.normalize('S/meet-ida/01_Ask_IDA.jpg'));
  assert.equal(uploadPlan(io).missing.length, 2, 'a missing poster refuses too');
  assert.match(targetFor('getida.ai').refused, /--confirm getida.ai/);
  assert.equal(targetFor('getida.ai', { confirm: 'getida.ai' }).root, PUBLIC_ROOT);
  assert.equal(PUBLIC_ROOT, '/home/u142423944/domains/getida.ai/public_html');
  assert.deepEqual(targetFor('preview.getida.ai'), { subdomain: true });
  assert.ok(targetFor('intelligentanalyticsdm.com').refused);
  assert.ok(targetFor('www.getida.ai').refused);
});

test('getida.ai v4 effects are on (Brandon 15 Nov: "more shimmer and other effects in more places"): Bold shimmer on highlights, drift on dark bands, floating hero logo with a pulsing halo, cards lift on hover', async () => {
  const m = await import('../scripts/dev/getida-site/design.mjs');
  const im = await import('../scripts/dev/getida-site/images.mjs');
  const d = JSON.stringify(m.buildSite(im.loadImages ? im.loadImages() : {}));
  const n = (re) => (d.match(re) || []).length;
  assert.ok(n(/"ambient":\{"name":"shimmer","strength":"bold"\}/g) >= 3, 'shimmer on the highlights');
  assert.ok(n(/"ambient":\{"name":"drift","strength":"bold"\}/g) >= 5, 'drift on dark bands');
  assert.equal(n(/"ambient":\{"name":"float","strength":"bold"\}/g), 1, 'the hero logo floats');
  assert.equal(n(/"ambient":\{"name":"glow","strength":"bold"\}/g), 0, 'no box-shadow pulse around the hero column (it drew a rectangle, clicked 15 Nov)');
  assert.ok(n(/"hover":\{"transform":\{"y":-4\}\}/g) >= 6, 'cards lift on hover');
});

test('every card row stretches its cards to one height (Brandon 15 Nov: "Everything in a section should be the same size for cards")', async () => {
  const im = await import('../scripts/dev/getida-site/images.mjs');
  const site = buildSite(im.loadImages ? im.loadImages() : {});
  const rows = site.pages.flatMap((p) => p.sections).filter((s) => (s.columns || []).length > 1 && s.perRow);
  assert.ok(rows.length >= 5, 'card rows found');
  for (const r of rows) assert.equal(r.style?.base?.alignItems, 'stretch', `${r.label} stretches`);
});

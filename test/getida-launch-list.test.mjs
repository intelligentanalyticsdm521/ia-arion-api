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
import { VIDEO_SERIES, HELD, videoFiles, runtime } from '../scripts/dev/getida-site/videos.mjs';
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

test('Pricing: IDA levels by plan, the two upgrades, and the data plan ladder', () => {
  const pricing = pageOf('pricing');
  assert.match(pricing, /"anchor":"ida"/);
  assert.match(pricing, /"anchor":"data-plans"/);
  for (const w of ['IDA Basic', 'IDA Advanced', 'IDA Ultra', 'Free and Standard plans', 'Included on Pro', 'Included on Business', 'Includes the Lite data plan', 'Includes the Standard data plan']) assert.ok(pricing.includes(w), w);
  assert.match(pricing, /"name":"IDA Advanced","subtitle":"Included on Pro","price":"\$29"/);
  assert.match(pricing, /"name":"IDA Ultra","subtitle":"Included on Business","price":"\$149"/);
  for (const [nm, price] of [['Free', '$0'], ['Lite', '$0'], ['Standard', '$29'], ['Extra', '$59'], ['Max', '$149']]) {
    assert.ok(pricing.includes(`"name":"${nm}","subtitle"`) && pricing.includes(`"price":"${price}"`), `${nm} ${price}`);
  }
  assert.ok(!pricing.includes('Can be added to Free or Standard at any time. Ask us for the price.'), 'the IDA Advanced price is decided now');
  assert.match(pricing, /Add IDA Advanced to Free or Standard any time for \$29\/mo\. Includes the Lite data plan\./);
  assert.match(pricing, /Data plan included, shared by every product/);
  assert.match(pricing, /IDA Basic and the Free data plan/);
  assert.match(pricing, /IDA Advanced and the Lite data plan/);
});

test('IDA Ultra is not built yet: coming soon unless GETIDA_ULTRA_LIVE=1', () => {
  assert.equal(ULTRA_LIVE, false);
  assert.match(pageOf('home'), /Coming soon: included on Business, \$149 a month on any other plan\./);
  assert.match(pageOf('pricing'), /IDA Ultra is coming soon/);
  assert.match(pageOf('pricing'), /IDA Advanced and the Standard data plan \(IDA Ultra when it opens\)/);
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
    [terms, ["Your business's data is yours", 'We never sell your data', 'unique ID number', "never learns from your customers' names, email addresses or phone numbers", 'Addresses are used only to understand places', 'patient details are left out', 'Opt out: don', 'Cancel any time', 'billed by use', 'Your current price stays until then']],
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
const isEpisode = (v, f) => v.content.source === 'self' && v.content.file === f.mp4 && v.content.poster?.src === f.poster && v.content.captions === f.vtt;

test('the demo videos: Video widgets, self hosted under /videos, with poster and captions; no Raw HTML', () => {
  assert.deepEqual(VIDEO_SERIES.map((s) => s.title), ['Meet IDA', 'Website & SEO', 'Marketing', 'Get paid', 'Your numbers', 'Automations']);
  const home = sectionOf('home', 'Videos');
  const every = sectionOf('how-to', 'Every video');
  for (const s of [home, every]) assert.ok(!widgetsIn(s).some((x) => x.type === 'html'), `${s.label}: no Raw HTML`);
  // Home: the first of each series, in order.
  const firsts = videoFiles().filter((f) => VIDEO_SERIES.find((s) => s.key === f.series).episodes[0].file === f.file);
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
  for (const s of VIDEO_SERIES) for (const e of s.episodes) assert.ok(ev.some((v) => v.content.title.endsWith(`: ${e.title}`)), e.title);
  assert.equal(runtime(133), '2:13');
});

test('the video layout: cards in a grid (one column on a phone), series headings and blurbs, the #videos anchor', () => {
  const home = sectionOf('home', 'Videos');
  const every = sectionOf('how-to', 'Every video');
  const grids = (s) => widgetsIn(s).filter((x) => x.type === 'group' && x.options?.direction === 'grid');
  assert.equal(grids(home).length, 1);
  assert.equal(grids(every).length, VIDEO_SERIES.length, 'one grid per series');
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
  for (const s of VIDEO_SERIES) {
    assert.ok(ws.some((x) => x.type === 'heading' && x.content.text === s.title), s.title);
    assert.ok(ws.some((x) => x.type === 'text' && x.content.body.includes(s.blurb.replace(/&/g, '&amp;'))), s.blurb);
  }
  assert.match(pageOf('how-to'), /"anchor":"videos"/);
  assert.match(pageOf('home'), /"anchor":"videos"/);
  assert.match(pageOf('home'), /Watch IDA work/);
  assert.match(pageOf('home'), /href=\\"\/how-to\/#videos\\"/);
  assert.doesNotMatch(JSON.stringify([home, every]), /\u2014/);
});

test('the only Raw HTML left on the site is the Pricing compare table', () => {
  const htmls = site.pages.flatMap((p) => p.sections.flatMap((s) => widgetsIn(s).filter((x) => x.type === 'html').map(() => p.id)));
  assert.ok(htmls.length >= 1 && htmls.every((id) => id === 'pricing'), htmls.join(', '));
});

test('the video list: the approved episodes and the new ones, HESTIA held off the site', () => {
  const listed = videoFiles().map((v) => `${v.series}/${v.file}`);
  assert.deepEqual(listed, [
    'meet-ida/01_Ask_IDA', 'meet-ida/02_Talking_to_IDA', 'meet-ida/03_What_IDA_does_for_you',
    'website-seo/01_Website_in_minutes', 'website-seo/02_Blog_page_with_IDA', 'website-seo/03_SEO_basics',
    'marketing/01_Your_first_campaign', 'marketing/02_Leads', 'marketing/03_Journeys',
    'get-paid/01_Quotes_to_invoices', 'get-paid/02_Who_owes_me_money',
    'your-numbers/01_Your_books', 'your-numbers/02_Insights', 'your-numbers/03_Q4_plan_vs_actual',
    'automations/01_What_IDA_may_do', 'automations/02_The_invoice_makes_itself',
  ]);
  assert.ok(!listed.some((x) => /hestia|custom-software/i.test(x)), 'Custom software (HESTIA) is never listed until Brandon says');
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

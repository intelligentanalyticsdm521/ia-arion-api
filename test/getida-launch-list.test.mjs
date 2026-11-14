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
import { VIDEO_SERIES, videoFiles, videosHtml, runtime } from '../scripts/dev/getida-site/videos.mjs';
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

test('the demo videos: self-hosted under /videos, captions on, nothing loaded until played', () => {
  assert.deepEqual(VIDEO_SERIES.map((s) => s.title), ['Meet IDA', 'Website & SEO', 'Marketing', 'Get paid', 'Your numbers']);
  const home = videosHtml({ firstOnly: true });
  assert.equal((home.match(/<figure>/g) || []).length, VIDEO_SERIES.length, 'Home: the first of each series');
  const every = videosHtml();
  assert.equal((every.match(/<figure>/g) || []).length, videoFiles().length);
  assert.match(every, /<video controls preload="none" playsinline src="\/videos\/meet-ida\/01_Ask_IDA\.mp4"/);
  assert.match(every, /<track kind="captions" srclang="en" label="English" src="\/videos\/meet-ida\/01_Ask_IDA\.vtt" default>/);
  assert.equal(runtime(133), '2:13');
  assert.match(pageOf('home'), /Watch IDA work/);
  assert.match(pageOf('how-to'), /"anchor":"videos"/);
  assert.doesNotMatch(every, /—/);
});

test('the upload plan: listed files only, missing ones refuse, recorded-but-unlisted ones are named', () => {
  const have = new Set(videoFiles().flatMap((v) => [`S/${v.series}/${v.file}.mp4`, `S/${v.series}/${v.file}.vtt`]).map((p) => path.normalize(p)));
  const io = { seriesDir: 'S', exists: (p) => have.has(path.normalize(p)), size: () => 1048576, listDir: (p) => (path.normalize(p) === 'S' ? ['meet-ida'] : ['01_Ask_IDA.mp4', '04_New_one.mp4']) };
  const plan = uploadPlan(io);
  assert.equal(plan.missing.length, 0);
  assert.equal(plan.files.length, videoFiles().length * 2);
  assert.ok(plan.files.every((f) => /^videos\/[a-z-]+\/\d\d_[A-Za-z_]+\.(mp4|vtt)$/.test(f.remote)));
  assert.deepEqual(plan.unlisted, ['meet-ida/04_New_one']);
  have.delete(path.normalize('S/meet-ida/01_Ask_IDA.vtt'));
  assert.equal(uploadPlan(io).missing.length, 1);
  assert.match(targetFor('getida.ai').refused, /--confirm getida.ai/);
  assert.equal(targetFor('getida.ai', { confirm: 'getida.ai' }).root, PUBLIC_ROOT);
  assert.equal(PUBLIC_ROOT, '/home/u142423944/domains/getida.ai/public_html');
  assert.deepEqual(targetFor('preview.getida.ai'), { subdomain: true });
  assert.ok(targetFor('intelligentanalyticsdm.com').refused);
  assert.ok(targetFor('www.getida.ai').refused);
});

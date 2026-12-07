// test/tldr-social.test.mjs - the TLDR social templates, ARION's half (SCOPE_TLDR_SOCIAL_TEMPLATES_2026-11-20; Brandon 20 Nov
// 2026: "Yes Infographics into short reels."). Canvas Studio (the Portal) draws; this is what picks the template, what IDA is
// asked to write, what is kept of it, and where the files go. Tests named GUARD were broken on purpose once and seen red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  TLDR_IDS, LIMITS, STORY_FRAMES, cleanFields, pickTemplate, outputsFor, contentTypeFor, fieldsPromptLines, resolveTldr, withUtm, deltaOf, demoList, ownerTextOf, cutWords,
} from '../lib/socialPlan/tldr.js';
import { tldrJob, unbundle, BUNDLE_MIME, renderOnCanvas } from '../lib/socialPlan/canvasRender.js';
import { tldrVisual, makeSocialVisual, carouselRender } from '../lib/socialPlan/visual.js';
import { parseReel } from '../lib/socialPlan/reelStore.js';
import { checkPlan } from '../lib/contentPlan/planner.js';
import { tldrFor } from '../lib/contentPlan/writer.js';
import { buildSystemPrefix, draftSchema } from '../lib/contentAgent/drafting.js';
import { extrasOf } from '../lib/contentAgent/chatDraft.js';
import { extraPath, extraSignatureOk, signExtra } from '../lib/contentPlan/imageLink.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const T = '8c9527b9-0000-4000-8000-000000000001';
const ON = { SOCIAL_CANVAS_VISUALS: 'on' };

// ── which template a row gets ──────────────────────────────────────────────────────────────────

test('the picker: the plan row\'s own words choose the template (scope section 4), by code', () => {
  const p = (row) => pickTemplate({ contentType: 'social_post', ...row });
  assert.equal(p({ label: "Brandon's Take day", topic: 'Why x' }), 'ia-tldr-take');
  assert.equal(p({ takeDay: true, label: 'Anything' }), 'ia-tldr-take');
  assert.equal(p({ label: 'Tuesday Insight', topic: 'Lead response time' }), 'ia-tldr-carousel');
  assert.equal(p({ label: 'Thursday Capability', topic: 'How to plan a month of posts' }), 'ia-tldr-howto');
  assert.equal(p({ label: 'Thursday Capability', topic: '7 ways to follow up' }), 'ia-tldr-carousel');
  assert.equal(p({ label: 'Thursday Capability', topic: 'The approval step' }), 'ia-tldr-howto');
  assert.equal(p({ label: 'Holiday', topic: 'A fun, true fact: 62% of ...' }), 'ia-tldr-stat');
  assert.equal(p({ label: 'Holiday', topic: 'Thanks to everyone' }), null);
  assert.equal(p({ label: 'Stat of the week', topic: 'Reply speed in percent' }), 'ia-tldr-stat');
  assert.equal(p({ label: 'Post', topic: 'Old way versus the new way' }), 'ia-tldr-compare');
  assert.equal(p({ label: 'Before and after', topic: 'x' }), 'ia-tldr-before-after');
  assert.equal(p({ label: 'Friday', brief: 'two photos from the job', hasPhotos: true }), 'ia-tldr-before-after');
  assert.equal(p({ label: 'Quote graphic', topic: 'x' }), 'ia-tldr-quote');
  assert.equal(pickTemplate({ contentType: 'social_carousel', label: 'Post' }), 'ia-tldr-carousel');
  // nothing fits: today's plain reel or card
  assert.equal(p({ label: 'Update', topic: 'We moved the shop' }), null);
  // never a blog post
  assert.equal(pickTemplate({ contentType: 'blog_post', label: 'How to x' }), null);
});

test('GUARD: a Take day is always the Take card, whatever else the row says (rule, not a choice)', () => {
  assert.equal(pickTemplate({ contentType: 'social_post', label: "Brandon's Take day", topic: 'How to plan 7 ways', brief: 'a carousel of tips' }), 'ia-tldr-take');
  assert.equal(pickTemplate({ contentType: 'social_post', label: "Brandon's Take day", topic: 'How to plan 7 ways' }), 'ia-tldr-take');
});

test('the row\'s content type follows its template: a carousel is slides, a how-to a reel, others stay posts', () => {
  assert.equal(contentTypeFor('ia-tldr-carousel', 'social_post'), 'social_carousel');
  assert.equal(contentTypeFor('ia-tldr-howto', 'social_post'), 'social_reel');
  assert.equal(contentTypeFor('ia-tldr-take', 'social_post'), 'social_post');
  assert.equal(contentTypeFor('ia-tldr-stat', 'social_reel'), 'social_post');
});

test('every template makes its files in ONE job: the carousel slides + PDF + slideshow reel; the stat and how-to also a story', () => {
  assert.deepEqual(outputsFor('ia-tldr-carousel', 'social_carousel'), ['slides', 'pdf', 'reel']);
  assert.deepEqual(outputsFor('ia-tldr-howto', 'social_reel'), ['reel', 'story']);
  assert.deepEqual(outputsFor('ia-tldr-stat', 'social_post'), ['post', 'reel', 'story']);
  assert.deepEqual(outputsFor('ia-tldr-take', 'social_post'), ['post', 'reel']);
  assert.deepEqual([...STORY_FRAMES].sort(), ['ia-tldr-howto', 'ia-tldr-stat']);
});

// ── what is kept of what IDA wrote ─────────────────────────────────────────────────────────────

const pts = (n) => Array.from({ length: n }, (_, i) => ({ headline: `Point ${i}`, line: 'A short line.' }));

test('word limits are hard: cut at a word boundary, and said (the writer asks once before it cuts)', () => {
  assert.equal(cutWords('one two three four five', 3), 'one two three');
  const r = cleanFields('ia-tldr-carousel', { hook: 'a b c d e f g h i j k l m', points: pts(4), takeaway: 'x' });
  assert.equal(r.fields.hook.split(' ').length, LIMITS.carousel.hook);
  assert.deepEqual(r.over, ['the hook']);
  assert.equal(cleanFields('ia-tldr-carousel', { hook: 'h', points: pts(12), takeaway: 'x' }).fields.points.length, 8);
  assert.equal(cleanFields('ia-tldr-carousel', { hook: 'h', points: pts(2), takeaway: 'x' }).fields, null);
});

test('GUARD: a number with no source is never used (the stat falls back, MUTATION: drop the source check -> red)', () => {
  assert.equal(cleanFields('ia-tldr-stat', { hook: 'h', value: '42', meaning: 'm' }).fields, null);
  assert.ok(cleanFields('ia-tldr-stat', { hook: 'h', value: '42', meaning: 'm', source: 'Our own records, 2026' }).fields);
  assert.equal(cleanFields('ia-tldr-stat', { hook: 'h', value: 'many', meaning: 'm', source: 's' }).fields, null);
});

test('GUARD: the owner\'s quote must be word for word in what the owner said; a public quote needs its link', () => {
  const ownerText = ownerTextOf({ plan: { questions: [{ q: 'What do you think?', a: 'Plan the month once, and let the work run itself.' }] } });
  const src = { kind: 'owner', name: 'Pat' };
  assert.ok(cleanFields('ia-tldr-quote', { words: 'Plan the month once, and let the work run itself.', source: src }, { ownerText }).fields);
  assert.equal(cleanFields('ia-tldr-quote', { words: 'Plan the month once and let work run by itself.', source: src }, { ownerText }).fields, null);
  assert.equal(cleanFields('ia-tldr-quote', { words: 'x', source: { kind: 'public', name: 'N' } }).fields, null);
  assert.ok(cleanFields('ia-tldr-quote', { words: 'x', source: { kind: 'public', name: 'N', link: 'https://e.org/a' } }).fields);
});

test('GUARD: the Take card\'s pull line is the owner\'s own words or it is left off', () => {
  const ownerText = 'I think small teams win by being fast.';
  const ok = cleanFields('ia-tldr-take', { title: 'T', pull: 'small teams win by being fast', url: 'https://x.com/b' }, { ownerText, take: { owner: 'Pat' } });
  assert.equal(ok.fields.pull, 'small teams win by being fast');
  const bad = cleanFields('ia-tldr-take', { title: 'T', pull: 'Speed is everything in business', url: 'https://x.com/b' }, { ownerText, take: { owner: 'Pat' } });
  assert.equal(bad.fields.pull, undefined);
  assert.ok(bad.problems.some((x) => /left off/.test(x)));
});

test('GUARD: a how-to demo only from the real list; its screen path is never guessed', () => {
  const steps = [1, 2, 3].map((n) => ({ title: `s${n}`, path: 'Menu > Page' }));
  const good = cleanFields('ia-tldr-howto', { title: 't', steps, demo: 'https://getida.ai/how-to/#videos' }, { demos: demoList({}) });
  assert.equal(good.fields.demo, 'getida.ai/how-to/#videos');
  const bad = cleanFields('ia-tldr-howto', { title: 't', steps, demo: 'https://example.com/made-up-video' }, { demos: demoList({}) });
  assert.equal(bad.fields.demo, undefined);
  assert.match(fieldsPromptLines('ia-tldr-howto', { demos: demoList({}) }).join('\n'), /Never guess a path/);
});

test('GUARD: a comparison never names another company (decision 9)', () => {
  const rows = [1, 2, 3].map((n) => ({ name: `r${n}`, left: 'slow', right: 'fast' }));
  const base = { layout: 'compare', title: 't', columns: ['Old', 'New'], rows };
  assert.ok(cleanFields('ia-tldr-compare', base, { competitors: ['Acme Corp'] }).fields);
  assert.equal(cleanFields('ia-tldr-compare', { ...base, title: 'Acme Corp is slower' }, { competitors: ['Acme Corp'] }).fields, null);
});

test('a holiday post carries no web address on a carousel', () => {
  const f = cleanFields('ia-tldr-carousel', { hook: 'h', points: pts(3), takeaway: 't', url: 'https://x.com/b' }, { holiday: true });
  assert.equal(f.fields.url, undefined);
});

test('UTM on a blog address: utm_source, utm_medium=social, utm_campaign={post type}; the delta is computed by code', () => {
  const u = new URL(withUtm('https://getida.ai/blog/x', 'Tuesday Insight'));
  assert.equal(u.searchParams.get('utm_source'), 'social');
  assert.equal(u.searchParams.get('utm_medium'), 'social');
  assert.equal(u.searchParams.get('utm_campaign'), 'tuesday-insight');
  assert.equal(new URL(withUtm('https://a.com/x?utm_source=mine', 'c')).searchParams.get('utm_source'), 'mine');
  assert.equal(deltaOf('42', '35'), '+20%');
});

test('resolveTldr: unreadable or unusable fields leave the draft on the plain path with a reason (never a lost draft)', () => {
  assert.equal(resolveTldr('ia-tldr-stat', 'not json').tldr, null);
  assert.match(resolveTldr('ia-tldr-stat', JSON.stringify({ hook: 'h', value: '1', meaning: 'm' })).note, /no source/);
  assert.equal(resolveTldr('ia-tldr-carousel', JSON.stringify({ hook: 'h', points: pts(3), takeaway: 't' })).tldr.template, 'ia-tldr-carousel');
  assert.equal(resolveTldr('nope', '{}').tldr, null);
});

// ── what IDA is asked ──────────────────────────────────────────────────────────────────────────

test('the writer asks for the template\'s fields as tldr_json, only for a row with a template', () => {
  const withT = buildSystemPrefix({ brandVoice: 'plain', contentType: 'social_carousel', tldr: 'ia-tldr-carousel' });
  assert.match(withT, /INFOGRAPHIC TEMPLATE FOR THIS POST: ia-tldr-carousel/);
  assert.match(withT, /"tldr_json": string/);
  assert.match(withT, /10 words/);
  const without = buildSystemPrefix({ brandVoice: 'plain', contentType: 'social_carousel' });
  assert.doesNotMatch(without, /tldr_json|INFOGRAPHIC TEMPLATE/);
  assert.ok(draftSchema('social_post', { tldr: true }).properties.tldr_json);
  assert.equal(draftSchema('social_post').properties.tldr_json, undefined);
  for (const id of TLDR_IDS) assert.ok(fieldsPromptLines(id).length > 3, id);
});

test('GUARD: nothing of any one business\'s way of working is written into the templates (tone, formats, cadence come from the owner)', () => {
  const src = readFileSync(path.join(here, '..', 'lib', 'socialPlan', 'tldr.js'), 'utf8');
  const body = src.slice(src.indexOf('export const TLDR_IDS'));
  for (const w of ['Intelligent Analytics', 'Core Blue', 'Action Orange', 'Brandon']) assert.ok(!body.includes(w), w);
});

test('the limits mirror the Portal\'s tldrParts.ts (read when the Portal checkout is beside this one)', () => {
  const p = path.join(here, '..', '..', 'tldr-portal', 'src', 'design', 'samples', 'tldrParts.ts');
  if (!existsSync(p)) return;
  const portal = readFileSync(p, 'utf8');
  const nums = (o) => Object.entries(o).map(([k, v]) => `${k}: ${v}`);
  for (const group of Object.values(LIMITS)) for (const piece of nums(group)) assert.ok(portal.includes(piece), piece);
});

// ── the render job and its files ───────────────────────────────────────────────────────────────

test('the infographic job: kind tldr, the template, the fields, only the outputs that exist, the plan\'s end screen', () => {
  const j = tldrJob({ template: 'ia-tldr-stat', fields: { hook: 'h' }, outputs: ['post', 'reel', 'bogus'], kit: { colours: { primary: '#fff' } }, business: 'Acme', end: { cta: 'Book', site: 'acme.com' }, portrait: false });
  assert.equal(j.kind, 'tldr');
  assert.deepEqual(j.outputs, ['post', 'reel']);
  assert.equal(j.size, 'square');
  assert.equal(j.end.cta, 'Book');
});

test('a bundle is unpacked into files; garbage is no files', () => {
  const body = Buffer.from(JSON.stringify({ files: [{ name: 'post.png', mime: 'image/png', base64: Buffer.from('png').toString('base64'), width: 1080, height: 1350, seconds: null }] }));
  const files = unbundle(body);
  assert.equal(files.length, 1);
  assert.equal(files[0].buffer.toString(), 'png');
  assert.deepEqual(unbundle(Buffer.from('nope')), []);
});

test('renderOnCanvas hands back a server bundle as files', async () => {
  const body = Buffer.from(JSON.stringify({ files: [{ name: 'reel.mp4', mime: 'video/mp4', base64: Buffer.from('v').toString('base64') }] }));
  const out = await renderOnCanvas({ kind: 'tldr' }, { env: { RENDER_SERVER_URL: 'https://x.example', RENDER_SERVER_KEY: 'k' }, remote: async () => ({ ok: true, buffer: body, mime: BUNDLE_MIME, width: 1, height: 1, seconds: 10, template: 't' }) });
  assert.equal(out.ok, true);
  assert.equal(out.files[0].name, 'reel.mp4');
});

function fakeRun(names) {
  const calls = { render: [], store: [], extras: [], record: [], image: 0, writeImage: [] };
  return {
    calls,
    deps: {
      render: async (job) => { calls.render.push(job); return { ok: true, buffer: Buffer.from('b'), mime: BUNDLE_MIME, files: names.map((name) => ({ name, mime: 'x', buffer: Buffer.from(name) })), costUsd: 0.005, wallMs: 30000, renderMs: 4000 }; },
      storeAsset: async (a) => { calls.store.push(a.name); return `content-agent/${a.tenantId}/${a.outputId}/${a.name}`; },
      saveExtras: async (_p, r) => { calls.extras.push(r.extras); return true; },
      recordVisual: async (_p, r) => { calls.record.push(r); return true; },
      writeImage: async (_p, r) => { calls.writeImage.push(r.uri); },
      meterRender: async () => ({ charged: true, credits: 1 }),
      makeFeaturedImage: async () => { calls.image += 1; return { ok: true }; },
      getBrandKit: async () => ({ colours: { primary: '#0C4A60' }, fonts: { heading: 'Inter', body: 'Inter' } }),
      inlineLogo: async (k) => k,
    },
  };
}
const layers = { knowledge: { playbookMd: '## Reels\nEnd screen "Learn more" at example.com' }, profile: { businessName: 'Acme' } };
const carouselFields = { hook: 'h', sub: 's', points: pts(5), takeaway: 't', url: 'https://example.com/blog/x' };

test('a carousel: slides stored as slide-NN.png, the PDF and slideshow reel as extras, ONE render job', async () => {
  const f = fakeRun(['slide-01.png', 'slide-02.png', 'carousel.pdf', 'reel.mp4']);
  const out = await tldrVisual({ pool: {}, tenantId: T, outputId: 'o1', contentType: 'social_carousel', tldr: { template: 'ia-tldr-carousel', fields: carouselFields }, layers, env: ON, deps: f.deps });
  assert.equal(out.ok, true);
  assert.equal(f.calls.render.length, 1, 'one job, one wake-up');
  assert.deepEqual(f.calls.render[0].outputs, ['slides', 'pdf', 'reel']);
  assert.equal(out.assetPaths.length, 2);
  assert.deepEqual(Object.keys(f.calls.extras[0]).sort(), ['pdf', 'reel']);
  assert.match(f.calls.render[0].fields.url, /utm_medium=social/);
  assert.equal(f.calls.render[0].end.cta, 'Learn more');
});

test('GUARD: a post\'s reel and story are extras, never its video (a post is not posted as a reel by accident); a reel row\'s own reel is its video', async () => {
  let f = fakeRun(['post.png', 'reel.mp4', 'story.mp4']);
  let out = await tldrVisual({ pool: {}, tenantId: T, outputId: 'o2', contentType: 'social_post', tldr: { template: 'ia-tldr-stat', fields: { hook: 'h', value: '42', meaning: 'm', source: 's' } }, layers, env: ON, deps: f.deps });
  assert.ok(out.uri && !out.videoUri);
  assert.deepEqual(Object.keys(f.calls.extras[0]).sort(), ['reel', 'story']);
  f = fakeRun(['reel.mp4', 'story.mp4']);
  out = await tldrVisual({ pool: {}, tenantId: T, outputId: 'o3', contentType: 'social_reel', tldr: { template: 'ia-tldr-howto', fields: { title: 't', steps: [1, 2, 3].map((n) => ({ title: `s${n}` })) } }, layers, env: ON, deps: f.deps });
  assert.ok(out.videoUri && !out.uri);
  assert.deepEqual(Object.keys(f.calls.extras[0]), ['story']);
});

test('a holiday post\'s end screen has no button and no web address', async () => {
  const f = fakeRun(['post.png', 'reel.mp4']);
  await tldrVisual({ pool: {}, tenantId: T, outputId: 'o4', contentType: 'social_post', tldr: { template: 'ia-tldr-stat', fields: { hook: 'h', value: '1', meaning: 'm', source: 's' } }, layers, env: ON, deps: f.deps, holiday: true });
  assert.deepEqual(f.calls.render[0].end, { cta: null, site: null, line: null });
});

test('the render server failing leaves the draft on today\'s plain path (never no visual)', async () => {
  const f = fakeRun([]);
  f.deps.render = async () => ({ ok: false, code: 'no_browser', words: 'x' });
  const pool = { request: () => { const r = { input: () => r, query: async () => ({ recordset: [{ reel_json: JSON.stringify({ screens: [], template: 'ia-tldr-stat', fields: { hook: 'h', value: '1', meaning: 'm', source: 's' } }) }] }) }; return r; } };
  const out = await makeSocialVisual({ pool, tenantId: T, outputId: 'o5', contentType: 'social_post', draft: { title: 'A post' }, layers, env: ON, deps: { ...f.deps, render: async (j) => (j.kind === 'tldr' ? { ok: false, code: 'no_browser', words: 'x' } : { ok: true, buffer: Buffer.from('png'), mime: 'image/png' }) } });
  assert.equal(out.by, 'canvas');
  assert.equal(out.ok, true, 'the plain card was made');
  assert.equal(out.infographic, undefined);
});

test('a planned infographic carousel goes through carouselRender; the neutral slides stay as the fallback (Gate D)', async () => {
  const f = fakeRun(['slide-01.png', 'slide-02.png', 'slide-03.png', 'carousel.pdf', 'reel.mp4']);
  const fn = carouselRender({ pool: {}, tenantId: T, env: { ...ON, RENDER_SERVER_URL: 'https://x.example', RENDER_SERVER_KEY: 'k' }, layers, deps: { ...f.deps, serverConfig: () => ({ url: 'x', key: 'k' }) } });
  const made = await fn({ tenantId: T, outputId: 'o6', draft: { tldr: { template: 'ia-tldr-carousel', fields: carouselFields } }, tokens: {} });
  assert.equal(made.assetPaths.length, 3);
  let fellBack = false;
  const g = fakeRun([]);
  g.deps.render = async () => ({ ok: false });
  const fn2 = carouselRender({ pool: {}, tenantId: T, env: { ...ON, RENDER_SERVER_URL: 'https://x.example', RENDER_SERVER_KEY: 'k' }, layers, deps: { ...g.deps, serverConfig: () => ({ url: 'x', key: 'k' }), renderCarousel: async () => { fellBack = true; return { assetPaths: ['a'] }; } } });
  const made2 = await fn2({ tenantId: T, outputId: 'o7', draft: { tldr: { template: 'ia-tldr-carousel', fields: carouselFields } }, tokens: {} });
  assert.ok(fellBack && made2.assetPaths.length === 1);
});

// ── the plan ───────────────────────────────────────────────────────────────────────────────────

const NOW = Date.parse('2026-11-30T12:00:00Z');
const plan = (rows, reels) => checkPlan(rows, { roleKey: 'arion.social', month: '2026-12', timeZone: 'America/Chicago', settings: { channels: ['linkedin'] }, covered: [], now: NOW, connected: null, reels, style: 'tldr' });

// 7 Dec 2026: a business's posts are infographics by default (test/infographic-social.test.mjs); these two are the TLDR
// style, which stays reachable (a business whose style is "tldr", or a row that names a TLDR template).
test('the planner picks the template per post type: Insight -> carousel, how-to -> reel, Take day -> post; none without the switch', () => {
  const rows = [
    { date: '2026-12-01', time: '10:00', label: 'Tuesday Insight', topic: 'Lead speed', keyword: 'lead speed', format: 'post' },
    { date: '2026-12-03', time: '10:00', label: 'Thursday Capability', topic: 'How to plan a month', keyword: 'plan month', format: 'post' },
    { date: '2026-12-05', time: '10:00', label: "Brandon's Take day", topic: 'The Take', keyword: 'the take', format: 'reel' },
    { date: '2026-12-08', time: '10:00', label: 'Update', topic: 'We moved', keyword: 'moved', format: 'post' },
  ];
  const on = plan(rows, true).items.map((i) => i.content_type);
  assert.deepEqual(on, ['social_carousel', 'social_reel', 'social_post', 'social_post']);
  const off = plan(rows, false).items.map((i) => i.content_type);
  assert.deepEqual(off, ['social_post', 'social_post', 'social_post', 'social_post']);
});

test('the writer picks the same template from the same row, only with the switch on for the business', () => {
  const row = { label: 'Tuesday Insight', topic: 't', keyword: 'k', brief: '', content_type: 'social_carousel' };
  assert.equal(tldrFor(row, ON, T, 'tldr'), 'ia-tldr-carousel');
  assert.equal(tldrFor(row, {}, T, 'tldr'), null);
  assert.equal(tldrFor({ ...row, content_type: 'blog_post' }, ON, T, 'tldr'), null);
  assert.equal(tldrFor({ ...row, content_type: 'social_post' }, ON, T, 'tldr'), null, 'a row planned as a post before this stays a post');
  assert.equal(tldrFor(row, { SOCIAL_CANVAS_VISUALS_BUSINESSES: T }, T, 'tldr'), 'ia-tldr-carousel');
});

// ── keeping it ─────────────────────────────────────────────────────────────────────────────────

test('the draft\'s template and fields ride to reel_json and are read back (no migration)', () => {
  const x = extrasOf({ title: 't', tldr: { template: 'ia-tldr-stat', fields: { hook: 'h' } } }, { timeZone: 'America/Chicago', contentType: 'social_post' });
  assert.equal(x.tldr.template, 'ia-tldr-stat');
  const back = parseReel(JSON.stringify({ screens: [], template: 'ia-tldr-stat', fields: { hook: 'h' }, extras: { reel: 'p' } }));
  assert.equal(back.template, 'ia-tldr-stat');
  assert.equal(back.extras.reel, 'p');
  assert.equal(parseReel(JSON.stringify({ screens: ['a'] })).template, undefined);
  assert.equal(parseReel(null), null);
});

test('the extra files have their own signed address, never an image or video address', () => {
  const env = { CONTENT_IMAGE_LINK_KEY: 'k'.repeat(40), ARION_PUBLIC_BASE_URL: 'https://api.example' };
  const id = '11111111-2222-4333-8444-555555555555';
  const url = extraPath(id, 'pdf', true, env);
  assert.match(url, /\/public\/content-image\/.+\/pdf-[0-9a-f]{32}\.pdf$/);
  const sig = signExtra(id, 'pdf', env);
  assert.equal(extraSignatureOk(id, 'pdf', sig, env), true);
  assert.equal(extraSignatureOk(id, 'reel', sig, env), false, 'a pdf signature never opens the reel');
  assert.equal(extraPath(id, 'pdf', false, env), null);
});

test('template-preview: token guarded, draws with the business layers, hands files back and keeps nothing', async () => {
  const { makeContentAgentReviseRouter } = await import('../routes/internal/contentAgentRevise.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  let seen = null;
  app.use('/internal/content-agent', makeContentAgentReviseRouter({
    env: { PLATFORM_INTERNAL_TOKEN: 'tok' }, getPool: async () => ({}), loadLayers: async () => ({ profile: { businessName: 'Acme' } }),
    tldrVisual: async (a) => { seen = a; await a.deps.storeAsset({ name: 'post.png', contentType: 'image/png', buffer: Buffer.from('png') }); return { ok: true, costUsd: 0.004, wallMs: 1 }; },
  }));
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/internal/content-agent/template-preview`;
  const headers = { 'content-type': 'application/json', 'x-internal-token': 'tok' };
  const body = JSON.stringify({ tenant_id: T, template: 'ia-tldr-stat', fields: { hook: 'h', value: '1', meaning: 'm', source: 's' } });
  try {
    assert.equal((await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 401);
    assert.equal((await fetch(url, { method: 'POST', headers, body: '{}' })).status, 400);
    assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify({ tenant_id: T, template: 'ia-tldr-stat', fields: { hook: 'h' } }) })).status, 400, 'a number with no source');
    const ok = await (await fetch(url, { method: 'POST', headers, body })).json();
    assert.equal(ok.ok, true);
    assert.equal(ok.files[0].name, 'post.png');
    assert.equal(Buffer.from(ok.files[0].base64, 'base64').toString(), 'png');
    assert.equal(seen.outputId, 'preview');
  } finally { server.close(); }
});

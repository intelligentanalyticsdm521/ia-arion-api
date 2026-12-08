// test/wb-defects-1208.test.mjs: three defects found on a live free site (8 Dec 2026).
//  D-FREESITE-INTERVIEW-LOCATION-STUCK, D-FREESITE-FAQ-RAW-PATH, D-FREESITE-SAME-HERO-EVERY-PAGE.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as I from '../lib/websiteBuilder/interview.js';
import { runBuild, brandForEmitters } from '../lib/websiteBuilder/studioBuild.js';
import { buildStudioSite, pagePlan } from '../lib/websiteBuilder/studioAdapter.js';
import { textWithoutPaths, proseWithoutPaths } from '../lib/websiteBuilder/pageWords.js';
import { siteRulesText } from '../lib/websiteBuilder/callEmitter.js';
import { getEmitter } from '../lib/websiteBuilder/emitterRegistry.js';

const COLORS = { primary: '#14532D', secondary: '#F59E0B', accent: '#334155' };
const SITE = { site_id: '11111111-1111-1111-1111-111111111111', tenant_id: 'a0000001-0000-0000-0000-000000000001', arion_tier: 'pro' };
const BIZ = { name: 'Example Games', industry: 'Board games', services: ['Game apps'], serviceArea: { kind: 'list', cities: ['Springfield'] } };
const MSGS = [
  { from: 'argus', text: 'Who is it for?' },
  { from: 'owner', text: 'Anyone who loves board games, not just people in Springfield' },
];

/* ── 1. the area ─────────────────────────────────────────────────────── */

test('interview: the prompt carries the area field and the server takes it only when an owner message says so', () => {
  const { system } = I.interviewPrompt({ business: BIZ, pages: [], messages: [], tier: 'pro', asked: 0 });
  assert.match(system, /"area":"anywhere"/);
  const done = { kind: 'done', summary: { lines: ['Anyone who loves board games'], services: [], shop: null, notes: '', area: 'anywhere' } };
  const ctx = { business: BIZ, messages: MSGS, tier: 'pro', pages: [] };
  assert.equal(I.parseTurn(done, ctx).turn.summary.area, 'anywhere');
  // the owner never said it: dropped
  const quiet = [{ from: 'argus', text: 'Who is it for?' }, { from: 'owner', text: 'Families in Springfield' }];
  assert.equal(I.parseTurn(done, { ...ctx, messages: quiet }).turn.summary.area, undefined);
  // a model that does not set it never gets it
  const none = { kind: 'done', summary: { ...done.summary, area: '' } };
  assert.equal(I.parseTurn(none, ctx).turn.summary.area, undefined);
  for (const t of ['we ship everywhere', 'it is all online', 'worldwide', 'nationwide', 'all over the country']) assert.ok(I.ownerSaysAnywhere([{ from: 'owner', text: t }]), t);
  assert.equal(I.ownerSaysAnywhere([{ from: 'argus', text: 'anywhere?' }]), false, 'only the owner counts');
});

test('interview: /start keeps the area only when the conversation says it', () => {
  const kept = I.cleanStartInterview({ summary: { lines: ['x'], area: 'anywhere' }, messages: MSGS }, { business: BIZ, tier: 'pro' });
  assert.equal(kept.summary.area, 'anywhere');
  const bogus = I.cleanStartInterview({ summary: { lines: ['x'], area: 'anywhere' }, messages: [{ from: 'argus', text: 'Hi?' }, { from: 'owner', text: 'Local kids' }] }, { business: BIZ, tier: 'pro' });
  assert.equal(bogus.summary.area, undefined);
});

test('brandForEmitters: anywhere reads as online; a list area is unchanged', () => {
  assert.equal(brandForEmitters({ business: BIZ }).location, 'Springfield');
  const loc = brandForEmitters({ business: { ...BIZ, serviceArea: { kind: 'anywhere' } } }).location;
  assert.match(loc, /anywhere \(online\)/);
  assert.ok(!/Springfield/.test(loc));
});

function fakeDeps(over = {}) {
  const progress = [];
  return {
    progress,
    store: { saveProgress: async (_p, _id, x) => { progress.push(JSON.parse(JSON.stringify(x))); } },
    callEmitter: async ({ kind }) => { const e = getEmitter(kind); return { ok: true, block: e.validate(e.example).data }; },
    saveBusiness: async () => {}, saveBrand: async () => {},
    setUpAddress: async () => ({ url: 'http://127.0.0.1:5190/__site/x/', note: 'x' }),
    setUpWordpress: async () => ({}),
    makePictures: async () => ({ pictures: {}, problems: [], skipped: null }),
    putDesign: async () => {},
    ...over,
  };
}
const INPUTS = (extra = {}) => ({ business: BIZ, brand: { colors: COLORS }, look: 'classic', pages: ['home', 'services', 'about', 'contact'], siteType: 'static', address: { kind: 'free', label: 'x' }, ...extra });
const aboutText = (r) => JSON.stringify(r.pages.find((p) => p.id === 'about'));

test('build: a list area still shows "Where we work"; the anywhere correction removes it and tells the emitters', async () => {
  const seen = [];
  const deps = () => fakeDeps({ callEmitter: async ({ kind, brand }) => { seen.push(brand.location); const e = getEmitter(kind); return { ok: true, block: e.validate(e.example).data }; } });
  const a = deps();
  const r1 = await runBuild({ pool: {}, build: { build_id: 'a', steps: [] }, site: SITE, inputs: INPUTS() }, a);
  assert.ok(r1.ok, r1.error);
  const withList = a.progress.at(-1).result;
  let design;
  const grab = (over) => fakeDeps({ ...over, putDesign: async (_p, d) => { design = JSON.parse(d.text); } });
  await runBuild({ pool: {}, build: { build_id: 'b', steps: [] }, site: SITE, inputs: INPUTS() }, grab());
  assert.match(JSON.stringify(design.pages.find((p) => p.id === 'about')), /Where we work/);
  assert.ok(withList);
  seen.length = 0;
  await runBuild({ pool: {}, build: { build_id: 'c', steps: [] }, site: SITE, inputs: INPUTS({ interview: { summary: { lines: ['x'], services: [], shop: null, notes: '', area: 'anywhere' }, messages: MSGS } }) },
    grab({ callEmitter: async ({ kind, brand }) => { seen.push(brand.location); const e = getEmitter(kind); return { ok: true, block: e.validate(e.example).data }; } }));
  const about = JSON.stringify(design.pages.find((p) => p.id === 'about'));
  assert.ok(!/Where we work/.test(about) && !/Springfield/.test(about));
  assert.ok(seen.length && seen.every((l) => /anywhere \(online\)/.test(l)), seen.join('|'));
});

/* ── 2. raw paths in prose ───────────────────────────────────────────── */

test('a bare site path in running words becomes the page name; links and other slashes stay', () => {
  const plan = pagePlan({ picked: ['home', 'services', 'about', 'contact'], services: [] });
  assert.equal(textWithoutPaths('Start by reaching out to us at /contact/ to tell us what you need.', plan), 'Start by reaching out to us at our Contact page to tell us what you need.');
  assert.equal(textWithoutPaths('Contact us at /contact/ and we will help.', plan), 'Contact us at our Contact page and we will help.');
  assert.equal(textWithoutPaths('get in touch at /contact/.', plan), 'get in touch at our Contact page.');
  assert.equal(textWithoutPaths('See (/about/) first', plan), 'See (our About page) first');
  assert.equal(textWithoutPaths('Open 24/7, and/or visit https://example.com/contact/ today', plan), 'Open 24/7, and/or visit https://example.com/contact/ today');
  const block = proseWithoutPaths({ headline: 'Questions', cta_href: '/contact/', faqs: [{ question: 'How do I start?', answer: 'Reach us at /contact/.' }] }, plan);
  assert.equal(block.cta_href, '/contact/');
  assert.equal(block.faqs[0].answer, 'Reach us at our Contact page.');
});

test('the rules say never to write a bare page address', () => {
  assert.match(siteRulesText({ business_name: 'Example' }), /Never write a bare page address/);
});

test('build: a written FAQ answer with /contact/ reaches the site as "our Contact page"', async () => {
  let design;
  const deps = fakeDeps({
    putDesign: async (_p, d) => { design = JSON.parse(d.text); },
    callEmitter: async ({ kind }) => {
      const e = getEmitter(kind);
      const b = { ...e.validate(e.example).data };
      if (kind === 'faq') b.faqs = [{ question: 'How do I start?', answer: 'Start by reaching out to us at /contact/ to tell us more.' }, ...b.faqs.slice(1)];
      return { ok: true, block: b };
    },
  });
  const r = await runBuild({ pool: {}, build: { build_id: 'f', steps: [] }, site: SITE, inputs: INPUTS() }, deps);
  assert.ok(r.ok, r.error);
  const all = JSON.stringify(design);
  assert.ok(!/at \/contact\//.test(all));
  assert.match(all, /reaching out to us at our Contact page to tell/);
});

/* ── 3. one hero per page ────────────────────────────────────────────── */

test('build: Home, About, Contact and Services each open with their own header words (the model repeats Home everywhere)', async () => {
  let design;
  const deps = fakeDeps({ putDesign: async (_p, d) => { design = JSON.parse(d.text); } });
  const r = await runBuild({ pool: {}, build: { build_id: 'h', steps: [] }, site: SITE, inputs: INPUTS() }, deps);
  assert.ok(r.ok, r.error);
  const h1 = (id) => {
    const page = design.pages.find((p) => p.id === id);
    for (const s of page.sections) for (const c of s.columns) for (const wd of c.widgets) if (wd.type === 'heading' && wd.options?.level === 'h1') return wd.content.text;
    return null;
  };
  const heads = ['home', 'about', 'contact', 'services'].map(h1);
  assert.ok(heads.every(Boolean), heads.join(' | '));
  assert.equal(new Set(heads).size, 4, heads.join(' | '));
  assert.match(heads[1], /story/i);
  assert.match(heads[2], /reach/i);
  assert.match(heads[3], /offers/i);
  // closing banners differ too
  const banner = (id) => JSON.stringify(design.pages.find((p) => p.id === id).sections.find((s) => s.label === 'Call to action'));
  assert.notEqual(banner('home'), banner('about'));
});

test('the hero prompt names the page and lists the headlines already used', () => {
  const e = getEmitter('hero');
  const { user } = e.buildPrompts({ brand: { business_name: 'Example' }, sectionContext: { page_title: 'About', avoid_headlines: ['Example: Games for everyone'] } });
  assert.match(user, /THIS IS THE ABOUT PAGE/);
  assert.match(user, /Games for everyone/);
});

// test/ai-site-content-quality.test.mjs - what Brandon's production walk of
// iagamelab.com (6 Nov 2026) found in the AI website: empty service pages
// (template filler), made-up reviews ("Hard rule, we are not going to make up
// fake reviews"), invented facts in the FAQ, a "Browse the shop" button with
// no shop, titles cut mid-word, lowercase service names, an unformatted phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEmitter } from '../lib/websiteBuilder/emitterRegistry.js';
import { PAGE_BLOCKS, pagePlan, buildStudioSite, clipWords, phoneShown, serviceTitle, cardFor } from '../lib/websiteBuilder/studioAdapter.js';
import { runBuild, siteRulesFor } from '../lib/websiteBuilder/studioBuild.js';
import { siteRulesText } from '../lib/websiteBuilder/callEmitter.js';

test('no page is ever written with made-up reviews', () => {
  for (const [page, kinds] of Object.entries(PAGE_BLOCKS)) assert.ok(!kinds.includes('testimonials'), `${page} writes reviews`);
});

test('every service page is written about that service', () => {
  assert.deepEqual(PAGE_BLOCKS.service, ['hero', 'about', 'faq', 'cta']);
});

test('titles and descriptions are cut at a word, never in the middle of one', () => {
  const t = clipWords('Brandon Sheriff | all your favorite board games you love played the way you want', 60);
  assert.ok(t.length <= 60);
  assert.equal(t, 'Brandon Sheriff | all your favorite board games you love');
  assert.equal(clipWords('short', 60), 'short');
});

test('a US phone reads as people write it; others stay as given', () => {
  assert.equal(phoneShown('7122497509'), '(712) 249-7509');
  assert.equal(phoneShown('+1 712 249 7509'), '(712) 249-7509');
  assert.equal(phoneShown('+44 20 7946 0958'), '+44 20 7946 0958');
});

test('service names read as titles; a word the owner capitalized stays', () => {
  assert.equal(serviceTitle('board game retail'), 'Board Game Retail');
  assert.equal(serviceTitle('iPhone repair'), 'iPhone Repair');
});

test("a service's card is found when the model rewords its title", () => {
  const cards = [{ title: 'Browse Board Game Retail', description: 'x' }];
  assert.equal(cardFor(cards, 'Board Game Retail').description, 'x');
  assert.equal(cardFor(cards, 'Snow removal'), null);
});

test('the rules on every writing call: only given facts, only real pages, the business name, the one service', () => {
  const plan = pagePlan({ services: ['board game retail', 'custom board game software'] });
  const rules = siteRulesFor(plan, { name: 'IA Game Lab', phone: '7122497509' }, plan.find((p) => p.kind === 'service'));
  const text = siteRulesText(rules);
  assert.match(text, /use only the facts/);
  assert.match(text, /Never invent prices/);
  assert.match(text, /customer names/);
  assert.match(text, /"IA Game Lab"/);
  assert.match(text, /\/services\/board-game-retail\//);
  assert.match(text, /Never link to or mention a shop/);
  assert.match(text, /ONE SERVICE: "Board Game Retail"/);
});

const COLORS = { primary: '#14532D', secondary: '#F59E0B', accent: '#0F766E' };
const SITE = { site_id: '11111111-1111-1111-1111-111111111111', tenant_id: 'a0000001-0000-0000-0000-000000000001', arion_tier: 'pro' };
const INPUTS = { business: { name: 'IA Game Lab', industry: 'Board games', services: ['board game retail', 'custom board game software'], phone: '7122497509' }, brand: { colors: COLORS }, look: 'classic', pages: ['home', 'services', 'about', 'contact', 'reviews'], siteType: 'static', address: { kind: 'buy', label: '' } };

test('the build writes each service page with its own calls, every call carries the rules, and no reviews are written', async () => {
  const calls = [];
  let design = null;
  const deps = {
    store: { saveProgress: async () => {} },
    callEmitter: async ({ kind, sectionContext }) => { calls.push({ kind, ctx: sectionContext }); const e = getEmitter(kind); return { ok: true, block: e.validate(e.example).data }; },
    saveBusiness: async () => {}, saveBrand: async () => {},
    setUpAddress: async () => ({ url: 'https://iagamelab.com/', note: 'iagamelab.com connected' }),
    makePictures: async () => ({ pictures: {}, problems: [], skipped: null }),
    putDesign: async (_p, d) => { design = JSON.parse(d.text); },
  };
  const r = await runBuild({ pool: {}, build: { build_id: 'b1', steps: [] }, site: SITE, inputs: INPUTS }, deps);
  assert.ok(r.ok, r.error);
  assert.ok(calls.every((c) => c.ctx?.site_rules?.business_name === 'IA Game Lab'), 'a writing call without the rules');
  assert.ok(!calls.some((c) => c.kind === 'testimonials'), 'reviews were written');
  for (const name of ['Board Game Retail', 'Custom Board Game Software']) {
    const own = calls.filter((c) => c.ctx?.site_rules?.service_focus === name).map((c) => c.kind);
    assert.deepEqual(own, ['hero', 'about', 'faq', 'cta'], name);
  }
  const page = design.pages.find((p) => p.title === 'Board Game Retail');
  const text = JSON.stringify(page);
  assert.doesNotMatch(text, /Replace these words/);
  assert.ok(page.meta.description, 'the service page has a search description');
  assert.ok(!design.pages.some((p) => p.id === 'reviews'), 'a Reviews page with no real reviews');
  assert.match(JSON.stringify(design.parts), /\(712\) 249-7509/);
});

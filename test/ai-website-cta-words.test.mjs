// test/ai-website-cta-words.test.mjs - the AI website build's buttons never offer anything free the business
// did not offer (DEFECT, MASTER_DEFECT_REGISTER 2026-11-11 00:59Z, fixed 11 Nov 2026 on Brandon's word:
// "the AI website build labels buttons 'Get a free quote' for every business, an offer the business never
// made"; change the default to "Request a quote", and any similar invented offer such as "free estimate" or
// "free consultation" unless the owner said it in the intake).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getEmitter } from '../lib/websiteBuilder/emitterRegistry.js';
import { buildStudioSite, headerSections, pagePlan } from '../lib/websiteBuilder/studioAdapter.js';
import { runBuild } from '../lib/websiteBuilder/studioBuild.js';
import { siteRulesText } from '../lib/websiteBuilder/callEmitter.js';
import {
  DEFAULT_CTA_LABEL, FREE_QUOTE_LABEL, cleanCtaWords, cleanBlockCtas, ctaLabelFor, freeOffersIn,
} from '../lib/websiteBuilder/ctaWords.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const buttonsOf = (node, out = []) => {
  if (Array.isArray(node)) { for (const x of node) buttonsOf(x, out); return out; }
  if (node && typeof node === 'object') {
    if (node.type === 'button' && node.content?.label) out.push(node.content.label);
    for (const v of Object.values(node)) buttonsOf(v, out);
  }
  return out;
};

test('the default button says "Request a quote"', () => {
  assert.equal(DEFAULT_CTA_LABEL, 'Request a quote');
  const header = headerSections({ menu: [], contact: { phone: '5155550142' } });
  assert.deepEqual(buttonsOf(header), ['Request a quote']);
});

test('a site built with no button words given says "Request a quote" in the header and on every service page', () => {
  const plan = pagePlan({ services: ['snow removal', 'lawn care'] });
  const site = buildStudioSite({ name: 'Summit Lawn', lookId: 'classic', plan, blocksByPage: {}, contact: { phone: '5155550142' } });
  const labels = buttonsOf(site);
  assert.ok(labels.length >= 3, `buttons: ${labels.join(' | ')}`);
  for (const l of labels) assert.doesNotMatch(l, /free/i, l);
  assert.ok(labels.includes('Request a quote'));
});

test('invented free offers come off a button; the rest of the words stay', () => {
  const cases = {
    'Get a free quote': 'Request a quote',
    'Get a FREE estimate': 'Request an estimate',
    'Book your free consultation': 'Book your consultation',
    'Call for a free estimate': 'Call for an estimate',
    'Schedule a free in-home estimate': 'Schedule an in-home estimate',
    'Book a free 15-minute call': 'Book a 15-minute call',
    'Get your free no-obligation quote': 'Request your quote',
    'Book a check at no charge': 'Book a check',
    'Shop candles': 'Shop candles',
    'Call (319) 555-0142': 'Call (319) 555-0142',
    'Free shipping on candles': 'Free shipping on candles',
    'Quotes are free': 'Request a quote',
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(cleanCtaWords(from, ''), to, from);
});

test("an offer the owner made in the intake stays, exactly as written", () => {
  const owner = 'Description: Family lawn crew. We give free estimates on every yard.\nServices: lawn care';
  assert.deepEqual([...freeOffersIn(owner)], ['estimate']);
  assert.equal(cleanCtaWords('Get a free estimate', owner), 'Get a free estimate');
  assert.equal(cleanCtaWords('Book a free consultation', owner), 'Book a consultation', 'estimates were offered, consultations were not');
  assert.equal(ctaLabelFor(owner), DEFAULT_CTA_LABEL, 'free estimates are not free quotes');
  assert.equal(ctaLabelFor('Quotes are always free.'), FREE_QUOTE_LABEL);
  assert.equal(ctaLabelFor('We offer free quotes'), FREE_QUOTE_LABEL);
  assert.equal(ctaLabelFor(''), DEFAULT_CTA_LABEL);
});

test("a written block's button fields are cleaned, a copy is returned, other words are untouched", () => {
  const block = { headline: 'Free up your weekends', cta_text: 'Get a free quote', primary_cta_text: 'Book a free consultation', secondary_cta_text: 'Free estimate', subheadline: 'x' };
  const out = cleanBlockCtas(block, '');
  assert.notEqual(out, block);
  assert.equal(block.cta_text, 'Get a free quote', 'the input is not changed');
  assert.equal(out.cta_text, 'Request a quote');
  assert.equal(out.primary_cta_text, 'Book a consultation');
  assert.equal(out.secondary_cta_text, 'Request an estimate', 'a bare offer reads as a request for it');
  assert.equal(out.headline, 'Free up your weekends', 'a headline is not a button');
  const same = { cta_text: 'Shop candles' };
  assert.equal(cleanBlockCtas(same, ''), same);
});

test('the model is told not to offer anything free, and the examples it copies do not', () => {
  assert.match(siteRulesText({}), /offers \(a free quote, free estimate, free consultation or anything else free or discounted\) the business did not make/);
  for (const kind of ['hero', 'cta']) {
    const e = getEmitter(kind);
    assert.doesNotMatch(JSON.stringify(e.example), /free/i, `${kind} example`);
  }
  for (const f of ['lib/websiteBuilder/emitters/heroEmitter.js', 'lib/websiteBuilder/emitters/ctaEmitter.js', 'lib/websiteBuilder/aiDevStub.js', 'lib/websiteBuilder/studioAdapter.js']) {
    assert.doesNotMatch(read(f), /Get a free quote|Book your free call/, f);
  }
});

test('the build: a model that writes "Get a free quote" never reaches a button; the owner\'s own free quotes do', async () => {
  const COLORS = { primary: '#14532D', secondary: '#F59E0B', accent: '#0F766E' };
  const SITE = { site_id: '11111111-1111-1111-1111-111111111111', tenant_id: 'a0000001-0000-0000-0000-000000000001', arion_tier: 'pro' };
  const build = async (business) => {
    let design = null;
    const deps = {
      store: { saveProgress: async () => {} },
      callEmitter: async ({ kind }) => {
        const e = getEmitter(kind);
        const data = e.validate(e.example).data;
        if ('cta_text' in data) data.cta_text = 'Get a free quote';
        if ('primary_cta_text' in data) data.primary_cta_text = 'Book a free consultation';
        return { ok: true, block: data };
      },
      saveBusiness: async () => {}, saveBrand: async () => {},
      setUpAddress: async () => ({ url: 'https://summit.example/', note: 'ok' }),
      makePictures: async () => ({ pictures: {}, problems: [], skipped: null }),
      putDesign: async (_p, d) => { design = JSON.parse(d.text); },
    };
    const inputs = { business, brand: { colors: COLORS }, look: 'classic', pages: ['home', 'services', 'about', 'contact'], siteType: 'static', address: { kind: 'buy', label: '' } };
    const r = await runBuild({ pool: {}, build: { build_id: 'b1', steps: [] }, site: SITE, inputs }, deps);
    assert.ok(r.ok, r.error);
    return buttonsOf(design);
  };
  const plain = await build({ name: 'Summit Lawn', services: ['lawn care'], phone: '5155550142' });
  assert.ok(plain.length > 0);
  for (const l of plain) assert.doesNotMatch(l, /free/i, `invented offer on a button: ${l}`);
  assert.ok(plain.includes('Request a quote'));

  const offers = await build({ name: 'Summit Lawn', services: ['lawn care'], phone: '5155550142', description: 'We give free quotes on every yard.' });
  assert.ok(offers.includes('Get a free quote'), `the owner's offer: ${offers.join(' | ')}`);
  assert.ok(!offers.some((l) => /free consultation/i.test(l)), 'consultations were never offered');
});

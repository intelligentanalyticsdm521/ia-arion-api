// test/template-library.test.mjs - the ARION template and content library
// (SCOPE_ARION_TEMPLATE_CONTENT_LIBRARY_2026-11-11; Brandon, 11 Nov 2026:
// "pull templates and themes, set the global colors and fonts ... thousands
// of styles of the same basic content ... goes from like $1 per build to
// fractions of a penny"). The rules held here: the same answers make the same
// site; no {variable} is ever left on a page; no review, rating or
// testimonial is ever written; a sentence whose facts are missing is dropped,
// never guessed; the Free page cap holds; no AI call writes a word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getLibrary, readLibrary, SECTION_KINDS, HERO_PAGES, expandWords } from '../lib/templateLibrary/load.js';
import { VARIABLES, factsFrom, fillTemplate, fillOne, fillSentences, variablesOf, ownerWords, REVIEW_RE, lowerOf } from '../lib/templateLibrary/fill.js';
import { pickIndustry, seededOrder, voiceOf, hashOf } from '../lib/templateLibrary/select.js';
import { planTemplateContent, templatePathOn, settingFrom, pictureCapFrom, themeSettings } from '../lib/templateLibrary/index.js';
import { lintText, readingGrade, siteWords, checkContent, repeatedSentences } from '../lib/templateLibrary/quality.js';
import { pagePlan, buildStudioSite, blockToStudioSections, idMaker, bandsFor } from '../lib/websiteBuilder/studioAdapter.js';
import { runBuild } from '../lib/websiteBuilder/studioBuild.js';
import { getEmitter } from '../lib/websiteBuilder/emitterRegistry.js';
import { capPagePlan } from '../lib/freeSites/gates.js';
import { LOOK_IDS } from '../lib/websiteBuilder/looks.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = getLibrary();

/* ── Sample answers ────────────────────────────────────────────────────── */

const SITE = { site_id: '5a5a5a5a-1111-2222-3333-444444444444', tenant_id: 'b0000001-0000-0000-0000-000000000001', arion_tier: 'lite', free_site: 1 };

const LAWN = {
  name: 'Summit Lawn Care', industry: 'Lawn care', kind: 'outdoor_services',
  services: ['Weekly mowing', 'Spring cleanup', 'Snow removal', 'Aeration'],
  phone: '5155550142', email: 'hello@summitlawn.example',
  serviceArea: { kind: 'list', cities: ['Ankeny', 'Altoona', 'Urbandale', 'Johnston'], states: ['IA'] },
  addressParts: { city: 'Ankeny', state: 'IA' },
  differentiators: 'We send you a photo of the finished yard after each visit',
  licenses: 'Licensed pesticide applicator in Iowa', foundedYear: 2016,
  brandVoice: 'friendly and plain-spoken', hoursLine: 'Monday to Saturday, 7 am to 6 pm',
};
const CLEAN = { name: 'Bright Nest Cleaning', industry: 'House cleaning', services: ['Regular cleaning', 'Deep cleaning', 'Move-out cleaning'], phone: '(319) 555-0100', serviceArea: { cities: ['Cedar Rapids', 'Marion', 'Hiawatha'] }, brandVoice: 'warm' };
const ROOF = { name: 'Ridgeline Roofing', industry: 'Roofing', services: ['Roof repair', 'Roof replacement', 'Gutters', 'Inspections'], email: 'office@ridgeline.example', serviceArea: { kind: 'radius', miles: 40, center_postal_code: '68102' }, addressParts: { city: 'Omaha', state: 'NE' }, brandVoice: 'professional' };
// The kinds of business the code's onboarding names next ("Service business (plumber, electrician, HVAC, cleaner,
// contractor)", components/onboardingWizard.tsx; 16 Nov 2026).
const HVAC = { name: 'Northwind Heating & Air', industry: 'Heating and cooling', services: ['Furnace repair', 'AC installation', 'Seasonal tune-ups', 'Duct cleaning'], phone: '(402) 555-0177', serviceArea: { cities: ['Omaha', 'Bellevue', 'Papillion'] }, foundedYear: 2009, brandVoice: 'professional' };
const PLUMB = { name: 'Clearflow Plumbing', industry: 'Plumbing', services: ['Drain cleaning', 'Water heater repair', 'Leak repair', 'Toilet and faucet repair'], email: 'help@clearflow.example', addressParts: { city: 'Des Moines', state: 'IA' }, differentiators: 'We put down floor covers before we start', brandVoice: 'friendly' };
const ELEC = { name: 'Bright Spark Electric', industry: 'Electrician', services: ['Panel upgrades', 'Lighting installation', 'Outlet repair', 'EV chargers'], phone: '5155550188', serviceArea: { kind: 'radius', miles: 30, center_postal_code: '50309' }, licenses: 'Iowa master electrician license', brandVoice: 'bold' };
/** The least a build can have: a name and one service. */
const BARE = (industry, service) => ({ name: 'Acme Co', industry, services: [service] });

const OWNER = { services: [{ name: 'Weekly mowing', details: 'We mow on the same day each week, April through October' }] };
const COLORS = { primary: '#14532D', secondary: '#F59E0B', accent: '#65A30D' };

function build(business, { look = 'classic', pages = ['home', 'services', 'about', 'contact'], seed, limit, owner = null, brand = { colors: COLORS } } = {}) {
  const full = pagePlan({ picked: pages, services: business.services, reviewsUrl: business.reviewsUrl || '', tier: 'lite' });
  const plan = limit ? capPagePlan(full, limit) : full;
  const t = planTemplateContent({ inputs: { business, brand, look, tier: 'lite' }, site: SITE, plan, owner, year: 2026, seed });
  if (!t) return { t, plan, site: null };
  const site = buildStudioSite({ name: business.name, lookId: look, colors: brand.colors, plan, blocksByPage: t.blocksByPage, contact: { phone: business.phone, email: business.email, address: business.address }, ctaLabel: t.ctaLabel, serviceArea: business.serviceArea || null });
  return { t, plan, site };
}

const allText = (site) => siteWords(site).map((x) => x.text).join('\n');

/** Every string in a variant, deeply (ids and conditions are not words). */
function wordsOf(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => wordsOf(v, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) if (!['id', 'voice', 'when', 'match', 'icon'].includes(k)) wordsOf(v, out);
  return out;
}

function eachVariant(fn) {
  for (const ind of LIB.industries) {
    for (const [key, pool] of Object.entries(ind.sections)) {
      if (key === 'hero') for (const [page, list] of Object.entries(pool)) for (const v of list) fn(ind, `hero.${page}`, v);
      else for (const v of pool) fn(ind, key, v);
    }
  }
}

/* ── The library itself ────────────────────────────────────────────────── */

test('the library: 6 industries (the starter 3, then HVAC, plumbing, electrical: 16 Nov 2026), each with the 9 sections in at least 8 variants', () => {
  assert.deepEqual(LIB.industries.map((i) => i.id), ['lawn-care', 'cleaning', 'roofing', 'hvac', 'plumbing', 'electrical']);
  assert.match(LIB.version, /^\d{4}\.\d{2}\.\d{2}-\d+$/);
  for (const ind of LIB.industries) {
    for (const kind of SECTION_KINDS) {
      const pool = kind === 'hero' ? ind.sections.hero.home : ind.sections[kind];
      assert.ok(pool.length >= 8, `${ind.id} ${kind}: ${pool.length} variants`);
    }
    for (const page of HERO_PAGES) assert.ok((ind.sections.hero[page] || []).length >= 2, `${ind.id} has a hero for the ${page} page`);
    for (const pool of ['service_about', 'service_faq', 'service_cta']) assert.ok(ind.sections[pool].length >= 4, `${ind.id} ${pool}`);
    assert.ok(ind.service_catalog.length >= 8, `${ind.id} service lines`);
  }
});

test('every {variable} in the library is one the filler knows; no [[word]] is left after the load', () => {
  const unknown = [];
  eachVariant((ind, where, v) => {
    for (const s of wordsOf(v)) {
      for (const name of variablesOf(s)) if (!Object.hasOwn(VARIABLES, name)) unknown.push(`${ind.id} ${v.id}: {${name}}`);
      assert.doesNotMatch(s, /\[\[|\]\]/, `${v.id}: ${s}`);
    }
  });
  for (const ind of LIB.industries) for (const c of [...ind.service_catalog, ind.service_fallback]) for (const s of c.lines) for (const name of variablesOf(s)) if (!Object.hasOwn(VARIABLES, name)) unknown.push(`${ind.id} catalog: {${name}}`);
  assert.deepEqual(unknown, []);
});

test("the library's own words: no claim only the business can make, no reviews, no em dashes, American spelling, never tenant or credits", () => {
  const bad = [];
  const check = (ind, v, unit) => {
    // A point or a question about licenses is only ever shown with the owner's own {licenses} words beside it.
    const aboutLicenses = JSON.stringify(unit).includes('{licenses}');
    for (const s of wordsOf(unit)) {
      // A {variable} is the business's own fact; only the library's literal words are checked.
      const literal = s.replace(/\{[a-z_]+\}/g, 'X');
      for (const p of lintText(literal, { library: true })) if (!(aboutLicenses && p.includes('licensed|insured'))) bad.push(`${ind.id} ${v.id}: ${p}: "${s}"`);
    }
  };
  eachVariant((ind, where, v) => {
    const { points, items, steps, ...rest } = v;
    check(ind, v, rest);
    for (const unit of [...(points || []), ...(items || []), ...(steps || [])]) check(ind, v, unit);
  });
  for (const ind of LIB.industries) for (const c of [...ind.service_catalog, ind.service_fallback]) for (const s of c.lines) for (const p of lintText(s.replace(/\{[a-z_]+\}/g, 'X'), { library: true })) bad.push(`${ind.id} catalog: ${p}: "${s}"`);
  assert.deepEqual(bad, []);
});

test('the lint catches what it is for (mutation check of the guard)', () => {
  assert.ok(lintText('Licensed and insured, guaranteed.', { library: true }).length >= 2);
  assert.ok(lintText('Five-star reviews from our customers').some((p) => p.includes('review')));
  assert.ok(lintText('Fast — and clean').includes('em or en dash'));
  assert.ok(lintText('We match any colour').some((p) => p.includes('British')));
  assert.ok(lintText('Hello {business_name}').includes('a variable left unfilled'));
  assert.ok(lintText('Free estimates within 24 hours', { library: true }).length >= 2);
  assert.ok(lintText('Your credits are low').some((p) => p.startsWith('never on a page')));
});

test('every look has a theme for every industry; theme fonts are fonts Website Studio has', () => {
  const portalFonts = [
    "'Inter', sans-serif", "'Roboto', sans-serif", "'Open Sans', sans-serif", "'Lato', sans-serif", "'Montserrat', sans-serif", "'Poppins', sans-serif",
    "'Raleway', sans-serif", "'Nunito', sans-serif", "'Work Sans', sans-serif", "'DM Sans', sans-serif", "'Rubik', sans-serif", "'Karla', sans-serif",
    "'Oswald', sans-serif", "'Bebas Neue', sans-serif", "'Playfair Display', serif", "'Merriweather', serif", "'Lora', serif", "'PT Serif', serif", "'Libre Baskerville', serif",
  ];
  // When the Portal is beside this repo, its font list is the one that counts.
  const portal = ['ic-portal', 'Portal'].map((d) => path.join(HERE, '..', '..', d, 'src', 'design', 'fonts.ts')).find((f) => fs.existsSync(f));
  const families = portal ? [...fs.readFileSync(portal, 'utf8').matchAll(/web\("([^"]+)"(?:,\s*(true|false))?/g)].map((m) => `'${m[1]}', ${m[2] === 'true' ? 'serif' : 'sans-serif'}`) : portalFonts;
  for (const th of LIB.themes) {
    assert.ok(LOOK_IDS.includes(th.look), `${th.id} look`);
    for (const f of [th.typography.heading, th.typography.body]) assert.ok(families.includes(f), `${th.id}: ${f} is not a Website Studio font`);
  }
  for (const ind of LIB.industries) for (const look of LOOK_IDS) assert.ok(LIB.themes.some((t) => t.look === look && t.industries.includes(ind.id)), `${ind.id} ${look}`);
});

test('a broken library never builds: an unknown [[word]] stops the load', () => {
  assert.throws(() => expandWords('a [[nope]] word', { job: 'x' }, 'test'), /\[\[nope\]\]/);
  assert.throws(() => readLibrary({ dir: path.join(HERE, 'no-such-library') }), /could not be read/);
});

/* ── The filler: only the business's facts ─────────────────────────────── */

test('a missing or unknown variable means no sentence, never a guess', () => {
  const f = { business_name: 'Summit Lawn Care', city: 'Ankeny' };
  assert.equal(fillTemplate('{business_name} has proudly served {service_area_list} for {years_in_business} years.', f), null);
  assert.equal(fillTemplate('{business_name} works in {city}.', f), 'Summit Lawn Care works in Ankeny.');
  assert.equal(fillTemplate('Hello {not_a_variable}.', { ...f, not_a_variable: 'x' }), null);
  assert.equal(fillOne({ any: ['{business_name} since {founded_year}.', '{business_name} in {city}.'] }, f), 'Summit Lawn Care in Ankeny.');
  assert.equal(fillOne({ any: ['{founded_year}.'] }, f), null);
  assert.equal(fillSentences(['Since {founded_year}.', '{business_name} is here.', 'Call {phone}.'], f), 'Summit Lawn Care is here.');
  assert.equal(fillSentences(['Since {founded_year}.'], f), null);
});

test("Brandon's example sentence: filled when every fact is given, dropped when one is missing", () => {
  const tpl = '{business_name} has proudly served {service_area_list} for {years_in_business} years.';
  const full = factsFrom({ business: LAWN, year: 2026 });
  assert.equal(fillTemplate(tpl, full), 'Summit Lawn Care has proudly served Ankeny, Altoona, Urbandale and Johnston for 10 years.');
  assert.equal(fillTemplate(tpl, factsFrom({ business: { ...LAWN, foundedYear: undefined }, year: 2026 })), null);
  assert.equal(fillTemplate(tpl, factsFrom({ business: { ...LAWN, serviceArea: null }, year: 2026 })), null);
  // One year in business is not "for 1 years": the fact is held back.
  assert.equal(factsFrom({ business: { ...LAWN, foundedYear: 2025 }, year: 2026 }).years_in_business, undefined);
});

test("the owner's own words are used as given, first sentence only, never when they talk about reviews", () => {
  assert.equal(ownerWords('We send a photo after each visit. Call us!'), 'We send a photo after each visit');
  assert.equal(ownerWords('Our 5 star reviews say it all'), '');
  assert.equal(ownerWords('Top rated on Google'), '');
  assert.equal(ownerWords('Use {code} for a deal'), '');
  assert.equal(ownerWords('x'.repeat(260)), '');
  const f = factsFrom({ business: { ...LAWN, differentiators: 'Hundreds of five-star reviews' } });
  assert.equal(f.differentiators, undefined);
  assert.equal(lowerOf('Weekly mowing'), 'weekly mowing');
  assert.equal(lowerOf('HVAC tune-ups'), 'HVAC tune-ups');
  assert.equal(lowerOf('iPhone repair'), 'iPhone repair');
});

test('a fact the owner did not give is absent, never an empty string', () => {
  const f = factsFrom({ business: BARE('Roofing', 'Roof repair'), year: 2026 });
  for (const k of ['city', 'phone', 'email', 'service_area_list', 'years_in_business', 'licenses', 'differentiators', 'owner_name', 'hours_line']) assert.equal(Object.hasOwn(f, k), false, k);
  assert.equal(f.business_name, 'Acme Co');
  assert.equal(f.services_list, 'roof repair');
});

/* ── Selection ─────────────────────────────────────────────────────────── */

test('the industry comes from the answers; a business the library does not cover gets no template build', () => {
  assert.equal(pickIndustry(LIB, LAWN).industry.id, 'lawn-care');
  assert.equal(pickIndustry(LIB, CLEAN).industry.id, 'cleaning');
  assert.equal(pickIndustry(LIB, ROOF).industry.id, 'roofing');
  assert.equal(pickIndustry(LIB, HVAC).industry.id, 'hvac');
  assert.equal(pickIndustry(LIB, PLUMB).industry.id, 'plumbing');
  assert.equal(pickIndustry(LIB, ELEC).industry.id, 'electrical');
  assert.equal(pickIndustry(LIB, { name: 'Pat', industry: 'Roofing', services: ['Roof leak repair', 'Gutters'] }).industry.id, 'roofing', 'a roof leak is roofing, not plumbing');
  assert.equal(pickIndustry(LIB, { name: 'Pat', industry: 'Landscaping', services: ['Landscape lighting', 'Mowing'] }).industry.id, 'lawn-care', 'landscape lighting is lawn care');
  assert.equal(pickIndustry(LIB, { name: 'Pat', industry: 'Landscaping', services: ['Gutter cleaning', 'Mulch'] }).industry.id, 'lawn-care');
  assert.equal(pickIndustry(LIB, { name: 'IA Game Lab', industry: 'Board games', services: ['board game retail'] }), null);
  assert.equal(build({ name: 'IA Game Lab', industry: 'Board games', services: ['board game retail'] }).t, null);
});

test("the owner's voice picks the wording first", () => {
  assert.equal(voiceOf('friendly and plain-spoken'), 'friendly');
  assert.equal(voiceOf('Professional, expert'), 'professional');
  assert.equal(voiceOf('bold and confident'), 'bold');
  assert.equal(voiceOf('warm, caring'), 'warm');
  assert.equal(voiceOf(''), null);
  const { t } = build(ROOF);
  const voices = {};
  for (const ind of LIB.industries) for (const [k, p] of Object.entries(ind.sections)) for (const v of k === 'hero' ? Object.values(p).flat() : p) voices[v.id] = v.voice;
  const matched = t.picks.filter((p) => (voices[p.variant] || []).includes('professional')).length;
  assert.ok(matched / t.picks.length >= 0.5, `${matched} of ${t.picks.length}`);
});

test('the theme is the owner look for the industry; fonts only when the Brand kit has none', () => {
  const { t } = build(LAWN, { look: 'bold' });
  assert.equal(t.theme.look, 'bold');
  assert.ok(t.theme.industries.includes('lawn-care'));
  assert.ok(t.settings.typography && t.settings.buttons && t.settings.layout);
  assert.equal(themeSettings(t.theme, { fonts: { heading: 'Oswald' } }).typography, undefined, "the Brand kit's fonts win");
});

/* ── The rules on every built site ─────────────────────────────────────── */

test('deterministic: the same website and answers make the same site; another seed is another style', () => {
  const a = build(LAWN, { owner: OWNER });
  const b = build(LAWN, { owner: OWNER });
  assert.deepEqual(a.t.blocksByPage, b.t.blocksByPage);
  assert.deepEqual(a.site, b.site);
  assert.equal(JSON.stringify(a.site), JSON.stringify(b.site));
  const c = build(LAWN, { owner: OWNER, seed: 7 });
  const d = build(LAWN, { owner: OWNER, seed: 7 });
  assert.deepEqual(c.t.picks, d.t.picks);
  assert.notDeepEqual(a.t.picks.map((p) => p.variant), c.t.picks.map((p) => p.variant));
  assert.deepEqual(seededOrder(8, 1, 'k'), seededOrder(8, 1, 'k'));
  assert.equal(hashOf('abc'), hashOf('abc'));
});

const BUSINESSES = [LAWN, CLEAN, ROOF, HVAC, PLUMB, ELEC, BARE('Lawn care', 'Mowing'), BARE('Cleaning', 'Office cleaning'), BARE('Roofing', 'Roof repair'),
  BARE('HVAC', 'Furnace repair'), BARE('Plumbing', 'Drain cleaning'), BARE('Electrical', 'Outlet repair'),
  { ...LAWN, phone: '', email: '', serviceArea: null, addressParts: null, foundedYear: null, licenses: '', differentiators: '', hoursLine: '', brandVoice: 'bold' }];
const PAGES = ['home', 'services', 'about', 'contact', 'service-area', 'blog'];

test('never a {variable} left, never a review, never an em dash, never a sentence twice: 6 industries x 4 looks x 3 seeds x 13 answer sets', () => {
  let sites = 0;
  for (const business of BUSINESSES) {
    for (const look of LOOK_IDS) {
      for (const seed of [1, 2, 3]) {
        const { site, t } = build(business, { look, seed, pages: PAGES });
        assert.ok(t, `${business.name} has a template`);
        const text = allText(site);
        assert.doesNotMatch(text, /[{}]|\[\[|\]\]/, `${business.name} ${look} ${seed}`);
        assert.doesNotMatch(text, /[—–]/);
        assert.doesNotMatch(text, REVIEW_RE, `${business.name} ${look} ${seed}: review words`);
        assert.doesNotMatch(text, /\btenant|\bcredits?\b/i);
        for (const p of site.pages) for (const s of p.sections) for (const c of s.columns) for (const w of c.widgets) assert.notEqual(w.type, 'testimonial');
        const content = checkContent(site);
        assert.deepEqual(content.problems, [], `${business.name} ${look} ${seed}`);
        assert.deepEqual(repeatedSentences(site), [], `${business.name} ${look} ${seed}`);
        assert.ok(content.grade == null || content.grade <= 9, `reading grade ${content.grade}`);
        // Every page has its one main heading and its words.
        for (const p of site.pages) assert.ok(p.sections.length, `${p.title} has sections`);
        sites += 1;
      }
    }
  }
  assert.equal(sites, BUSINESSES.length * LOOK_IDS.length * 3);
});

test('a sentence whose facts are missing is dropped: a bare business says nothing it did not give', () => {
  const { site } = build(BARE('Lawn care', 'Mowing'), { pages: PAGES });
  const text = allText(site);
  assert.doesNotMatch(text, /\d+ years\b/i, 'no years in business');
  assert.doesNotMatch(text, /\bsince \d{4}/i);
  assert.doesNotMatch(text, /\(\d{3}\)/, 'no phone number');
  assert.doesNotMatch(text, /@/, 'no email');
  assert.doesNotMatch(text, /licens/i, 'no license words');
  assert.doesNotMatch(text, /Ankeny|Iowa/);
  assert.match(text, /Acme Co/);
  // ...and with the facts, they are said.
  const full = allText(build(LAWN, { pages: PAGES }).site);
  assert.match(full, /\(515\) 555-0142/);
  assert.match(full, /Ankeny/);
});

test('the blocks are the emitters\' own shape: hero, services and CTA pass their validators; FAQs have 3 to 6 questions', () => {
  const { t } = build(LAWN, { pages: PAGES });
  let checked = 0;
  for (const list of Object.values(t.blocksByPage)) {
    for (const { kind, block } of list) {
      if (kind === 'faq') {
        // The FAQ emitter asks its model for 6 to 8; the library only asks what the business can answer.
        assert.ok(block.faqs.length >= 3 && block.faqs.length <= 6 && block.faqs.every((f) => f.question && f.answer));
        continue;
      }
      if (!['hero', 'services', 'cta'].includes(kind)) continue;
      const v = getEmitter(kind).validate(block);
      assert.ok(v.ok, `${kind}: ${v.error?.message}`);
      checked += 1;
    }
  }
  assert.ok(checked >= 6);
});

test('the three library sections draw as Website Studio sections with Studio widgets only', () => {
  const ctx = { n: idMaker('home'), pageKind: 'home', bands: bandsFor('classic', '@white') };
  const why = blockToStudioSections('why_us', { headline: 'Why us', subheadline: '', points: [{ title: 'A', description: 'a.' }, { title: 'B', description: 'b.' }, { title: 'C', description: 'c.' }] }, ctx);
  const steps = blockToStudioSections('process', { headline: 'How it works', subheadline: '', steps: [{ title: 'Ask', description: 'a.' }, { title: 'Plan', description: 'b.' }, { title: 'Do', description: 'c.' }] }, ctx);
  const area = blockToStudioSections('service_areas', { headline: 'Where we work', body: 'We work in Ankeny.', places: ['Ankeny', 'Altoona'] }, ctx);
  const types = new Set([...why, ...steps, ...area].flatMap((s) => s.columns.flatMap((c) => c.widgets.map((w) => w.type))));
  assert.deepEqual([...types].sort(), ['heading', 'icon-box', 'icon-list', 'text']);
  assert.equal(steps[1].columns[0].widgets[0].content.title, '1. Ask');
});

test('the Free page cap holds on the template path (home and contact first)', () => {
  const { site, plan } = build(LAWN, { pages: ['home', 'services', 'about', 'contact', 'service-area'], limit: 5 });
  assert.equal(plan.length, 5);
  assert.equal(site.pages.length, 5);
  assert.ok(site.pages.some((p) => p.id === 'home') && site.pages.some((p) => p.id === 'contact'));
});

test("IDA Basic's on-brand grade: the sample lawn care site passes every check", () => {
  const { site, t } = build(LAWN, { owner: OWNER, pages: PAGES });
  const g = t.grade(site);
  assert.deepEqual(g.checks.filter((c) => !c.pass), []);
  assert.equal(g.score, 100);
  assert.ok(readingGrade('We mow lawns. We trim edges.') < 5);
});

/* ── The setting ───────────────────────────────────────────────────────── */

test('the setting is off unless it says otherwise; free means ARION Free websites only', () => {
  assert.equal(settingFrom({}), 'off');
  assert.equal(settingFrom({ ARION_TEMPLATE_CONTENT: 'yes' }), 'off');
  assert.equal(settingFrom({ ARION_TEMPLATE_CONTENT: 'Free' }), 'free');
  assert.equal(templatePathOn({ setting: 'off', site: SITE }), false);
  assert.equal(templatePathOn({ setting: 'free', site: SITE }), true);
  assert.equal(templatePathOn({ setting: 'free', site: { ...SITE, free_site: 0, arion_tier: 'standard' } }), false);
  assert.equal(templatePathOn({ setting: 'free_standard', site: { ...SITE, free_site: 0 }, tier: 'standard' }), true);
  assert.equal(templatePathOn({ setting: 'free_standard', site: { ...SITE, free_site: 0 }, tier: 'pro' }), false);
  assert.equal(templatePathOn({ setting: 'all', site: { ...SITE, free_site: 0 }, tier: 'business' }), true);
  assert.equal(pictureCapFrom({}), 0);
  assert.equal(pictureCapFrom({ ARION_TEMPLATE_PICTURE_CAP: '3' }), 3);
  assert.equal(pictureCapFrom({ ARION_TEMPLATE_PICTURE_CAP: '50' }), 6);
});

/* ── The build: no AI call writes a word ───────────────────────────────── */

function fakeDeps(over = {}) {
  const saves = [];
  const progress = [];
  const calls = { emitter: 0, pictures: [] };
  return {
    saves, progress, calls,
    store: { saveProgress: async (_p, _id, x) => { progress.push(JSON.parse(JSON.stringify(x))); } },
    callEmitter: async ({ kind }) => { calls.emitter += 1; const e = getEmitter(kind); return { ok: true, block: e.validate(e.example).data, costUsd: 0.004 }; },
    saveBusiness: async () => {}, saveBrand: async () => {},
    setUpAddress: async () => ({ url: 'http://127.0.0.1:5190/__site/summit/', note: 'summit.idasites.com' }),
    makePictures: async (_t, slots) => { calls.pictures.push(slots.length); return { pictures: {}, problems: [], skipped: null }; },
    putDesign: async (_p, d) => saves.push(JSON.parse(d.text)),
    keepPrevious: async () => null,
    ...over,
  };
}
const INPUTS = { business: LAWN, brand: { colors: COLORS }, look: 'classic', pages: ['home', 'services', 'about', 'contact', 'service-area'], siteType: 'static', address: { kind: 'free', label: 'summitlawn' }, tier: 'lite', pageLimit: 5 };

test('setting on: every page is written from the library, no model is called, the writing costs $0', async () => {
  const deps = fakeDeps({ templateSetting: 'free' });
  const r = await runBuild({ pool: {}, build: { build_id: 't1', steps: [], created_at: '2026-11-11T12:00:00Z' }, site: SITE, inputs: INPUTS }, deps);
  assert.ok(r.ok, r.error);
  assert.equal(deps.calls.emitter, 0, 'no emitter (model) call');
  assert.deepEqual(deps.calls.pictures, [], 'no AI pictures by default');
  assert.equal(r.result.aiCost.path, 'template');
  assert.equal(r.result.aiCost.writingUsd, 0);
  assert.equal(r.result.aiCost.usd, 0);
  assert.equal(r.result.content.source, 'template');
  assert.equal(r.result.content.industry, 'lawn-care');
  assert.equal(r.result.content.grade.score, 100);
  const site = deps.saves[0];
  assert.equal(site.schema, 'ia-design-site');
  assert.ok(site.pages.length <= 5, 'the Free page cap');
  assert.ok(site.settings.typography && site.settings.buttons, "the theme's fonts and buttons are the site's");
  assert.equal(site.settings.colors[0].value, '#14532D', "the Brand kit's colors");
  assert.doesNotMatch(JSON.stringify(site), /[{]\s*[a-z_]+\s*[}]/);
  const pics = r.result && deps.progress.at(-1).steps.find((s) => s.id === 'pictures');
  assert.equal(pics.note, 'Drawn stand-ins until you add your own photos in Website Studio.');
});

test('the template build makes AI pictures only up to the cap', async () => {
  const deps = fakeDeps({ templateSetting: 'free', templatePictureCap: 2 });
  const r = await runBuild({ pool: {}, build: { build_id: 't2', steps: [] }, site: SITE, inputs: INPUTS }, deps);
  assert.ok(r.ok, r.error);
  assert.deepEqual(deps.calls.pictures, [2]);
});

test('setting off, a paid plan under "free", or an industry the library does not have: the build writes with AI as before', async () => {
  const off = fakeDeps();
  const r1 = await runBuild({ pool: {}, build: { build_id: 'a1', steps: [] }, site: SITE, inputs: INPUTS }, off);
  assert.ok(r1.ok);
  assert.ok(off.calls.emitter > 0);
  assert.equal(r1.result.aiCost.path, 'ai');
  assert.equal(r1.result.content.source, 'ai');
  const paid = fakeDeps({ templateSetting: 'free' });
  await runBuild({ pool: {}, build: { build_id: 'a2', steps: [] }, site: { ...SITE, free_site: 0, arion_tier: 'standard' }, inputs: { ...INPUTS, tier: 'standard' } }, paid);
  assert.ok(paid.calls.emitter > 0);
  const other = fakeDeps({ templateSetting: 'all' });
  const r3 = await runBuild({ pool: {}, build: { build_id: 'a3', steps: [] }, site: SITE, inputs: { ...INPUTS, business: { name: 'IA Game Lab', industry: 'Board games', services: ['board game retail'] } } }, other);
  assert.ok(r3.ok);
  assert.ok(other.calls.emitter > 0);
});

test('a library that cannot be read never fails a build: it writes with AI', async () => {
  const deps = fakeDeps({ templateSetting: 'all', templateLibrary: { get industries() { throw new Error('bad library'); }, themes: [], version: 'x' } });
  const r = await runBuild({ pool: {}, build: { build_id: 'a4', steps: [] }, site: SITE, inputs: INPUTS }, deps);
  assert.ok(r.ok, r.error);
  assert.ok(deps.calls.emitter > 0);
});

test('two services of the same kind never share a sentence side by side; a long service name on Home and Services is not a repeat (16 Nov 2026)', () => {
  const business = { name: 'Acme Lawn', industry: 'Lawn care', services: ['Spring cleanup', 'Fall leaf cleanup', 'Weekly lawn mowing service'] };
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const { site, t } = build(business, { seed, pages: ['home', 'services', 'about', 'contact'] });
    for (const list of Object.values(t.blocksByPage)) {
      for (const { kind, block } of list) {
        if (kind !== 'services') continue;
        const seen = new Set();
        for (const card of block.services) for (const s of card.description.split(/(?<=[.!?])\s+/).filter(Boolean)) {
          assert.ok(!seen.has(s), `seed ${seed}: "${s}" on two cards`);
          seen.add(s);
        }
      }
    }
    assert.deepEqual(repeatedSentences(site), [], `seed ${seed}`);
  }
});

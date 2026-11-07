// test/ai-website-studio-adapter.test.mjs — AI website in minutes (approved
// mockup 6 Nov 2026), step 1: every emitter's block becomes Website Studio
// sections, the looks draw in the brand's colors, Bold's accents come from the
// brand colors, and the build saves a Studio site (never Elementor).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { getEmitter } from '../lib/websiteBuilder/emitterRegistry.js';
import {
  blockToStudioSections, buildStudioSite, pagePlan, standInsOf, formFieldOf, inkTokenFor, studioIcon, idMaker, bandsFor, hrefOrContact,
} from '../lib/websiteBuilder/studioAdapter.js';
import {
  suggestAccents, contrast, hueDistance, hexToHsl, suggestBrandFor, hasBrandColors, looksFor, lookOfTheme, LOOKS, globalColorsFor,
  ACCENT_MIN_CONTRAST_ON_WHITE,
} from '../lib/websiteBuilder/looks.js';
import { runBuild, stepsFor, checkSite } from '../lib/websiteBuilder/studioBuild.js';
import { emitterStubBlock } from '../lib/websiteBuilder/aiDevStub.js';

const KINDS = ['hero', 'services', 'about', 'testimonials', 'faq', 'gallery', 'contact', 'cta'];

/** The widget types Website Studio has (Portal src/design/widgets/*), the ones the adapter may write. */
const STUDIO_TYPES = new Set(['map', 'heading', 'text', 'button', 'buttons', 'image', 'icon-box', 'icon-list', 'testimonial', 'accordion', 'gallery', 'form', 'cta', 'site-logo', 'site-title', 'nav-menu', 'phone-hours', 'social-icons', 'posts']);
const ID_OK = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const TOKEN_OK = /^@(primary|secondary|brand-accent|brand-text|action|on-action|accent|accent-2|text|muted|bg|surface|border|white|transparent|g[1-8])$/;

/** What Portal src/design/schema.ts validateDoc checks, as far as the adapter can break it. */
function problemsOf(sections) {
  const out = [];
  const ids = new Set();
  const id = (v, where) => { if (typeof v !== 'string' || !ID_OK.test(v)) out.push(`${where}: bad id ${v}`); else if (ids.has(v)) out.push(`${where}: id ${v} twice`); else ids.add(v); };
  const colors = (style, where) => {
    for (const dev of ['base', 'tablet', 'phone']) {
      const p = style?.[dev];
      if (!p) continue;
      for (const k of ['color', 'background']) if (p[k] !== undefined && !TOKEN_OK.test(p[k])) out.push(`${where}: ${k} ${p[k]} is not a token`);
      if (p.gradient) for (const k of ['from', 'to']) if (!TOKEN_OK.test(p.gradient[k])) out.push(`${where}: gradient ${p.gradient[k]}`);
    }
  };
  sections.forEach((s, si) => {
    id(s.id, `section ${si}`);
    colors(s.style, `section ${s.id}`);
    if (!Array.isArray(s.columns) || !s.columns.length) out.push(`section ${s.id}: no columns`);
    for (const c of s.columns || []) {
      id(c.id, `column of ${s.id}`);
      for (const w of c.widgets || []) {
        id(w.id, `widget in ${c.id}`);
        if (!STUDIO_TYPES.has(w.type)) out.push(`${w.id}: unknown type ${w.type}`);
        if (!w.content || typeof w.content !== 'object') out.push(`${w.id}: no content`);
        for (const k of Object.keys(w.content || {})) if (['style', 'color', 'background'].includes(k)) out.push(`${w.id}: look in content`);
        colors(w.style, w.id);
      }
    }
  });
  return out;
}

const COLORS = { primary: '#14532D', secondary: '#F59E0B', accent: '#F8FAF5' };

function ctxFor(pageKind = 'home', lookId = 'classic') {
  return { n: idMaker(pageKind), pageKind, bands: bandsFor(lookId, inkTokenFor(COLORS.primary)), colors: COLORS, contact: { phone: '515-555-0142', email: 'hello@summitlawn.com' }, pictures: {}, servicePages: [{ title: 'Deep Plant Cleaning', href: '/services/deep-plant-cleaning/' }] };
}

for (const kind of KINDS) {
  test(`the ${kind} emitter's block becomes valid Website Studio sections`, () => {
    const emitter = getEmitter(kind);
    assert.ok(emitter?.example, `${kind} has an example block`);
    const v = emitter.validate(emitter.example);
    assert.ok(v.ok, `${kind} example validates`);
    const sections = blockToStudioSections(kind, v.data, ctxFor(kind === 'faq' ? 'services' : 'home'));
    assert.ok(sections.length >= 1);
    assert.deepEqual(problemsOf(sections), []);
    const text = JSON.stringify(sections);
    // The emitter's words are in the section, and nothing Elementor is.
    const first = v.data.headline;
    assert.ok(text.includes(JSON.stringify(first).slice(1, -1)), `${kind} keeps its headline`);
    assert.doesNotMatch(text, /elType|elementor|widgetType/);
  });
}

test('each emitter lands in its own widgets', () => {
  const ex = (k) => getEmitter(k).validate(getEmitter(k).example).data;
  const types = (k, pageKind = 'home') => blockToStudioSections(k, ex(k), ctxFor(pageKind)).flatMap((s) => s.columns.flatMap((c) => c.widgets.map((w) => w.type)));
  assert.deepEqual(types('hero').slice(0, 3), ['heading', 'text', 'button']);
  assert.equal(types('services').filter((t) => t === 'icon-box').length, ex('services').services.length);
  assert.ok(types('about').includes('image'));
  assert.equal(types('testimonials').filter((t) => t === 'testimonial').length, ex('testimonials').testimonials.length);
  assert.ok(types('faq', 'services').includes('accordion'));
  assert.ok(types('gallery').includes('gallery'));
  assert.ok(types('contact').includes('form'));
  assert.ok(types('cta').some((t) => t === 'buttons' || t === 'button'));
});

test('the hero is the page\'s one main heading; the FAQ is marked for search engines', () => {
  const hero = blockToStudioSections('hero', getEmitter('hero').example, ctxFor());
  assert.equal(hero[0].columns[0].widgets[0].options.level, 'h1');
  const faq = blockToStudioSections('faq', getEmitter('faq').example, ctxFor('services'));
  const acc = faq[0].columns[0].widgets.find((w) => w.type === 'accordion');
  assert.equal(acc.options.faq, true);
  assert.equal(acc.content.items.length, getEmitter('faq').example.faqs.length);
});

test('a service card links to its own page; the contact form posts as a contact form with an email field', () => {
  const s = blockToStudioSections('services', getEmitter('services').example, ctxFor());
  const card = s[1].columns[0].widgets[0];
  assert.equal(card.content.link.href, '/services/deep-plant-cleaning/');
  const c = blockToStudioSections('contact', getEmitter('contact').example, ctxFor());
  const form = c[0].columns[1].widgets[0];
  assert.equal(form.type, 'form');
  assert.equal(form.content.purpose, 'contact');
  assert.ok(form.content.fields.some((f) => f.kind === 'email' && f.required));
  assert.equal(formFieldOf('Phone', 0).kind, 'tel');
  assert.equal(formFieldOf('Notes', 0).kind, 'textarea');
  assert.equal(formFieldOf('Email address', 0).name, 'email');
  // The business's own phone wins over what the emitter made up.
  const list = c[0].columns[0].widgets.find((w) => w.type === 'icon-list');
  assert.equal(list.content.items[0].text, '515-555-0142');
  assert.ok(!JSON.stringify(list).includes('(319) 555-0142'));
});

test('pictures: the owner\'s own when given, else a marked stand-in; the emitter\'s stock links are never published', () => {
  const g = blockToStudioSections('gallery', getEmitter('gallery').example, ctxFor());
  const gal = g[0].columns[0].widgets.find((w) => w.type === 'gallery');
  assert.ok(gal.ext.standIn);
  assert.ok(gal.content.images.every((i) => i.image.src.startsWith('data:image/svg+xml;base64,') && i.image.origin === 'ai'));
  assert.doesNotMatch(JSON.stringify(g), /unsplash|placeholder\.com/);
  const own = { ...ctxFor(), pictures: { about: { src: 'https://cdn.example/crew.jpg', alt: 'Our crew', assetId: 'a1' } } };
  const a = blockToStudioSections('about', getEmitter('about').example, own);
  const img = a[0].columns[1].widgets[0];
  assert.equal(img.content.image.src, 'https://cdn.example/crew.jpg');
  assert.equal(img.ext, undefined);
});

test('a #contact link goes to the Contact page; an unknown kind refuses', () => {
  assert.equal(hrefOrContact('#contact'), '/contact/');
  assert.equal(hrefOrContact('tel:+15155550142'), 'tel:+15155550142');
  assert.throws(() => blockToStudioSections('slider', {}, ctxFor()), /No Website Studio layout/);
});

test('icons map to the Studio\'s own icons', () => {
  assert.equal(studioIcon('envelope'), 'mail');
  assert.equal(studioIcon('leaf'), 'leaf');
  assert.equal(studioIcon('nonsense'), 'check');
});

/* ── The page plan (step D) ───────────────────────────────────────────── */

test('the page plan: Home, Services with one page each, About, Contact last; Home and Contact always', () => {
  const plan = pagePlan({ services: ['Weekly mowing', 'Spring and fall cleanup', 'Landscape design', 'Snow removal'] });
  assert.deepEqual(plan.map((p) => p.id), ['home', 'services', 'service-weekly-mowing', 'service-spring-and-fall-cleanup', 'service-landscape-design', 'service-snow-removal', 'about', 'contact']);
  assert.equal(plan[0].href, '/');
  assert.equal(plan[2].href, '/services/weekly-mowing/');
  assert.equal(plan[2].parent, 'services');
  // No made-up reviews (6 Nov 2026): a Reviews page only with a real reviews address.
  const few = pagePlan({ picked: ['about', 'reviews'], services: [] });
  assert.deepEqual(few.map((p) => p.id), ['home', 'about', 'contact']);
  const real = pagePlan({ picked: ['about', 'reviews'], services: [], reviewsUrl: 'https://g.page/r/abc' });
  assert.deepEqual(real.map((p) => p.id), ['home', 'about', 'reviews', 'contact']);
  // Service names read as titles in the menu and on their pages.
  assert.equal(pagePlan({ services: ['board game retail'] })[2].title, 'Board Game Retail');
});

/* ── The whole site ───────────────────────────────────────────────────── */

function blocksFor(plan) {
  const ex = (k) => getEmitter(k).validate(getEmitter(k).example).data;
  const by = {};
  const BL = { home: ['hero', 'services', 'testimonials', 'cta'], services: ['hero', 'services', 'faq', 'cta'], about: ['hero', 'about', 'testimonials', 'cta'], contact: ['hero', 'contact'] };
  for (const p of plan) by[p.id] = (BL[p.kind] || []).map((kind) => ({ kind, block: ex(kind) }));
  return by;
}

test('the site is a Website Studio site: pages, a Main header and a Main footer on the entire site, the brand\'s global colors', () => {
  const plan = pagePlan({ services: ['Deep Plant Cleaning', 'Warehouse Floor Care'] });
  const site = buildStudioSite({ name: 'Summit Lawn', lookId: 'bold', colors: COLORS, accents: suggestAccents(COLORS), plan, blocksByPage: blocksFor(plan), contact: { phone: '515-555-0142' }, social: [{ network: 'facebook', href: 'https://facebook.com/summit' }], siteId: 'A0000001-0000-0000-0000-000000000001' });
  assert.equal(site.schema, 'ia-design-site');
  assert.deepEqual(site.pages.map((p) => p.title), ['Home', 'Services', 'Deep Plant Cleaning', 'Warehouse Floor Care', 'About', 'Contact']);
  assert.deepEqual(site.parts.map((p) => [p.id, p.kind, p.name, p.rules[0].place]), [['main-header', 'header', 'Main header', 'site'], ['main-footer', 'footer', 'Main footer', 'site']]);
  assert.deepEqual(site.header, []);
  assert.equal(site.theme.preset, 'bold');
  assert.equal(site.theme.useBrandColors, true);
  assert.deepEqual(site.settings.colors.map((c) => c.name), ['Main color', 'Second color', 'Accent', 'Accent 2', 'Accent 3']);
  for (const p of site.pages) {
    assert.equal(p.schema, 'ia-design');
    assert.ok(ID_OK.test(p.id));
    assert.deepEqual(problemsOf(p.sections), [], p.title);
    assert.ok(p.meta.title.length <= 60);
  }
  for (const part of site.parts) assert.deepEqual(problemsOf(part.sections), [], part.name);
  // The menu lists the service pages under Services.
  const menu = site.parts[0].sections.at(-1).columns[1].widgets[0];
  const services = menu.content.items.find((i) => i.label === 'Services');
  assert.deepEqual(services.children.map((c) => c.label), ['Deep Plant Cleaning', 'Warehouse Floor Care']);
  // A service page is written from its card on the Services page.
  const svc = site.pages.find((p) => p.title === 'Deep Plant Cleaning');
  assert.match(JSON.stringify(svc), /Scheduled overnight crews scrub/);
  // Sample reviews are marked as stand-ins, with the pictures.
  assert.ok(standInsOf(site).some((s) => s.what === 'review'));
  assert.ok(standInsOf(site).some((s) => s.what === 'picture'));
  // The same input makes the same site.
  const again = buildStudioSite({ name: 'Summit Lawn', lookId: 'bold', colors: COLORS, accents: suggestAccents(COLORS), plan, blocksByPage: blocksFor(plan), contact: { phone: '515-555-0142' }, social: [{ network: 'facebook', href: 'https://facebook.com/summit' }], siteId: 'A0000001-0000-0000-0000-000000000001' });
  assert.equal(JSON.stringify(again), JSON.stringify(site));
});

test('every look is drawn in the brand colors: bands use the brand tokens, Classic fills the top with the main color', () => {
  const plan = pagePlan({ services: [] });
  for (const look of LOOKS) {
    const site = buildStudioSite({ name: 'X', lookId: look.id, colors: COLORS, accents: suggestAccents(COLORS), plan, blocksByPage: blocksFor(plan) });
    assert.deepEqual(site.theme, look.theme);
    assert.equal(lookOfTheme(site.theme), look.id);
  }
  const classic = buildStudioSite({ name: 'X', lookId: 'classic', colors: COLORS, plan, blocksByPage: blocksFor(plan) });
  assert.equal(classic.pages[0].sections[0].style.base.background, '@primary');
  assert.equal(classic.settings.colors.length, 3, 'Classic adds no accents');
  const bold = buildStudioSite({ name: 'X', lookId: 'bold', colors: COLORS, accents: ['#0369A1', '#C2410C'], plan, blocksByPage: blocksFor(plan) });
  assert.equal(bold.pages[0].sections[0].style.base.gradient.to, '@g4');
  assert.equal(bold.settings.colors[3].value, '#0369A1');
});

test('words on the main color: white when it reads, else the brand text color', () => {
  assert.equal(inkTokenFor('#14532D'), '@white');
  assert.equal(inkTokenFor('#FDE68A'), '@brand-text');
});

/* ── Accent colors (pure color math) ──────────────────────────────────── */

test('accents stay in the brand family: two, near a brand hue (never the complement), not a brand color again, white words read on them, the same every time', () => {
  const brands = [COLORS, { primary: '#2F6F4F', secondary: '#E8B54D' }, { primary: '#1E3A8A', secondary: '#F97316' }, { primary: '#0F172A', secondary: '#475569' }, { primary: '#DC2626' }, { primary: '#FDE68A', secondary: '#7C3AED' }];
  for (const b of brands) {
    const a = suggestAccents(b, 2);
    assert.equal(a.length, 2, JSON.stringify(b));
    const brandHsl = [b.primary, b.secondary, b.accent].filter(Boolean).map(hexToHsl);
    const chromatic = brandHsl.filter((h) => h[1] >= 0.15 && h[2] > 0.08 && h[2] < 0.94);
    for (const hex of a) {
      assert.match(hex, /^#[0-9A-F]{6}$/);
      assert.ok(contrast(hex, '#FFFFFF') >= ACCENT_MIN_CONTRAST_ON_WHITE, `${hex} on white`);
      const h = hexToHsl(hex);
      if (chromatic.length) assert.ok(chromatic.some((c) => hueDistance(c[0], h[0]) <= 36), `${hex} stays near a brand hue of ${JSON.stringify(b)}`);
      assert.ok(![b.primary, b.secondary, b.accent].filter(Boolean).map((x) => x.toUpperCase()).includes(hex));
    }
    assert.notEqual(a[0], a[1]);
    assert.deepEqual(suggestAccents(b, 2), a);
  }
  // Summit's green and gold (the walk, 6 Nov): no magenta, no purple.
  for (const hex of suggestAccents({ primary: '#2F6F4F', secondary: '#E8B54D' }, 2)) {
    const h = hexToHsl(hex)[0];
    assert.ok(!(h > 250 && h < 345), `${hex} is not magenta or purple`);
  }
});

test('hue distance goes the short way round', () => {
  assert.equal(hueDistance(350, 10), 20);
  assert.equal(hueDistance(0, 180), 180);
});

test('no brand: colors and fonts suggested for the kind of business; a kit with the neutral colors has no brand', () => {
  const lawn = suggestBrandFor({ industry: 'Lawn care and landscaping' });
  assert.equal(lawn.colors.primary, '#14532D');
  assert.equal(lawn.because, 'outdoor work');
  assert.ok(suggestBrandFor({ businessKind: 'professional_services' }).fonts.heading);
  assert.equal(suggestBrandFor({}).because, 'a local business');
  // "Lawn" is not "law": a lawn care business is not drawn as a law firm.
  assert.equal(suggestBrandFor({ industry: 'Lawn care' }).because, 'outdoor work');
  assert.equal(suggestBrandFor({ industry: 'Family law firm' }).because, 'professional services');
  assert.equal(hasBrandColors({ colours: { primary: '#0F172A', secondary: '#475569', accent: '#334155' } }), false);
  assert.equal(hasBrandColors({ colours: { primary: '#14532D', secondary: '#F59E0B', accent: '#334155' }, sources: { primary: 'tenant' } }), true);
  assert.equal(hasBrandColors({ colours: { primary: '#14532D' }, sources: { primary: 'default' } }), false);
});

test('step C: four looks in the brand colors; only Bold carries accents; global colors are named', () => {
  const l = looksFor(COLORS);
  assert.deepEqual(l.map((x) => x.name), ['Classic', 'Bold', 'Modern', 'Minimal']);
  assert.ok(l.every((x) => x.colors.primary === '#14532D'));
  assert.deepEqual(l.map((x) => x.accents.length), [0, 2, 0, 0]);
  assert.deepEqual(globalColorsFor(COLORS, ['#000000']).map((c) => c.token), ['@g1', '@g2', '@g3', '@g4']);
});

/* ── The build ────────────────────────────────────────────────────────── */

function fakeDeps(over = {}) {
  const saves = [];
  const progress = [];
  return {
    saves, progress,
    store: { saveProgress: async (_p, id, x) => { progress.push(JSON.parse(JSON.stringify(x))); } },
    callEmitter: async ({ kind, opts }) => {
      assert.equal(opts.skipLibrary, true, 'the Studio build needs the block JSON, never a library Elementor tree');
      assert.equal(opts.skipElementor, true, 'no Elementor tree is made');
      const e = getEmitter(kind);
      return { ok: true, block: e.validate(e.example).data };
    },
    saveBusiness: async (t, b) => saves.push(['business', t, b.name]),
    saveBrand: async (t, b) => saves.push(['brand', t, b.colors.primary]),
    setUpAddress: async () => ({ url: 'http://127.0.0.1:5190/__site/summitlawn/', note: 'summitlawn.ia-dm.com' }),
    setUpWordpress: async () => ({ note: 'stubbed' }),
    makePictures: async (_t, slots) => ({ pictures: Object.fromEntries(slots.map((x) => [x.slot, { src: `https://lumen.example/${encodeURIComponent(x.slot)}.png`, alt: x.slot, assetId: `a-${x.slot}`, origin: 'ai' }])), problems: [], skipped: null }),
    putDesign: async (_p, d) => saves.push(['design', d.siteId, d.kind, JSON.parse(d.text).schema]),
    ...over,
  };
}

const SITE = { site_id: '11111111-1111-1111-1111-111111111111', tenant_id: 'a0000001-0000-0000-0000-000000000001', arion_tier: 'pro' };
const INPUTS = { business: { name: 'Summit Lawn', industry: 'Lawn care', services: ['Weekly mowing', 'Snow removal'], phone: '515-555-0142' }, brand: { colors: COLORS }, look: 'classic', pages: ['home', 'services', 'about', 'contact'], siteType: 'static', address: { kind: 'free', label: 'summitlawn.ia-dm.com' } };

test('the build saves the Business Profile and Brand kit back, writes every page, and saves a Studio design (kind create)', async () => {
  const deps = fakeDeps();
  const r = await runBuild({ pool: {}, build: { build_id: 'b1', steps: [] }, site: SITE, inputs: INPUTS }, deps);
  assert.ok(r.ok, r.error);
  assert.deepEqual(deps.saves.slice(0, 2), [['business', SITE.tenant_id, 'Summit Lawn'], ['brand', SITE.tenant_id, '#14532D']]);
  const design = deps.saves.find((s) => s[0] === 'design');
  assert.deepEqual(design, ['design', SITE.site_id, 'create', 'ia-design-site']);
  const last = deps.progress.at(-1);
  assert.equal(last.status, 'ready');
  assert.deepEqual(last.result.pages.map((p) => p.title), ['Home', 'Services', 'Weekly Mowing', 'Snow Removal', 'About', 'Contact']);
  assert.equal(last.steps.find((s) => s.id === 'services').label, 'Writing your Services pages (3 of 3)');
  assert.ok(last.steps.filter((s) => s.id !== 'publish').every((s) => s.state === 'done'));
  assert.equal(last.steps.find((s) => s.id === 'publish').state, 'working', 'the Portal publishes the preview');
  assert.ok(!last.steps.some((s) => s.id === 'wordpress'));
});

test('a WordPress (PHP) site has its WordPress step; a failed Home page fails the build with a plain reason', async () => {
  const wp = fakeDeps();
  let wpCalled = false;
  wp.setUpWordpress = async () => { wpCalled = true; return { note: 'IA plugin only' }; };
  const r1 = await runBuild({ pool: {}, build: { build_id: 'b2', steps: [] }, site: SITE, inputs: { ...INPUTS, siteType: 'wordpress' } }, wp);
  assert.ok(r1.ok);
  assert.ok(wpCalled);
  const bad = fakeDeps({ callEmitter: async () => ({ ok: false, error: { message: 'model down' } }) });
  const r2 = await runBuild({ pool: {}, build: { build_id: 'b3', steps: [] }, site: SITE, inputs: INPUTS }, bad);
  assert.equal(r2.ok, false);
  assert.match(r2.error, /Home page could not be written/);
  assert.equal(bad.progress.at(-1).status, 'failed');
  assert.ok(!bad.saves.some((s) => s[0] === 'design'), 'nothing is saved over the design');
});

test('a Business Profile that cannot be saved is said on the step; the build goes on', async () => {
  const deps = fakeDeps({ saveBusiness: async () => { throw new Error('platform-api down'); } });
  const r = await runBuild({ pool: {}, build: { build_id: 'b4', steps: [] }, site: SITE, inputs: INPUTS }, deps);
  assert.ok(r.ok);
  assert.match(deps.progress.at(-1).steps[0].note, /Business Profile could not be saved: platform-api down/);
});

test('the steps read as the mockup: brand, address, Home, Services (n), About and Contact, header and footer, check, preview', () => {
  const s = stepsFor({ siteType: 'static', plan: pagePlan({ services: ['A', 'B', 'C', 'D'] }), addressLabel: 'summitlawn.ia-dm.com' });
  assert.deepEqual(s.map((x) => x.label), [
    'Saving your brand kit', 'Setting up your address (summitlawn.ia-dm.com)', 'Writing your Home page', 'Writing your Services pages (0 of 5)',
    'Writing About and Contact', 'Making your pictures (stand-ins until you add your own)', 'Making your header and footer', 'Checking every page (search score, speed)', 'Publishing a preview',
  ]);
});

test('the check finds a page with no main heading', () => {
  const r = checkSite({ pages: [{ title: 'A', meta: { title: 'A', description: 'd' }, sections: [{ columns: [{ widgets: [] }] }] }] });
  assert.deepEqual(r.problems.map((p) => p.problem), ['no main heading']);
});

/* ── The dev seam ─────────────────────────────────────────────────────── */

test('the dev stand-in writes a block every emitter accepts, with the business\'s own name and services', () => {
  const brand = { business_name: 'Summit Lawn', services: ['Weekly mowing', 'Snow removal'], location: 'Des Moines' };
  for (const kind of KINDS) {
    const e = getEmitter(kind);
    const block = emitterStubBlock(kind, e, brand);
    const v = e.validate(block);
    assert.ok(v.ok, `${kind}: ${v.error?.message}`);
  }
  assert.match(emitterStubBlock('hero', getEmitter('hero'), brand).headline, /Summit Lawn/);
  assert.deepEqual(emitterStubBlock('services', getEmitter('services'), brand).services.map((s) => s.title), ['Weekly mowing', 'Snow removal']);
});

/* ── Templates and AI pictures (Brandon 6 Nov: "pick the themes and templates based on their brand decisions, then write content and media with AI") ── */

import { picturePlan, makePictures, ownPictures } from '../lib/websiteBuilder/buildPictures.js';

test('every page is built on a Website Studio page template; About has the team and area band; Contact the map', () => {
  const plan = pagePlan({ services: ['Mowing'] });
  const site = buildStudioSite({ name: 'Summit', lookId: 'classic', colors: COLORS, plan, blocksByPage: blocksFor(plan), contact: { address: '1 Main St, Ankeny, IA' }, team: [{ name: 'Ana', role: 'Crew lead' }], serviceArea: { cities: ['Ankeny'] } });
  assert.deepEqual(site.pages.map((p) => p.ext.template), ['page-home', 'page-services', 'page-services', 'page-about', 'page-contact']);
  const about = site.pages.find((p) => p.id === 'about');
  assert.ok(about.sections.some((s) => s.label === 'Team and area' && JSON.stringify(s).includes('Ana, Crew lead')));
  const contact = site.pages.find((p) => p.id === 'contact');
  assert.ok(contact.sections.some((s) => s.columns[0].widgets[0].type === 'map'));
  for (const p of site.pages) assert.deepEqual(problemsOf(p.sections), [], p.title);
});

test("AI pictures: the top of Home, About and each service; the owner's own photos first; AI ones marked as stand-ins", async () => {
  const plan = pagePlan({ services: ['Mowing', 'Snow removal'] });
  const slots = picturePlan({ business: { industry: 'Lawn care', serviceArea: { cities: ['Ankeny'] } }, plan, own: { about: { src: 'https://me/crew.jpg' } } });
  assert.deepEqual(slots.map((x) => x.slot), ['hero', 'service:mowing', 'service:snow removal']);
  assert.match(slots[0].prompt, /Lawn care at work in Ankeny/);
  const pictures = { hero: { src: 'https://lumen/h.png', alt: 'h', assetId: 'a1', origin: 'ai' }, 'service:mowing': { src: 'https://lumen/m.png', alt: 'm', origin: 'ai' }, ...ownPictures({ about: { src: 'https://me/crew.jpg', alt: 'Crew' } }) };
  const site = buildStudioSite({ name: 'Summit', lookId: 'classic', colors: COLORS, plan, blocksByPage: blocksFor(plan), pictures });
  const home = site.pages[0].sections[0];
  assert.equal(home.style.base.backgroundImage.src, 'https://lumen/h.png');
  assert.equal(home.style.base.backgroundImage.assetId, 'a1');
  assert.equal(home.ext.standIn, true);
  const mow = site.pages.find((p) => p.title === 'Mowing').sections[1].columns[1].widgets[0];
  assert.deepEqual([mow.content.image.src, mow.ext?.standIn], ['https://lumen/m.png', true]);
  const aboutImg = site.pages.find((p) => p.id === 'about').sections.find((s) => s.label === 'Our story').columns[1].widgets[0];
  assert.deepEqual([aboutImg.content.image.src, aboutImg.ext], ['https://me/crew.jpg', undefined], "the owner's photo is no stand-in");
});

test("pictures are made through LUMEN's Generate with AI door; on dev nothing is made; a failure is said", async () => {
  const slots = [{ slot: 'hero', prompt: 'x' }];
  const dev = await makePictures('t', slots, { env: { ARION_AI_DEV_STUB: '1', SQL_SERVER: 'localhost' } });
  assert.deepEqual([Object.keys(dev.pictures).length, !!dev.skipped], [0, true]);
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ data: { pictures: [{ slot: 'hero', url: 'https://lumen/h.png', assetId: 'a1' }, { slot: 'about', error: 'credits' }] } }), { status: 200 }); };
  const r = await makePictures('t', [...slots, { slot: 'about', prompt: 'y' }], { env: { LUMEN_API_BASE_URL: 'http://lumen', LUMEN_INTERNAL_SERVICE_TOKEN: 'tok', SQL_SERVER: 'prod' }, fetchImpl });
  assert.equal(calls[0].url, 'http://lumen/api/v1/internal/website-build/pictures');
  assert.equal(calls[0].init.headers['x-internal-token'], 'tok');
  assert.deepEqual(r.pictures.hero, { src: 'https://lumen/h.png', alt: 'hero', assetId: 'a1', origin: 'ai' });
  assert.deepEqual(r.problems, ['about: credits']);
  const none = await makePictures('t', slots, { env: { SQL_SERVER: 'prod' } });
  assert.match(none.problems[0], /LUMEN_API_BASE_URL/);
});

test('the build makes the pictures and they land on the pages', async () => {
  const deps = fakeDeps();
  let design = null;
  deps.putDesign = async (_p, d) => { design = JSON.parse(d.text); };
  const r = await runBuild({ pool: {}, build: { build_id: 'b9', steps: [] }, site: SITE, inputs: INPUTS }, deps);
  assert.ok(r.ok);
  assert.equal(design.pages[0].sections[0].style.base.backgroundImage.src, 'https://lumen.example/hero.png');
  assert.match(deps.progress.at(-1).steps.find((s) => s.id === 'pictures').note, /made with AI/);
});

// The phone header and menu (Brandon approved the mockup "Phone menu for AI-built websites" 6 Nov 2026: "Approved."):
// the Main header's Menu asks for the full-screen phone menu, and the header holds what that menu shows (the Portal reads
// the first Phone / hours, the first Button and the Site logo of the header: design/widgets/site.ts headerFactsOf).
// Mutation (run by hand, 6 Nov 2026): the phoneMenu option dropped from the header Menu -> this test fails.
test('the Main header\'s Menu asks for the phone menu (one row: logo, Call, Menu; the full-screen menu), the footer\'s does not; the header holds its phone, hours and button', () => {
  const plan = pagePlan({ services: ['Deep Plant Cleaning'] });
  const site = buildStudioSite({ name: 'IA Game Lab', lookId: 'classic', colors: COLORS, plan, blocksByPage: blocksFor(plan), contact: { phone: '712-249-7509', email: 'hi@example.com', hours: 'Mon to Fri, 8am to 5pm' }, siteId: 'games', ctaLabel: 'Get a free quote' });
  const widgets = (part) => part.sections.flatMap((s) => s.columns.flatMap((c) => c.widgets));
  const [header, footer] = site.parts;
  const menus = widgets(header).filter((x) => x.type === 'nav-menu');
  assert.equal(menus.length, 1);
  assert.equal(menus[0].options.phoneMenu, 'screen');
  assert.equal(menus[0].options.align, 'end', 'computers keep the menu on the right');
  assert.match(menus[0].id, /^hdr-menu-\d+$/, 'the id the Portal knows the AI header by (older sites without the option)');
  for (const m of widgets(footer).filter((x) => x.type === 'nav-menu')) assert.equal(m.options.phoneMenu, undefined, 'the footer menu stays a list');
  const ph = widgets(header).find((x) => x.type === 'phone-hours');
  assert.deepEqual([ph.content.phone, ph.content.hours], ['(712) 249-7509', 'Mon to Fri, 8am to 5pm']);
  const btn = widgets(header).find((x) => x.type === 'button');
  assert.deepEqual([btn.content.label, btn.content.link.href], ['Get a free quote', '/contact/']);
  assert.ok(widgets(header).some((x) => x.type === 'site-logo'));
  assert.equal(header.settings.sticky, true, 'the header stays at the top');
  // No phone and no hours: no top bar, so the phone menu has no Call button.
  const quiet = buildStudioSite({ name: 'IA Game Lab', lookId: 'classic', colors: COLORS, plan, blocksByPage: blocksFor(plan), contact: { email: 'hi@example.com' }, siteId: 'games' });
  assert.equal(widgets(quiet.parts[0]).some((x) => x.type === 'phone-hours'), false);
  assert.equal(widgets(quiet.parts[0]).find((x) => x.type === 'nav-menu').options.phoneMenu, 'screen');
});

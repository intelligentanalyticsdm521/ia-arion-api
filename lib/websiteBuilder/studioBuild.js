/**
 * lib/websiteBuilder/studioBuild.js — THE build behind "AI website in
 * minutes" (Brandon's approved mockup, 6 Nov 2026), the same for a business
 * buying ARION and for IA building it for a client.
 *
 *   brand      Saving your brand kit        the Business Profile and the Brand kit, saved back
 *   address    Setting up your address      the free address (and the host behind it), the domain when bought
 *   wordpress  Setting up WordPress         WordPress (PHP) sites only: the host and the IA plugin
 *   home       Writing your Home page       the emitters (Claude), unchanged, as Website Studio sections
 *   services   Writing your Services pages  the Services page, then one page per service from its card
 *   pages      Writing About and Contact    and the extra pages ticked in step D
 *   parts      Making your header and footer  Main header and Main footer (Brand & Layout)
 *   check      Checking every page          the search basics of every page
 *   publish    Publishing a preview         the Portal compiles the saved design and publishes it
 *                                           (POST .../publish-preview), as every Publish does
 *
 * The design is saved where Website Studio saves (arion.site_design via
 * lib/siteDesign/store.js putDesign, kind 'create'), so Website > Pages and
 * the Studio open what was built. Elementor is not used.
 *
 * Every outside call is a dependency (deps), so the whole build runs in the
 * tests on fakes and on dev on the stand-ins (aiDevStub for the writing,
 * hostingerStub for Hostinger).
 */

import { getEmitter } from './emitterRegistry.js';
import { buildStudioSite, pagePlan, PAGE_BLOCKS, standInsOf, serviceTitle } from './studioAdapter.js';
import { lookFor, suggestAccents } from './looks.js';
import { picturePlan, makePictures as makePicturesReal, ownPictures } from './buildPictures.js';

export const STEP_IDS = Object.freeze(['brand', 'address', 'wordpress', 'home', 'services', 'pages', 'pictures', 'parts', 'check', 'publish']);

/** The steps a build shows, with their words (no em dashes, plain). */
export function stepsFor({ siteType, plan, addressLabel }) {
  const has = (k) => plan.some((p) => p.kind === k);
  const servicePages = plan.filter((p) => p.kind === 'services' || p.kind === 'service').length;
  const others = plan.filter((p) => !['home', 'services', 'service'].includes(p.kind)).map((p) => p.title);
  const steps = [
    { id: 'brand', label: 'Saving your brand kit' },
    { id: 'address', label: `Setting up your address${addressLabel ? ` (${addressLabel})` : ''}` },
  ];
  if (siteType === 'wordpress') steps.push({ id: 'wordpress', label: 'Setting up WordPress with the IA plugin' });
  steps.push({ id: 'home', label: 'Writing your Home page' });
  if (has('services')) steps.push({ id: 'services', label: `Writing your Services pages (0 of ${servicePages})`, total: servicePages, done: 0 });
  if (others.length) steps.push({ id: 'pages', label: `Writing ${joinWords(others)}` });
  steps.push({ id: 'pictures', label: 'Making your pictures (stand-ins until you add your own)' });
  steps.push({ id: 'parts', label: 'Making your header and footer' });
  steps.push({ id: 'check', label: 'Checking every page (search score, speed)' });
  steps.push({ id: 'publish', label: 'Publishing a preview' });
  return steps.map((s) => ({ ...s, state: 'waiting' }));
}

export function joinWords(list) {
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** The words on an AI picture, for the people who cannot see it. */
export function altOf(slot, business = {}) {
  const what = business.industry || 'our work';
  if (slot === 'hero') return `${business.name || 'Our team'}: ${what}`;
  if (slot === 'about') return `The ${business.name || ''} team at work`.replace(/\s+/g, ' ');
  if (slot.startsWith('service:')) return `${slot.slice(8)} by ${business.name || 'our team'}`;
  return what;
}

/** Hero notes per page kind (onboardingDriver HERO_VARIANT, for Studio pages). */
const HERO_NOTES = {
  home: { variant_note: 'full-height marquee hero', background_style: 'solid' },
  services: { variant_note: 'short page-header hero (1-line headline + 1 sentence)', background_style: 'solid' },
  about: { variant_note: 'short page-header hero (1-line headline only)', background_style: 'solid' },
  contact: { variant_note: 'minimal greeting hero (1-line headline only, no CTA needed)', background_style: 'solid' },
  reviews: { variant_note: 'short page-header hero introducing customer reviews', background_style: 'solid' },
  'service-area': { variant_note: 'short page-header hero about the area this business serves', background_style: 'solid' },
  blog: { variant_note: 'short page-header hero for the blog (tips and news)', background_style: 'solid' },
};

/** The business as the emitters read it (the same shape as brandContext.loadBrandContext). */
export function brandForEmitters({ business = {}, brand = {}, look, tier }) {
  const area = business.serviceArea || {};
  const places = [...(area.cities || []), ...(area.states || [])].filter(Boolean);
  return {
    business_name: String(business.name || '').trim(),
    business_name_status: String(business.name || '').trim() ? 'set' : 'not_set',
    industry: business.industry || '',
    description: business.description || '',
    tagline: business.tagline || '',
    target_audience: business.targetAudience || '',
    services: (business.services || []).map((s) => serviceTitle(typeof s === 'string' ? s : s?.name || '')).filter(Boolean),
    brand_voice: business.brandVoice || 'friendly and plain-spoken',
    style_preference: lookFor(look).name.toLowerCase(),
    location: places.join(', ') || area.note || '',
    differentiators: business.differentiators || '',
    primary_color: brand.colors?.primary || null,
    secondary_color: brand.colors?.secondary || null,
    accent_color: brand.colors?.accent || null,
    logo_url: brand.logoUrl || null,
    font_family: brand.fonts?.heading || null,
    email: business.email || null,
    phone: business.phone || null,
    tier: String(tier || 'lite').toLowerCase(),
  };
}

/**
 * What every writing call of a build is held to (Brandon, production walk 6 Nov
 * 2026: invented reviews, an FAQ promising "2-3 weeks" and nationwide shipping,
 * a "Browse the shop" button with no shop; "If it produces a shit site then I
 * can't sell it"). callEmitter adds these to the prompt.
 */
export function siteRulesFor(plan, business, page) {
  const links = ['/', ...plan.filter((x) => x.href && x.href !== '/').map((x) => x.href)];
  return {
    business_name: String(business.name || '').trim(),
    links,
    phone: business.phone || null,
    email: business.email || null,
    ...(page?.kind === 'service' ? { service_focus: page.title } : {}),
  };
}

function contextFor(page, kind, business, plan) {
  const pageKind = page.kind;
  const rules = { site_rules: siteRulesFor(plan, business, page), shop_href: '/contact/', booking_href: '/contact/' };
  if (pageKind === 'service') {
    const name = page.title;
    if (kind === 'hero') return { ...rules, variant_note: `short page-header hero for the ${name} page (1-line headline about ${name} + 1 sentence)`, background_style: 'solid', cta_href: '/contact/' };
    if (kind === 'about') return { ...rules, variant_note: `what ${name} is, who it is for and how it works with this business, in 2-3 paragraphs; values are 3 short reasons to choose this business for ${name}` };
    if (kind === 'faq') return { ...rules, min_faqs: 4, max_faqs: 6, focus_topic: name };
    return rules;
  }
  if (kind === 'hero') return { ...rules, ...(HERO_NOTES[pageKind] || HERO_NOTES.services), cta_href: '/contact/' };
  if (kind === 'services' && pageKind === 'services') return { ...rules, variant_note: 'expanded services grid: each service gets a longer description (3-4 sentences); each card title is the service name exactly as given' };
  if (kind === 'services') return { ...rules, variant_note: 'each card title is the service name exactly as given' };
  if (kind === 'contact') return { ...rules, contact_channels: { email: business.email || null, phone: business.phone || null, address: business.address || null, socials: business.social || null } };
  if (kind === 'faq') return { ...rules, topic_seed: `${business.name || 'this business'}: ${business.industry || 'small business'}` };
  return rules;
}

/**
 * The search basics of every page (a title, a description, one main heading,
 * words on every picture). Pure. Speed is measured on the published page
 * (Website > Pages), not here.
 */
export function checkSite(site) {
  const problems = [];
  for (const p of site.pages) {
    const widgets = [];
    for (const s of p.sections) for (const c of s.columns) widgets.push(...c.widgets);
    const h1 = widgets.filter((x) => x.type === 'heading' && x.options?.level === 'h1').length;
    if (!p.meta?.title) problems.push({ page: p.title, problem: 'no search title' });
    if (!p.meta?.description) problems.push({ page: p.title, problem: 'no search description' });
    if (h1 !== 1) problems.push({ page: p.title, problem: h1 ? 'more than one main heading' : 'no main heading' });
    for (const x of widgets) if (x.type === 'image' && !String(x.content?.image?.alt || '').trim()) problems.push({ page: p.title, problem: 'a picture without words' });
  }
  return { pages: site.pages.length, problems };
}

/**
 * Run one build to the end. Never throws: a failure is the build's status
 * and the step's words.
 *
 * @param {object} a
 * @param {object} a.pool
 * @param {object} a.build    the arion.site_build row
 * @param {object} a.site     the arion.site row
 * @param {object} a.inputs   what steps A to E answered
 * @param {object} deps       { store, callEmitter, devModel, saveBusiness, saveBrand, setUpAddress, setUpWordpress, putDesign, log }
 */
export async function runBuild({ pool, build, site, inputs }, deps) {
  const log = deps.log || (() => {});
  const business = { ...(inputs.business || {}) };
  const brand = { ...(inputs.brand || {}) };
  const look = lookFor(inputs.look).id;
  const services = brandForEmitters({ business }).services;
  const plan = pagePlan({ picked: inputs.pages, services, reviewsUrl: business.reviewsUrl || '' });
  const steps = Array.isArray(build.steps) && build.steps.length ? build.steps : stepsFor({ siteType: inputs.siteType, plan, addressLabel: inputs.address?.label });
  const state = { steps, warnings: [] };
  const step = (id) => steps.find((s) => s.id === id);
  const save = async (extra = {}) => { try { await deps.store.saveProgress(pool, build.build_id, { steps, ...extra }); } catch (e) { log(`progress not saved: ${e.message}`); } };
  const begin = async (id) => { const s = step(id); if (s) { s.state = 'working'; await save({ status: 'running' }); } };
  const done = async (id, note) => { const s = step(id); if (s) { s.state = 'done'; if (note) s.note = note; await save(); } };
  const warn = async (id, note) => { const s = step(id); if (s) { s.state = 'done'; s.note = note; state.warnings.push({ step: id, note }); await save(); } };

  try {
    await save({ status: 'running' });

    // 1. The Business Profile and the Brand kit, saved back (steps A and B).
    await begin('brand');
    const saved = [];
    try { if (deps.saveBusiness) { await deps.saveBusiness(site.tenant_id, business); saved.push('Business Profile'); } } catch (e) { state.warnings.push({ step: 'brand', note: `Your Business Profile could not be saved: ${e.message}` }); }
    try { if (deps.saveBrand) { await deps.saveBrand(site.tenant_id, brand); saved.push('Brand kit'); } } catch (e) { state.warnings.push({ step: 'brand', note: `Your Brand kit could not be saved: ${e.message}` }); }
    const brandWarn = state.warnings.filter((x) => x.step === 'brand').map((x) => x.note).join(' ');
    if (brandWarn) await warn('brand', brandWarn); else await done('brand', saved.length ? `Saved to your ${joinWords(saved)}.` : null);

    // 2. The address (and the static host behind it).
    await begin('address');
    const address = await deps.setUpAddress(pool, site, inputs);
    await done('address', address?.note || null);

    // 3. WordPress (PHP) sites: the host and the IA plugin (only the IA plugin for a new WordPress site).
    if (inputs.siteType === 'wordpress') {
      await begin('wordpress');
      const wp = await deps.setUpWordpress(pool, site, inputs);
      await done('wordpress', wp?.note || null);
    }

    // 4. The words, page by page: the emitters, unchanged, without the Elementor step.
    const emitterBrand = brandForEmitters({ business, brand, look, tier: inputs.tier || site.arion_tier });
    const blocksByPage = {};
    const failures = [];
    const writePage = async (p) => {
      const kinds = PAGE_BLOCKS[p.kind] || [];
      const list = [];
      for (const kind of kinds) {
        const emitter = getEmitter(kind);
        const devModel = deps.devModel ? deps.devModel(kind, emitter, emitterBrand) : null;
        let r;
        try {
          r = await deps.callEmitter({
            kind, brand: emitterBrand, sectionContext: contextFor(p, kind, business, plan),
            tenantId: site.tenant_id, siteId: site.site_id, pool,
            opts: { skipLibrary: true, skipElementor: true, skipCapGuard: true, ...(devModel ? { callModel: devModel } : {}) },
          });
        } catch (e) { r = { ok: false, error: { message: e.message } }; }
        if (r?.ok && r.block) list.push({ kind, block: r.block });
        else failures.push({ page: p.title, kind, reason: r?.error?.message || 'no words came back' });
      }
      blocksByPage[p.id] = list;
    };

    await begin('home');
    for (const p of plan.filter((x) => x.kind === 'home')) await writePage(p);
    await done('home');

    const servicesStep = step('services');
    if (servicesStep) {
      await begin('services');
      let written = 0;
      const mark = async () => { written += 1; servicesStep.done = written; servicesStep.label = `Writing your Services pages (${written} of ${servicesStep.total})`; await save(); };
      for (const p of plan.filter((x) => x.kind === 'services')) { await writePage(p); await mark(); }
      // Each service its own written page (6 Nov 2026: pages made from the cards came out as filler).
      for (const p of plan.filter((x) => x.kind === 'service')) { await writePage(p); await mark(); }
      await done('services');
    }

    if (step('pages')) {
      await begin('pages');
      for (const p of plan.filter((x) => !['home', 'services', 'service'].includes(x.kind))) await writePage(p);
      await done('pages');
    }

    if (!blocksByPage.home?.length) throw Object.assign(new Error('The Home page could not be written. Try the build again in a few minutes.'), { code: 'NO_HOME' });

    // 5. The pictures: the owner's own first, then AI-made ones (the Media library's Generate with AI), marked as stand-ins.
    let pictures = ownPictures(brand.pictures || {});
    if (step('pictures')) {
      await begin('pictures');
      const slots = picturePlan({ business, plan, own: pictures });
      const made = await (deps.makePictures || makePicturesReal)(site.tenant_id, slots, { altFor: (slot) => altOf(slot, business) });
      pictures = { ...made.pictures, ...pictures };
      const n = Object.keys(made.pictures).length;
      if (made.problems.length) state.warnings.push({ step: 'pictures', note: made.problems.join(' ') });
      await done('pictures', made.skipped ? `Stand-in pictures (${made.skipped}).` : n ? `${n} picture${n === 1 ? '' : 's'} made with AI, in your Media library, marked as stand-ins.` : made.problems.length ? `Drawn stand-ins: ${made.problems[0]}` : 'Your own photos are used.');
    }

    // 6. The site, with its Main header and Main footer.
    await begin('parts');
    const accents = look === 'bold'
      ? (Array.isArray(inputs.accents) && inputs.accents.length ? inputs.accents : suggestAccents(brand.colors || {}, 2))
      : [];
    const site_ = buildStudioSite({
      name: business.name || 'Your business', lookId: look, colors: brand.colors || {}, accents, plan, blocksByPage,
      contact: { phone: business.phone, email: business.email, address: business.address, hours: business.hoursLine },
      social: business.social || [], pictures, serviceArea: business.serviceArea || null, team: business.team || [],
      siteId: site.site_id, tagline: business.tagline || '', reviewsUrl: business.reviewsUrl || '',
    });
    await done('parts');

    // 6. The search basics.
    await begin('check');
    const check = checkSite(site_);
    await done('check', check.problems.length ? `${check.problems.length} thing${check.problems.length === 1 ? '' : 's'} to look at in Website > Pages.` : `All ${check.pages} pages have their search basics.`);

    // 7. Saved where Website Studio saves; the Portal publishes the preview.
    const text = JSON.stringify(site_);
    await deps.putDesign(pool, { siteId: site.site_id, env: 'production', text, by: build.created_by || 'AI website builder', kind: 'create' });
    const pub = step('publish');
    if (pub) { pub.state = 'working'; pub.note = 'Waiting for the preview to be published.'; }
    const result = {
      pages: site_.pages.map((p) => ({ id: p.id, title: p.title, slug: p.meta?.slug || '' })),
      standIns: standInsOf(site_),
      failures,
      warnings: state.warnings,
      check,
      address: address || null,
    };
    await deps.store.saveProgress(pool, build.build_id, { status: 'ready', steps, result, previewUrl: address?.url || null, finished: true });
    // Self-serve: the buyer's way into the portal and the ready email (lib/websiteBuilder/buildReady.js).
    if (deps.afterReady) {
      try {
        const handoff = await deps.afterReady({ site, result, previewUrl: address?.url || null, businessName: business.name });
        if (handoff) await deps.store.saveProgress(pool, build.build_id, { result: { ...result, handoff } });
      } catch (e) { log(`after-ready step failed: ${e.message}`); }
    }
    return { ok: true, result };
  } catch (e) {
    const working = steps.find((s) => s.state === 'working');
    if (working) { working.state = 'failed'; working.note = e.message; }
    log(`build ${build.build_id} failed: ${e.message}`);
    try { await deps.store.saveProgress(pool, build.build_id, { status: 'failed', steps, error: e.message, finished: true }); } catch { /* the status read says running; the next start makes a new build */ }
    return { ok: false, error: e.message };
  }
}

export default { runBuild, stepsFor, checkSite, brandForEmitters, STEP_IDS };

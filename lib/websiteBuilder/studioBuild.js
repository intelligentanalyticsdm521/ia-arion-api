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
 *   shop       Adding your shop products    Pro and up: the shop form's products into OLIVER's shop catalog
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
import { COST_CAP_USD, ownerSource } from './interview.js';
import { cleanBlockCtas, ctaLabelFor } from './ctaWords.js';
import { proseWithoutPaths, distinctPageHeads } from './pageWords.js';
import { getDesign, recordVersion } from '../siteDesign/store.js';
import { lastLive } from '../sitePublish/store.js';
import { capPagePlan } from '../freeSites/gates.js';
import { planTemplateContent, templatePathOn } from '../templateLibrary/index.js';
import { kitCarriesFont } from './buildPrefill.js';

export const STEP_IDS = Object.freeze(['brand', 'address', 'wordpress', 'home', 'services', 'pages', 'shop', 'pictures', 'parts', 'check', 'publish']);

/** The step note when the build's AI budget is reached (no em dashes, plain). */
export const CAP_NOTE = `The AI budget for this build ($${COST_CAP_USD}) was reached, so this step finished with what was already written. Add words to the rest in Website Studio.`;

/** Where the website from before a build is put back (Website Studio's Versions; the published site in Website Staging's History). */
export const PUT_BACK_WORDS = 'Your website from before this build is kept. To put it back, open Website Studio, press Versions and restore the save from before this build. The published website can also be put back from Website Staging, History.';

/** The steps a build shows, with their words (no em dashes, plain). */
export function stepsFor({ siteType, plan, addressLabel, connected = false }) {
  const has = (k) => plan.some((p) => p.kind === k);
  const servicePages = plan.filter((p) => p.kind === 'services' || p.kind === 'service').length;
  const others = plan.filter((p) => !['home', 'services', 'service', 'product'].includes(p.kind)).map((p) => p.title);
  const steps = [
    { id: 'brand', label: 'Saving your brand kit' },
    // A website already at its own domain keeps it: nothing is bought or set up again.
    { id: 'address', label: connected ? `Keeping your address${addressLabel ? ` (${addressLabel})` : ''}` : `Setting up your address${addressLabel ? ` (${addressLabel})` : ''}` },
  ];
  if (siteType === 'wordpress' && !connected) steps.push({ id: 'wordpress', label: 'Setting up WordPress with the IA plugin' });
  steps.push({ id: 'home', label: 'Writing your Home page' });
  if (has('services')) steps.push({ id: 'services', label: `Writing your Services pages (0 of ${servicePages})`, total: servicePages, done: 0 });
  if (others.length) steps.push({ id: 'pages', label: `Writing ${joinWords(others)}` });
  if (has('shop')) steps.push({ id: 'shop', label: 'Adding your shop products' });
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
/**
 * The Brand step's voice (MOCKUP_BRAND_STEP_2026-12-08, approved 8 Dec 2026: Friendly / Expert / Bold) as the words
 * the writing is held to; the Portal's brandChoices.ts VOICE_WORDS say the same. Step A's own words ("How you sound")
 * come after the pick, so both are kept.
 */
export const VOICE_WORDS = Object.freeze({ friendly: 'friendly, warm and plain-spoken', expert: 'expert, clear and calm', bold: 'bold, short and confident' });

/** The voice the pages are written in. Pure. */
export function voiceFor(typed, picked) {
  const t = String(typed || '').trim();
  const p = VOICE_WORDS[picked] || '';
  if (p && t && t.toLowerCase() !== p.toLowerCase()) return `${p}; ${t}`;
  return p || t || 'friendly and plain-spoken';
}

/** Families written as serif in the Portal's font list (src/design/fonts.ts FONT_CHOICES). */
const SERIF_FONTS = Object.freeze(['Playfair Display', 'Merriweather', 'Lora', 'PT Serif', 'Libre Baskerville']);

/**
 * A font the Brand kit cannot carry (the Brand step's 29 fonts, 8 Dec 2026; the kit holds 14) is kept in the website's
 * own settings (settings.brand.heading / body, the Portal's siteBrandKit), written the way the Portal's font list
 * writes it ("'Fredoka', sans-serif"), so the website draws it and loads only it. A font the kit carries is left to
 * the kit (the website follows the kit when it changes). Pure; {} when there is nothing to keep.
 */
export function siteFontsFor(fonts, carries) {
  const out = {};
  for (const k of ['heading', 'body']) {
    const v = String(fonts?.[k] || '').trim();
    if (!v || !/^[A-Za-z0-9 ]{1,60}$/.test(v) || carries(v)) continue;
    out[k] = `'${v}', ${SERIF_FONTS.includes(v) ? 'serif' : 'sans-serif'}`;
  }
  return out;
}

export function brandForEmitters({ business = {}, brand = {}, look, tier }) {
  const area = business.serviceArea || {};
  // The owner said in the interview they serve customers anywhere (D-FREESITE-INTERVIEW-LOCATION-STUCK).
  const anywhere = area.kind === 'anywhere';
  const places = anywhere ? [] : [...(area.cities || []), ...(area.states || [])].filter(Boolean);
  return {
    business_name: String(business.name || '').trim(),
    business_name_status: String(business.name || '').trim() ? 'set' : 'not_set',
    industry: business.industry || '',
    description: business.description || '',
    tagline: business.tagline || '',
    target_audience: business.targetAudience || '',
    services: (business.services || []).map((s) => serviceTitle(typeof s === 'string' ? s : s?.name || '')).filter(Boolean),
    brand_voice: voiceFor(business.brandVoice, brand.voice),
    style_preference: lookFor(look).name.toLowerCase(),
    location: anywhere ? 'Serves customers anywhere (online); not tied to one town' : (places.join(', ') || area.note || ''),
    differentiators: business.differentiators || '',
    // Step A's "Year you started" (only a real year reaches here: routes/websiteBuild.js cleanInputs); null = not given.
    founded_year: Number.isInteger(business.foundedYear) ? business.foundedYear : null,
    primary_color: brand.colors?.primary || null,
    secondary_color: brand.colors?.secondary || null,
    accent_color: brand.colors?.accent || null,
    logo_url: brand.logoUrl || null,
    font_family: brand.fonts?.heading || null,
    email: business.showEmail === false ? null : (business.email || null),
    phone: business.showPhone === false ? null : (business.phone || null),
    tier: String(tier || 'lite').toLowerCase(),
  };
}

/**
 * What every writing call of a build is held to (Brandon, production walk 6 Nov
 * 2026: invented reviews, an FAQ promising "2-3 weeks" and nationwide shipping,
 * a "Browse the shop" button with no shop; "If it produces a shit site then I
 * can't sell it"). callEmitter adds these to the prompt.
 */
/** The interview as question and answer pairs (an ARGUS question, then the owner's reply). Pure. */
export function answeredPairs(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const out = [];
  for (let i = 0; i < list.length - 1; i++) {
    const q = list[i]; const a = list[i + 1];
    if (q?.from === 'argus' && a?.from === 'owner' && String(a.text || '').trim()) {
      out.push({ q: String(q.text || '').replace(/\s+/g, ' ').trim().slice(0, 300), a: String(a.text).replace(/\s+/g, ' ').trim().slice(0, 600) });
    }
  }
  return out.slice(0, 12);
}

export function siteRulesFor(plan, business, page, owner = null) {
  const links = ['/', ...plan.filter((x) => x.href && x.href !== '/' && x.kind !== 'product').map((x) => x.href)];
  const shop = plan.find((x) => x.kind === 'shop');
  const pairs = Array.isArray(owner?.answered) ? owner.answered : [];
  const lines = pairs.length
    ? pairs.map((x) => `Asked "${x.q}" - the owner answered: ${x.a}`)
    : (Array.isArray(owner?.lines) ? owner.lines.filter((l) => typeof l === 'string' && l.trim()) : []);
  const details = page?.kind === 'service' ? serviceDetailsFor(owner, page.title) : '';
  return {
    business_name: String(business.name || '').trim(),
    links,
    phone: business.showPhone === false ? null : (business.phone || null),
    email: business.showEmail === false ? null : (business.email || null),
    ...(shop ? { shop_href: shop.href } : {}),
    ...(lines.length ? { owner_told: lines } : {}),
    ...(page?.kind === 'service' ? { service_focus: page.title } : {}),
    ...(details ? { service_details: details } : {}),
  };
}

/** What the owner said about one service in the interview (summary.services), by its name or its title. Pure. */
export function serviceDetailsFor(owner, title) {
  const want = String(title || '').trim().toLowerCase();
  const hit = (Array.isArray(owner?.services) ? owner.services : []).find((s) => s && (String(s.name || '').trim().toLowerCase() === want || serviceTitle(s.name || '').toLowerCase() === want));
  return hit ? String(hit.details || '').trim() : '';
}

function contextFor(page, kind, business, plan, owner = null) {
  const pageKind = page.kind;
  const shopPage = plan.find((x) => x.kind === 'shop');
  const rules = { site_rules: siteRulesFor(plan, business, page, owner), shop_href: shopPage ? shopPage.href : '/contact/', booking_href: '/contact/' };
  if (pageKind === 'service') {
    const name = page.title;
    if (kind === 'hero') return { ...rules, variant_note: `short page-header hero for the ${name} page (1-line headline about ${name} + 1 sentence)`, background_style: 'solid', cta_href: '/contact/' };
    if (kind === 'about') return { ...rules, variant_note: `what ${name} is, who it is for and how it works with this business, in 2-3 paragraphs; values are 3 short reasons to choose this business for ${name}` };
    if (kind === 'faq') return { ...rules, min_faqs: 4, max_faqs: 6, focus_topic: name };
    return rules;
  }
  if (kind === 'hero' && pageKind === 'shop') return { ...rules, variant_note: 'short page-header hero for the online shop (1-line headline + 1 sentence inviting people to browse the products below); no product names, no prices', background_style: 'solid', cta_href: '/contact/' };
  if (kind === 'hero') return { ...rules, ...(HERO_NOTES[pageKind] || HERO_NOTES.services), cta_href: '/contact/' };
  if (kind === 'services' && pageKind === 'services') return { ...rules, variant_note: 'expanded services grid: each service gets a longer description (3-4 sentences); each card title is the service name exactly as given' };
  if (kind === 'services') return { ...rules, variant_note: 'each card title is the service name exactly as given' };
  if (kind === 'contact') return { ...rules, contact_channels: { email: business.showEmail === false ? null : (business.email || null), phone: business.showPhone === false ? null : (business.phone || null), address: business.address || null, socials: business.social || null } };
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
    // The shop widget's product ("shop-product") writes the product's name as the page's main heading.
    const h1 = widgets.filter((x) => (x.type === 'heading' && x.options?.level === 'h1') || x.type === 'shop-product').length;
    if (!p.meta?.title) problems.push({ page: p.title, problem: 'no search title' });
    if (!p.meta?.description) problems.push({ page: p.title, problem: 'no search description' });
    if (h1 !== 1) problems.push({ page: p.title, problem: h1 ? 'more than one main heading' : 'no main heading' });
    for (const x of widgets) if (x.type === 'image' && !String(x.content?.image?.alt || '').trim()) problems.push({ page: p.title, problem: 'a picture without words' });
  }
  return { pages: site.pages.length, problems };
}

/**
 * Keep the website's current design before a build saves over it (Brandon,
 * 6 Nov 2026: "Update my whole site with AI" on a site that already has one).
 * The design versions (migration 109, lib/siteDesign/store.js) ARE the
 * history: the current design is kept as a version (a save it already is is
 * not kept twice), and the release that is live now is named, so both can be
 * put back. Null when the site has no design yet (its first build).
 */
export async function keepCurrentDesign(pool, site) {
  const cur = await getDesign(pool, site.site_id, 'production');
  if (!cur) return null;
  const kept = await recordVersion(pool, { siteId: site.site_id, env: 'production', text: cur.design_json, hash: cur.content_hash, kind: 'save', by: 'Kept before the AI website build' });
  const live = await lastLive(pool, site.site_id, 'production');
  return {
    designVersionId: kept?.versionId != null ? String(kept.versionId) : null,
    designSavedAt: cur.updated_at || null,
    releaseId: live?.release_id || null,
    releaseVersion: live?.version ?? null,
    putBack: PUT_BACK_WORDS,
  };
}

/**
 * Run one build to the end. Never throws: a failure is the build's status
 * and the step's words.
 *
 * @param {object} a
 * @param {object} a.pool
 * @param {object} a.build    the arion.site_build row
 * @param {object} a.site     the arion.site row
 * @param {object} a.inputs   what steps A to E answered; .interview { summary, messages, costUsd } (the interview's
 *                            summary and what it cost, the cost read on the server), .shop { products } (Pro and up),
 *                            .address.kind 'connected' = the website keeps its own domain (nothing set up again)
 * @param {object} deps       { store, callEmitter, devModel, saveBusiness, saveBrand, setUpAddress, setUpWordpress, putDesign,
 *                              buildCost (lumen.ai_usage, siteBuildMeter.buildCost), capUsd, keepPrevious, createShopProducts, log,
 *                              templateSetting (ARION_TEMPLATE_CONTENT: off | free | free_standard | all; absent = off),
 *                              templatePictureCap (AI pictures a template build may make, default 0), templateLibrary (tests) }
 */
/**
 * The pictures line on a template build that makes no AI pictures (MOCKUP_TEMPLATE_LIBRARY_SCREENS 16 Nov 2026,
 * section 4): the owner's photos, and drawn stand-ins in the places still empty. Pure.
 */
export function templatePicturesNote({ own = 0, missing = 0 } = {}) {
  if (missing && own) return 'Your photos are used. The other places get drawn stand-ins until you add yours in Website Studio.';
  if (missing) return 'Drawn stand-ins until you add your own photos in Website Studio.';
  return own ? 'Your own photos are used.' : null;
}

export async function runBuild({ pool, build, site, inputs }, deps) {
  const log = deps.log || (() => {});
  const business = { ...(inputs.business || {}) };
  // The interview's area correction ("anywhere"): the build's words, pictures and pages read it; the saved Business Profile does not change.
  const anywhere = inputs.interview?.summary?.area === 'anywhere';
  const siteBusiness = anywhere ? { ...business, serviceArea: { kind: 'anywhere', cities: [], states: [] } } : business;
  const brand = { ...(inputs.brand || {}) };
  const look = lookFor(inputs.look).id;
  const services = brandForEmitters({ business }).services;
  const tier = inputs.tier || site.arion_tier;
  const summary = inputs.interview?.summary && typeof inputs.interview.summary === 'object' ? inputs.interview.summary : null;
  // Each answer with the question it answers, so a correction reads as one (dev click 6 Nov 2026: "Des Moines area"
  // answered "Bismarck or Des Moines?", yet the page still said "Bismarck's trusted crew").
  const owner = summary ? { ...summary, answered: answeredPairs(inputs.interview?.messages) } : null;
  const connected = inputs.address?.kind === 'connected';
  // ARION Free (routes/websiteBuild.js freeBuildInputs): no more pages than the plan has.
  const fullPlan = pagePlan({ picked: inputs.pages, services, reviewsUrl: business.reviewsUrl || '', tier });
  const plan = Number.isInteger(inputs.pageLimit) && inputs.pageLimit > 0 ? capPagePlan(fullPlan, inputs.pageLimit) : fullPlan;
  // THE TEMPLATE PATH (SCOPE_ARION_TEMPLATE_CONTENT_LIBRARY_2026-11-11, behind the setting, default off): every page
  // written from the ARION template library and the business's own answers, in code, $0 of AI. A business whose
  // industry is not in the library, or a library that cannot be read, is written with AI as before.
  let template = null;
  if (deps.templateSetting && templatePathOn({ setting: deps.templateSetting, site, tier })) {
    const year = (build.created_at ? new Date(build.created_at) : new Date()).getUTCFullYear();
    try {
      template = planTemplateContent({ inputs: anywhere ? { ...inputs, business: siteBusiness } : inputs, site, plan, owner, year, ...(deps.templateLibrary ? { library: deps.templateLibrary } : {}) });
    } catch (e) { log(`the template library was not used: ${e.message}`); template = null; }
  }
  const steps = Array.isArray(build.steps) && build.steps.length ? build.steps : stepsFor({ siteType: inputs.siteType, plan, addressLabel: connected ? inputs.address?.domain : inputs.address?.label, connected });
  const state = { steps, warnings: [] };
  const step = (id) => steps.find((s) => s.id === id);
  const save = async (extra = {}) => { try { await deps.store.saveProgress(pool, build.build_id, { steps, ...extra }); } catch (e) { log(`progress not saved: ${e.message}`); } };
  const begin = async (id) => { const s = step(id); if (s) { s.state = 'working'; await save({ status: 'running' }); } };
  const done = async (id, note) => { const s = step(id); if (s) { s.state = 'done'; if (note) s.note = note; await save(); } };
  const warn = async (id, note) => { const s = step(id); if (s) { s.state = 'done'; s.note = note; state.warnings.push({ step: id, note }); await save(); } };

  // THE $5 CAP (IA pays; scope "Build inputs"): the build's AI cost since it started, the interview's included.
  // The calls' own costs are added up here, and lumen.ai_usage (buildCost) is read too when it is given (it also
  // holds the pictures); the larger is what was spent. At the cap no new AI work starts.
  const capUsd = Number.isFinite(deps.capUsd) ? deps.capUsd : COST_CAP_USD;
  const interviewCost = Math.max(0, Number(inputs.interview?.costUsd) || 0);
  const since = build.created_at ? new Date(build.created_at) : new Date();
  const meter = { calls: 0, capped: false, skipped: {} };
  const spent = async () => {
    let read = 0;
    if (deps.buildCost) {
      try { read = Number((await deps.buildCost(pool, { tenantId: site.tenant_id, since }))?.costUsd) || 0; } catch (e) { log(`build cost not read: ${e.message}`); }
    }
    return interviewCost + Math.max(meter.calls, read);
  };
  const underCap = async () => {
    if (!meter.capped && (await spent()) >= capUsd) meter.capped = true;
    return !meter.capped;
  };
  const finishWriting = async (id) => { if (meter.skipped[id]?.length) await warn(id, CAP_NOTE); else await done(id); };

  try {
    await save({ status: 'running' });

    // 1. The Business Profile and the Brand kit, saved back (steps A and B).
    await begin('brand');
    const saved = [];
    try { if (deps.saveBusiness) { await deps.saveBusiness(site.tenant_id, business); saved.push('Business Profile'); } } catch (e) { state.warnings.push({ step: 'brand', note: `Your Business Profile could not be saved: ${e.message}` }); }
    try { if (deps.saveBrand) { await deps.saveBrand(site.tenant_id, brand); saved.push('Brand kit'); } } catch (e) { state.warnings.push({ step: 'brand', note: `Your Brand kit could not be saved: ${e.message}` }); }
    const brandWarn = state.warnings.filter((x) => x.step === 'brand').map((x) => x.note).join(' ');
    if (brandWarn) await warn('brand', brandWarn); else await done('brand', saved.length ? `Saved to your ${joinWords(saved)}.` : null);

    // 2. The address (and the static host behind it). A website already at its own domain keeps it: nothing is
    //    bought, connected or set up again (6 Nov 2026: "no second purchase, ever").
    await begin('address');
    let address;
    if (connected) {
      address = { label: null, address: inputs.address.domain, url: inputs.address.url || null, note: `Your website stays at ${inputs.address.domain}. Nothing was bought or changed.`, kept: true };
    } else {
      address = await deps.setUpAddress(pool, site, inputs);
    }
    await done('address', address?.note || null);

    // 3. WordPress (PHP) sites: the host and the IA plugin (only the IA plugin for a new WordPress site).
    if (inputs.siteType === 'wordpress' && !connected) {
      await begin('wordpress');
      const wp = await deps.setUpWordpress(pool, site, inputs);
      await done('wordpress', wp?.note || null);
    }

    // 4. The words, page by page: the emitters, unchanged, without the Elementor step.
    const emitterBrand = brandForEmitters({ business: siteBusiness, brand, look, tier });
    const blocksByPage = {};
    const failures = [];
    const writePage = async (p, stepId) => {
      // The template path: the page's blocks are already written from the library (no AI call).
      if (template) { blocksByPage[p.id] = [...(template.blocksByPage[p.id] || [])]; return; }
      const kinds = PAGE_BLOCKS[p.kind] || [];
      const list = [];
      for (const kind of kinds) {
        if (!(await underCap())) {
          (meter.skipped[stepId] ||= []).push(`${p.title} (${kind})`);
          continue;
        }
        const emitter = getEmitter(kind);
        // An inner page's header and closing banner name their own page and are told what Home already said.
        const sectionContext = contextFor(p, kind, business, plan, owner);
        if (p.kind !== 'home' && (kind === 'hero' || kind === 'cta')) {
          sectionContext.page_title = p.title;
          const said = ['hero', 'cta'].map((k) => (blocksByPage.home || []).find((b) => b.kind === k)?.block?.headline).filter(Boolean);
          if (said.length) sectionContext.avoid_headlines = said;
        }
        const devModel = deps.devModel ? deps.devModel(kind, emitter, emitterBrand) : null;
        let r;
        try {
          r = await deps.callEmitter({
            kind, brand: emitterBrand, sectionContext,
            tenantId: site.tenant_id, siteId: site.site_id, pool,
            opts: { skipLibrary: true, skipElementor: true, skipCapGuard: true, ...(devModel ? { callModel: devModel } : {}) },
          });
        } catch (e) { r = { ok: false, error: { message: e.message } }; }
        meter.calls += Math.max(0, Number(r?.costUsd) || 0);
        if (r?.ok && r.block) list.push({ kind, block: proseWithoutPaths(r.block, plan) });
        else failures.push({ page: p.title, kind, reason: r?.error?.message || 'no words came back' });
      }
      blocksByPage[p.id] = list;
    };

    await begin('home');
    for (const p of plan.filter((x) => x.kind === 'home')) await writePage(p, 'home');
    await finishWriting('home');

    const servicesStep = step('services');
    if (servicesStep) {
      await begin('services');
      let written = 0;
      const mark = async () => { written += 1; servicesStep.done = written; servicesStep.label = `Writing your Services pages (${written} of ${servicesStep.total})`; await save(); };
      for (const p of plan.filter((x) => x.kind === 'services')) { await writePage(p, 'services'); await mark(); }
      // Each service its own written page (6 Nov 2026: pages made from the cards came out as filler).
      for (const p of plan.filter((x) => x.kind === 'service')) { await writePage(p, 'services'); await mark(); }
      await finishWriting('services');
    }

    if (step('pages')) {
      await begin('pages');
      for (const p of plan.filter((x) => !['home', 'services', 'service', 'product'].includes(x.kind))) await writePage(p, 'pages');
      await finishWriting('pages');
    }

    if (!blocksByPage.home?.length) {
      const why = template ? 'The Home page could not be written from your answers. Try the build again.' : meter.skipped.home?.length ? 'The AI budget for this build was used up before the Home page was written.' : 'The Home page could not be written. Try the build again in a few minutes.';
      throw Object.assign(new Error(why), { code: 'NO_HOME' });
    }

    // 4b. The Shop's products into OLIVER's shop catalog (Pro and up). No products, or OLIVER not reachable: the Shop page is still built.
    let shop = null;
    if (step('shop')) {
      await begin('shop');
      const products = Array.isArray(inputs.shop?.products) ? inputs.shop.products : [];
      if (!products.length) {
        await done('shop', 'Your Shop page is built. Add your products in Website, Shop, then open the shop when you are ready to sell.');
      } else if (!deps.createShopProducts) {
        await warn('shop', 'Your Shop page is built, but your products could not be added here. Add them in Website, Shop.');
      } else {
        let out;
        try { out = await deps.createShopProducts({ tenantId: site.tenant_id, products }); } catch (e) { out = { ok: false, error: e.message }; }
        shop = out?.ok ? { shopKey: out.shopKey || null, created: out.created || [], existing: out.existing || [], problems: out.problems || [] } : null;
        if (!out?.ok) {
          await warn('shop', `Your Shop page is built, but your products could not be added yet (${out?.error || 'no answer'}). Add them in Website, Shop.`);
        } else {
          const n = shop.created.length + shop.existing.length;
          const note = `${n} product${n === 1 ? '' : 's'} in your shop (Website, Shop). Open the shop there when you are ready to sell.`;
          if (shop.problems.length) await warn('shop', `${note} Not added: ${shop.problems.map((x) => `${x.name} (${x.message})`).join('; ')}.`);
          else await done('shop', note);
        }
      }
    }

    // 5. The pictures: the owner's own first, then AI-made ones (the Media library's Generate with AI), marked as stand-ins.
    let pictures = ownPictures(brand.pictures || {});
    if (step('pictures')) {
      await begin('pictures');
      const cap = Number.isInteger(deps.templatePictureCap) && deps.templatePictureCap >= 0 ? deps.templatePictureCap : 0;
      const templateSlots = template ? picturePlan({ business, plan, own: pictures }).slice(0, cap) : null;
      if (template && !templateSlots.length) {
        // The template path makes no AI pictures unless the setting allows some: the owner's photos, else drawn stand-ins.
        await done('pictures', templatePicturesNote({ own: Object.keys(pictures).length, missing: picturePlan({ business, plan, own: pictures }).length }));
      } else if (!(await underCap())) {
        await warn('pictures', `Drawn stand-ins: the AI budget for this build ($${capUsd}) was reached. Add your own photos in Website Studio.`);
      } else {
        const slots = templateSlots || picturePlan({ business, plan, own: pictures });
        const made = await (deps.makePictures || makePicturesReal)(site.tenant_id, slots, { altFor: (slot) => altOf(slot, business) });
        pictures = { ...made.pictures, ...pictures };
        const n = Object.keys(made.pictures).length;
        if (made.problems.length) state.warnings.push({ step: 'pictures', note: made.problems.join(' ') });
        await done('pictures', made.skipped ? `Stand-in pictures (${made.skipped}).` : n ? `${n} picture${n === 1 ? '' : 's'} made with AI, in your Media library, marked as stand-ins.` : made.problems.length ? `Drawn stand-ins: ${made.problems[0]}` : 'Your own photos are used.');
      }
    }

    // 6. The site, with its Main header and Main footer.
    await begin('parts');
    const accents = look === 'bold'
      ? (Array.isArray(inputs.accents) && inputs.accents.length ? inputs.accents : suggestAccents(brand.colors || {}, 2))
      : [];
    // The buttons never offer anything free the owner did not offer (DEFECT 11 Nov 2026: "Get a free quote" on every
    // business). The owner's words are the Business Profile and the interview answers.
    const ownerWords = ownerSource(business, inputs.interview?.messages);
    Object.assign(blocksByPage, distinctPageHeads(blocksByPage, plan, business.name));
    for (const id of Object.keys(blocksByPage)) blocksByPage[id] = blocksByPage[id].map((b) => ({ ...b, block: cleanBlockCtas(b.block, ownerWords) }));
    const site_ = buildStudioSite({
      name: business.name || 'Your business', lookId: look, colors: brand.colors || {}, accents, plan, blocksByPage, ctaLabel: ctaLabelFor(ownerWords),
      contact: { phone: business.phone, email: business.email, showPhone: business.showPhone !== false, showEmail: business.showEmail !== false, address: business.address, hours: business.hoursLine },
      social: business.social || [], pictures, serviceArea: siteBusiness.serviceArea || null, team: business.team || [],
      siteId: site.site_id, tagline: business.tagline || '', reviewsUrl: business.reviewsUrl || '',
      ...(template ? { ctaLabel: template.ctaLabel } : {}),
    });
    // The template's theme: the site's global fonts (only when the Brand kit has none), buttons and spacing.
    if (template && Object.keys(template.settings).length) site_.settings = { ...(site_.settings || {}), ...template.settings };
    // The Brand step's fonts the Brand kit cannot carry stay on the website itself (8 Dec 2026).
    const ownFonts = siteFontsFor(brand.fonts, kitCarriesFont);
    if (Object.keys(ownFonts).length) site_.settings = { ...(site_.settings || {}), brand: { ...(site_.settings?.brand || {}), ...ownFonts } };
    await done('parts');

    // 6. The search basics.
    await begin('check');
    const check = checkSite(site_);
    await done('check', check.problems.length ? `${check.problems.length} thing${check.problems.length === 1 ? '' : 's'} to look at in Website > Pages.` : `All ${check.pages} pages have their search basics.`);

    // 7. Saved where Website Studio saves; the Portal publishes the preview. The design there now is kept first,
    //    so a website built again can be put back (Website Studio, Versions).
    let previous = null;
    try { previous = await (deps.keepPrevious || keepCurrentDesign)(pool, site); } catch (e) {
      log(`the design before the build was not confirmed kept: ${e.message}`);
      state.warnings.push({ step: 'publish', note: 'We could not confirm a copy of your website from before this build was kept. Every save is kept in Website Studio, Versions.' });
    }
    const text = JSON.stringify(site_);
    await deps.putDesign(pool, { siteId: site.site_id, env: 'production', text, by: build.created_by || 'AI website builder', kind: 'create' });
    const pub = step('publish');
    if (pub) { pub.state = 'working'; pub.note = 'Waiting for the preview to be published.'; }
    const finalCost = await spent();
    const result = {
      pages: site_.pages.map((p) => ({ id: p.id, title: p.title, slug: p.meta?.slug || '' })),
      standIns: standInsOf(site_),
      failures,
      warnings: state.warnings,
      check,
      address: address || null,
      previous,
      shop,
      aiCost: {
        usd: Math.round(finalCost * 10000) / 10000, capUsd, capped: meter.capped, skipped: Object.values(meter.skipped).flat(),
        // What the page words cost on their own: $0 on the template path (no model call), else the emitter calls.
        path: template ? 'template' : 'ai', writingUsd: template ? 0 : Math.round(meter.calls * 10000) / 10000,
      },
      content: template ? {
        source: 'template', library: template.libraryVersion, industry: template.industryId, theme: template.themeId,
        seed: template.seed, voice: template.voice, layouts: template.layouts, picks: template.picks, left: template.left,
        grade: (() => { const g = template.grade(site_); return { score: g.score, readingGrade: g.grade, checks: g.checks }; })(),
      } : { source: 'ai' },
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

export default { runBuild, stepsFor, checkSite, brandForEmitters, keepCurrentDesign, STEP_IDS };

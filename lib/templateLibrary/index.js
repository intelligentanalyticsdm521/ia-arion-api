/**
 * lib/templateLibrary/index.js - the template path of the AI website build
 * (SCOPE_ARION_TEMPLATE_CONTENT_LIBRARY_2026-11-11; Brandon, 11 Nov 2026:
 * "based on how the user answers their intake interview we want to just pull
 * templates and themes, set the global colors and fonts and that costs us
 * next to nothing ... that's where our basic ARION IL goes from like $1 per
 * build to fractions of a penny").
 *
 * planTemplateContent() writes EVERY page of a build from the library:
 * industry, theme, layout and variants picked from the answers
 * (select.js), every {variable} filled from the answers only (fill.js), the
 * blocks the emitters would have written (compose.js), graded (quality.js).
 * No model is called: the writing costs $0. lib/websiteBuilder/studioBuild.js
 * uses it in place of the emitter calls when the setting is on and the
 * business's industry is in the library; otherwise the build is unchanged.
 *
 * THE SETTING (default off): ARION_TEMPLATE_CONTENT =
 *   off            never (default)
 *   free           ARION Free websites only (lib/freeSites/policy.js isFreeSite)
 *   free_standard  ARION Free websites and the Free (lite) and Standard plans
 *   all            every build whose industry is in the library
 *
 * PURE apart from reading the library files once (load.js).
 */

import { getLibrary, SECTION_KINDS } from './load.js';
import { factsFrom, variablesOf } from './fill.js';
import { pickIndustry, pickTheme, pickLayout, seedFor, voiceOf } from './select.js';
import { composePage, poolFor } from './compose.js';
import { gradeOnBrand } from './quality.js';
import { isFreeSite } from '../freeSites/policy.js';

export const SETTING_NAME = 'ARION_TEMPLATE_CONTENT';
export const SETTING_VALUES = Object.freeze(['off', 'free', 'free_standard', 'all']);
/** AI pictures a template build may make (the owner's own photos first; the rest are drawn stand-ins). */
export const PICTURE_CAP_NAME = 'ARION_TEMPLATE_PICTURE_CAP';
export const PICTURE_CAP_DEFAULT = 0;
export const PICTURE_CAP_MAX = 6;
/** The interview's model on a template build (question 3, Recommended: the small model); ARION_TEMPLATE_INTERVIEW_MODEL can change it. */
export const INTERVIEW_MODEL_NAME = 'ARION_TEMPLATE_INTERVIEW_MODEL';
export const TEMPLATE_INTERVIEW_MODEL = 'claude-haiku-5-5';
const INTERVIEW_MODELS = Object.freeze(['claude-haiku-5-5', 'claude-sonnet-5-5']);

/** The setting's value, 'off' unless it is one of SETTING_VALUES. Pure. */
export function settingFrom(env = process.env) {
  const v = String(env?.[SETTING_NAME] || '').trim().toLowerCase();
  return SETTING_VALUES.includes(v) ? v : 'off';
}

/** The AI picture cap for a template build (0 to 6; default 0). Pure. */
export function pictureCapFrom(env = process.env) {
  const n = Number.parseInt(env?.[PICTURE_CAP_NAME], 10);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, PICTURE_CAP_MAX) : PICTURE_CAP_DEFAULT;
}

/** The interview model for a template build: ARION_TEMPLATE_INTERVIEW_MODEL when it names a known model, else Haiku 5.5. Pure. */
export function templateInterviewModelFrom(env = process.env) {
  const m = String(env?.[INTERVIEW_MODEL_NAME] || '').trim();
  return INTERVIEW_MODELS.includes(m) ? m : TEMPLATE_INTERVIEW_MODEL;
}

/**
 * The interview's model for this website, or null (the interview's own default):
 * the template model only when the template path is on for the website AND the
 * library covers the business (a business it does not cover is written by the AI,
 * so its interview keeps the larger model). Never throws. Pure apart from the library read.
 */
export function interviewModelFor({ setting, site, tier, business, env = process.env, library } = {}) {
  try {
    if (!templatePathOn({ setting, site, tier })) return null;
    const lib = library || getLibrary();
    return pickIndustry(lib, business || {}) ? templateInterviewModelFrom(env) : null;
  } catch {
    return null;
  }
}

/** The next "Try another style": another seed, the same facts. Pure. */
export function nextSeed(seed) {
  const s = Number.isInteger(seed) && seed >= 0 ? seed : 0;
  return (s + 0x9e3779b1) >>> 0;
}

/** The section names the owner sees when one was left out (Ready, "Your website can say more"). */
export const SECTION_NAMES = Object.freeze({
  hero: 'Top banner', services: 'Services', about: 'Our story', service_areas: 'Where we work', why_us: 'Why choose us',
  process: 'How it works', faq: 'Questions and answers', cta: 'Call to action', contact: 'Contact details',
});

/** The step A answer that fills each variable, in the owner's words (business and service names are always known). */
export const ASK_FOR = Object.freeze({
  service_area_list: 'the towns you work in', service_area_count: 'the towns you work in', city: 'the towns you work in',
  area_radius_miles: 'the towns you work in', area_center: 'the towns you work in',
  home_city: 'your address', state: 'your address', address_line: 'your address',
  hours_line: 'your opening hours', phone: 'your phone', email: 'your email',
  services_list: 'your services', service_count: 'your services', service_count_word: 'your services', first_service: 'your services',
  owner_name: 'your team (who the owner is)', tagline: 'a line about you (tagline)', target_audience: 'who your customers are',
  differentiators: 'what makes you different', licenses: 'your licenses', founded_year: 'the year you started',
  years_in_business: 'the year you started', service_details: 'what the service includes (tell IDA in the interview)',
});

/** Every {variable} named anywhere in a variant. Pure. */
function variantVariables(v, out = []) {
  if (typeof v === 'string') out.push(...variablesOf(v));
  else if (Array.isArray(v)) for (const x of v) variantVariables(x, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'id' && k !== 'voice' && k !== 'when') variantVariables(x, out);
  return out;
}

/**
 * What would fill a section that was left out: the answers its variants ask for
 * and this business did not give, most asked first, at most 2. Pure.
 */
export function needsFor(pool, facts = {}, kind = '') {
  if (kind === 'service_areas' && !facts.service_area_list) return ['the towns you work in'];
  const count = new Map();
  for (const v of pool || []) {
    for (const name of new Set(variantVariables(v))) {
      if (typeof facts[name] === 'string' && facts[name]) continue;
      const ask = ASK_FOR[name];
      if (ask) count.set(ask, (count.get(ask) || 0) + 1);
    }
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([ask]) => ask);
}

/** Is the template path on for this website? Pure. */
export function templatePathOn({ setting, site, tier }) {
  const s = SETTING_VALUES.includes(setting) ? setting : 'off';
  if (s === 'off') return false;
  if (s === 'all') return true;
  if (isFreeSite(site)) return true;
  if (s === 'free_standard') return ['lite', 'standard'].includes(String(tier || site?.arion_tier || 'lite').toLowerCase());
  return false;
}

/** The places the service area names (for the service area section). Pure. */
function placesOf(business = {}) {
  const a = business.serviceArea && typeof business.serviceArea === 'object' ? business.serviceArea : {};
  const cities = (Array.isArray(a.cities) ? a.cities : []).map((x) => String(x || '').trim()).filter(Boolean);
  const states = (Array.isArray(a.states) ? a.states : []).map((x) => String(x || '').trim()).filter(Boolean);
  return (cities.length ? cities : states).slice(0, 12);
}

/** The voices of every variant, by id (for the on-brand grade). Pure. */
function voicesOf(industry) {
  const out = {};
  const visit = (list) => { for (const v of list || []) out[v.id] = v.voice || []; };
  for (const [k, pool] of Object.entries(industry.sections)) {
    if (k === 'hero') for (const list of Object.values(pool)) visit(list);
    else visit(pool);
  }
  return out;
}

/** The theme as Website Studio's site settings: fonts (only when the Brand kit has none), buttons, spacing. Pure. */
export function themeSettings(theme, brand = {}) {
  if (!theme) return {};
  const hasFonts = !!(brand?.fonts && (brand.fonts.heading || brand.fonts.body));
  const out = {};
  if (!hasFonts && theme.typography) out.typography = { ...theme.typography };
  if (theme.buttons) out.buttons = { ...theme.buttons };
  if (theme.layout) out.layout = { ...theme.layout };
  return out;
}

/**
 * Every page of a build, from the library, or null when the library has no
 * industry for this business (the build then writes with AI as before).
 *
 * @param {object} a
 * @param {object} a.inputs   the build's inputs (business, brand, look, tier)
 * @param {object} a.site     the arion.site row (site_id)
 * @param {Array}  a.plan     the page plan (studioAdapter pagePlan, capped for Free)
 * @param {object} [a.owner]  the interview summary
 * @param {number} [a.year]   the build's year (years in business)
 * @param {number} [a.seed]   another seed is another style of the same words
 * @param {object} [a.library]
 */
export function planTemplateContent({ inputs = {}, site = {}, plan = [], owner = null, year, seed, library = getLibrary() }) {
  const business = inputs.business || {};
  const found = pickIndustry(library, business);
  if (!found) return null;
  const industry = found.industry;
  const s = seedFor({ seed: Number.isInteger(seed) ? seed : inputs.templateSeed, siteId: site.site_id, version: library.version });
  const facts = factsFrom({ business, owner, year });
  if (!facts.business_name) return null;
  const voice = voiceOf(business.brandVoice);
  const theme = pickTheme(library, { look: inputs.look, industryId: industry.id, seed: s });
  const used = { variants: new Set(), sentences: new Set() };
  const places = placesOf(business);
  const blocksByPage = {};
  const picks = [];
  const left = [];
  const layouts = {};
  const servicePages = plan.filter((p) => p.kind === 'service').map((p) => p.title);
  for (const page of plan) {
    if (page.kind === 'product') { blocksByPage[page.id] = []; continue; }
    const layout = pickLayout(industry, page.kind, facts, s);
    if (!layout) { blocksByPage[page.id] = []; continue; }
    layouts[page.id] = layout.id;
    const r = composePage({ industry, page, layout, facts, seed: s, used, voice, ctaLabel: industry.cta_label, places, servicePages });
    blocksByPage[page.id] = r.blocks;
    picks.push(...r.picks);
    for (const k of r.left) left.push({ page: page.id, pageTitle: page.title, kind: k, section: SECTION_NAMES[k] || k, needs: needsFor(poolFor(industry, page.kind, k), facts, k) });
  }
  return {
    source: 'template',
    libraryVersion: library.version,
    industryId: industry.id,
    industryScore: found.score,
    themeId: theme?.id || null,
    theme,
    seed: s,
    voice,
    ctaLabel: industry.cta_label,
    settings: themeSettings(theme, inputs.brand),
    layouts,
    blocksByPage,
    picks,
    left,
    facts,
    /** IDA Basic's on-brand grade of the built site (code, $0). */
    grade: (site_) => gradeOnBrand({ site: site_, facts, voice, picks, voices: voicesOf(industry) }),
  };
}

export { SECTION_KINDS };
export default { planTemplateContent, templatePathOn, settingFrom, pictureCapFrom, themeSettings, interviewModelFor, templateInterviewModelFrom, nextSeed, needsFor, SETTING_NAME, SETTING_VALUES };

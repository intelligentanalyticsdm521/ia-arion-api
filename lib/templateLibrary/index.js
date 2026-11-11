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
import { factsFrom } from './fill.js';
import { pickIndustry, pickTheme, pickLayout, seedFor, voiceOf } from './select.js';
import { composePage } from './compose.js';
import { gradeOnBrand } from './quality.js';
import { isFreeSite } from '../freeSites/policy.js';

export const SETTING_NAME = 'ARION_TEMPLATE_CONTENT';
export const SETTING_VALUES = Object.freeze(['off', 'free', 'free_standard', 'all']);
/** AI pictures a template build may make (the owner's own photos first; the rest are drawn stand-ins). */
export const PICTURE_CAP_NAME = 'ARION_TEMPLATE_PICTURE_CAP';
export const PICTURE_CAP_DEFAULT = 0;
export const PICTURE_CAP_MAX = 6;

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
    for (const k of r.left) left.push({ page: page.id, kind: k });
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
export default { planTemplateContent, templatePathOn, settingFrom, pictureCapFrom, themeSettings, SETTING_NAME, SETTING_VALUES };

/**
 * lib/websiteBuilder/buildPrefill.js — steps A and B of "AI website in
 * minutes" (approved mockup 6 Nov 2026) are filled in from the business's
 * Business Profile and Brand kit, and what the owner types is saved back to
 * them (platform-api: GET /internal/business-profile, GET /internal/brand-kit,
 * PUT /internal/business-profile, /internal/business-basics, /internal/brand-kit).
 *
 * The step-A shape (one object the Portal edits):
 *   { name, kind, industry, description (the story), tagline, targetAudience,
 *     brandVoice (how you sound), services[], serviceArea, differentiators,
 *     licenses, reviewsUrl, social[{network, href}], team[{name, role}],
 *     phone, email, websiteUrl (current website), address{line1, city, state, postal},
 *     hours{mon..sun: {open, close, closed}}, foundedYear ('2016' or '': Year you started) }
 * The step-B shape:
 *   { colors{primary, secondary, accent}, fonts{heading, body}, logoUrl,
 *     hasBrand, suggested{colors, fonts, because}, fontChoices[{value, label}] }
 *
 * The Brand step (Brandon approved MOCKUP_BRAND_STEP_2026-12-08 on 8 Dec 2026, decision 1): fontChoices is the
 * step's whole list (STEP_FONT_NAMES: the mockup's 29, then the fonts the step had before), never only the kit's
 * 14. The Brand kit itself (platform-api lib/brandKit.js FONT_CATALOG) still carries only its 14 and refuses any
 * other name, so brandPatch sends a font only when the kit carries it; the website keeps a font the kit does not
 * carry in its own site settings (studioBuild.js siteFontsFor).
 */

import { platformApiUrl, platformInternalToken } from '../platformEnv.js';
import { suggestBrandFor, hasBrandColors, normHex } from './looks.js';

const TIMEOUT_MS = 8000;

/** The Brand step's fonts, in the Portal's order (src/arion/build/brandChoices.ts BRAND_FONTS). */
export const STEP_FONT_NAMES = Object.freeze([
  'Inter', 'DM Sans', 'Manrope', 'Work Sans', 'Open Sans',
  'Nunito', 'Poppins', 'Rubik', 'Quicksand', 'Lato',
  'Montserrat', 'Oswald', 'Bebas Neue', 'Archivo Black', 'Anton',
  'Playfair Display', 'Merriweather', 'Lora', 'Libre Baskerville', 'PT Serif',
  'Fredoka', 'Baloo 2', 'Bungee', 'Lilita One', 'Chewy',
  'Caveat', 'Kalam', 'Patrick Hand', 'Permanent Marker',
  'Roboto', 'Raleway', 'Karla', 'Source Sans Pro', 'Georgia', 'Inconsolata',
]);

/**
 * The fonts the Brand kit carries (platform-api lib/brandKit.js FONT_CATALOG, 14 names): a patch naming any other
 * is refused whole by platform-api ("is not a font we carry"), colors and logo with it.
 */
export const KIT_FONT_NAMES = Object.freeze(['Inter', 'Roboto', 'Open Sans', 'Lato', 'Montserrat', 'Poppins', 'Oswald', 'Bebas Neue', 'Source Sans Pro', 'Playfair Display', 'Merriweather', 'Lora', 'Georgia', 'Inconsolata']);

/** Does the Brand kit carry this font? Case-insensitive. Pure. */
export function kitCarriesFont(name) {
  const n = String(name || '').trim().toLowerCase();
  return !!n && KIT_FONT_NAMES.some((f) => f.toLowerCase() === n);
}

/** The step's font list, then any font the kit's catalog names that the step does not. Pure. */
export function stepFontChoices(kitCatalog) {
  const out = STEP_FONT_NAMES.map((n) => ({ value: n, label: n }));
  for (const f of Array.isArray(kitCatalog) ? kitCatalog : []) {
    const v = String(f?.value || '').trim();
    if (v && !out.some((x) => x.value.toLowerCase() === v.toLowerCase())) out.push({ value: v, label: v });
  }
  return out;
}

async function call(method, path, body, { fetchImpl = globalThis.fetch, env = process.env } = {}) {
  const base = platformApiUrl(env);
  const token = platformInternalToken(env);
  if (!base || !token) throw Object.assign(new Error('The Business Profile cannot be reached (PLATFORM_API_URL / PLATFORM_INTERNAL_TOKEN not set).'), { code: 'PLATFORM_NOT_CONFIGURED' });
  const res = await fetchImpl(`${base.replace(/\/+$/, '')}${path}`, {
    method,
    headers: { 'x-internal-token': token, 'content-type': 'application/json', 'x-actor': 'AI website builder' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (res.status === 404 && method === 'GET') return null;
  if (!res.ok) {
    const why = json?.rejected ? json.rejected.map((r) => `${r.field}: ${r.message}`).join(' ') : json?.message || json?.error || `HTTP ${res.status}`;
    throw Object.assign(new Error(why), { status: res.status });
  }
  return json;
}

const list = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (v == null ? '' : String(v));

/** The Business Profile answer (internal read) as step A's shape. Pure. */
export function businessFromProfile(view, fallbackName = '') {
  const p = view?.profile || {};
  const basics = view?.borrowed?.basics?.value || {};
  return {
    name: str(basics.businessName || fallbackName),
    kind: str(p.businessKind),
    industry: str(p.industry),
    description: str(p.description),
    tagline: str(p.tagline),
    targetAudience: str(p.targetAudience),
    brandVoice: str(p.brandVoice),
    services: list(p.services).map((s) => str(typeof s === 'string' ? s : s?.name)).filter(Boolean),
    serviceArea: p.serviceArea || null,
    differentiators: str(p.differentiators),
    licenses: str(p.licenses),
    reviewsUrl: str(p.reviewsUrl),
    social: list(p.socialLinks).filter((s) => s && s.network && s.href),
    team: list(p.team).filter((t) => t && t.name),
    phone: str(basics.primaryContactPhone),
    email: str(basics.primaryContactEmail),
    websiteUrl: str(basics.websiteUrl),
    address: { line1: str(basics.addressLine1), city: str(basics.city), state: str(basics.stateProvince), postal: str(basics.postalCode) },
    hours: view?.borrowed?.businessHours?.value || null,
    // "Year you started" (platform-api migration 183, MOCKUP_TEMPLATE_LIBRARY_SCREENS 16 Nov 2026): '' when not given.
    foundedYear: Number.isInteger(p.foundedYear) ? String(p.foundedYear) : '',
    prefilledFields: list(view?.prefilledFields),
  };
}

/** The brand kit (internal read) as step B's shape, with suggestions when there is no brand. Pure. */
export function brandFromKit(kit, business = {}) {
  const has = hasBrandColors(kit);
  const suggested = suggestBrandFor({ businessKind: business.kind, industry: business.industry, description: business.description });
  const colors = has
    ? { primary: normHex(kit.colours.primary), secondary: normHex(kit.colours.secondary), accent: normHex(kit.colours.accent) }
    : { primary: suggested.colors.primary, secondary: suggested.colors.secondary, accent: suggested.colors.accent };
  // The kit says per slot where a value came from: 'default' is not a choice the business made.
  const fontsSet = kit?.sources ? kit.sources.heading_font && kit.sources.heading_font !== 'default' : !!kit?.fonts?.heading;
  return {
    colors,
    fonts: has && fontsSet && kit?.fonts?.heading ? { heading: kit.fonts.heading, body: kit.fonts.body || kit.fonts.heading } : { ...suggested.fonts },
    logoUrl: kit?.logo_url || null,
    hasBrand: has,
    suggested,
    fontChoices: stepFontChoices(list(kit?.fonts?.catalog)),
  };
}

/** One line for the header, the footer and the emitters ("Mon to Fri, 8:00 to 17:00"). Pure. */
export function hoursLine(hours) {
  if (!hours || typeof hours !== 'object') return '';
  const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const NAMES = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
  const fmt = (t) => {
    const [h, m] = String(t || '').split(':').map(Number);
    if (!Number.isFinite(h)) return '';
    const ap = h >= 12 ? 'pm' : 'am';
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${hh}${m ? `:${String(m).padStart(2, '0')}` : ''}${ap}`;
  };
  const groups = [];
  for (const d of DAYS) {
    const v = hours[d];
    if (!v || v.closed || !v.open || !v.close) continue;
    const key = `${v.open}-${v.close}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key && DAYS.indexOf(last.to) === DAYS.indexOf(d) - 1) last.to = d;
    else groups.push({ key, from: d, to: d, open: v.open, close: v.close });
  }
  return groups.map((g) => `${NAMES[g.from]}${g.to !== g.from ? ` to ${NAMES[g.to]}` : ''}, ${fmt(g.open)} to ${fmt(g.close)}`).join('; ');
}

/** The address as one line. Pure. */
export function addressLine(a) {
  if (!a) return '';
  return [a.line1, a.city, [a.state, a.postal].filter(Boolean).join(' ')].map((x) => str(x).trim()).filter(Boolean).join(', ');
}

/** The first year a business may have started in step A's "Year you started". */
export const FIRST_YEAR = 1800;

/** "2016" -> 2016; anything that is not a year from 1800 to this year -> null. Pure apart from the clock's year (or `now`). */
export function foundedYearOf(v, now = new Date()) {
  const t = String(v ?? '').trim();
  if (!/^\d{4}$/.test(t)) return null;
  const n = Number(t);
  return n >= FIRST_YEAR && n <= now.getUTCFullYear() ? n : null;
}

/** What step A saves where: Business Profile answers and the basics. Pure. */
export function splitBusiness(b) {
  const fields = {
    industry: b.industry || null,
    description: b.description || null,
    tagline: b.tagline || null,
    targetAudience: b.targetAudience || null,
    brandVoice: b.brandVoice || null,
    differentiators: b.differentiators || null,
    licenses: b.licenses || null,
    reviewsUrl: b.reviewsUrl || null,
    services: list(b.services).map((s) => String(s).trim()).filter(Boolean).map((name) => ({ name })),
    socialLinks: list(b.social).filter((s) => s && s.network && s.href).map((s) => ({ network: String(s.network), href: String(s.href) })),
    team: list(b.team).filter((t) => t && t.name).map((t) => ({ name: String(t.name), role: String(t.role || '') })),
  };
  if (b.kind) fields.businessKind = b.kind;
  // Year you started: only a real year is saved (a platform-api without the field ignores it).
  const year = foundedYearOf(b.foundedYear);
  if (year) fields.foundedYear = year;
  if (b.serviceArea && typeof b.serviceArea === 'object') fields.serviceArea = b.serviceArea;
  // Empty lists are not answers: they would wipe a saved list the page did not show.
  for (const k of ['services', 'socialLinks', 'team']) if (!fields[k].length) delete fields[k];
  for (const k of Object.keys(fields)) if (fields[k] === null) delete fields[k];
  const basics = {};
  if (b.phone) basics.primaryContactPhone = b.phone;
  if (b.email) basics.primaryContactEmail = b.email;
  if (b.websiteUrl) basics.websiteUrl = b.websiteUrl;
  if (b.address?.line1) basics.addressLine1 = b.address.line1;
  if (b.address?.city) basics.city = b.address.city;
  if (b.address?.state) basics.stateProvince = b.address.state;
  if (b.address?.postal) basics.postalCode = b.address.postal;
  if (b.hours && typeof b.hours === 'object') basics.businessHours = b.hours;
  return { fields, basics };
}

/** Step B as a brand kit patch. Pure. */
export function brandPatch(brand) {
  const patch = {};
  const colours = {};
  for (const k of ['primary', 'secondary', 'accent']) { const v = normHex(brand?.colors?.[k]); if (v) colours[k] = v; }
  if (Object.keys(colours).length) patch.colours = colours;
  const fonts = {};
  // Only a font the kit carries: any other name makes platform-api refuse the whole patch (8 Dec 2026, the Brand
  // step's 29 fonts). The website keeps the others in its own settings (studioBuild.js siteFontsFor).
  if (brand?.fonts?.heading && kitCarriesFont(brand.fonts.heading)) fonts.heading = brand.fonts.heading;
  if (brand?.fonts?.body && kitCarriesFont(brand.fonts.body)) fonts.body = brand.fonts.body;
  if (Object.keys(fonts).length) patch.fonts = fonts;
  if (brand?.logoUrl) patch.logo_url = brand.logoUrl;
  return patch;
}

export async function readPrefill(tenantId, { fallbackName = '', ...opts } = {}) {
  const [view, kit] = await Promise.all([
    call('GET', `/internal/business-profile/${encodeURIComponent(tenantId)}`, undefined, opts).catch((e) => ({ error: e.message })),
    call('GET', `/internal/brand-kit/${encodeURIComponent(tenantId)}`, undefined, opts).catch((e) => ({ error: e.message })),
  ]);
  const business = businessFromProfile(view && !view.error ? view : null, fallbackName);
  const brand = brandFromKit(kit && !kit.error ? kit : null, business);
  return {
    business, brand,
    readProblems: [view?.error && `Business Profile: ${view.error}`, kit?.error && `Brand kit: ${kit.error}`].filter(Boolean),
  };
}

export async function saveBusiness(tenantId, business, opts = {}) {
  const { fields, basics } = splitBusiness(business || {});
  if (Object.keys(fields).length) await call('PUT', `/internal/business-profile/${encodeURIComponent(tenantId)}`, { fields }, opts);
  if (Object.keys(basics).length) await call('PUT', `/internal/business-basics/${encodeURIComponent(tenantId)}`, { basics }, opts);
}

export async function saveBrand(tenantId, brand, opts = {}) {
  const patch = brandPatch(brand);
  if (Object.keys(patch).length) await call('PUT', `/internal/brand-kit/${encodeURIComponent(tenantId)}`, { patch }, opts);
}

export default { readPrefill, saveBusiness, saveBrand, businessFromProfile, brandFromKit, splitBusiness, brandPatch, hoursLine, addressLine, foundedYearOf, stepFontChoices, kitCarriesFont };

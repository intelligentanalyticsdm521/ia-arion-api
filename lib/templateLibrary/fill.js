/**
 * lib/templateLibrary/fill.js - ARION Basic IL: the variable filler
 * (SCOPE_ARION_TEMPLATE_CONTENT_LIBRARY_2026-11-11, "Variable fill").
 *
 * A library sentence such as "{business_name} has proudly served
 * {service_area_list} for {years_in_business} years." is filled ONLY from the
 * business's own answers (step A, the Business Profile, the interview's
 * summary). The rule (memory feedback_ai_website_quality_rules, Brandon 6 Nov
 * 2026: "we are not going to make up fake reviews"; no invented facts):
 *
 *   - a sentence whose variables are not all known is DROPPED, never filled
 *     with a guess, a default or an empty string;
 *   - a variable the filler does not know (a typo in the library) is a
 *     missing variable too (and the library test refuses it);
 *   - the owner's own free words (what makes them different, licenses, what a
 *     service is) are used as given, first sentence only, and never when they
 *     talk about reviews, ratings or testimonials.
 *
 * Code, not a model: $0 per build, the same words every time for the same
 * answers. PURE: no I/O, no Date (the build passes the year), no random.
 */

/** Every variable the library may use, with where its value comes from. */
export const VARIABLES = Object.freeze({
  business_name: 'the business name (step A)',
  city: 'the first city of the service area, else the city of the address',
  home_city: 'the city of the business address (where it is based)',
  state: 'the first state of the service area, else the state of the address',
  service_area_list: 'the service area places, joined ("Ankeny, Altoona and Urbandale")',
  service_area_count: 'how many places the service area names',
  area_radius_miles: 'the service area radius in miles (a radius service area)',
  area_center: 'the center of a radius service area (its postal code)',
  services_list: 'the services as the owner typed them, joined',
  service_count: 'how many services the owner listed',
  service_count_word: 'the same, as a word ("three")',
  first_service: 'the first service the owner listed',
  phone: 'the phone, as people write it',
  email: 'the email',
  hours_line: 'the opening hours, in one line',
  address_line: 'the street address, in one line',
  owner_name: 'the team member whose role is owner or founder',
  tagline: "the owner's tagline",
  target_audience: "who the owner said the business is for",
  differentiators: "what the owner said makes the business different",
  licenses: "the licenses the owner listed, in the owner's words",
  founded_year: 'the year the business started',
  years_in_business: 'whole years since the business started (2 or more)',
  service_name: 'one service, as a title (a service page)',
  service_name_lower: 'one service, as the owner typed it (a service page)',
  service_details: "what the owner said about that one service (a service page)",
});

const VAR_RE = /\{([a-z_]+)\}/g;
const ANY_BRACE = /[{}]/;

/** Words about reviews: never in the library's own words, and owner words that use them are not used. */
export const REVIEW_RE = /\b(reviews?|reviewed|testimonials?|ratings?|rated|five[- ]star|5[- ]star|\d(\.\d)?\s*stars?)\b/i;

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/** Words a customer sees: no em or en dashes, single spaces. Pure. */
export function plainWords(s) {
  return String(s ?? '').replace(/\s*[—–]\s*/g, ', ').replace(/\s+/g, ' ').trim();
}

/** "a, b and c". Pure. */
export function joinWords(list) {
  const l = list.filter(Boolean);
  if (l.length <= 1) return l.join('');
  return `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`;
}

/** A service name as a title; a word the owner capitalized stays as typed. Pure. */
export function titleOf(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').split(' ').map((w) => (/[A-Z]/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

/** A service name inside a sentence: as typed, its first letter lowered unless the word is an acronym or a brand ("HVAC", "iPhone"). Pure. */
export function lowerOf(name) {
  const t = String(name || '').trim().replace(/\s+/g, ' ');
  if (!t) return '';
  const first = t.split(' ')[0];
  if (/^[A-Z][a-z]/.test(first) && first.slice(1) === first.slice(1).toLowerCase()) return t.charAt(0).toLowerCase() + t.slice(1);
  return t;
}

/**
 * The owner's free words as one usable sentence, or '' (not usable): the first
 * sentence, at most 200 characters, never about reviews, no trailing period
 * (the library's sentence ends it). Pure.
 */
export function ownerWords(v, max = 200) {
  const t = plainWords(typeof v === 'string' ? v : '');
  if (!t) return '';
  const first = (t.match(/^(.+?[.!?])(\s|$)/) || [null, t])[1].trim();
  const clean = first.replace(/[.!?]+$/, '').trim();
  if (!clean || clean.length > max || REVIEW_RE.test(clean) || ANY_BRACE.test(clean)) return '';
  return clean;
}

/** A US number as people write it, (712) 249-7509; anything else as given. Pure. */
export function phoneShown(phone) {
  const raw = String(phone || '').trim();
  const d = raw.replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  return ten.length === 10 && !/^\+(?!1)/.test(raw) ? `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}` : raw;
}

const placeName = (v) => plainWords(typeof v === 'string' ? v : '').replace(/[{}]/g, '');

/**
 * The facts a build may say, from the business's own answers only. A fact
 * that was not given is ABSENT (never an empty string). Pure.
 * @param {object} a
 * @param {object} a.business   the build's inputs.business (step A and the Business Profile)
 * @param {object} [a.owner]    the interview summary ({ services: [{ name, details }] })
 * @param {number} [a.year]     the build's year (for years in business)
 */
export function factsFrom({ business = {}, owner = null, year } = {}) {
  const f = {};
  const put = (k, v) => { const s = typeof v === 'number' ? String(v) : String(v ?? '').trim(); if (s && !ANY_BRACE.test(s)) f[k] = s; };
  put('business_name', placeName(business.name));
  const area = business.serviceArea && typeof business.serviceArea === 'object' ? business.serviceArea : {};
  const cities = (Array.isArray(area.cities) ? area.cities : []).map(placeName).filter(Boolean);
  const states = (Array.isArray(area.states) ? area.states : []).map(placeName).filter(Boolean);
  const parts = business.addressParts && typeof business.addressParts === 'object' ? business.addressParts : {};
  put('city', cities[0] || placeName(parts.city));
  put('home_city', placeName(parts.city));
  put('state', states[0] || placeName(parts.state));
  const places = (cities.length ? cities : states).slice(0, 8);
  if (places.length) { put('service_area_list', joinWords(places)); put('service_area_count', places.length); }
  if (area.kind === 'radius' && Number(area.miles) > 0 && area.center_postal_code) {
    put('area_radius_miles', Math.round(Number(area.miles)));
    put('area_center', placeName(area.center_postal_code));
  }
  const services = (Array.isArray(business.services) ? business.services : []).map((s) => plainWords(typeof s === 'string' ? s : s?.name || '')).filter(Boolean).slice(0, 12);
  if (services.length) {
    put('services_list', joinWords(services.map(lowerOf)));
    put('service_count', services.length);
    if (services.length <= 12) put('service_count_word', NUMBER_WORDS[services.length]);
    put('first_service', lowerOf(services[0]));
  }
  if (business.phone) put('phone', phoneShown(business.phone));
  if (business.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(business.email).trim())) put('email', String(business.email).trim());
  put('hours_line', plainWords(business.hoursLine || ''));
  put('address_line', plainWords(typeof business.address === 'string' ? business.address : ''));
  const lead = (Array.isArray(business.team) ? business.team : []).find((t) => t && t.name && /owner|founder/i.test(String(t.role || '')));
  if (lead) put('owner_name', placeName(lead.name));
  put('tagline', ownerWords(business.tagline, 120));
  put('target_audience', ownerWords(business.targetAudience, 120));
  put('differentiators', ownerWords(business.differentiators));
  put('licenses', ownerWords(business.licenses, 160));
  const founded = Number.parseInt(business.foundedYear ?? business.founded_year, 10);
  if (Number.isInteger(year) && Number.isInteger(founded) && founded >= 1800 && founded <= year) {
    put('founded_year', founded);
    if (year - founded >= 2) put('years_in_business', year - founded);
  }
  // The owner's words about each service, by its name (the interview summary).
  f.__services = services.map((name) => {
    const hit = (Array.isArray(owner?.services) ? owner.services : []).find((s) => s && String(s.name || '').trim().toLowerCase() === name.toLowerCase());
    return { name, title: titleOf(name), lower: lowerOf(name), details: ownerWords(hit?.details || '', 240) };
  });
  return f;
}

/** The facts for one service's page: the site's facts plus that service. Pure. */
export function serviceFacts(facts, service) {
  const out = { ...facts };
  if (service?.title) out.service_name = service.title;
  if (service?.lower) out.service_name_lower = service.lower;
  if (service?.details) out.service_details = service.details;
  return out;
}

/** The variables a template names. Pure. */
export function variablesOf(tpl) {
  return [...String(tpl).matchAll(VAR_RE)].map((m) => m[1]);
}

/** A sentence's first letter up (a sentence may start with a lowered service name). Pure. */
function capFirst(s) {
  return s.replace(/^([^A-Za-z0-9]*)([a-z])/, (_m, a, b) => a + b.toUpperCase());
}

/**
 * One template filled, or null when any variable is missing (or unknown).
 * Never returns text with a brace in it. Pure.
 */
export function fillTemplate(tpl, facts) {
  if (typeof tpl !== 'string') return null;
  let missing = false;
  const out = tpl.replace(VAR_RE, (_m, name) => {
    const v = Object.prototype.hasOwnProperty.call(VARIABLES, name) ? facts[name] : undefined;
    if (typeof v !== 'string' || !v) { missing = true; return ''; }
    return v;
  });
  if (missing || ANY_BRACE.test(out)) return null;
  const text = capFirst(plainWords(out).replace(/\s+([,.!?;:])/g, '$1').replace(/([.!?])\1+/g, '$1'));
  return text || null;
}

/** A string, or { any: [...] } (the first that fills). null when none fills. Pure. */
export function fillOne(spec, facts) {
  if (typeof spec === 'string') return fillTemplate(spec, facts);
  if (spec && Array.isArray(spec.any)) {
    for (const t of spec.any) { const s = fillTemplate(t, facts); if (s) return s; }
  }
  return null;
}

/**
 * Sentences: each a string or { any }; a sentence that cannot be filled is
 * dropped. The rest joined with a space, or null when none is left. Pure.
 */
export function fillSentences(list, facts) {
  const arr = Array.isArray(list) ? list : [list];
  const out = arr.map((s) => fillOne(s, facts)).filter(Boolean);
  return out.length ? out.join(' ') : null;
}

/** A field: one string / { any } (fill or null), or a list of sentences. Pure. */
export function fillField(spec, facts) {
  if (spec == null) return null;
  return Array.isArray(spec) ? fillSentences(spec, facts) : fillOne(spec, facts);
}

export default { VARIABLES, factsFrom, serviceFacts, fillTemplate, fillOne, fillSentences, fillField, variablesOf, ownerWords, plainWords, joinWords, phoneShown, titleOf, lowerOf, REVIEW_RE };

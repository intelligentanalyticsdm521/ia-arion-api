/**
 * lib/templateLibrary/compose.js - a library variant filled into the SAME
 * block JSON the emitters write (lib/websiteBuilder/emitters/*: hero,
 * services, about, faq, cta, contact) or the library's own sections (why_us,
 * process, service_areas; lib/websiteBuilder/studioAdapter.js draws all of
 * them as Website Studio sections). Code converts; no model is called.
 *
 * Every builder returns null when the variant cannot be filled from the
 * business's answers (lib/templateLibrary/fill.js): the selector then tries
 * the next variant, and a section no variant can fill is left out. Nothing
 * here writes a review, a rating, a price, a time or a promise the business
 * did not give. PURE.
 */

import { fillField, fillOne, serviceFacts } from './fill.js';
import { seededOrder, pickVariant, normSentence, sentencesIn, isUsedSentence } from './select.js';

const CONTACT_HREF = '/contact/';
const telOf = (phone) => `tel:${String(phone || '').replace(/[^0-9+]/g, '')}`;

/** The catalog entry for one service (its name matched), else the industry's fallback. Pure. */
export function catalogFor(industry, service) {
  const name = String(service?.name || service?.title || '').toLowerCase();
  return industry.service_catalog.find((c) => c.match && new RegExp(c.match, 'i').test(name)) || industry.service_fallback || { icon: 'check', lines: [] };
}

/**
 * The words on one service's card: the owner's own words about it first
 * (once on the site), then the industry's lines for that kind of service,
 * none already on the site. `count` sentences at most. Pure.
 */
export function serviceLine({ industry, service, facts, seed, used, place, count = 1, ownPage = false, nearby = [] }) {
  const f = serviceFacts(facts, service);
  const out = [];
  // `nearby`: the sentences of the cards before this one in the same block (two services of the same kind, such as
  // "Seasonal tune-ups" and "Duct cleaning", never say the same sentence side by side; found 16 Nov 2026).
  const taken = (s) => isUsed(used, s) || out.some((o) => normSentence(o) === normSentence(s)) || nearby.some((o) => normSentence(o) === normSentence(s));
  // The owner's own words about a service go on that service's own page (its "About"); on a card only when it has none.
  if (service.details && !ownPage) {
    const own = `${service.details}.`.replace(/\.\.$/, '.');
    if (!taken(own)) out.push(own);
  }
  const entry = catalogFor(industry, service);
  const lines = Array.isArray(entry.lines) ? entry.lines : [];
  for (const i of seededOrder(lines.length, seed, `svc|${service.name}|${place}`)) {
    if (out.length >= count) break;
    const s = fillOne(lines[i], f);
    if (s && !taken(s)) out.push(s);
  }
  return { text: out.join(' '), icon: entry.icon || 'check' };
}

/* ── One builder per section kind ───────────────────────────────────────── */

function buildHero(v, c) {
  const headline = fillField(v.headline, c.facts);
  const subheadline = fillField(v.subheadline, c.facts);
  if (!headline || !subheadline) return null;
  return {
    headline, subheadline,
    cta_text: fillField(v.cta, c.facts) || c.ctaLabel,
    cta_href: CONTACT_HREF,
    image_alt: fillField(v.image_alt, c.facts) || `${c.facts.business_name}: ${c.industry.words.job}`,
    background_style: 'solid',
  };
}

function buildServices(v, c) {
  const list = c.facts.__services || [];
  if (!list.length) return null;
  const headline = fillField(v.headline, c.facts);
  if (!headline) return null;
  const expanded = c.page.kind === 'services';
  const nearby = [];
  const services = list.map((s) => {
    const line = serviceLine({ industry: c.industry, service: s, facts: c.facts, seed: c.seed, used: c.used, place: `${c.page.id}|${v.id}`, count: expanded ? 2 : 1, ownPage: (c.servicePages || []).includes(s.title), nearby });
    nearby.push(...sentencesIn(line.text || ''));
    return { title: s.title, description: line.text || '', icon_name: line.icon };
  });
  return { headline, subheadline: fillField(v.subheadline, c.facts) || '', services };
}

/** Words with the sentences already on the site taken out ('' when none is left). Pure. */
export function freshWords(text, used) {
  return sentencesIn(text).filter((s) => !isUsed(used, s)).join(' ');
}

/** Is this sentence on the site already (the same, or one holding the other)? Pure. */
export function isUsed(used, sentence) {
  return isUsedSentence(used, normSentence(sentence));
}

function paragraphsOf(spec, facts, used) {
  return (Array.isArray(spec) ? spec : []).map((p) => freshWords(fillField(p, facts) || '', used)).filter(Boolean);
}

function buildAbout(v, c) {
  const headline = fillField(v.headline, c.facts);
  const story = paragraphsOf(v.paragraphs, c.facts, c.used);
  if (!headline || !story.length) return null;
  return {
    headline,
    subheadline: fillField(v.subheadline, c.facts) || '',
    story_paragraphs: story,
    values: [],
    image_alt: fillField(v.image_alt, c.facts) || `${c.facts.business_name} at work`,
  };
}

function buildServiceAreas(v, c) {
  const places = c.places || [];
  if (!places.length) return null;
  const headline = fillField(v.headline, c.facts);
  const body = freshWords(fillField(v.body, c.facts) || '', c.used);
  if (!headline || !body) return null;
  return { headline, body, places };
}

function pairs(list, facts, a, b, min, max) {
  const out = [];
  for (const it of Array.isArray(list) ? list : []) {
    if (out.length >= max) break;
    if (!(it.when ? whenHolds(it.when, facts) : true)) continue;
    const x = fillField(it[a], facts);
    const y = fillField(it[b], facts);
    if (x && y) out.push([x, y]);
  }
  return out.length >= min ? out : null;
}

function whenHolds(when, facts) {
  return (Array.isArray(when) ? when : [when]).every((n) => typeof facts[n] === 'string' && facts[n]);
}

function buildWhyUs(v, c) {
  const headline = fillField(v.headline, c.facts);
  const points = pairs(v.points, c.facts, 'title', 'description', 3, 4);
  if (!headline || !points) return null;
  return { headline, subheadline: fillField(v.subheadline, c.facts) || '', points: points.map(([title, description]) => ({ title, description })) };
}

function buildProcess(v, c) {
  const headline = fillField(v.headline, c.facts);
  const steps = pairs(v.steps, c.facts, 'title', 'description', 3, 4);
  if (!headline || !steps) return null;
  return { headline, subheadline: fillField(v.subheadline, c.facts) || '', steps: steps.map(([title, description]) => ({ title, description })) };
}

function buildFaq(v, c) {
  const headline = fillField(v.headline, c.facts);
  if (!headline) return null;
  const faqs = [];
  for (const it of Array.isArray(v.items) ? v.items : []) {
    if (faqs.length >= 6) break;
    const question = fillField(it.q, c.facts);
    const answer = fillField(it.a, c.facts);
    if (!question || !answer) continue;
    // A question already answered on the site is not asked again (a service page FAQ beside the Services page's).
    if ([question, ...sentencesIn(answer)].some((s) => isUsed(c.used, s))) continue;
    faqs.push({ question, answer });
  }
  if (faqs.length < 3) return null;
  return { headline, subheadline: fillField(v.subheadline, c.facts) || '', faqs };
}

function buildCta(v, c) {
  const headline = fillField(v.headline, c.facts);
  if (!headline) return null;
  const phone = c.facts.phone;
  const second = phone ? fillField(v.secondary || 'Call {phone}', c.facts) : null;
  return {
    headline,
    subheadline: fillField(v.subheadline, c.facts) || '',
    primary_cta_text: fillField(v.primary, c.facts) || c.ctaLabel,
    primary_cta_href: CONTACT_HREF,
    secondary_cta_text: second || '',
    secondary_cta_href: second ? telOf(phone) : '',
    background_style: 'solid',
  };
}

function buildContact(v, c) {
  const headline = fillField(v.headline, c.facts);
  if (!headline) return null;
  const methods = [];
  if (c.facts.phone) methods.push({ kind: 'phone', label: 'Call us', value: c.facts.phone, href: telOf(c.facts.phone) });
  if (c.facts.email) methods.push({ kind: 'email', label: 'Email', value: c.facts.email, href: `mailto:${c.facts.email}` });
  if (c.facts.address_line) methods.push({ kind: 'address', label: 'Find us', value: c.facts.address_line, href: '' });
  return {
    headline,
    subheadline: fillField(v.subheadline, c.facts) || '',
    contact_methods: methods,
    form_config: { fields: [...c.industry.form_fields], submit_text: fillField(v.submit, c.facts) || 'Send' },
  };
}

export const BUILDERS = Object.freeze({
  hero: buildHero, services: buildServices, about: buildAbout, service_areas: buildServiceAreas,
  why_us: buildWhyUs, process: buildProcess, faq: buildFaq, cta: buildCta, contact: buildContact,
});

/** What a variant must have to be picked first: an About with at least three sentences of story. Pure. */
const ENOUGH = Object.freeze({
  about: (b) => (b.story_paragraphs || []).reduce((n, p) => n + sentencesIn(p).length, 0) >= 3,
});

/** The sentences of a block, as the repeat check reads them (buttons and service names are not). Pure. */
export function sentencesOf(kind, b) {
  const out = [];
  const add = (t) => { for (const s of sentencesIn(t)) out.push(s); };
  add(b.headline); add(b.subheadline);
  if (kind === 'services') for (const s of b.services || []) add(s.description);
  if (kind === 'about') for (const p of b.story_paragraphs || []) add(p);
  if (kind === 'service_areas') add(b.body);
  if (kind === 'why_us') for (const p of b.points || []) { add(p.title); add(p.description); }
  if (kind === 'process') for (const p of b.steps || []) add(p.description);
  if (kind === 'faq') for (const f of b.faqs || []) { add(f.question); add(f.answer); }
  return out;
}

/** The pool a section of a page draws from. Pure. */
export function poolFor(industry, pageKind, kind) {
  const s = industry.sections;
  if (kind === 'hero') return (s.hero || {})[pageKind] || [];
  if (pageKind === 'service' && kind === 'about') return s.service_about || [];
  if (pageKind === 'service' && kind === 'faq') return s.service_faq || [];
  if (pageKind === 'service' && kind === 'cta') return s.service_cta || [];
  return s[kind] || [];
}

/**
 * One page's blocks, in the layout's order. A section no variant can fill is
 * left out (and listed in `left`). Pure; `used` is the site's, shared by every
 * page so nothing repeats.
 */
export function composePage({ industry, page, layout, facts, seed, used, voice, ctaLabel, places, servicePages = [] }) {
  const f = page.kind === 'service' ? serviceFacts(facts, (facts.__services || []).find((s) => s.title === page.title) || { title: page.title, lower: page.title.toLowerCase() }) : facts;
  const c = { industry, page, facts: f, seed, used, ctaLabel, places, servicePages };
  const blocks = [];
  const picks = [];
  const left = [];
  for (const kind of layout.sections) {
    const build = BUILDERS[kind];
    const got = build ? pickVariant(poolFor(industry, page.kind, kind), {
      seed, key: `${page.id}|${kind}`, voice, used,
      build: (v) => build(v, c),
      sentencesOf: (b) => sentencesOf(kind, b),
      enough: ENOUGH[kind] || null,
    }) : null;
    if (!got) { left.push(kind); continue; }
    blocks.push({ kind, block: got.block });
    picks.push({ page: page.id, kind, variant: got.variant.id });
  }
  return { blocks, picks, left };
}

export default { BUILDERS, composePage, sentencesOf, poolFor, serviceLine, catalogFor };

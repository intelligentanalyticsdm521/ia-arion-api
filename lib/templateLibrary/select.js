/**
 * lib/templateLibrary/select.js - which industry, theme, page layout and
 * section variant a build uses, from the business's own answers
 * (SCOPE_ARION_TEMPLATE_CONTENT_LIBRARY_2026-11-11, "Selection rules").
 *
 *   industry  the industry whose words match the business kind, industry,
 *             description and services best (none matches: no template build)
 *   theme     the owner's look (step C) for that industry; fonts only when the
 *             Brand kit has none
 *   layout    per page, the first layout whose conditions the answers meet,
 *             seeded among the ones that do
 *   variant   per section, the owner's voice first, seeded; a variant that
 *             cannot be filled, or would repeat a sentence already on the
 *             site, is skipped
 *
 * The SEED makes it deterministic: the same website and the same answers make
 * the same site every time; another seed is another style of the same words.
 * PURE: no I/O, no Date, no Math.random.
 */

/** FNV-1a, 32 bit. Pure. */
export function hashOf(text) {
  let h = 0x811c9dc5;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32: a small seeded generator. Pure. */
function generator(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 0..n-1 in an order fixed by the seed and the key. Pure. */
export function seededOrder(n, seed, key) {
  const next = generator(hashOf(`${seed}|${key}`));
  const out = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The build's seed: given, else from the website (the same site builds the same words). Pure. */
export function seedFor({ seed, siteId, version }) {
  if (Number.isInteger(seed) && seed >= 0) return seed >>> 0;
  return hashOf(`${String(siteId || 'site').toLowerCase()}|${version || ''}`);
}

/** The owner's "how you sound" as one of the library's voices, or null. Pure. */
export function voiceOf(brandVoice) {
  const w = String(brandVoice || '').toLowerCase();
  if (!w.trim()) return null;
  if (/bold|energ|confident|punchy|direct|strong/.test(w)) return 'bold';
  if (/professional|formal|expert|polished|serious|business/.test(w)) return 'professional';
  if (/warm|caring|gentle|kind|family/.test(w)) return 'warm';
  if (/friendly|casual|plain|relaxed|fun|easy/.test(w)) return 'friendly';
  return null;
}

/** The text the industry is recognized from: kind, industry, description, services. Pure. */
export function businessWords(business = {}) {
  const services = (Array.isArray(business.services) ? business.services : []).map((s) => (typeof s === 'string' ? s : s?.name || ''));
  return [business.kind, business.industry, business.description, ...services].map((x) => String(x || '')).join(' ').toLowerCase();
}

/**
 * The library industry for this business, or null. Each industry's match words
 * are counted in the kind and industry (worth 3) and in the description and
 * services (worth 1); the most wins, the library's order breaks a tie. Pure.
 */
export function pickIndustry(library, business = {}) {
  const head = `${business.kind || ''} ${business.industry || ''}`.toLowerCase();
  const all = businessWords(business);
  let best = null;
  for (const ind of library.industries) {
    let score = 0;
    for (const m of ind.match) {
      const re = new RegExp(m, 'i');
      if (re.test(head)) score += 3;
      else if (re.test(all)) score += 1;
    }
    if (score > 0 && (!best || score > best.score)) best = { industry: ind, score };
  }
  return best;
}

/** The theme for the owner's look and the industry, seeded among the ones that fit. Pure. */
export function pickTheme(library, { look, industryId, seed }) {
  const fits = library.themes.filter((t) => t.look === look && (t.industries.includes(industryId) || t.industries.includes('any')));
  const own = fits.filter((t) => t.industries.includes(industryId));
  const list = own.length ? own : fits;
  if (!list.length) return null;
  return list[seededOrder(list.length, seed, `theme|${look}|${industryId}`)[0]];
}

/** Do the answers meet a layout's or variant's conditions? Pure. */
export function conditionsMet(when, facts) {
  for (const c of Array.isArray(when) ? when : []) {
    const neg = c.startsWith('!');
    const name = neg ? c.slice(1) : c;
    let has;
    if (name === 'many_places') has = Number(facts.service_area_count || 0) >= 3;
    else if (name === 'many_services') has = Number(facts.service_count || 0) >= 3;
    else has = typeof facts[name] === 'string' && !!facts[name];
    if (neg ? has : !has) return false;
  }
  return true;
}

/** The page's layout: seeded among the layouts whose conditions hold (a layout with none always holds). Pure. */
export function pickLayout(industry, pageKind, facts, seed) {
  const list = (industry.layouts[pageKind] || []).filter((l) => conditionsMet(l.when, facts));
  if (!list.length) return null;
  return list[seededOrder(list.length, seed, `layout|${pageKind}`)[0]];
}

/**
 * One section's variant. `build(variant)` fills it (null when it cannot be
 * filled); `sentencesOf(block)` lists its sentences. The owner's voice first,
 * then the seeded order; a variant used already on this site, or one whose
 * sentences are already on it, is skipped; so is one without `enough` to
 * say (the first round only). Second round: a used variant may come back
 * when its filled words are new (a service's own page names its service).
 * Returns { variant, block } or null (the section is left out).
 */
export function pickVariant(pool, { seed, key, voice, build, sentencesOf, used, enough = null }) {
  const list = Array.isArray(pool) ? pool : [];
  const order = seededOrder(list.length, seed, key).map((i) => list[i]);
  const ranked = voice ? [...order.filter((v) => (v.voice || []).includes(voice)), ...order.filter((v) => !(v.voice || []).includes(voice))] : order;
  for (const round of [1, 2]) {
    for (const v of ranked) {
      if (round === 1 && used.variants.has(v.id)) continue;
      const block = build(v);
      if (!block) continue;
      // First round: only a variant with enough to say for this business (an About with a real story).
      if (round === 1 && enough && !enough(block)) continue;
      const sentences = sentencesOf(block).map(normSentence).filter(Boolean);
      if (sentences.some((s) => isUsedSentence(used, s))) continue;
      used.variants.add(v.id);
      for (const s of sentences) used.sentences.add(s);
      return { variant: v, block };
    }
  }
  return null;
}

/** Is a (normalized) sentence on the site already: the same, or one of 5 words or more holding the other? Pure. */
export function isUsedSentence(used, k) {
  if (!k) return false;
  if (used.sentences.has(k)) return true;
  if (k.split(' ').length < 5) return false;
  for (const u of used.sentences) if (u.split(' ').length >= 5 && (u.includes(k) || k.includes(u))) return true;
  return false;
}

/** A sentence as compared for repeats: lower case, letters and digits only. Pure. */
export function normSentence(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Text split into sentences. Pure. */
export function sentencesIn(text) {
  return String(text || '').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

export default { hashOf, seededOrder, seedFor, voiceOf, pickIndustry, pickTheme, pickLayout, pickVariant, conditionsMet, normSentence, sentencesIn, businessWords };

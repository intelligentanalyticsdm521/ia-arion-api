/**
 * lib/websiteBuilder/buildPictures.js — the new website's pictures, made with
 * AI (Brandon, 6 Nov 2026: "write content and media with AI so we have
 * something up for them to review. Then they can go and manually edit things").
 *
 * The SAME picture path as the studios' media picker (Generate with AI):
 * LUMEN-API's imageStudio.generateImageVariations, through its internal door
 * POST /api/v1/internal/website-build/pictures. The pictures land in the
 * business's Media library, are metered on its AI credits like any picture it
 * makes, and are marked as stand-ins on the page until the owner replaces
 * them. Photos the owner gave in step B are used first; a place with neither
 * gets a drawn stand-in (studioAdapter.standInImage).
 *
 * Dev: with the writing stand-in on (aiDevStub), no picture is made (no money
 * is spent); the drawn stand-ins show. Production: the real model.
 */

import { devStubActive } from './aiDevStub.js';

/** The places a picture goes, at most 6 (each is a paid picture). Pure. */
export function picturePlan({ business = {}, plan = [], own = {} }) {
  const what = String(business.industry || 'small business').trim();
  const where = [...(business.serviceArea?.cities || [])].slice(0, 2).join(' and ');
  const style = 'Realistic photograph, natural light, no words, no logos, no faces close up.';
  const slots = [];
  if (!own.hero?.src) slots.push({ slot: 'hero', prompt: `${what} at work${where ? ` in ${where}` : ''}: a wide, bright scene that shows the job done well. ${style}` });
  if (!own.about?.src) slots.push({ slot: 'about', prompt: `The team of a ${what} business on the job${where ? ` in ${where}` : ''}, friendly and professional. ${style}` });
  for (const p of plan.filter((x) => x.kind === 'service').slice(0, 4)) {
    const key = `service:${p.title.toLowerCase()}`;
    if (!own[key]?.src) slots.push({ slot: key, prompt: `${p.title} by a ${what} business: the work itself, close enough to see the quality. ${style}` });
  }
  return slots.slice(0, 6);
}

/**
 * Make the pictures. Never throws: what failed is said in `problems`.
 * @returns {{ pictures: Record<string, {src, alt, assetId, origin}>, problems: string[], skipped: string|null }}
 */
export async function makePictures(tenantId, slots, { env = process.env, fetchImpl = globalThis.fetch, altFor = (s) => s } = {}) {
  if (!slots.length) return { pictures: {}, problems: [], skipped: null };
  if (devStubActive(env)) return { pictures: {}, problems: [], skipped: 'development copy: drawn stand-ins, no picture made' };
  const base = String(env.LUMEN_API_BASE_URL || env.SPARK_API_BASE_URL || '').replace(/\/+$/, '');
  const token = env.LUMEN_INTERNAL_SERVICE_TOKEN || env.LUMEN_EMAIL_INTERNAL_TOKEN || env.LUMEN_WALKTHROUGH_SEED_TOKEN || '';
  if (!base || !token) return { pictures: {}, problems: ['Pictures could not be made: LUMEN_API_BASE_URL / LUMEN_INTERNAL_SERVICE_TOKEN are not set.'], skipped: null };
  try {
    const res = await fetchImpl(`${base}/api/v1/internal/website-build/pictures`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': token },
      body: JSON.stringify({ tenantId, pictures: slots }), signal: AbortSignal.timeout(240_000),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) return { pictures: {}, problems: [`Pictures could not be made: ${j?.error?.message || `HTTP ${res.status}`}`], skipped: null };
    const pictures = {};
    const problems = [];
    for (const p of j?.data?.pictures || []) {
      if (p.url) pictures[p.slot] = { src: p.url, alt: altFor(p.slot), assetId: p.assetId || undefined, origin: 'ai' };
      else problems.push(`${p.slot}: ${p.error || 'no picture'}`);
    }
    return { pictures, problems, skipped: null };
  } catch (e) {
    return { pictures: {}, problems: [`Pictures could not be made: ${e.message}`], skipped: null };
  }
}

/** Step B's own photos as the adapter's places (the first for the About band, the next for the top of Home). Pure. */
export function ownPictures(brandPictures = {}) {
  const out = {};
  if (brandPictures.about?.src) out.about = { ...brandPictures.about, origin: 'upload' };
  if (brandPictures.hero?.src) out.hero = { ...brandPictures.hero, origin: 'upload' };
  // Step B's "Use my own job photos" on a template build (MOCKUP_TEMPLATE_LIBRARY_SCREENS 16 Nov 2026): a photo per
  // service page too, by the same key the AI picture plan uses ("service:<title, lower case>"); at most 4.
  const services = Object.keys(brandPictures || {}).filter((k) => /^service:[^\s].{0,119}$/.test(k) && brandPictures[k]?.src).slice(0, 4);
  for (const k of services) out[k] = { ...brandPictures[k], origin: 'upload' };
  return out;
}

export default { picturePlan, makePictures, ownPictures };

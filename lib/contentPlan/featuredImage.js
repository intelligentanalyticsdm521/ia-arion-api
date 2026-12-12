// lib/contentPlan/featuredImage.js — the featured image of a planned blog draft
// (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING 3.2).
//
//   1. the prompt: the draft's own cover_image_prompt, the playbook's image
//      rules when it has any, and always "no text, no letters, no logos"
//   2. gpt-image-1 at 1536x1024 (lib/imageGen.js generateOne: the key from Key
//      Vault), metered through meterAndAudit like every model call here
//   3. cropped to 1200x630, or the size the playbook names (settings
//      image_size "WxH"), with sharp (in the process; no browser):
//      the picture fills the frame, centered, nothing stretched
//   4. stored with the draft: blob content-agent/<tenant>/<output>/featured.jpg,
//      arion.content_agent_output.featured_image_uri / featured_image_alt
//
// BEST EFFORT AND HONEST. A picture that could not be made never costs the
// draft: the draft waits in Needs you without one and the answer says why. A
// row is only said to have a picture once the blob AND the column are written.

import sql from 'mssql';
import { meterAndAudit } from '../argus/callWrapper.js';
import { generateOne, COST_PER_IMAGE_USD } from '../imageGen.js';
import { storeAsset } from '../contentAgent/assetStore.js';
import { ACTION } from '../contentAgent/drafting.js';
import { calibrationOf } from '../voice/voiceBlock.js';

export const DEFAULT_SIZE = Object.freeze({ width: 1200, height: 630 });
export const GENERATE_SIZE = '1536x1024';
/** A social post's picture: square (Instagram and Facebook both take it). */
export const SOCIAL_SIZE = Object.freeze({ width: 1080, height: 1080 });
export const SOCIAL_GENERATE_SIZE = '1024x1024';
// gpt-image-1 stopped generating on this account (26 Oct 2026); gpt-image-2 answers.
export const IMAGE_MODEL = 'gpt-image-2';
export const NO_TEXT = 'No text, no letters, no words, no numbers, no logos, no watermarks anywhere in the picture.';

export const IMAGE_WORDS = Object.freeze({
  failed: "The picture for this post couldn't be made this time, so it has none yet.",
  notStored: "The picture for this post was made but couldn't be saved, so it has none yet.",
});

/** The playbook's own lines about pictures (a section whose heading names them), or ''. PURE. */
export function imageRulesFrom(md, max = 800) {
  const lines = String(md || '').split(/\r?\n/);
  const out = [];
  let inside = false;
  let level = 0;
  for (const line of lines) {
    const h = /^(#{1,6})\s+(.*)$/.exec(line.trim());
    if (h) {
      if (inside && h[1].length <= level) break;
      if (/\b(image|images|picture|pictures|photo|photos|photography|visual|visuals|featured)\b/i.test(h[2])) {
        inside = true; level = h[1].length; continue;
      }
    }
    if (inside && line.trim()) out.push(line.trim());
  }
  return out.join(' ').slice(0, max);
}

/** The crop size: the playbook's "image_size" ("1200x630") when it names one, else 1200x630. PURE. */
export function sizeFrom(settings) {
  const m = /^\s*(\d{3,4})\s*[x×]\s*(\d{3,4})\s*$/i.exec(String(settings?.image_size || settings?.featured_image_size || ''));
  if (!m) return { ...DEFAULT_SIZE };
  const width = Math.min(2400, Math.max(300, Number(m[1])));
  const height = Math.min(2400, Math.max(200, Number(m[2])));
  return { width, height };
}

/**
 * The picture types a picture generator can make (IDA voice phase 2, 10 Dec 2026, question (a) of the look rounds:
 * LUMEN calibration.PICTURE_TYPES). "Your product" is the business's own screens only, and a diagram or words only
 * are drawn from words, so none of those is generated. The first look round's names stay for a business that ranked
 * before the two questions.
 */
export const PICTURE_LOOKS = Object.freeze(['Your work', 'Abstract', 'Abstract tech', 'Person at work', 'Real job or finished result']);

/**
 * The owner's best-ranked picture type that a picture can be ("social", or the blog featured image's), from the saved
 * calibration (layers.calibration); null when none was ranked. A preference only. PURE.
 */
export function pictureLookOf(calibration, channel = 'blog') {
  const c = calibrationOf(calibration);
  if (!c) return null;
  const social = c.pictureSocial || c.visualSocial || [];
  const blog = c.pictureBlog || c.visualBlog || [];
  const order = channel === 'social' ? social : (blog.length ? blog : social);
  return order.find((l) => PICTURE_LOOKS.includes(l.name)) || null;
}

/**
 * The picture type THIS draft picked (voice_pick_json, lib/voice/voicePicks.js: sometimes an "exploring" one), when a
 * picture can be that type; null otherwise (then the owner's top-ranked look is used). Gate E 12 Dec 2026: the image
 * used the top-ranked look while the draft said "Trying something new: a Person at work picture". PURE.
 */
export function draftPictureOf(draft) {
  let p = draft && (draft.voicePick || draft.voice_pick_json);
  if (typeof p === 'string') { try { p = JSON.parse(p); } catch { p = null; } }
  const pic = p && p.picture;
  return pic && PICTURE_LOOKS.includes(pic.name) ? { key: pic.key, name: pic.name, what: pic.what || '' } : null;
}

/** The image prompt. PURE. */
export function buildImagePrompt({ coverPrompt, title, imageRules = '', social = false, look = null }) {
  const base = String(coverPrompt || '').trim() || `A photograph that fits a ${social ? 'social media post' : 'blog post'} titled "${String(title || '').slice(0, 140)}".`;
  return [
    base.slice(0, 1500),
    social
      ? 'A square picture for a social media post, with the main subject near the center.'
      : 'A wide landscape picture for the top of a blog post, with the main subject near the center.',
    imageRules ? `The business's own picture rules: ${imageRules}` : '',
    look && look.name ? `The owner's preferred look, as a preference only (the subject above comes first): ${look.name}${look.what ? `, ${look.what.replace(/\.$/, '')}` : ''}.` : '',
    NO_TEXT,
  ].filter(Boolean).join(' ');
}

/** Alt text: what the picture shows, in a sentence, from the prompt it was made from. PURE. */
export function altFrom({ coverPrompt, title }) {
  const first = String(coverPrompt || '').split(/(?<=[.!?])\s/)[0].replace(/\s+/g, ' ').trim();
  const t = first && first.length >= 12 ? first : String(title || '').trim();
  return t.replace(/^(an?|the)\s+(photo(graph)?|image|picture)\s+(of|showing)\s+/i, '').slice(0, 125) || 'Featured image';
}

/**
 * Crop a picture to exactly width x height, filling the frame (center).
 * Returns a JPEG. With sharp, in the process: the first version drew the
 * picture in a headless browser, which production does not have installed,
 * so every featured image was made and then lost at this step (26 Oct 2026).
 */
export async function cropCover(buffer, { width, height }, { load = () => import('sharp') } = {}) {
  const mod = await load();
  const sharp = mod.default || mod;
  return sharp(Buffer.from(buffer), { failOn: 'none' })
    .resize({ width, height, fit: 'cover', position: 'centre' })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 88 })
    .toBuffer();
}

async function writeColumns(pool, { tenantId, outputId, uri, alt }) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId)
    .input('uri', sql.NVarChar(1000), uri)
    .input('alt', sql.NVarChar(300), alt)
    .query(`UPDATE arion.content_agent_output SET featured_image_uri = @uri, featured_image_alt = @alt
             WHERE tenant_id = @t AND output_id = @o;
            SELECT @@ROWCOUNT AS affected;`);
  return Number(r.recordset?.[0]?.affected) === 1;
}

/**
 * Make, crop, store and record the featured image of one blog draft.
 * @returns {Promise<{ ok: true, uri: string, alt: string } | { ok: false, words: string, code: string }>}
 */
export async function makeFeaturedImage({
  pool, tenantId, outputId, draft, layers = null,
  // A social post's picture is square (SOCIAL_SIZE); a blog post's is the wide featured image.
  social = false,
  deps = {},
}) {
  const genSize = social ? SOCIAL_GENERATE_SIZE : GENERATE_SIZE;
  const generate = deps.generate || ((prompt) => generateOne(prompt, { size: genSize }));
  const crop = deps.crop || cropCover;
  const store = deps.store || storeAsset;
  const meter = deps.meter || meterAndAudit;
  const record = deps.record || writeColumns;

  const prompt = buildImagePrompt({
    coverPrompt: draft?.cover_image_prompt, title: draft?.title,
    imageRules: imageRulesFrom(layers?.knowledge?.playbookMd), social,
    look: draftPictureOf(draft) || pictureLookOf(layers?.calibration, social ? 'social' : 'blog'),
  });
  const alt = altFrom({ coverPrompt: draft?.cover_image_prompt, title: draft?.title });
  const size = social ? { ...SOCIAL_SIZE } : sizeFrom(layers?.knowledge?.playbookSettings);

  let image;
  try {
    const metered = await meter({
      pool, tenantId, userId: null, actionType: ACTION.BLOG,
      provider: 'openai', model: IMAGE_MODEL,
      meta: { purpose: social ? 'social_image' : 'featured_image', output_id: String(outputId), size: genSize },
      agentKey: 'arion', roleKey: social ? 'arion.social' : 'arion.blog',
      runCall: async () => {
        const out = await generate(prompt);
        return { inputTokens: 0, outputTokens: 0, imageCount: 1, costUsd: out?.costUsd ?? COST_PER_IMAGE_USD[genSize] ?? null, data: out };
      },
    });
    if (!metered?.ok || !metered.result?.buffer) {
      console.warn(`[featured-image] ${outputId}: not made: ${metered?.error?.code || 'no picture'} ${metered?.error?.message || ''}`);
      return { ok: false, code: metered?.error?.code || 'image_failed', words: IMAGE_WORDS.failed };
    }
    image = await crop(metered.result.buffer, size);
  } catch (err) {
    console.warn(`[featured-image] ${outputId}: ${err.message}`);
    return { ok: false, code: 'image_failed', words: IMAGE_WORDS.failed };
  }

  try {
    const uri = await store({ tenantId, outputId, name: 'featured.jpg', buffer: image, contentType: 'image/jpeg' });
    const written = await record(pool, { tenantId, outputId, uri, alt });
    if (!written) return { ok: false, code: 'not_recorded', words: IMAGE_WORDS.notStored };
    return { ok: true, uri, alt };
  } catch (err) {
    console.warn(`[featured-image] ${outputId}: not stored: ${err.message}`);
    return { ok: false, code: 'not_stored', words: IMAGE_WORDS.notStored };
  }
}

export default { DEFAULT_SIZE, NO_TEXT, IMAGE_WORDS, imageRulesFrom, sizeFrom, buildImagePrompt, altFrom, cropCover, makeFeaturedImage };

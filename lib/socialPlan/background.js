// lib/socialPlan/background.js - the background picture of an infographic post (Brandon 7 Dec 2026: "a simple
// background picture"; lib/socialPlan/infographic.js).
//
// THE ORDER (code, never a model's choice):
//   1. the business's OWN photo from its Media Library (lumen.brand_asset: a picture the owner uploaded), when one
//      FITS: its name, tags or description share a real word with what the post's picture should show, and it is
//      big enough to fill the frame. A finished design (an old post picture, a logo, a screenshot) is never used
//      as a background: those carry words.
//   2. else a GENERATED on-brand photo (OpenAI gpt-image-2, lib/imageGen.js), metered as this business's own IDA
//      use on the same ledger as every model call (meterAndAudit). The prompt rules are fixed here: a real-looking
//      photograph, NO words or letters, NO logos, NO recognizable faces, the top of the frame calm for the words.
//   3. a business whose plan says "AI pictures: no" gets no generated picture: the post is drawn on the brand's
//      own color (Canvas Studio's fallback), never on a picture nobody chose.
// Either way the picture is cropped to the post's 4:5 frame (1080 x 1350, JPEG) in the process with sharp.
//
// NEVER THROWS for an expected failure: { ok: false, words } and the post is drawn on the brand's color.

import sql from 'mssql';
import { BlobServiceClient } from '@azure/storage-blob';
import { meterAndAudit } from '../argus/callWrapper.js';
import { generateOne, COST_PER_IMAGE_USD } from '../imageGen.js';
import { ACTION } from '../contentAgent/drafting.js';
import { imageRulesFrom } from '../contentPlan/featuredImage.js';
import { aiPicturesRefused } from './plan.js';

export const FRAME = Object.freeze({ width: 1080, height: 1350 });
export const GENERATE_SIZE = '1024x1536';
export const GENERATE_QUALITY = 'medium';
export const IMAGE_MODEL = 'gpt-image-2';
export const LIBRARY_CONTAINER = 'ia-brand-assets';
/** A library photo must be at least this big on its short side to fill the frame without going soft. */
export const MIN_SIDE = 900;

/** The fixed rules of every generated background (the ask: no text, no logos, no faces). */
export const PICTURE_RULES = Object.freeze([
  'A real-looking photograph with natural light, not an illustration, not a diagram, not a collage.',
  'No words, letters, numbers, signs, captions, screens with readable text, logos or watermarks anywhere in the picture.',
  'No recognizable faces: people only from behind, from a distance, out of focus, or hands at work.',
  'Portrait, 4 by 5. Keep the top third calm and uncluttered (sky, a wall, soft background): words will be set there. The subject sits in the lower two thirds.',
]);

/**
 * The rules of an ABSTRACT picture (IDA voice calibration's "Abstract" look, 10 Dec 2026 click test: the photo rules
 * above turned "a calm abstract image" into a realistic winter road). No scene at all: shapes, gradients, light and
 * data forms. The subject only sets the colours and the mood.
 */
export const ABSTRACT_RULES = Object.freeze([
  'An ABSTRACT image, not a photograph of anything: only shapes, gradients, light, lines and data forms (soft geometric planes, flowing lines, glowing points joined like a network, bars or contour lines).',
  'No scene and no place: no landscape, no horizon, no sky, no ground, no road, no building, no room, no plants, no objects, no tools, no people, no hands, no animals.',
  'No words, letters, numbers, signs, logos or watermarks anywhere in the picture.',
  'Portrait, 4 by 5. Keep the top third calm and simple (a soft gradient): words will be set there.',
]);

/** Season words, and the season each names (a spring post never gets a winter photo). */
const SEASON_WORDS = Object.freeze({
  spring: 'spring', springtime: 'spring', thaw: 'spring', blossom: 'spring', blossoms: 'spring',
  summer: 'summer', summertime: 'summer', heatwave: 'summer', drought: 'summer',
  autumn: 'fall', fall: 'fall', foliage: 'fall',
  winter: 'winter', wintertime: 'winter', snow: 'winter', snowy: 'winter', snowfall: 'winter', plowing: 'winter', plow: 'winter', ice: 'winter', icy: 'winter', frost: 'winter', frozen: 'winter', freeze: 'winter', blizzard: 'winter', deicing: 'winter', 'de-icing': 'winter',
});
/** The seasons a text names. PURE. */
export function seasonsIn(text) {
  const out = new Set();
  for (const w of String(text || '').toLowerCase().split(/[^a-z-]+/)) if (SEASON_WORDS[w]) out.add(SEASON_WORDS[w]);
  return out;
}

const STOP = new Set(('a an and are as at be but by for from has have how in into is it its of on or our that the their this to was we what when where which who why will with your you about after before more most than them then they over under not no yes can do does get make made new one two three day week year business businesses small owner owners post social picture photo photograph image scene showing shows real looking background').split(' '));
const wordsIn = (v) => [...new Set(String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length > 3 && !STOP.has(w)))];
/** Names that say a file is a finished design, not a photo to put words on. */
const DESIGN_NAME = /social[-_ ]?post|carousel|slide|logo|screenshot|screen[-_ ]?shot|banner|flyer|infographic|template|export|design/i;

/** What a library row says about itself, as one text. PURE. */
export function describeAsset(row) {
  let meta = {};
  try { meta = JSON.parse(row?.metadata_json || row?.metadata || '{}') || {}; } catch { meta = {}; }
  let tags = row?.tags || '';
  try { const t = JSON.parse(row?.tags || 'null'); if (Array.isArray(t)) tags = t.join(' '); } catch { /* plain words */ }
  const name = String(row?.filename || meta.filename || '').replace(/\.[a-z0-9]{2,5}$/i, '');
  return { name, text: [name, tags, meta.alt, meta.description, meta.caption, meta.title].filter((x) => typeof x === 'string' && x).join(' ') };
}

/**
 * The owner's own photo that fits, or null. A fit = an uploaded picture, big enough, not a finished design, whose own
 * words share at least one real word with what the picture should show. The most shared words wins; then the newest. PURE.
 * @param {object[]} rows lumen.brand_asset rows
 * @param {string} wanted what the picture should show (the idea IDA wrote, the post's topic)
 * @param {{ exclude?: Set<string> }} [o] asset ids already used (one photo is never two topics' picture)
 */
export function pickLibraryPhoto(rows, wanted, { exclude = null } = {}) {
  const want = wordsIn(wanted);
  if (!want.length) return null;
  const wantSeasons = seasonsIn(wanted);
  let best = null;
  for (const row of Array.isArray(rows) ? rows : []) {
    if (String(row?.kind || '') !== 'image') continue;
    if (!/^upload/i.test(String(row?.source || ''))) continue;
    if (!/^image\/(jpe?g|png|webp)$/i.test(String(row?.mime_type || row?.mime || ''))) continue;
    if (Math.min(Number(row?.width_px) || 0, Number(row?.height_px) || 0) < MIN_SIDE) continue;
    const d = describeAsset(row);
    if (!d.text || DESIGN_NAME.test(d.name)) continue;
    const have = new Set(wordsIn(d.text));
    const score = want.filter((w) => have.has(w)).length;
    if (score < 1) continue;
    // A photo of another season never stands in (a spring post under a snow photo; voice click test 10 Dec 2026).
    const theirs = seasonsIn(d.text);
    if (wantSeasons.size && theirs.size && ![...theirs].some((x) => wantSeasons.has(x))) continue;
    if (exclude && exclude.has(String(row?.asset_id))) continue;
    const at = Date.parse(row?.created_at) || 0;
    if (!best || score > best.score || (score === best.score && at > best.at)) best = { row, score, at };
  }
  return best ? best.row : null;
}

/** The prompt of a generated background. PURE. */
export function backgroundPrompt({ idea, title = '', business = '', imageRules = '', colours = null, look = null, kind = 'photo' }) {
  const subject = String(idea || '').trim() || `A scene that fits a post titled "${String(title || '').slice(0, 140)}"${business ? ` from ${String(business).slice(0, 80)}` : ''}.`;
  if (kind === 'abstract') {
    const palette = colours?.primary ? `Colours: built from the brand colors ${colours.primary}${colours.accent ? ` and ${colours.accent}` : ''} with soft light.` : '';
    return [subject.slice(0, 600), ...ABSTRACT_RULES, palette, imageRules ? `The business's own picture rules (where they fit an abstract image): ${imageRules}` : ''].filter(Boolean).join(' ');
  }
  const tone = colours?.primary ? `The mood sits well with the brand colors ${colours.primary}${colours.accent ? ` and ${colours.accent}` : ''} (as light, clothing or surroundings, never as flat color blocks).` : '';
  // IDA voice phase 2: the owner's best-ranked picture look, a preference only.
  const pref = look && look.name ? `The owner's preferred look, as a preference only (the subject comes first): ${look.name}.` : '';
  return [subject.slice(0, 600), ...PICTURE_RULES, tone, imageRules ? `The business's own picture rules: ${imageRules}` : '', pref].filter(Boolean).join(' ');
}

/** Crop to the post's frame (cover, centre), JPEG. */
export async function cropToFrame(buffer, { load = () => import('sharp') } = {}) {
  const mod = await load();
  const sharp = mod.default || mod;
  return sharp(Buffer.from(buffer), { failOn: 'none' }).rotate().resize({ ...FRAME, fit: 'cover', position: 'centre' }).flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer();
}

async function libraryRows(pool, tenantId) {
  const r = await pool.request().input('t', sql.NVarChar(100), String(tenantId))
    .query(`SELECT TOP 200 asset_id, kind, source, blob_ref, filename, tags, width_px, height_px,
                   COALESCE(mime_type, mime) AS mime_type, COALESCE(metadata_json, metadata) AS metadata_json, created_at
              FROM lumen.brand_asset
             WHERE tenant_id = @t AND deleted_at IS NULL AND kind = 'image'
             ORDER BY created_at DESC`);
  return r.recordset || [];
}

async function readLibraryBlob(blobRef, env = process.env) {
  const cs = env.STORAGE_CONNECTION_STRING;
  if (!cs) throw new Error('no storage');
  const container = env.MY_BRAND_BLOB_CONTAINER || LIBRARY_CONTAINER;
  let ref = String(blobRef || '').replace(/^\/+/, '');
  if (ref.startsWith(`${container}/`)) ref = ref.slice(container.length + 1);
  return BlobServiceClient.fromConnectionString(cs).getContainerClient(container).getBlockBlobClient(ref).downloadToBuffer();
}

export const BACKGROUND_WORDS = Object.freeze({
  refused: 'Your plan says no AI pictures and none of your own photos fits this post, so it is drawn on your brand color. Add a photo to your Media Library to use it here.',
  failed: "The background picture couldn't be made this time, so the post is drawn on your brand color.",
});

/**
 * The background of one infographic post: the owner's own photo that fits, else a generated one (metered), else none.
 * @param {object} p { pool, tenantId, outputId, idea, title, playbookMd, business, colours, env, deps }
 * @returns {Promise<{ ok: true, buffer: Buffer, by: 'library'|'ai', assetId?: string, costUsd?: number|null }
 *   | { ok: false, by: null, words: string }>}
 */
export async function makeBackground({ pool, tenantId, outputId = null, idea = '', title = '', playbookMd = '', business = '', colours = null, look = null, kind = 'photo', match = null, exclude = null, env = process.env, deps = {} }) {
  const crop = deps.crop || cropToFrame;
  // 1. The owner's own photo (never for an abstract picture: a photo is not abstract). `match` = the words a library
  // photo must fit (the subject only, not a look's style words); `exclude` = asset ids already used.
  if (kind !== 'abstract') try {
    const rows = await (deps.libraryRows || libraryRows)(pool, tenantId);
    const hit = pickLibraryPhoto(rows, match != null ? String(match) : `${idea} ${title}`, { exclude });
    if (hit) {
      const raw = await (deps.readLibraryBlob || readLibraryBlob)(hit.blob_ref, env);
      return { ok: true, by: 'library', assetId: String(hit.asset_id), buffer: await crop(raw) };
    }
  } catch (err) {
    console.warn(`[social-background] ${outputId || 'preview'}: the Media Library was not read: ${err.message}`);
  }
  // 2. A generated one, unless the plan says no.
  if (aiPicturesRefused(playbookMd)) return { ok: false, by: null, words: BACKGROUND_WORDS.refused };
  const prompt = backgroundPrompt({ idea, title, business, colours, imageRules: imageRulesFrom(playbookMd), look, kind });
  const generate = deps.generate || ((p) => generateOne(p, { size: GENERATE_SIZE, quality: GENERATE_QUALITY }));
  try {
    const metered = await (deps.meter || meterAndAudit)({
      pool, tenantId, userId: null, actionType: ACTION.SOCIAL, provider: 'openai', model: IMAGE_MODEL,
      meta: { purpose: 'social_background', output_id: String(outputId || 'preview'), size: GENERATE_SIZE, quality: GENERATE_QUALITY },
      agentKey: 'arion', roleKey: 'arion.social',
      runCall: async () => {
        const out = await generate(prompt);
        return { inputTokens: 0, outputTokens: 0, imageCount: 1, costUsd: out?.costUsd ?? COST_PER_IMAGE_USD[GENERATE_SIZE] ?? null, data: out };
      },
    });
    if (!metered?.ok || !metered.result?.buffer) {
      console.warn(`[social-background] ${outputId || 'preview'}: not made: ${metered?.error?.code || 'no picture'} ${metered?.error?.message || ''}`);
      return { ok: false, by: null, words: BACKGROUND_WORDS.failed };
    }
    return { ok: true, by: 'ai', buffer: await crop(metered.result.buffer), costUsd: metered.result.costUsd ?? null };
  } catch (err) {
    console.warn(`[social-background] ${outputId || 'preview'}: ${err.message}`);
    return { ok: false, by: null, words: BACKGROUND_WORDS.failed };
  }
}

export default { FRAME, GENERATE_SIZE, GENERATE_QUALITY, PICTURE_RULES, ABSTRACT_RULES, seasonsIn, MIN_SIDE, describeAsset, pickLibraryPhoto, backgroundPrompt, cropToFrame, makeBackground, BACKGROUND_WORDS };

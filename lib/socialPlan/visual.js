// lib/socialPlan/visual.js - a social draft's picture or reel (IDA runs your
// social media, approved 16 Nov 2026, question 5: "Make reels and post pictures
// from the business's Canvas Studio templates and brand kit by code (no IDA
// usage), with AI pictures only when the plan says yes"; question 6 the reel).
//
//   switch SOCIAL_CANVAS_VISUALS off (the default): TODAY'S BEHAVIOR, unchanged.
//       A planned social post gets its AI picture (lib/contentPlan/featuredImage.js);
//       a carousel is rendered as before; nothing else is made. (Gate D: the AI
//       picture is kept, not dropped.)
//   switch on:
//       social_reel   -> Canvas Studio's own renderer makes the MP4 (canvasRender.js). Never a model.
//       social_post   -> the plan says "AI pictures: yes" ? the AI picture (metered, as today)
//                                                        : Canvas Studio's own renderer makes the PNG.
//
// THE GUARD (tested and mutation-checked): no path here calls the image model
// unless the route says 'ai', and the route says 'ai' for a social post only when
// the switch is off (today) or the business's own plan says AI pictures yes.
//
// NEVER LOSES A DRAFT: a picture or reel that could not be made leaves the draft
// waiting with a plain sentence (visual_note), never a failed draft.

import sql from 'mssql';
import { makeFeaturedImage as defaultMakeImage } from '../contentPlan/featuredImage.js';
import { storeAsset as defaultStore } from '../contentAgent/assetStore.js';
import { getBrandKit as defaultBrandKit } from '../brandKitClient.js';
import { aiPicturesAllowed, reelRulesOf } from './plan.js';
import { renderJob, renderOnCanvas as defaultRender } from './canvasRender.js';
import { recordVisual as defaultRecord, parseReel } from './reelStore.js';

const ON = new Set(['1', 'on', 'true', 'yes']);
/** Question 5's switch (off by default: production keeps today's AI picture). PURE given env. */
export function canvasVisualsOn(env = process.env) {
  return ON.has(String(env.SOCIAL_CANVAS_VISUALS || '').trim().toLowerCase());
}

/**
 * What makes this draft's visual. PURE.
 * @returns {'ai'|'canvas'|'none'}
 */
export function visualRoute({ contentType, playbookMd = '', switchOn = false }) {
  if (!switchOn) return contentType === 'social_post' ? 'ai' : 'none';
  if (contentType === 'social_reel') return 'canvas';
  if (contentType === 'social_post') return aiPicturesAllowed(playbookMd) ? 'ai' : 'canvas';
  return 'none';
}

/** Words that say what made it, for the draft's card. PURE. */
export function visualWords(by, kind) {
  if (by === 'canvas') return `Made by Canvas Studio, ${kind === 'reel' ? 'reel template' : 'post template'}, your brand kit. No IDA usage.`;
  if (by === 'ai') return 'An AI picture, as your plan allows. It uses IDA Advanced usage.';
  return null;
}

async function writeImageColumn(pool, { tenantId, outputId, uri, alt }) {
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId).input('o', sql.UniqueIdentifier, outputId)
    .input('uri', sql.NVarChar(1000), uri).input('alt', sql.NVarChar(300), String(alt || '').slice(0, 300))
    .query('UPDATE arion.content_agent_output SET featured_image_uri = @uri, featured_image_alt = @alt WHERE tenant_id = @t AND output_id = @o');
}

async function readScreens(pool, tenantId, outputId) {
  try {
    const r = await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId).input('o', sql.UniqueIdentifier, outputId)
      .query('SELECT reel_json FROM arion.content_agent_output WHERE tenant_id = @t AND output_id = @o');
    return parseReel(r.recordset?.[0]?.reel_json)?.screens || [];
  } catch { return []; }
}

/**
 * Make one social draft's visual.
 * @param {object} p { pool, tenantId, outputId, contentType, draft: { title, cover_image_prompt, body_markdown }, layers, env, deps }
 * @returns {Promise<{ by: 'ai'|'canvas'|null, ok: boolean, words?: string, uri?: string, videoUri?: string }>}
 */
export async function makeSocialVisual({ pool, tenantId, outputId, contentType, draft = {}, layers = null, env = process.env, deps = {} }) {
  const playbookMd = layers?.knowledge?.playbookMd || '';
  const route = visualRoute({ contentType, playbookMd, switchOn: canvasVisualsOn(env) });
  const record = deps.recordVisual || defaultRecord;
  if (route === 'none') return { by: null, ok: true };

  if (route === 'ai') {
    const made = await (deps.makeFeaturedImage || defaultMakeImage)({ pool, tenantId, outputId, draft, layers, social: true })
      .catch((err) => ({ ok: false, words: err.message }));
    // Today's path writes no visual columns: only with the switch on is it said what made it.
    if (canvasVisualsOn(env)) await record(pool, { tenantId, outputId, by: made?.ok ? 'ai' : null, note: made?.ok ? null : made?.words || null }).catch(() => false);
    return { by: 'ai', ok: !!made?.ok, ...(made?.ok ? { uri: made.uri } : { words: made?.words }) };
  }

  // Canvas Studio, by code: the words IDA wrote, the plan's reel rules, the business's brand kit.
  const kind = contentType === 'social_reel' ? 'reel' : 'post';
  const rules = reelRulesOf(playbookMd);
  const kit = await (deps.getBrandKit || defaultBrandKit)(tenantId).catch(() => null);
  const screens = kind === 'reel' ? (Array.isArray(draft.screens) && draft.screens.length ? draft.screens : await readScreens(pool, tenantId, outputId)) : [draft.title].filter(Boolean);
  const job = renderJob({
    kind, screens, title: draft.title || '', kit, business: layers?.profile?.businessName || '',
    end: { cta: rules.cta, site: rules.site }, template: rules.template, seconds: rules.seconds,
  });
  const out = await (deps.render || defaultRender)(job, { env });
  if (!out.ok) {
    await record(pool, { tenantId, outputId, by: null, note: out.words }).catch(() => false);
    return { by: 'canvas', ok: false, words: out.words };
  }
  const store = deps.storeAsset || defaultStore;
  try {
    if (kind === 'reel') {
      const uri = await store({ tenantId, outputId, name: 'reel.mp4', buffer: out.buffer, contentType: 'video/mp4' });
      await record(pool, { tenantId, outputId, by: 'canvas', videoUri: uri, note: null });
      return { by: 'canvas', ok: true, videoUri: uri };
    }
    const uri = await store({ tenantId, outputId, name: 'post.png', buffer: out.buffer, contentType: 'image/png' });
    await (deps.writeImage || writeImageColumn)(pool, { tenantId, outputId, uri, alt: draft.title || 'Post picture' });
    await record(pool, { tenantId, outputId, by: 'canvas', note: null });
    return { by: 'canvas', ok: true, uri };
  } catch (err) {
    console.warn(`[social-visual] ${outputId}: not stored: ${err.message}`);
    const words = kind === 'reel' ? 'The reel was made but could not be saved, so this draft has none yet.' : 'The picture was made but could not be saved, so this draft has none yet.';
    await record(pool, { tenantId, outputId, by: null, note: words }).catch(() => false);
    return { by: 'canvas', ok: false, words };
  }
}

export default { canvasVisualsOn, visualRoute, visualWords, makeSocialVisual };

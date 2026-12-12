// lib/socialPlan/visual.js - a social draft's picture or reel (IDA runs your
// social media, approved 16 Nov 2026, question 5: "Make reels and post pictures
// from the business's Canvas Studio templates and brand kit by code (no IDA
// usage), with AI pictures only when the plan says yes"; question 6 the reel).
//
// THE SWITCH is per business (20 Nov 2026): SOCIAL_CANVAS_VISUALS=1 turns it on for every
// business; SOCIAL_CANVAS_VISUALS_BUSINESSES=<business id>,<business id> turns it on for
// the named ones only (Game Lab first, then IA on Brandon's yes).
//
//   switch SOCIAL_CANVAS_VISUALS off (the default): TODAY'S BEHAVIOR, unchanged.
//       A planned social post gets its AI picture (lib/contentPlan/featuredImage.js);
//       a carousel is rendered as before; nothing else is made. (Gate D: the AI
//       picture is kept, not dropped.)
//   switch on:
//       social_reel   -> Canvas Studio's own renderer makes the MP4 (canvasRender.js). Never a model.
//       social_post   -> the plan says "AI pictures: yes" ? the AI picture (metered, as today)
//                                                        : Canvas Studio's own renderer makes the PNG
//                        (the infographic card). If the render server cannot make it, the post
//                        KEEPS today's AI picture, unless the plan says "AI pictures: no" in so
//                        many words: an ordinary post is never left bare by the render server.
//       social_carousel -> the slides are made on the render server (carouselRender below).
//
// WHAT IT COUNTS AS (Brandon's decision 1, 20 Nov 2026): an IDA-made reel, card or carousel
// is ONE IDA job on the business's AI usage: the render's real cost is recorded on the same
// usage line as the words IDA wrote for it (lib/render/renderMeter.js).
//
// THE GUARD (tested and mutation-checked): no path here calls the image model
// unless the route says 'ai', and the route says 'ai' for a social post only when
// the switch is off (today) or the business's own plan says AI pictures yes.
//
// NEVER LOSES A DRAFT: a picture or reel that could not be made leaves the draft
// waiting with a plain sentence (visual_note), never a failed draft.

import sql from 'mssql';
import { makeFeaturedImage as defaultMakeImage, pictureLookOf, draftPictureOf } from '../contentPlan/featuredImage.js';

/** The background's look and kind: an Abstract look is drawn as abstract (shapes, light, data forms). PURE. */
export function lookArgs(look) {
  if (!look) return { look: null };
  return /^abstract/i.test(String(look.name || '')) ? { look, kind: 'abstract' } : { look };
}
import { storeAsset as defaultStore, readAsset as defaultReadAsset } from '../contentAgent/assetStore.js';
import { getBrandKit as defaultBrandKit } from '../brandKitClient.js';
import { aiPicturesAllowed, aiPicturesRefused, reelRulesOf } from './plan.js';
import { meterRender as defaultMeterRender } from '../render/renderMeter.js';
import { renderServerConfig } from '../render/renderServer.js';
import { withInlineLogo } from '../render/kitLogo.js';
import { renderJob, tldrJob, renderOnCanvas as defaultRender } from './canvasRender.js';
import { recordVisual as defaultRecord, parseReel, saveExtras as defaultSaveExtras } from './reelStore.js';
import { outputsFor, withUtm, TLDR_IDS } from './tldr.js';
import { isInfoId, PHOTO_LOOKS } from './infographic.js';
import { makeBackground as defaultBackground } from './background.js';
import { askForWorkOf, voiceProfileOf } from '../voice/voiceBlock.js';

const ON = new Set(['1', 'on', 'true', 'yes']);

/**
 * The end screen's button: the playbook's own words (reelRulesOf), and none when the business asks for work "not at
 * all" (askForWork, platform-api migration 218; IDA voice phase 1, 10 Dec 2026). The Brief's answer, else the IDA
 * voice interview's (Gate E 12 Dec 2026: the interview's "not at all" was not read here), as the text prompt reads it. PURE.
 */
export function endScreenCta(rules, layers) {
  const asked = voiceProfileOf({ flat: { ...(layers?.profile || {}) }, toneRow: layers?.voiceRow || null, calibration: layers?.calibration || null }).askForWork;
  if (askForWorkOf(asked) === 'none') return null;
  return rules?.cta || null;
}

/**
 * Question 5's switch (off by default: production keeps today's AI picture). On for every
 * business (SOCIAL_CANVAS_VISUALS), or for this one (its id in SOCIAL_CANVAS_VISUALS_BUSINESSES).
 * PURE given env.
 */
export function canvasVisualsOn(env = process.env, tenantId = null) {
  if (ON.has(String(env.SOCIAL_CANVAS_VISUALS || '').trim().toLowerCase())) return true;
  const id = String(tenantId || '').trim().toLowerCase();
  if (!id) return false;
  return String(env.SOCIAL_CANVAS_VISUALS_BUSINESSES || '').toLowerCase().split(/[\s,;]+/).filter(Boolean).includes(id);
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
  if (by === 'canvas') return `Made by Canvas Studio, ${kind === 'reel' ? 'reel template' : 'post template'}, your brand kit. It counts on your AI usage as part of this IDA job.`;
  if (by === 'ai') return 'An AI picture, as your plan allows. It uses IDA Advanced usage.';
  return null;
}

async function writeImageColumn(pool, { tenantId, outputId, uri, alt }) {
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId).input('o', sql.UniqueIdentifier, outputId)
    .input('uri', sql.NVarChar(1000), uri).input('alt', sql.NVarChar(300), String(alt || '').slice(0, 300))
    .query('UPDATE arion.content_agent_output SET featured_image_uri = @uri, featured_image_alt = @alt WHERE tenant_id = @t AND output_id = @o');
}

async function readReelJson(pool, tenantId, outputId) {
  try {
    const r = await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId).input('o', sql.UniqueIdentifier, outputId)
      .query('SELECT reel_json FROM arion.content_agent_output WHERE tenant_id = @t AND output_id = @o');
    return r.recordset?.[0]?.reel_json || null;
  } catch { return null; }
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
 * One infographic template, every file of it, in ONE render job (SCOPE_TLDR_SOCIAL_TEMPLATES section 5: the wake-up
 * is most of the cost). The post picture, a carousel's slides and PDF, the reel and the story are made together and
 * kept: the main picture/video/slides where the draft shows them today, the rest in reel_json.extras (their own signed
 * addresses). Never throws; { ok: false, words } leaves the caller on today's plain path.
 * @returns {Promise<{ ok: boolean, words?: string, uri?: string, videoUri?: string, assetPaths?: string[], costUsd?: number, wallMs?: number, renderMs?: number }>}
 */
export async function tldrVisual({ pool, tenantId, outputId, contentType, tldr, layers = null, env = process.env, deps = {}, holiday = false }) {
  if (!tldr || !TLDR_IDS.includes(tldr.template) || !tldr.fields) return { ok: false, words: null };
  const playbookMd = layers?.knowledge?.playbookMd || '';
  const rules = reelRulesOf(playbookMd);
  const kit = await (deps.inlineLogo || withInlineLogo)(await (deps.getBrandKit || defaultBrandKit)(tenantId).catch(() => null)).catch(() => null);
  // The end screen's web address and button come from the plan; a holiday post has neither (scope: no button, no web address).
  // IDA voice phase 1 (10 Dec 2026): a business that asks for work "not at all" gets no end-screen button.
  const end = holiday ? {} : { cta: endScreenCta(rules, layers), site: rules.site };
  const fields = { ...tldr.fields };
  if (fields.url) fields.url = withUtm(fields.url, deps.campaign || tldr.template.replace(/^ia-tldr-/, ''));
  const outputs = outputsFor(tldr.template, contentType);
  const portrait = ['ia-tldr-carousel', 'ia-tldr-howto', 'ia-tldr-take', 'ia-tldr-compare', 'ia-tldr-before-after'].includes(tldr.template);
  const job = tldrJob({ template: tldr.template, fields, outputs, kit, business: layers?.profile?.businessName || '', end, portrait });
  const out = await (deps.render || defaultRender)(job, { env });
  if (!out.ok || !Array.isArray(out.files) || !out.files.length) return { ok: false, words: out.words || null };
  const store = deps.storeAsset || defaultStore;
  const by = (n) => out.files.find((f) => f.name === n);
  try {
    const extras = {};
    for (const name of ['reel', 'story']) {
      const file = by(`${name}.mp4`);
      if (!file) continue;
      // A reel row's own reel is its main video (posted as a reel); every other video is an extra (a post is never posted as a video by accident).
      if (name === 'reel' && contentType === 'social_reel') continue;
      extras[name] = await store({ tenantId, outputId, name: `${name}.mp4`, buffer: file.buffer, contentType: 'video/mp4' });
    }
    const pdf = by('carousel.pdf');
    if (pdf) extras.pdf = await store({ tenantId, outputId, name: 'carousel.pdf', buffer: pdf.buffer, contentType: 'application/pdf' });
    const result = { ok: true, extras };
    if (contentType === 'social_carousel') {
      result.assetPaths = [];
      for (const f of out.files.filter((x) => /^slide-\d+\.png$/.test(x.name))) result.assetPaths.push(await store({ tenantId, outputId, name: f.name, buffer: f.buffer, contentType: 'image/png' }));
    } else if (contentType === 'social_reel') {
      const reel = by('reel.mp4');
      result.videoUri = await store({ tenantId, outputId, name: 'reel.mp4', buffer: reel.buffer, contentType: 'video/mp4' });
    } else {
      const post = by('post.png');
      if (post) result.uri = await store({ tenantId, outputId, name: 'post.png', buffer: post.buffer, contentType: 'image/png' });
    }
    await (deps.saveExtras || defaultSaveExtras)(pool, { tenantId, outputId, extras }).catch(() => false);
    result.costUsd = out.costUsd; result.wallMs = out.wallMs; result.renderMs = out.renderMs;
    return result;
  } catch (err) {
    console.warn(`[social-visual] ${outputId}: infographic not stored: ${err.message}`);
    return { ok: false, words: null };
  }
}

/**
 * One INFOGRAPHIC post (7 Dec 2026, lib/socialPlan/infographic.js): the picture (post.png) and its 4:5 loop (loop.mp4)
 * in ONE render job. A picture look first gets its background: the owner's own photo that fits, else a generated
 * one (metered as the business's IDA use), else the brand's color (lib/socialPlan/background.js); the background is
 * kept with the draft (background.jpg) so a later re-draw uses the same one. Never throws; { ok: false, words }.
 * @returns {Promise<{ ok: boolean, words?: string, uri?: string, videoUri?: string, background?: 'library'|'ai'|null, backgroundNote?: string, costUsd?: number, wallMs?: number, renderMs?: number }>}
 */
export async function infoVisual({ pool, tenantId, outputId, tldr, draft = {}, layers = null, env = process.env, deps = {}, photo = null }) {
  if (!tldr || !isInfoId(tldr.template) || !tldr.fields) return { ok: false, words: null };
  const playbookMd = layers?.knowledge?.playbookMd || '';
  const rawKit = await (deps.getBrandKit || defaultBrandKit)(tenantId).catch(() => null);
  const kit = await (deps.inlineLogo || withInlineLogo)(rawKit).catch(() => null);
  const store = deps.storeAsset || defaultStore;
  const { pictureIdea, ...fields } = tldr.fields;
  let background = null;
  let backgroundNote = null;
  let backgroundPath = null;
  if (PHOTO_LOOKS.includes(tldr.template)) {
    // A picture handed in (a re-draw with the picture it already has) is used as it is; else one is found or made.
    let buffer = photo && Buffer.isBuffer(photo) ? photo : null;
    if (!buffer) {
      const bg = await (deps.makeBackground || defaultBackground)({
        pool, tenantId, outputId, idea: pictureIdea || draft.cover_image_prompt || '', title: draft.title || '',
        playbookMd, business: layers?.profile?.businessName || '', colours: rawKit?.colours || null, env, deps: deps.backgroundDeps || {},
        // IDA voice phase 2: this draft's own picture pick, else the owner's best-ranked look, a preference only; an
        // Abstract look is drawn by the abstract rules, never a photograph (Gate E 12 Dec 2026).
        ...lookArgs(draftPictureOf(draft) || pictureLookOf(layers?.calibration, 'social')),
      }).catch((err) => ({ ok: false, by: null, words: err?.message }));
      if (bg?.ok && bg.buffer) { buffer = bg.buffer; background = bg.by; } else backgroundNote = bg?.words || null;
    } else background = 'kept';
    if (buffer) {
      fields.photo = `data:image/jpeg;base64,${buffer.toString('base64')}`;
      if (background !== 'kept') backgroundPath = await store({ tenantId, outputId, name: 'background.jpg', buffer, contentType: 'image/jpeg' }).catch(() => null);
    }
  }
  // No web address and no button on the picture: an infographic is the frame and its words (the caption carries the rest).
  const job = tldrJob({ template: tldr.template, fields, outputs: ['post', 'loop'], kit, business: layers?.profile?.businessName || '', end: {}, portrait: true });
  const out = await (deps.render || defaultRender)(job, { env });
  if (!out.ok || !Array.isArray(out.files) || !out.files.length) return { ok: false, words: out.words || null };
  const post = out.files.find((f) => f.name === 'post.png');
  const loop = out.files.find((f) => f.name === 'loop.mp4');
  if (!post || !loop) return { ok: false, words: out.words || null };
  try {
    const uri = await store({ tenantId, outputId, name: 'post.png', buffer: post.buffer, contentType: 'image/png' });
    const videoUri = await store({ tenantId, outputId, name: 'loop.mp4', buffer: loop.buffer, contentType: 'video/mp4' });
    if (backgroundPath) await (deps.saveExtras || defaultSaveExtras)(pool, { tenantId, outputId, extras: { background: backgroundPath, backgroundBy: background } }).catch(() => false);
    return { ok: true, uri, videoUri, background, ...(backgroundNote ? { backgroundNote } : {}), seconds: loop.seconds ?? null, costUsd: out.costUsd, wallMs: out.wallMs, renderMs: out.renderMs };
  } catch (err) {
    console.warn(`[social-visual] ${outputId}: infographic not stored: ${err.message}`);
    return { ok: false, words: null };
  }
}

/**
 * Make one social draft's visual.
 * keepBackground (7 Dec 2026): an infographic draw again with the SAME background picture the draft already has (kept as
 * background.jpg when it was made), never a new one: a re-draw for a fixed logo or font must not change the picture or
 * spend a generated one. A picture look whose background was not kept is left as it is ({ ok: false, words }).
 * @param {object} p { pool, tenantId, outputId, contentType, draft: { title, cover_image_prompt, body_markdown }, layers, env, deps, keepBackground }
 * @returns {Promise<{ by: 'ai'|'canvas'|null, ok: boolean, words?: string, uri?: string, videoUri?: string }>}
 */
export async function makeSocialVisual({ pool, tenantId, outputId, contentType, draft = {}, layers = null, env = process.env, deps = {}, keepBackground = false }) {
  const playbookMd = layers?.knowledge?.playbookMd || '';
  const switchOn = canvasVisualsOn(env, tenantId);
  const route = visualRoute({ contentType, playbookMd, switchOn });
  const record = deps.recordVisual || defaultRecord;
  if (route === 'none') return { by: null, ok: true };

  // An INFOGRAPHIC post (7 Dec 2026): the look and its words were kept with the draft; Canvas Studio draws the picture
  // and its 4:5 loop in one render job, whatever the plan says about AI pictures for ordinary posts (the background's
  // own rule is in lib/socialPlan/background.js). The post shows its picture and plays its loop. Any failure leaves
  // the draft on the plain paths below, never without a visual.
  if (switchOn && contentType === 'social_post') {
    const keptInfo = parseReel(await readReelJson(pool, tenantId, outputId));
    if (keptInfo?.template && isInfoId(keptInfo.template)) {
      let photo = null;
      if (keepBackground && PHOTO_LOOKS.includes(keptInfo.template)) {
        const path = keptInfo.extras?.background;
        photo = path ? (await (deps.readAsset || defaultReadAsset)({ tenantId, path }).catch(() => null))?.buffer || null : null;
        if (!photo) return { by: 'canvas', ok: false, words: "This draft's background picture was not kept, so its picture was left as it is." };
      }
      const t = await infoVisual({ pool, tenantId, outputId, tldr: { template: keptInfo.template, fields: keptInfo.fields }, draft, layers, env, deps, photo });
      if (t.ok) {
        const usage = await (deps.meterRender || defaultMeterRender)({ pool, tenantId, outputId, kind: 'post', costUsd: t.costUsd, wallMs: t.wallMs, renderMs: t.renderMs }).catch(() => ({ charged: false, credits: 0 }));
        try {
          await (deps.writeImage || writeImageColumn)(pool, { tenantId, outputId, uri: t.uri, alt: draft.title || 'Post picture' });
          await record(pool, { tenantId, outputId, by: 'canvas', videoUri: t.videoUri, note: t.backgroundNote || null });
          return { by: 'canvas', ok: true, infographic: keptInfo.template, uri: t.uri, videoUri: t.videoUri, background: t.background ?? null, credits: usage?.credits || 0 };
        } catch (err) { console.warn(`[social-visual] ${outputId}: infographic not recorded: ${err.message}`); }
      }
    }
  }

  if (route === 'ai') {
    const made = await (deps.makeFeaturedImage || defaultMakeImage)({ pool, tenantId, outputId, draft, layers, social: true })
      .catch((err) => ({ ok: false, words: err.message }));
    // Today's path writes no visual columns: only with the switch on is it said what made it.
    if (switchOn) await record(pool, { tenantId, outputId, by: made?.ok ? 'ai' : null, note: made?.ok ? null : made?.words || null }).catch(() => false);
    return { by: 'ai', ok: !!made?.ok, ...(made?.ok ? { uri: made.uri } : { words: made?.words }) };
  }

  // An infographic template (20 Nov 2026): its fields were kept with the draft; one render job makes every file. Any
  // failure leaves the draft on the plain reel or card below, never without a visual.
  const kept = parseReel(await readReelJson(pool, tenantId, outputId));
  if (kept?.template && (contentType === 'social_post' || contentType === 'social_reel')) {
    const t = await tldrVisual({ pool, tenantId, outputId, contentType, tldr: { template: kept.template, fields: kept.fields }, layers, env, deps, holiday: /\bholiday\b/i.test(String(draft.label || '')) });
    if (t.ok) {
      const usage = await (deps.meterRender || defaultMeterRender)({ pool, tenantId, outputId, kind: contentType === 'social_reel' ? 'reel' : 'post', costUsd: t.costUsd, wallMs: t.wallMs, renderMs: t.renderMs }).catch(() => ({ charged: false, credits: 0 }));
      try {
        if (t.videoUri) await record(pool, { tenantId, outputId, by: 'canvas', videoUri: t.videoUri, note: null });
        else if (t.uri) { await (deps.writeImage || writeImageColumn)(pool, { tenantId, outputId, uri: t.uri, alt: draft.title || 'Post picture' }); await record(pool, { tenantId, outputId, by: 'canvas', note: null }); }
        return { by: 'canvas', ok: true, infographic: kept.template, ...(t.videoUri ? { videoUri: t.videoUri } : { uri: t.uri }), credits: usage?.credits || 0 };
      } catch (err) { console.warn(`[social-visual] ${outputId}: infographic not recorded: ${err.message}`); }
    }
  }

  // Canvas Studio, by code: the words IDA wrote, the plan's reel rules, the business's brand kit.
  const kind = contentType === 'social_reel' ? 'reel' : 'post';
  const rules = reelRulesOf(playbookMd);
  // The logo travels inside the job as data (lib/render/kitLogo.js: never a broken mark on the end screen).
  const kit = await (deps.inlineLogo || withInlineLogo)(await (deps.getBrandKit || defaultBrandKit)(tenantId).catch(() => null)).catch(() => null);
  const screens = kind === 'reel' ? (Array.isArray(draft.screens) && draft.screens.length ? draft.screens : await readScreens(pool, tenantId, outputId)) : [draft.title].filter(Boolean);
  const job = renderJob({
    kind, screens, title: draft.title || '', kit, business: layers?.profile?.businessName || '',
    end: { cta: endScreenCta(rules, layers), site: rules.site }, template: rules.template, seconds: rules.seconds,
  });
  const out = await (deps.render || defaultRender)(job, { env });
  if (!out.ok) {
    // An ordinary post is never left bare because the render server could not make its card:
    // it keeps today's AI picture, unless the business's plan says no AI pictures.
    if (kind === 'post' && !aiPicturesRefused(playbookMd)) {
      const made = await (deps.makeFeaturedImage || defaultMakeImage)({ pool, tenantId, outputId, draft, layers, social: true })
        .catch((err) => ({ ok: false, words: err.message }));
      if (made?.ok) {
        await record(pool, { tenantId, outputId, by: 'ai', note: null }).catch(() => false);
        return { by: 'ai', ok: true, uri: made.uri, fallback: true };
      }
    }
    await record(pool, { tenantId, outputId, by: null, note: out.words }).catch(() => false);
    return { by: 'canvas', ok: false, words: out.words };
  }
  // One IDA job: the render's real cost goes on the same usage line as the words (decision 1).
  const usage = await (deps.meterRender || defaultMeterRender)({
    pool, tenantId, outputId, kind, costUsd: out.costUsd, wallMs: out.wallMs, renderMs: out.renderMs,
  }).catch(() => ({ charged: false, credits: 0 }));
  const store = deps.storeAsset || defaultStore;
  try {
    if (kind === 'reel') {
      const uri = await store({ tenantId, outputId, name: 'reel.mp4', buffer: out.buffer, contentType: 'video/mp4' });
      await record(pool, { tenantId, outputId, by: 'canvas', videoUri: uri, note: null });
      return { by: 'canvas', ok: true, videoUri: uri, credits: usage?.credits || 0 };
    }
    const uri = await store({ tenantId, outputId, name: 'post.png', buffer: out.buffer, contentType: 'image/png' });
    await (deps.writeImage || writeImageColumn)(pool, { tenantId, outputId, uri, alt: draft.title || 'Post picture' });
    await record(pool, { tenantId, outputId, by: 'canvas', note: null });
    return { by: 'canvas', ok: true, uri, credits: usage?.credits || 0 };
  } catch (err) {
    console.warn(`[social-visual] ${outputId}: not stored: ${err.message}`);
    const words = kind === 'reel' ? 'The reel was made but could not be saved, so this draft has none yet.' : 'The picture was made but could not be saved, so this draft has none yet.';
    await record(pool, { tenantId, outputId, by: null, note: words }).catch(() => false);
    return { by: 'canvas', ok: false, words };
  }
}

/**
 * The carousel renderer the writer hands the run (lib/contentAgent/runner.js "render"), or null:
 * only with the switch on for this business AND a render server to make the slides on (the
 * API server has no browser). The slides' real render cost is recorded as part of the same
 * IDA job. Throws what renderCarousel throws: the run turns that into "make the slides by hand".
 */
export function carouselRender({ pool, tenantId, env = process.env, deps = {}, layers = null }) {
  if (!canvasVisualsOn(env, tenantId) || !(deps.serverConfig || renderServerConfig)(env)) return null;
  return async ({ tenantId: t, outputId, draft, tokens }) => {
    // An infographic carousel (20 Nov 2026): slides, the LinkedIn PDF and the slideshow reel in ONE job. If it cannot be
    // made, the neutral slides below are, as before (Gate D: they stay until the new ones have proven themselves).
    if (draft?.tldr?.template === 'ia-tldr-carousel') {
      const made = await tldrVisual({ pool, tenantId: t, outputId, contentType: 'social_carousel', tldr: draft.tldr, layers, env, deps }).catch(() => ({ ok: false }));
      if (made.ok && made.assetPaths?.length) {
        await (deps.meterRender || defaultMeterRender)({ pool, tenantId: t, outputId, kind: 'carousel', costUsd: made.costUsd, wallMs: made.wallMs, renderMs: made.renderMs }).catch(() => null);
        await (deps.recordVisual || defaultRecord)(pool, { tenantId: t, outputId, by: 'canvas', note: null }).catch(() => false);
        return { assetPaths: made.assetPaths, slides: made.assetPaths.length, via: 'server-infographic', costUsd: made.costUsd, wallMs: made.wallMs, renderMs: made.renderMs };
      }
    }
    const render = deps.renderCarousel || (await import('../contentAgent/carouselRenderer.js')).renderCarousel;
    const made = await render({ tenantId: t, outputId, draft, tokens, env, ...(deps.storeAsset ? { store: deps.storeAsset } : {}) });
    if (made?.assetPaths?.length) {
      await (deps.meterRender || defaultMeterRender)({ pool, tenantId: t, outputId, kind: 'carousel', costUsd: made.costUsd, wallMs: made.wallMs, renderMs: made.renderMs }).catch(() => null);
      await (deps.recordVisual || defaultRecord)(pool, { tenantId: t, outputId, by: 'canvas', note: null }).catch(() => false);
    }
    return made;
  };
}

export default { canvasVisualsOn, visualRoute, visualWords, makeSocialVisual, tldrVisual, infoVisual, carouselRender };

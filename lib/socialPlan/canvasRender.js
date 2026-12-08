// lib/socialPlan/canvasRender.js - a social draft's reel (MP4) or picture (PNG)
// made by CANVAS STUDIO'S OWN CODE, on the server, with no model and no paid
// service (IDA runs your social media, approved 16 Nov 2026, questions 5 and 6;
// memory feedback_ai_writes_content_code_converts: "AI writes content only; CODE
// converts builder<->HTML/email/PNG/PDF, never a model").
//
// HOW: the Portal ships one page, /render/social.html (Portal src/render/socialRender.ts),
// built from Canvas Studio's own modules: the reel templates (design/samples/reelTemplates.ts),
// the canvas compiler (design/canvas.ts), the frame maker (design/animateFrames.ts) and the
// video encoder (design/ui/videoExport.ts: the browser's own H.264 encoder in our own MP4
// muxer, design/video/mp4.ts). This file opens that page in headless Chromium (Playwright,
// already a dependency of arion-api, the same way lib/contentAgent/carouselRenderer.js
// renders carousel slides), hands it the words and the business's brand kit, and gets the
// bytes back. Nothing is drawn or encoded here: one renderer, the Studio's.
//
// WHERE IT RUNS (20 Nov 2026, Brandon: "Yes, both"): on THE RENDER SERVER, a Container
// App of its own that sleeps at zero (infra/render/, lib/render/renderServer.js), so a
// reel never takes the API servers that serve customers. App Service arion-api has no
// browser (PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1); with RENDER_SERVER_URL + RENDER_SERVER_KEY
// set the job goes to the render server, and only a machine without them (a developer's)
// uses its own Chromium. It stays behind the switch SOCIAL_CANVAS_VISUALS (per business,
// lib/socialPlan/visual.js) and a failure is a plain sentence on the draft, never a lost
// draft.
//
// NEVER THROWS for an expected failure: { ok: false, code, words }.

import { portalBase } from '../contentAgent/finishedEmail.js';
import { renderServerConfig, socialRender as defaultRemote } from '../render/renderServer.js';

export const RENDER_PATH = '/render/social.html';
export const RENDER_TIMEOUT_MS = 180_000;
/** What an infographic job comes back as: one body, a JSON list of files (Portal src/render/socialRender.ts BUNDLE_MIME). */
export const BUNDLE_MIME = 'application/vnd.ida.bundle+json';

export const RENDER_WORDS = Object.freeze({
  noBrowser: "The reel couldn't be made on our side just now, so this draft has none yet. Open it in Canvas Studio to make it, or wait for the next try.",
  failed: "The reel couldn't be made this time, so this draft has none yet. Open it in Canvas Studio to make it.",
  pictureFailed: "The picture couldn't be made this time, so this draft has none yet. Open it in Canvas Studio to make it.",
});

/** The render page's address: SOCIAL_RENDER_PAGE_URL, else the Portal's own. PURE given env. */
export function renderPageUrl(env = process.env) {
  const own = String(env.SOCIAL_RENDER_PAGE_URL || '').trim();
  if (own) return own;
  return `${portalBase(env)}${RENDER_PATH}`;
}

/**
 * The job the render page reads (Portal src/render/socialRender.ts SocialRenderJob). PURE.
 * kind 'reel' -> MP4 1080 x 1920 (question 6); 'post' -> PNG 1080 x 1080 (or 1080 x 1350, portrait).
 */
export function renderJob({ kind, screens = [], title = '', end = {}, kit = null, business = '', template = null, seconds = 10, portrait = false }) {
  return {
    kind: kind === 'reel' ? 'reel' : 'post',
    screens: (Array.isArray(screens) ? screens : []).map((s) => String(s || '').trim()).filter(Boolean).slice(0, 5),
    title: String(title || '').slice(0, 200),
    end: { cta: end.cta ? String(end.cta).slice(0, 60) : null, site: end.site ? String(end.site).slice(0, 80) : null, line: end.line ? String(end.line).slice(0, 80) : null },
    kit: kit && typeof kit === 'object' ? kit : null,
    business: String(business || '').slice(0, 120),
    template: template ? String(template).slice(0, 60) : null,
    seconds: Math.min(60, Math.max(5, Number(seconds) || 10)),
    size: kind === 'reel' ? 'reel' : portrait ? 'portrait' : 'square',
  };
}

/**
 * The job for one infographic template (Portal design/samples/tldrTemplates.ts): its fields (the words IDA wrote, kept by
 * lib/socialPlan/tldr.js), the files to make in ONE render (post, slides, pdf, reel, story), the brand kit and the end
 * screen. PURE.
 */
export function tldrJob({ template, fields, outputs = ['post'], kit = null, business = '', end = {}, portrait = true }) {
  return {
    kind: 'tldr',
    template_id: String(template || ''),
    fields: fields && typeof fields === 'object' ? fields : {},
    // 'loop' (7 Dec 2026): an infographic's 4:5 MP4, the same frame as its post.png, about 8 seconds.
    outputs: (Array.isArray(outputs) ? outputs : []).filter((o) => ['post', 'slides', 'pdf', 'reel', 'story', 'loop'].includes(o)),
    kit: kit && typeof kit === 'object' ? kit : null,
    business: String(business || '').slice(0, 120),
    end: { cta: end.cta ? String(end.cta).slice(0, 60) : null, site: end.site ? String(end.site).slice(0, 80) : null, line: end.line ? String(end.line).slice(0, 80) : null },
    size: portrait ? 'portrait' : 'square',
  };
}

/** A bundle body into its files: [{ name, mime, buffer, width, height, seconds }]. Never throws; [] when it is not a bundle. PURE. */
export function unbundle(buffer) {
  try {
    const v = JSON.parse(Buffer.from(buffer).toString('utf8'));
    return (Array.isArray(v?.files) ? v.files : []).filter((f) => f && typeof f.base64 === 'string' && f.name)
      .map((f) => ({ name: String(f.name), mime: String(f.mime || ''), buffer: Buffer.from(f.base64, 'base64'), width: f.width || null, height: f.height || null, seconds: f.seconds ?? null }));
  } catch { return []; }
}

/**
 * Headless Chromium. SOCIAL_RENDER_CHROME_CHANNEL ('chrome' or 'msedge') uses an installed browser
 * instead of Playwright's own. Every one of the three made H.264 through WebCodecs on Windows
 * (16 Nov 2026 probe: Playwright Chromium 147, Chrome 157, Edge 157); the worker image's Linux
 * Chromium is checked before the switch goes on (scope 9, release notes).
 */
async function defaultLaunch(env = process.env) {
  const { chromium } = await import('playwright');
  const channel = String(env.SOCIAL_RENDER_CHROME_CHANNEL || '').trim();
  return chromium.launch({ headless: true, ...(channel ? { channel } : {}) });
}

/**
 * Render one job on the Studio's own page.
 * @returns {Promise<{ ok: true, buffer: Buffer, mime: string, width: number, height: number, seconds: number|null, template: string|null }
 *   | { ok: false, code: string, words: string }>}
 */
export async function renderOnCanvas(job, { env = process.env, launch = null, timeoutMs = RENDER_TIMEOUT_MS, remote = defaultRemote } = {}) {
  const words = job?.kind === 'reel' || job?.kind === 'tldr' ? RENDER_WORDS.failed : RENDER_WORDS.pictureFailed;
  // The render server, when this machine is set up to use one (production always is).
  // A caller that hands in its own browser (a test, a developer) keeps it.
  if (!launch && renderServerConfig(env)) {
    const out = await remote({ pageUrl: renderPageUrl(env), job }, { env }).catch((err) => ({ ok: false, code: 'unreachable', error: err?.message }));
    if (!out?.ok || !out.buffer?.length) {
      console.warn(`[canvas-render] the render server made nothing: ${out?.code || 'no bytes'}`);
      const away = ['asleep', 'unreachable', 'timeout', 'not_configured', 'unauthorized'].includes(out?.code);
      return { ok: false, code: away ? 'no_browser' : 'render_failed', words: away && job?.kind === 'reel' ? RENDER_WORDS.noBrowser : words };
    }
    return {
      ok: true, buffer: out.buffer, mime: out.mime, width: out.width, height: out.height, seconds: out.seconds, template: out.template,
      ...(out.mime === BUNDLE_MIME ? { files: unbundle(out.buffer) } : {}),
      via: 'server', costUsd: out.costUsd, wallMs: out.wallMs, renderMs: out.renderMs,
    };
  }
  launch = launch || defaultLaunch;
  let browser = null;
  try {
    try {
      browser = await launch(env);
    } catch (err) {
      console.warn(`[canvas-render] no browser: ${err?.message}`);
      return { ok: false, code: 'no_browser', words: RENDER_WORDS.noBrowser };
    }
    const page = await browser.newPage();
    await page.goto(renderPageUrl(env), { waitUntil: 'load', timeout: timeoutMs });
    await page.waitForFunction(() => typeof window.idaSocialRender === 'function', null, { timeout: timeoutMs });
    const out = await page.evaluate((j) => window.idaSocialRender(j), job);
    if (!out || out.ok !== true || typeof out.base64 !== 'string' || !out.base64) {
      console.warn(`[canvas-render] the page made nothing: ${out?.error || 'no bytes'}`);
      return { ok: false, code: 'render_failed', words };
    }
    const bytes = Buffer.from(out.base64, 'base64');
    return {
      ok: true, buffer: bytes, mime: String(out.mime || ''), ...(out.mime === BUNDLE_MIME ? { files: unbundle(bytes) } : {}),
      width: Number(out.width) || null, height: Number(out.height) || null, seconds: out.seconds == null ? null : Number(out.seconds),
      template: out.template || null,
    };
  } catch (err) {
    console.warn(`[canvas-render] ${err?.name}: ${err?.message}`);
    return { ok: false, code: 'render_failed', words };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

export default { RENDER_PATH, RENDER_WORDS, BUNDLE_MIME, renderPageUrl, renderJob, tldrJob, unbundle, renderOnCanvas };

// infra/render/server.mjs - THE RENDER SERVER (Brandon, 20 Nov 2026: "Yes, both").
//
// A small program that runs beside Microsoft's Playwright image on Azure
// Container Apps (Consumption, scale to zero) and does the heavy part of an
// IDA-made visual, away from the API servers that serve customers:
//
//   POST /render/social   { pageUrl, job }                  -> a reel (MP4) or a post picture (PNG) made by
//                                                             Canvas Studio's own page (/render/social.html)
//   POST /render/slides   { slides: [html], width, height } -> one PNG per carousel slide
//   GET  /probe                                              -> can this browser make H.264 video?
//   GET  /health                                             -> { ok: true } (no secret; says nothing else)
//
// Every route but /health needs "Authorization: Bearer <RENDER_KEY>". The page a job may
// open must start with one of RENDER_ALLOWED_PAGES (our own Portal addresses). Slide HTML
// is rendered with every network request refused. One render at a time; nothing is kept
// on disk; nothing here reads a database, a business or a model.
//
// Runs with playwright-core only (the browsers come from the image). Recreate it with
// infra/render/deploy.sh.

import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';

const PORT = Number(process.env.PORT) || 8080;
const KEY = String(process.env.RENDER_KEY || '');
const ALLOWED = String(process.env.RENDER_ALLOWED_PAGES || '').split(',').map((s) => s.trim()).filter(Boolean);
const CHANNEL = String(process.env.RENDER_CHANNEL || '').trim();
const TIMEOUT_MS = Math.min(230_000, Number(process.env.RENDER_TIMEOUT_MS) || 200_000);
const MAX_BODY = 4 * 1024 * 1024;
const MAX_SLIDES = 10;

const sha = (s) => createHash('sha256').update(String(s)).digest();

/** Is this the caller we know? No key configured means nobody is, never everybody. */
export function keyOk(header, key = KEY) {
  if (!key) return false;
  const m = /^Bearer\s+(.+)$/i.exec(String(header || ''));
  return !!m && timingSafeEqual(sha(m[1].trim()), sha(key));
}

/** May a job open this page? Only https pages under one of our own allowed addresses. */
export function pageAllowed(url, allowed = ALLOWED) {
  let u;
  try { u = new URL(String(url || '')); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  return allowed.some((a) => {
    try { const b = new URL(a); return b.origin === u.origin && u.pathname.startsWith(b.pathname); } catch { return false; }
  });
}

async function launch() {
  const { chromium } = await import('playwright-core');
  return chromium.launch({
    headless: true,
    ...(CHANNEL ? { channel: CHANNEL } : {}),
    args: ['--disable-dev-shm-usage', '--no-sandbox'],
  });
}

// One render at a time: a reel takes the whole machine.
let chain = Promise.resolve();
function oneAtATime(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

function withTimeout(p, ms, what) {
  let t;
  const late = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what} took longer than ${Math.round(ms / 1000)} s`)), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(t));
}

async function renderSocial({ pageUrl, job }) {
  const started = Date.now();
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.goto(pageUrl, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => typeof window.idaSocialRender === 'function', null, { timeout: 60_000 });
    const out = await withTimeout(page.evaluate((j) => window.idaSocialRender(j), job), TIMEOUT_MS, 'the render');
    if (!out || out.ok !== true || !out.base64) {
      return { ok: false, code: 'render_failed', error: String(out?.error || 'the page made nothing').slice(0, 300), ms: Date.now() - started };
    }
    return {
      ok: true, base64: out.base64, mime: out.mime, width: out.width, height: out.height,
      seconds: out.seconds ?? null, template: out.template ?? null, ms: Date.now() - started,
    };
  } finally { await browser.close().catch(() => {}); }
}

async function renderSlides({ slides, width, height }) {
  const started = Date.now();
  const w = Math.min(2160, Math.max(200, Number(width) || 1080));
  const h = Math.min(3840, Math.max(200, Number(height) || 1350));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.route('**/*', (route) => route.abort()); // slide HTML never reaches the network
    const images = [];
    for (const html of slides) {
      await page.setContent(String(html), { waitUntil: 'load', timeout: 30_000 });
      images.push((await page.screenshot({ type: 'png' })).toString('base64'));
    }
    return { ok: true, images, width: w, height: h, ms: Date.now() - started };
  } finally { await browser.close().catch(() => {}); }
}

async function probe() {
  const started = Date.now();
  const browser = await launch();
  try {
    const page = await browser.newPage();
    if (ALLOWED[0]) await page.goto(ALLOWED[0], { waitUntil: 'load', timeout: 60_000 }).catch(() => {});
    const codecs = await page.evaluate(async () => {
      const out = { webcodecs: typeof VideoEncoder === 'function', secure: window.isSecureContext };
      if (!out.webcodecs) return out;
      for (const codec of ['avc1.42001f', 'avc1.42E01F', 'avc1.4d0028', 'avc1.640028', 'avc1.640032', 'vp09.00.10.08', 'vp8']) {
        try {
          out[codec] = (await VideoEncoder.isConfigSupported({ codec, width: 1080, height: 1920, bitrate: 6_000_000, framerate: 30 })).supported === true;
        } catch (e) { out[codec] = String(e?.message || e); }
      }
      return out;
    });
    return { ok: true, browser: browser.version(), channel: CHANNEL || null, codecs, ms: Date.now() - started };
  } finally { await browser.close().catch(() => {}); }
}

function send(res, status, body) {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(s), 'cache-control': 'no-store' });
  res.end(s);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const parts = [];
    req.on('data', (c) => {
      n += c.length;
      if (n > MAX_BODY) { reject(Object.assign(new Error('too big'), { status: 413 })); req.destroy(); } else parts.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { reject(Object.assign(new Error('not JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

const WORK = { renderSocial, renderSlides, probe };

/** One request. `work` is the test seam (no browser in tests). */
export async function handle(req, res, work = WORK) {
  const path = new URL(req.url, 'http://x').pathname;
  if (req.method === 'GET' && path === '/health') return send(res, 200, { ok: true });
  if (!keyOk(req.headers.authorization, work.key ?? KEY)) return send(res, 401, { ok: false, code: 'unauthorized' });
  try {
    if (req.method === 'GET' && path === '/probe') return send(res, 200, await oneAtATime(() => work.probe()));
    if (req.method === 'POST' && path === '/render/social') {
      const body = await readJson(req);
      if (!pageAllowed(body.pageUrl, work.allowed ?? ALLOWED)) return send(res, 400, { ok: false, code: 'page_not_allowed' });
      if (!body.job || typeof body.job !== 'object') return send(res, 400, { ok: false, code: 'no_job' });
      return send(res, 200, await oneAtATime(() => work.renderSocial({ pageUrl: body.pageUrl, job: body.job })));
    }
    if (req.method === 'POST' && path === '/render/slides') {
      const body = await readJson(req);
      const slides = Array.isArray(body.slides) ? body.slides.filter((s) => typeof s === 'string' && s) : [];
      if (!slides.length || slides.length > MAX_SLIDES) return send(res, 400, { ok: false, code: 'bad_slides' });
      return send(res, 200, await oneAtATime(() => work.renderSlides({ slides, width: body.width, height: body.height })));
    }
    return send(res, 404, { ok: false, code: 'not_found' });
  } catch (err) {
    console.warn(`[render] ${path}: ${err?.name}: ${err?.message}`);
    return send(res, err?.status || 500, { ok: false, code: err?.status ? 'bad_request' : 'render_failed', error: String(err?.message || err).slice(0, 300) });
  }
}

if (process.env.RENDER_NO_LISTEN !== '1') {
  if (!KEY) console.warn('[render] RENDER_KEY is not set: every render is refused.');
  http.createServer((req, res) => {
    handle(req, res).catch(() => { try { send(res, 500, { ok: false, code: 'render_failed' }); } catch { /* the caller is gone */ } });
  }).listen(PORT, () => console.log(`[render] listening on ${PORT}; pages allowed: ${ALLOWED.join(', ') || '(none)'}`));
}

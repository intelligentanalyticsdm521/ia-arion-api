// lib/render/renderServer.js - arion's client for THE RENDER SERVER (Brandon, 20 Nov 2026:
// "Yes, both": IDA makes reels and infographic cards; the heavy part runs AWAY from the
// API servers that serve customers).
//
// The render server is a Container App that sleeps at zero (infra/render/: Microsoft's
// Playwright image + infra/render/server.mjs). This file wakes it, hands it one job and
// reads the bytes back:
//
//   socialRender(job)      a reel (MP4) or a post picture (PNG) made by Canvas Studio's own page
//   slideShots(htmlList)   one PNG per carousel slide
//
// CONFIG (app settings; both must be there or nothing is sent):
//   RENDER_SERVER_URL   https://ca-render-prod....azurecontainerapps.io
//   RENDER_SERVER_KEY   the shared secret (Key Vault RENDER-SERVER-KEY)
//
// NEVER THROWS for an expected failure: { ok: false, code } and the caller says it in
// plain words. An ordinary post never waits on this server (lib/socialPlan/visual.js).
//
// WHAT A RENDER COSTS US (renderCostUsd): the server is billed by the second while it is
// awake: 2 vCPU x $0.000024 + 4 GiB x $0.000003 = $0.00006 a second (Microsoft's retail
// prices, centralus, 20 Nov 2026), from the moment we wake it until it goes back to sleep
// 60 seconds after the job. That real cost is what the business's AI usage is charged
// for the render (Brandon's decision 1: writing + render are one IDA job).

export const WAKE_TIMEOUT_MS = 150_000;   // a cold start pulls the browser image
export const RENDER_TIMEOUT_MS = 235_000; // the Container App's own limit on one request is 240 s
export const USD_PER_SECOND = 0.00006;    // 2 vCPU + 4 GiB on the Consumption plan
export const COOLDOWN_SECONDS = 60;       // infra/render/deploy.sh scale.cooldownPeriod

/** { url, key } when the render server is set up, else null. PURE given env. */
export function renderServerConfig(env = process.env) {
  const url = String(env.RENDER_SERVER_URL || '').trim().replace(/\/+$/, '');
  const key = String(env.RENDER_SERVER_KEY || '').trim();
  if (!/^https:\/\//i.test(url) || !key || key.startsWith('@Microsoft.KeyVault')) return null;
  return { url, key };
}

/** Our real cost of one render: the seconds the server was awake for it, plus its cool-down. PURE. */
export function renderCostUsd(wallMs, env = process.env) {
  const rate = Number(env.RENDER_USD_PER_SECOND) > 0 ? Number(env.RENDER_USD_PER_SECOND) : USD_PER_SECOND;
  const cool = Number(env.RENDER_COOLDOWN_SECONDS) >= 0 && env.RENDER_COOLDOWN_SECONDS !== undefined && env.RENDER_COOLDOWN_SECONDS !== ''
    ? Number(env.RENDER_COOLDOWN_SECONDS) : COOLDOWN_SECONDS;
  const seconds = Math.max(0, Number(wallMs) || 0) / 1000 + cool;
  return Math.round(seconds * rate * 1_000_000) / 1_000_000;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function timedFetch(fetchImpl, url, init, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetchImpl(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}

/** Wake the server (it sleeps at zero): /health until it answers, or false. */
export async function wake(cfg, { fetchImpl = fetch, timeoutMs = WAKE_TIMEOUT_MS, pauseMs = 3000, now = Date.now } = {}) {
  const until = now() + timeoutMs;
  for (;;) {
    try {
      const r = await timedFetch(fetchImpl, `${cfg.url}/health`, { method: 'GET' }, Math.min(30_000, Math.max(1000, until - now())));
      if (r.ok) return true;
    } catch { /* still waking */ }
    if (now() + pauseMs >= until) return false;
    await sleep(pauseMs);
  }
}

async function post(path, body, { env = process.env, fetchImpl = fetch, timeoutMs = RENDER_TIMEOUT_MS, wakeTimeoutMs = WAKE_TIMEOUT_MS, pauseMs = 3000 } = {}) {
  const cfg = renderServerConfig(env);
  if (!cfg) return { ok: false, code: 'not_configured' };
  const started = Date.now();
  const wall = () => Date.now() - started;
  if (!(await wake(cfg, { fetchImpl, timeoutMs: wakeTimeoutMs, pauseMs }))) {
    console.warn(`[render-server] ${path}: did not wake in ${Math.round(wakeTimeoutMs / 1000)} s`);
    return { ok: false, code: 'asleep', wallMs: wall() };
  }
  let res;
  try {
    res = await timedFetch(fetchImpl, `${cfg.url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` },
      body: JSON.stringify(body),
    }, timeoutMs);
  } catch (err) {
    const code = err?.name === 'AbortError' ? 'timeout' : 'unreachable';
    console.warn(`[render-server] ${path}: ${code}: ${err?.message}`);
    return { ok: false, code, wallMs: wall() };
  }
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !json || json.ok !== true) {
    const code = res.status === 401 ? 'unauthorized' : (json?.code || `http_${res.status}`);
    console.warn(`[render-server] ${path}: ${code}${json?.error ? `: ${json.error}` : ''}`);
    return { ok: false, code, wallMs: wall() };
  }
  return { ok: true, json, wallMs: wall() };
}

/**
 * A reel or a post picture, made by Canvas Studio's own page on the render server.
 * @returns {Promise<{ ok: true, buffer, mime, width, height, seconds, template, wallMs, renderMs, costUsd } | { ok: false, code, wallMs? }>}
 */
export async function socialRender({ pageUrl, job }, opts = {}) {
  const out = await post('/render/social', { pageUrl, job }, opts);
  if (!out.ok) return out;
  const j = out.json;
  if (typeof j.base64 !== 'string' || !j.base64) return { ok: false, code: 'render_failed', wallMs: out.wallMs };
  return {
    ok: true, buffer: Buffer.from(j.base64, 'base64'), mime: String(j.mime || ''),
    width: Number(j.width) || null, height: Number(j.height) || null,
    seconds: j.seconds == null ? null : Number(j.seconds), template: j.template || null,
    wallMs: out.wallMs, renderMs: Number(j.ms) || null, costUsd: renderCostUsd(out.wallMs, opts.env),
  };
}

/**
 * Carousel slides as PNGs.
 * @returns {Promise<{ ok: true, buffers: Buffer[], wallMs, renderMs, costUsd } | { ok: false, code, wallMs? }>}
 */
export async function slideShots({ slides, width, height }, opts = {}) {
  const out = await post('/render/slides', { slides, width, height }, opts);
  if (!out.ok) return out;
  const images = Array.isArray(out.json.images) ? out.json.images : [];
  if (images.length !== slides.length) return { ok: false, code: 'render_failed', wallMs: out.wallMs };
  return {
    ok: true, buffers: images.map((b) => Buffer.from(String(b), 'base64')),
    wallMs: out.wallMs, renderMs: Number(out.json.ms) || null, costUsd: renderCostUsd(out.wallMs, opts.env),
  };
}

export default { WAKE_TIMEOUT_MS, RENDER_TIMEOUT_MS, USD_PER_SECOND, COOLDOWN_SECONDS, renderServerConfig, renderCostUsd, wake, socialRender, slideShots };

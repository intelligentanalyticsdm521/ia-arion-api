// test/render-server.test.mjs - THE RENDER SERVER (Brandon, 20 Nov 2026: "Yes, both").
//
// IDA makes reels, infographic cards and carousels on a render server of its own
// (infra/render/), never on the API servers that serve customers. His two decisions:
//   1. an IDA-made reel or infographic counts on the business's AI usage as ONE IDA job
//      (writing + render on one usage line, priced from real cost incl. render time); a
//      reel the owner makes himself in Canvas counts against a monthly reel allowance per
//      plan (counter + limit setting, unlimited until he sets numbers);
//   2. the render service runs apart from the API servers.
//
// Every test here was red on main before the build (the modules did not exist, or the
// old behavior is named in the test).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { renderServerConfig, renderCostUsd, socialRender, slideShots, wake, USD_PER_SECOND, COOLDOWN_SECONDS } from '../lib/render/renderServer.js';
import { meterRender, RENDER_PROVIDER } from '../lib/render/renderMeter.js';
import { limitFor, limitsFrom, planKeyOf, allowance, countReel, _setAllowanceReady, ALLOWANCE_WORDS } from '../lib/render/reelAllowance.js';
import { makeCanvasReelsRouter } from '../routes/arion/canvasReels.js';
import { renderJob, renderOnCanvas, RENDER_WORDS } from '../lib/socialPlan/canvasRender.js';
import { canvasVisualsOn, makeSocialVisual, carouselRender, visualWords } from '../lib/socialPlan/visual.js';
import { aiPicturesRefused } from '../lib/socialPlan/plan.js';
import { renderCarousel } from '../lib/contentAgent/carouselRenderer.js';
import { meterAndAudit } from '../lib/argus/callWrapper.js';
import { ACTION } from '../lib/contentAgent/drafting.js';
import { usageWords } from '../lib/socialPlan/week.js';
import { withInlineLogo, MAX_LOGO_BYTES } from '../lib/render/kitLogo.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const T = '8c9527b9-0000-4000-8000-000000000001';
const OTHER = '8c9527b9-0000-4000-8000-000000000002';
const SERVER_ENV = { RENDER_SERVER_URL: 'https://render.example.test/', RENDER_SERVER_KEY: 'k-123', PORTAL_BASE_URL: 'https://app.getida.ai' };

// A stand-in for the render server's HTTP: /health answers after `asleep` tries.
function fakeFetch({ asleep = 0, answer = null, status = 200, calls = [] } = {}) {
  let tries = 0;
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    if (String(url).endsWith('/health')) {
      tries += 1;
      if (tries <= asleep) throw new Error('connect ECONNREFUSED');
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: status === 200, status, json: async () => answer };
  };
  impl.calls = calls;
  return impl;
}

// ── the client ────────────────────────────────────────────────────────────────────────────────

test('config: both settings or nothing is sent; an unresolved Key Vault reference is not a key', () => {
  assert.equal(renderServerConfig({}), null);
  assert.equal(renderServerConfig({ RENDER_SERVER_URL: 'https://r.example.test' }), null);
  assert.equal(renderServerConfig({ RENDER_SERVER_URL: 'http://r.example.test', RENDER_SERVER_KEY: 'k' }), null, 'never over plain http');
  assert.equal(renderServerConfig({ RENDER_SERVER_URL: 'https://r.example.test', RENDER_SERVER_KEY: '@Microsoft.KeyVault(VaultName=kv;SecretName=X)' }), null);
  assert.deepEqual(renderServerConfig(SERVER_ENV), { url: 'https://render.example.test', key: 'k-123' });
});

test('real cost: the seconds the server was awake for the job plus its cool-down, at the Consumption rate', () => {
  assert.equal(USD_PER_SECOND, 2 * 0.000024 + 4 * 0.000003);
  assert.equal(COOLDOWN_SECONDS, 60);
  assert.equal(renderCostUsd(30_000, {}), 0.0054); // (30 + 60) s x $0.00006
  assert.equal(renderCostUsd(0, {}), 0.0036);
  assert.equal(renderCostUsd(30_000, { RENDER_USD_PER_SECOND: '0.0001', RENDER_COOLDOWN_SECONDS: '0' }), 0.003);
});

test('a job wakes the sleeping server first, then sends the secret and the job; the bytes come back with their real cost', async () => {
  const f = fakeFetch({ asleep: 2, answer: { ok: true, base64: Buffer.from('MP4BYTES').toString('base64'), mime: 'video/mp4', width: 1080, height: 1920, seconds: 10, template: 'ia-reel-quote', ms: 3400 } });
  const out = await socialRender({ pageUrl: 'https://app.getida.ai/render/social.html', job: { kind: 'reel' } }, { env: SERVER_ENV, fetchImpl: f, pauseMs: 1 });
  assert.equal(out.ok, true);
  assert.equal(out.buffer.toString(), 'MP4BYTES');
  assert.equal(out.seconds, 10); assert.equal(out.renderMs, 3400);
  assert.ok(out.costUsd >= 0.0036, 'at least the cool-down is paid for');
  const healths = f.calls.filter((c) => c.url.endsWith('/health'));
  assert.equal(healths.length, 3, 'two tries asleep, the third awake');
  assert.ok(healths.every((c) => !c.headers.authorization), 'the secret is never sent to /health');
  const job = f.calls.at(-1);
  assert.equal(job.url, 'https://render.example.test/render/social');
  assert.equal(job.headers.authorization, 'Bearer k-123');
  assert.equal(job.body.pageUrl, 'https://app.getida.ai/render/social.html');
});

test('a server that never wakes, refuses the secret or answers nothing is { ok: false }, never a throw', async () => {
  const never = async () => { throw new Error('ECONNREFUSED'); };
  assert.equal(await wake({ url: 'https://r.example.test' }, { fetchImpl: never, timeoutMs: 20, pauseMs: 5 }), false);
  const asleep = await socialRender({ pageUrl: 'x', job: {} }, { env: SERVER_ENV, fetchImpl: never, wakeTimeoutMs: 20, pauseMs: 5 });
  assert.equal(asleep.ok, false); assert.equal(asleep.code, 'asleep');
  const refused = await socialRender({ pageUrl: 'x', job: {} }, { env: SERVER_ENV, fetchImpl: fakeFetch({ status: 401, answer: { ok: false, code: 'unauthorized' } }) });
  assert.deepEqual({ ok: refused.ok, code: refused.code }, { ok: false, code: 'unauthorized' });
  const empty = await socialRender({ pageUrl: 'x', job: {} }, { env: SERVER_ENV, fetchImpl: fakeFetch({ answer: { ok: true, base64: '' } }) });
  assert.equal(empty.ok, false);
  assert.deepEqual(await socialRender({ pageUrl: 'x', job: {} }, { env: {} }), { ok: false, code: 'not_configured' });
  const slow = async (url, init) => {
    if (String(url).endsWith('/health')) return { ok: true, status: 200, json: async () => ({}) };
    return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  };
  const late = await socialRender({ pageUrl: 'x', job: {} }, { env: SERVER_ENV, fetchImpl: slow, timeoutMs: 20 });
  assert.deepEqual({ ok: late.ok, code: late.code }, { ok: false, code: 'timeout' });
});

// ── decision 2: the render runs apart from the API servers ─────────────────────────────────────

test('DECISION 2: with a render server set up, a reel is made THERE and this server never starts a browser (red on main: it launched Chromium)', async () => {
  const sent = [];
  const out = await renderOnCanvas(renderJob({ kind: 'reel', screens: ['a', 'b'] }), {
    env: SERVER_ENV,
    remote: async (p) => { sent.push(p); return { ok: true, buffer: Buffer.from('mp4'), mime: 'video/mp4', width: 1080, height: 1920, seconds: 10, template: 't', costUsd: 0.0041, wallMs: 8000, renderMs: 3400 }; },
  });
  assert.equal(out.ok, true);
  assert.equal(out.via, 'server');
  assert.equal(out.costUsd, 0.0041);
  assert.equal(sent[0].pageUrl, 'https://app.getida.ai/render/social.html');
  assert.equal(sent[0].job.kind, 'reel');
});

test('a render server that is away fails in plain words (reel and picture each in their own), never a throw', async () => {
  const reel = await renderOnCanvas(renderJob({ kind: 'reel', screens: ['a'] }), { env: SERVER_ENV, remote: async () => ({ ok: false, code: 'asleep' }) });
  assert.deepEqual(reel, { ok: false, code: 'no_browser', words: RENDER_WORDS.noBrowser });
  const late = await renderOnCanvas(renderJob({ kind: 'reel', screens: ['a'] }), { env: SERVER_ENV, remote: async () => ({ ok: false, code: 'timeout' }) });
  assert.equal(late.words, RENDER_WORDS.noBrowser);
  const card = await renderOnCanvas(renderJob({ kind: 'post', screens: ['a'] }), { env: SERVER_ENV, remote: async () => { throw new Error('boom'); } });
  assert.deepEqual(card, { ok: false, code: 'no_browser', words: RENDER_WORDS.pictureFailed });
  const broke = await renderOnCanvas(renderJob({ kind: 'reel', screens: ['a'] }), { env: SERVER_ENV, remote: async () => ({ ok: false, code: 'render_failed' }) });
  assert.deepEqual(broke, { ok: false, code: 'render_failed', words: RENDER_WORDS.failed });
  for (const w of Object.values(RENDER_WORDS)) assert.doesNotMatch(w, /server|chromium|credit|tenant|—|–/i);
});

test('a carousel\'s slides are laid out here and photographed on the render server, then stored with the draft', async () => {
  const sent = []; const stored = [];
  const out = await renderCarousel({
    tenantId: T, outputId: 'o-car', env: SERVER_ENV,
    draft: { slides: [{ heading: 'One <b>', body: 'first' }, { heading: 'Two', body: 'second' }, { heading: 'Three', body: '' }] },
    tokens: { bg: '#102030', logoText: 'Game Lab' },
    remote: async (p) => { sent.push(p); return { ok: true, buffers: p.slides.map((_, i) => Buffer.from(`png${i}`)), costUsd: 0.004, wallMs: 5000, renderMs: 900 }; },
    store: async (a) => { stored.push(a); return `content-agent/${a.tenantId}/${a.outputId}/${a.name}`; },
  });
  assert.equal(out.slides, 3); assert.equal(out.via, 'server'); assert.equal(out.costUsd, 0.004);
  assert.deepEqual(out.assetPaths, [1, 2, 3].map((n) => `content-agent/${T}/o-car/slide-0${n}.png`));
  assert.equal(sent[0].width, 1080); assert.equal(sent[0].height, 1350);
  assert.match(sent[0].slides[0], /One &lt;b&gt;/, 'the business\'s words are escaped before they travel');
  assert.match(sent[0].slides[0], /#102030/); assert.match(sent[0].slides[2], /3 \/ 3/);
  await assert.rejects(
    renderCarousel({ tenantId: T, outputId: 'o', env: SERVER_ENV, draft: { slides: [{ heading: 'x' }] }, remote: async () => ({ ok: false, code: 'asleep' }), store: async () => 'p' }),
    (e) => e.code === 'render_failed' && e.failureMode === 'F7',
  );
});

// ── the switch, per business ───────────────────────────────────────────────────────────────────

test('THE SWITCH is per business: Game Lab first, IA only when its id is added (red on main: all or nothing)', () => {
  const env = { SOCIAL_CANVAS_VISUALS_BUSINESSES: `${T.toUpperCase()}, 11111111-2222-4333-8444-555555555555` };
  assert.equal(canvasVisualsOn(env, T), true);
  assert.equal(canvasVisualsOn(env, OTHER), false);
  assert.equal(canvasVisualsOn(env), false, 'no business named: off');
  assert.equal(canvasVisualsOn({ SOCIAL_CANVAS_VISUALS: '1' }, OTHER), true, 'the old switch is still every business');
  assert.equal(canvasVisualsOn({}, T), false);
});

test('the planner and the visual maker both ask the switch for THIS business', () => {
  const planner = readFileSync(path.join(root, 'lib/contentPlan/planner.js'), 'utf8');
  assert.match(planner, /canvasVisualsOn\(deps\.env \|\| process\.env, tenantId\)/);
  const visual = readFileSync(path.join(root, 'lib/socialPlan/visual.js'), 'utf8');
  assert.doesNotMatch(visual, /canvasVisualsOn\(env\)/, 'never the all-or-nothing read');
});

// ── decision 1: one IDA job on the usage meter ─────────────────────────────────────────────────

const layersOf = (md) => ({ knowledge: { playbookMd: md }, profile: { businessName: 'Game Lab' } });
function fakes({ render } = {}) {
  const calls = { image: 0, render: [], store: [], record: [], meter: [], writeImage: 0 };
  return {
    calls,
    deps: {
      makeFeaturedImage: async () => { calls.image += 1; return { ok: true, uri: 'content-agent/x/featured.jpg', alt: 'a' }; },
      render: async (job) => { calls.render.push(job); return render ? render(job) : { ok: true, buffer: Buffer.from('bytes'), mime: 'video/mp4', costUsd: 0.0061, wallMs: 41_000, renderMs: 3400 }; },
      storeAsset: async (a) => { calls.store.push(a); return `content-agent/${a.tenantId}/${a.outputId}/${a.name}`; },
      recordVisual: async (_p, r) => { calls.record.push(r); return true; },
      writeImage: async () => { calls.writeImage += 1; },
      getBrandKit: async () => null,
      meterRender: async (m) => { calls.meter.push(m); return { charged: true, credits: 2, costUsd: m.costUsd }; },
    },
  };
}
const ON = { SOCIAL_CANVAS_VISUALS_BUSINESSES: T };

test('DECISION 1: an IDA-made reel records its render\'s real cost on the business\'s AI usage, once (red on main: "No IDA usage")', async () => {
  const f = fakes();
  const out = await makeSocialVisual({ pool: {}, tenantId: T, outputId: 'o-reel', contentType: 'social_reel', draft: { title: 't', screens: ['a', 'b'] }, layers: layersOf(''), env: ON, deps: f.deps });
  assert.equal(out.ok, true); assert.equal(out.credits, 2);
  assert.equal(f.calls.meter.length, 1);
  assert.deepEqual({ kind: f.calls.meter[0].kind, costUsd: f.calls.meter[0].costUsd, outputId: f.calls.meter[0].outputId, tenantId: f.calls.meter[0].tenantId }, { kind: 'reel', costUsd: 0.0061, outputId: 'o-reel', tenantId: T });
  assert.equal(f.calls.image, 0, 'a reel never calls the image model');
  assert.equal(f.calls.store[0].name, 'reel.mp4');
});

test('DECISION 1: the infographic card is metered the same way; a render that failed charges nothing', async () => {
  const f = fakes({ render: () => ({ ok: true, buffer: Buffer.from('png'), mime: 'image/png', costUsd: 0.0044, wallMs: 12_000, renderMs: 800 }) });
  const out = await makeSocialVisual({ pool: {}, tenantId: T, outputId: 'o-card', contentType: 'social_post', draft: { title: 'Three numbers that matter' }, layers: layersOf(''), env: ON, deps: f.deps });
  assert.equal(out.by, 'canvas'); assert.equal(f.calls.meter[0].kind, 'post'); assert.equal(f.calls.store[0].name, 'post.png');
  const g = fakes({ render: () => ({ ok: false, code: 'no_browser', words: RENDER_WORDS.noBrowser }) });
  const bad = await makeSocialVisual({ pool: {}, tenantId: T, outputId: 'o-bad', contentType: 'social_reel', draft: { title: 't', screens: ['a'] }, layers: layersOf(''), env: ON, deps: g.deps });
  assert.equal(bad.ok, false); assert.equal(g.calls.meter.length, 0);
  assert.equal(g.calls.record[0].note, RENDER_WORDS.noBrowser, 'the draft says why in plain words');
});

test('the meter line: the SAME action and role as the words (one usage line), the stated real cost, never refused for a low balance', async () => {
  const seen = [];
  const out = await meterRender({
    pool: {}, tenantId: T, outputId: 'o1', kind: 'reel', costUsd: 0.0061, wallMs: 41_000, renderMs: 3400,
    deps: { meter: async (m) => { seen.push(m); const r = await m.runCall(); return { ok: true, audit: { credits_charged: 2 }, r }; } },
  });
  assert.deepEqual(out, { charged: true, credits: 2, costUsd: 0.0061 });
  const m = seen[0];
  assert.equal(m.actionType, ACTION.SOCIAL); assert.equal(m.roleKey, 'arion.social'); assert.equal(m.agentKey, 'arion');
  assert.equal(m.provider, RENDER_PROVIDER); assert.equal(m.alreadySpent, true);
  assert.equal(m.meta.purpose, 'social_render'); assert.equal(m.meta.output_id, 'o1');
  assert.equal((await m.runCall()).costUsd, 0.0061);
  // No cost (this machine's own browser, a failed render): nothing is recorded.
  assert.deepEqual(await meterRender({ pool: {}, tenantId: T, outputId: 'o2', kind: 'reel', costUsd: undefined, deps: { meter: async () => { throw new Error('must not be called'); } } }), { charged: false, credits: 0, costUsd: 0 });
  // A meter that cannot be reached never loses the reel.
  const down = await meterRender({ pool: {}, tenantId: T, outputId: 'o3', kind: 'reel', costUsd: 0.005, deps: { meter: async () => { throw new Error('db down'); } } });
  assert.equal(down.charged, false);
});

// The one meter: a fake database that records every statement (the pattern of argus-outlier-refund).
function meterPool() {
  const ops = [];
  return {
    ops,
    request() {
      const inputs = {};
      const b = {
        input(n, _t, v) { inputs[n] = v; return b; },
        async query(text) {
          ops.push({ text, inputs });
          if (/action_pricing/i.test(text)) return { recordset: [{ credits_per_call: 1, outlier_cap_usd: 3, is_active: true }] };
          return { recordset: [] };
        },
        async execute() { return { recordset: [{ balance: 0, plan_credits: 100, carry_credits: 0 }] }; },
      };
      return b;
    },
  };
}
const auditOf = (pool) => pool.ops.find((o) => /INSERT INTO .*ai_call_audit/i.test(o.text))?.inputs;

test('THE METER: a render\'s stated real cost is charged through the peg even though no model was called (red on main: charged 0)', async () => {
  const pool = meterPool();
  const out = await meterAndAudit({
    pool, tenantId: T, actionType: ACTION.SOCIAL, provider: RENDER_PROVIDER, model: 'canvas-studio', alreadySpent: true,
    runCall: async () => ({ costUsd: 0.0061, data: null }),
  });
  assert.equal(out.ok, true);
  assert.equal(out.audit.credits_charged, 2, '$0.0061 at $0.004 a credit, rounded up');
  assert.equal(auditOf(pool).credits_charged, 2);
  assert.equal(Number(auditOf(pool).cost_basis_usd), 0.0061);
});

test('THE METER: a call to no model that states no cost is still free, and the Intelligence Layer stays free whatever it states', async () => {
  const a = meterPool();
  assert.equal((await meterAndAudit({ pool: a, tenantId: T, actionType: ACTION.SOCIAL, provider: 'own-index', model: null, runCall: async () => ({ data: 1 }) })).audit.credits_charged, 0);
  const b = meterPool();
  assert.equal((await meterAndAudit({ pool: b, tenantId: T, actionType: 'il.summary', provider: 'il', model: null, runCall: async () => ({ costUsd: 0.5, data: 1 }) })).audit.credits_charged, 0);
});

test('the owner reads that it counts (red on main: "No IDA usage")', () => {
  assert.match(visualWords('canvas', 'reel'), /counts on your AI usage as part of this IDA job/);
  assert.doesNotMatch(visualWords('canvas', 'post'), /no IDA usage/i);
  assert.doesNotMatch(usageWords({ share: 1 }), /no IDA usage/i);
  assert.doesNotMatch(readFileSync(path.join(root, 'lib/socialPlan/argusSocial.js'), 'utf8'), /no IDA usage/i);
});

// ── D-RENDER-LOGO-BROKEN: the first production reel showed a broken-picture mark for the logo ──

const logoFetch = (type, bytes, ok = true) => async () => ({ ok, headers: { get: () => type }, arrayBuffer: async () => bytes });

test('D-RENDER-LOGO-BROKEN: the logo travels inside the job as data; one that cannot be read is left out, never a broken mark', async () => {
  const kit = { colours: { primary: '#0C4A60' }, logo_url: 'https://files.example.test/logo.png' };
  const inlined = await withInlineLogo(kit, { fetchImpl: logoFetch('image/png', Buffer.from('PNGDATA')) });
  assert.equal(inlined.logo_url, 'data:image/png;base64,' + Buffer.from('PNGDATA').toString('base64'));
  assert.equal(kit.logo_url, 'https://files.example.test/logo.png', 'the kit it was given is not changed');
  assert.equal((await withInlineLogo(kit, { fetchImpl: logoFetch('image/png', Buffer.alloc(0), false) })).logo_url, null);
  assert.equal((await withInlineLogo(kit, { fetchImpl: logoFetch('text/html', Buffer.from('<html>')) })).logo_url, null, 'a page is not a picture');
  assert.equal((await withInlineLogo(kit, { fetchImpl: logoFetch('image/png', Buffer.alloc(MAX_LOGO_BYTES + 1)) })).logo_url, null);
  assert.equal((await withInlineLogo(kit, { fetchImpl: async () => { throw new Error('ENOTFOUND'); } })).logo_url, null);
  assert.equal((await withInlineLogo({ ...kit, logo_url: 'http://plain.example.test/l.png' }, { fetchImpl: async () => { throw new Error('must not be asked'); } })).logo_url, null);
  assert.equal((await withInlineLogo({ ...kit, logo_url: '/relative/logo.png' }, { fetchImpl: async () => { throw new Error('must not be asked'); } })).logo_url, null);
  const already = { ...kit, logo_url: 'data:image/png;base64,AAAA' };
  assert.equal(await withInlineLogo(already), already);
  assert.equal(await withInlineLogo(null), null);
  assert.deepEqual(await withInlineLogo({ colours: {} }), { colours: {} });
});

test('D-RENDER-LOGO-BROKEN: the job the render server gets carries the inlined logo', async () => {
  const f = fakes();
  f.deps.getBrandKit = async () => ({ colours: { primary: '#0C4A60' }, logo_url: 'https://files.example.test/logo.png' });
  f.deps.inlineLogo = (k) => withInlineLogo(k, { fetchImpl: logoFetch('image/png', Buffer.from('PNGDATA')) });
  await makeSocialVisual({ pool: {}, tenantId: T, outputId: 'o-logo', contentType: 'social_reel', draft: { title: 't', screens: ['a'] }, layers: layersOf(''), env: ON, deps: f.deps });
  assert.ok(f.calls.render[0].kit.logo_url.startsWith("data:image/png;base64,"));
});

test('D-REEL-CHANGE-LOSES-BUSINESS-NAME: a reel remade after "change this draft" is given the business details (its name is on the end screen)', () => {
  const door = readFileSync(path.join(root, 'lib/socialPlan/argusSocial.js'), 'utf8');
  assert.ok(door.includes("roleKey: 'arion.social', ...(read?.ok && read.brief ? { brief: read.brief } : {})"));
});

// ── ordinary posts are never broken by the render server ───────────────────────────────────────

test('an ordinary post KEEPS its picture when the render server cannot make the card (the AI picture, as today)', async () => {
  const f = fakes({ render: () => ({ ok: false, code: 'no_browser', words: RENDER_WORDS.pictureFailed }) });
  const out = await makeSocialVisual({ pool: {}, tenantId: T, outputId: 'o-post', contentType: 'social_post', draft: { title: 'x' }, layers: layersOf('## Pictures\nBrand colors only.'), env: ON, deps: f.deps });
  assert.deepEqual({ by: out.by, ok: out.ok, fallback: out.fallback }, { by: 'ai', ok: true, fallback: true });
  assert.equal(f.calls.image, 1);
  assert.equal(f.calls.record.at(-1).by, 'ai');
  assert.equal(f.calls.meter.length, 0, 'no render was made, so none is charged');
});

test('GUARD: a plan that says "AI pictures: no" never gets an AI picture, even as the fallback: a plain sentence instead', async () => {
  assert.equal(aiPicturesRefused('## Pictures\nAI pictures: no'), true);
  assert.equal(aiPicturesRefused('## Pictures\nBrand colors only.'), false);
  assert.equal(aiPicturesRefused(''), false);
  const f = fakes({ render: () => ({ ok: false, code: 'no_browser', words: RENDER_WORDS.pictureFailed }) });
  const out = await makeSocialVisual({ pool: {}, tenantId: T, outputId: 'o-no', contentType: 'social_post', draft: { title: 'x' }, layers: layersOf('## Pictures\nAI pictures: no'), env: ON, deps: f.deps });
  assert.equal(f.calls.image, 0);
  assert.deepEqual(out, { by: 'canvas', ok: false, words: RENDER_WORDS.pictureFailed });
});

test('a business without the switch is exactly today: an AI picture for a post, no reel, no render, no new columns', async () => {
  const f = fakes();
  const post = await makeSocialVisual({ pool: {}, tenantId: OTHER, outputId: 'o', contentType: 'social_post', draft: { title: 'x' }, layers: layersOf(''), env: ON, deps: f.deps });
  assert.equal(post.by, 'ai'); assert.equal(f.calls.image, 1);
  const reel = await makeSocialVisual({ pool: {}, tenantId: OTHER, outputId: 'o', contentType: 'social_reel', draft: { title: 'x' }, layers: layersOf(''), env: ON, deps: f.deps });
  assert.deepEqual(reel, { by: null, ok: true });
  assert.equal(f.calls.render.length, 0); assert.equal(f.calls.record.length, 0); assert.equal(f.calls.meter.length, 0);
});

// ── the planned carousel ───────────────────────────────────────────────────────────────────────

test('a planned carousel is rendered only with the switch on for the business AND a render server; its cost is one IDA job', async () => {
  assert.equal(carouselRender({ pool: {}, tenantId: OTHER, env: { ...ON, ...SERVER_ENV } }), null, 'switch off for this business');
  assert.equal(carouselRender({ pool: {}, tenantId: T, env: ON }), null, 'no render server: as before (words only)');
  const metered = []; const recorded = [];
  const render = carouselRender({
    pool: {}, tenantId: T, env: { ...ON, ...SERVER_ENV },
    deps: {
      renderCarousel: async (a) => ({ assetPaths: [`content-agent/${a.tenantId}/${a.outputId}/slide-01.png`], slides: 1, costUsd: 0.0042, wallMs: 9000, renderMs: 700 }),
      meterRender: async (m) => { metered.push(m); return { charged: true, credits: 2 }; },
      recordVisual: async (_p, r) => { recorded.push(r); return true; },
    },
  });
  const out = await render({ tenantId: T, outputId: 'o-car', draft: { slides: [{ heading: 'a' }] }, tokens: {} });
  assert.equal(out.assetPaths.length, 1);
  assert.deepEqual({ kind: metered[0].kind, costUsd: metered[0].costUsd }, { kind: 'carousel', costUsd: 0.0042 });
  assert.equal(recorded[0].by, 'canvas');
  const writer = readFileSync(path.join(root, 'lib/contentPlan/writer.js'), 'utf8');
  assert.match(writer, /render: item\.content_type === 'social_carousel' \? \(deps\.carouselRender \|\| defaultCarouselRender\)\(\{ pool, tenantId, env, layers \}\) : null/);
});

// ── decision 1, second half: the owner's own reels and the monthly allowance ────────────────────

function allowancePool({ used = 0 } = {}) {
  const inserts = [];
  return {
    inserts,
    request() {
      const inputs = {};
      const b = {
        input(n, _t, v) { inputs[n] = v; return b; },
        async query(text) {
          if (/OBJECT_ID\('arion\.canvas_reel_use'/.test(text)) return { recordset: [{ ready: 1 }] };
          if (/^INSERT INTO arion\.canvas_reel_use/.test(text.trim())) { inserts.push(inputs); return { recordset: [] }; }
          if (/COUNT\(\*\)/.test(text)) return { recordset: [{ n: used + inserts.length }] };
          return { recordset: [] };
        },
      };
      return b;
    },
  };
}

test('THE LIMIT SETTING: unlimited until Brandon sets numbers; then by plan, with a default; a typo never refuses anyone', () => {
  assert.equal(limitFor('pro', {}), null);
  const env = { CANVAS_REEL_MONTHLY_LIMITS: '{"Pro": 10, "business": 40, "ultra": null, "default": 5}' };
  assert.equal(limitFor('pro', env), 10); assert.equal(limitFor('BUSINESS', env), 40);
  assert.equal(limitFor('ultra', env), null); assert.equal(limitFor('lite', env), 5); assert.equal(limitFor(null, env), 5);
  assert.deepEqual(limitsFrom({ CANVAS_REEL_MONTHLY_LIMITS: '{not json' }), {});
  assert.deepEqual(limitsFrom({ CANVAS_REEL_MONTHLY_LIMITS: '{"pro": -1, "x": "many"}' }), {});
  assert.equal(planKeyOf({ usage_plan: { plan_key: 'Pro' } }), 'pro'); assert.equal(planKeyOf(null), null);
});

test('THE COUNTER: each reel the owner makes counts once; the month\'s limit refuses the next one in plain words and counts nothing', async () => {
  _setAllowanceReady(null);
  const free = allowancePool({ used: 3 });
  const a = await countReel(free, { tenantId: T, seconds: 10, env: {} });
  assert.deepEqual({ ok: a.ok, counted: a.counted, used: a.used, limit: a.limit, left: a.left }, { ok: true, counted: true, used: 4, limit: null, left: null });
  assert.equal(free.inserts.length, 1); assert.equal(free.inserts[0].s, 10); assert.equal(free.inserts[0].src, 'canvas_studio');
  const env = { CANVAS_REEL_MONTHLY_LIMITS: '{"pro": 4}' };
  const full = allowancePool({ used: 4 });
  const b = await countReel(full, { tenantId: T, planKey: 'pro', env });
  assert.equal(b.ok, false); assert.equal(b.counted, false); assert.equal(full.inserts.length, 0);
  assert.equal(b.words, ALLOWANCE_WORDS.over(4));
  assert.doesNotMatch(b.words, /credit|tenant|—|–/i);
  const last = allowancePool({ used: 3 });
  const c = await countReel(last, { tenantId: T, planKey: 'pro', env });
  assert.deepEqual({ ok: c.ok, used: c.used, left: c.left }, { ok: true, used: 4, left: 0 });
  assert.deepEqual(await allowance(allowancePool({ used: 2 }), { tenantId: T, planKey: 'pro', env }), { used: 2, limit: 4, left: 2, allowed: true, words: '2 of 4 reels made this month.' });
});

test('without migration 179 nothing is counted and nothing is refused', async () => {
  _setAllowanceReady(null);
  const pool = { request() { const b = { input() { return b; }, async query() { return { recordset: [{ ready: 0 }] }; } }; return b; } };
  const out = await countReel(pool, { tenantId: T, planKey: 'pro', env: { CANVAS_REEL_MONTHLY_LIMITS: '{"pro": 1}' } });
  assert.deepEqual({ ok: out.ok, counted: out.counted, used: out.used }, { ok: true, counted: false, used: 0 });
  _setAllowanceReady(null);
});

function call(router, method, url, body) {
  return new Promise((resolve) => {
    const req = { method, url, body, query: {}, tenant: { tenantId: T }, user: { userId: OTHER }, headers: {} };
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(j) { resolve({ status: this.statusCode, json: j }); } };
    router.handle(req, res, () => resolve({ status: 404, json: null }));
  });
}

test('Canvas Studio\'s two doors: read the allowance, count a reel; over the limit is a 409 with the sentence', async () => {
  const counted = [];
  const router = makeCanvasReelsRouter({
    getPool: async () => ({}),
    deps: {
      getEntitlements: async () => ({ usage_plan: { plan_key: 'pro' } }),
      allowance: async (_p, a) => ({ used: 1, limit: null, left: null, allowed: true, words: '1 reel made this month.', planKey: a.planKey }),
      countReel: async (_p, a) => { counted.push(a); return counted.length > 1 ? { ok: false, counted: false, used: 1, limit: 1, left: 0, words: ALLOWANCE_WORDS.over(1) } : { ok: true, counted: true, used: 1, limit: 1, left: 0, words: 'x' }; },
    },
  });
  const read = await call(router, 'GET', '/canvas-reels/allowance');
  assert.equal(read.status, 200); assert.equal(read.json.limit, null); assert.equal(read.json.planKey, 'pro');
  const first = await call(router, 'POST', '/canvas-reels/made', { seconds: 10 });
  assert.equal(first.status, 200);
  assert.deepEqual({ tenantId: counted[0].tenantId, userId: counted[0].userId, seconds: counted[0].seconds, planKey: counted[0].planKey }, { tenantId: T, userId: OTHER, seconds: 10, planKey: 'pro' });
  const second = await call(router, 'POST', '/canvas-reels/made', {});
  assert.equal(second.status, 409); assert.equal(second.json.error.code, 'REEL_ALLOWANCE_USED'); assert.equal(second.json.error.message, ALLOWANCE_WORDS.over(1));
  assert.match(readFileSync(path.join(root, 'routes/arion.js'), 'utf8'), /router\.use\(canvasReelsRouter\)/);
});

// ── the render server's own program (infra/render/server.mjs) ──────────────────────────────────

process.env.RENDER_NO_LISTEN = '1';
const server = await import('../infra/render/server.mjs');

function serve(work) {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => server.handle(req, res, work));
    s.listen(0, '127.0.0.1', () => resolve({ s, base: `http://127.0.0.1:${s.address().port}` }));
  });
}

test('the render server: never public. No key set = nobody; a wrong key = 401; only our own Portal pages may be opened', async () => {
  assert.equal(server.keyOk('Bearer anything', ''), false, 'no key configured means nobody, never everybody');
  assert.equal(server.keyOk('Bearer right', 'right'), true);
  assert.equal(server.keyOk('Bearer wrong', 'right'), false);
  assert.equal(server.keyOk('right', 'right'), false);
  const allowed = ['https://app.getida.ai/render/', 'https://portal.intelligentanalyticsdm.com/render/'];
  assert.equal(server.pageAllowed('https://app.getida.ai/render/social.html', allowed), true);
  assert.equal(server.pageAllowed('https://app.getida.ai/app/settings', allowed), false);
  assert.equal(server.pageAllowed('https://app.getida.ai.evil.example/render/social.html', allowed), false);
  assert.equal(server.pageAllowed('http://app.getida.ai/render/social.html', allowed), false);
  assert.equal(server.pageAllowed('file:///etc/passwd', allowed), false);
  assert.equal(server.pageAllowed('https://app.getida.ai/render/social.html', []), false);
});

test('the render server over HTTP: /health is open and says nothing; every job needs the secret; a page that is not ours is refused before any browser', async () => {
  const jobs = [];
  const work = {
    key: 'right', allowed: ['https://app.getida.ai/render/'],
    renderSocial: async (j) => { jobs.push(j); return { ok: true, base64: 'QUJD', mime: 'video/mp4', ms: 5 }; },
    renderSlides: async (j) => ({ ok: true, images: j.slides.map(() => 'UE5H'), ms: 5 }),
    probe: async () => ({ ok: true }),
  };
  const { s, base } = await serve(work);
  try {
    const health = await fetch(`${base}/health`);
    assert.deepEqual(await health.json(), { ok: true });
    const post = (p, body, key) => fetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
    const good = { pageUrl: 'https://app.getida.ai/render/social.html', job: { kind: 'reel' } };
    assert.equal((await post('/render/social', good)).status, 401);
    assert.equal((await post('/render/social', good, 'wrong')).status, 401);
    assert.equal((await fetch(`${base}/probe`)).status, 401);
    assert.equal(jobs.length, 0);
    const bad = await post('/render/social', { pageUrl: 'https://evil.example/render/social.html', job: {} }, 'right');
    assert.equal(bad.status, 400); assert.equal((await bad.json()).code, 'page_not_allowed');
    assert.equal(jobs.length, 0, 'no browser was started for a page that is not ours');
    const ok = await post('/render/social', good, 'right');
    assert.equal(ok.status, 200); assert.equal((await ok.json()).base64, 'QUJD'); assert.equal(jobs.length, 1);
    const slides = await post('/render/slides', { slides: ['<p>a</p>', '<p>b</p>'], width: 1080, height: 1350 }, 'right');
    assert.equal((await slides.json()).images.length, 2);
    assert.equal((await post('/render/slides', { slides: [] }, 'right')).status, 400);
    assert.equal((await post('/render/slides', { slides: Array(11).fill('<p>x</p>') }, 'right')).status, 400);
    assert.equal((await post('/nope', {}, 'right')).status, 404);
  } finally { s.close(); }
});

test('the infrastructure can be made again from the repo: the script pins the image, scales to zero, and never prints the secret', () => {
  const sh = readFileSync(path.join(root, 'infra/render/deploy.sh'), 'utf8');
  assert.match(sh, /mcr\.microsoft\.com\/playwright:v\d+\.\d+\.\d+-noble/, 'a pinned Playwright image, never :latest');
  const pinned = /playwright:v(\d+\.\d+\.\d+)-noble/.exec(sh)[1];
  assert.equal(JSON.parse(readFileSync(path.join(root, 'infra/render/package.json'), 'utf8')).dependencies['playwright-core'], pinned, 'playwright-core matches the image');
  assert.match(sh, /minReplicas: 0/); assert.match(sh, /maxReplicas: 1/);
  assert.match(sh, /logs-destination none/);
  assert.match(sh, /budget-render/);
  // The caller rules sit INSIDE ingress (six spaces) and are read back after every deploy: on 20 Nov a block
  // indented four spaces was silently ignored and the app answered any address (the secret still guarded it).
  assert.ok(sh.includes('ipRules="      ipSecurityRestrictions:"'));
  assert.ok(sh.includes('STOP: no caller address rule is on the app'));
  assert.doesNotMatch(sh, /echo[^\n]*\$secret|echo[^\n]*STKEY/);
});

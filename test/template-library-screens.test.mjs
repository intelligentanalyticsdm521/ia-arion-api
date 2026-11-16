// test/template-library-screens.test.mjs - the server half of the template
// library's screens (walks/MOCKUP_TEMPLATE_LIBRARY_SCREENS_2026-11-16.html,
// built with each Recommended answer behind ARION_TEMPLATE_CONTENT, off by
// default): step A's "Year you started", step B's photos (POST /photo and a
// photo per service page), the pictures line while it builds, G. Ready's
// "Try another style" (POST /restyle) and what was left out, and the small
// interview model for a business the library covers. Fakes only: no
// database, no LUMEN, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import { createWebsiteBuildRouter, buildDeps, cleanInputs, photoProblem } from '../routes/websiteBuild.js';
import { splitBusiness, businessFromProfile, foundedYearOf } from '../lib/websiteBuilder/buildPrefill.js';
import { ownPictures } from '../lib/websiteBuilder/buildPictures.js';
import { runBuild, templatePicturesNote } from '../lib/websiteBuilder/studioBuild.js';
import { interviewModelFor, templateInterviewModelFrom, nextSeed, needsFor, planTemplateContent, SECTION_NAMES } from '../lib/templateLibrary/index.js';
import { getLibrary } from '../lib/templateLibrary/load.js';
import { factsFrom } from '../lib/templateLibrary/fill.js';
import { pagePlan } from '../lib/websiteBuilder/studioAdapter.js';
import { getEmitter } from '../lib/websiteBuilder/emitterRegistry.js';

const TENANT = 'a0000001-0000-0000-0000-000000000001';
const SITE_ID = '11111111-1111-1111-1111-111111111111';
const LIB = getLibrary();
const LAWN = { name: 'Summit Lawn Care', industry: 'Lawn care', services: ['Weekly mowing', 'Spring cleanup'], serviceArea: { cities: ['Ankeny', 'Altoona'] } };
const FREE_SITE = { site_id: SITE_ID, tenant_id: TENANT, arion_tier: 'lite', free_site: 1 };

/* ── Step A: Year you started ──────────────────────────────────────────── */

test('Year you started: only a real year (1800 to this year) is kept; saved to the Business Profile only when given', () => {
  const now = new Date('2026-11-16T00:00:00Z');
  assert.equal(foundedYearOf('2016', now), 2016);
  assert.equal(foundedYearOf(' 1800 ', now), 1800);
  assert.equal(foundedYearOf('2026', now), 2026);
  for (const bad of ['1799', '2027', '16', 'soon', '', null, undefined, '2016.5', '20166']) assert.equal(foundedYearOf(bad, now), null, String(bad));
  assert.equal(splitBusiness({ name: 'X', foundedYear: '2016', services: [] }).fields.foundedYear, 2016);
  assert.equal('foundedYear' in splitBusiness({ name: 'X', foundedYear: 'soon', services: [] }).fields, false, 'not a year: nothing saved');
  assert.equal('foundedYear' in splitBusiness({ name: 'X', services: [] }).fields, false);
  assert.equal(businessFromProfile({ profile: { foundedYear: 2016 } }).foundedYear, '2016');
  assert.equal(businessFromProfile({ profile: {} }).foundedYear, '');
});

test('the build takes the year as a number or not at all, never the typed words', () => {
  const base = { business: { name: 'Summit' }, brand: { colors: { primary: '#14532d' } }, look: 'classic' };
  assert.equal(cleanInputs({ ...base, business: { name: 'Summit', foundedYear: '2016' } }, { arion_tier: 'lite' }).inputs.business.foundedYear, 2016);
  assert.equal(cleanInputs({ ...base, business: { name: 'Summit', foundedYear: 'since forever' } }, { arion_tier: 'lite' }).inputs.business.foundedYear, undefined);
  // A given year reaches the library's facts; years are said from 2 on.
  const facts = factsFrom({ business: { name: 'Summit', foundedYear: 2016 }, year: 2026 });
  assert.deepEqual([facts.founded_year, facts.years_in_business], ['2016', '10']);
});

/* ── Step B: photos ────────────────────────────────────────────────────── */

test('the owner\'s photos: the top of Home, About and up to 4 service pages, each by the key the picture plan uses', () => {
  const own = ownPictures({
    hero: { src: 'https://x/h.jpg' }, about: { src: 'https://x/a.jpg' },
    'service:weekly mowing': { src: 'https://x/1.jpg' }, 'service:spring cleanup': { src: 'https://x/2.jpg' },
    'service:aeration': { src: 'https://x/3.jpg' }, 'service:snow removal': { src: 'https://x/4.jpg' }, 'service:fifth': { src: 'https://x/5.jpg' },
    'service:empty': { src: '' }, other: { src: 'https://x/o.jpg' },
  });
  assert.deepEqual(Object.keys(own), ['about', 'hero', 'service:weekly mowing', 'service:spring cleanup', 'service:aeration', 'service:snow removal']);
  assert.ok(Object.values(own).every((p) => p.origin === 'upload'));
});

test('a photo upload: an image file only, 15 MB at most', () => {
  assert.equal(photoProblem(''), 'Pick your photo first.');
  assert.equal(photoProblem('data:image/svg+xml;base64,PHN2Zz4='), 'Use a PNG, JPG, WEBP or GIF file.');
  assert.equal(photoProblem('https://x/a.jpg'), 'Use a PNG, JPG, WEBP or GIF file.');
  assert.equal(photoProblem('data:image/jpeg;base64,/9j/4AAQ'), null);
  assert.match(photoProblem(`data:image/png;base64,${'A'.repeat(21 * 1024 * 1024)}`), /too big/);
});

test('F. Building, the pictures line of a template build: the owner\'s photos and drawn stand-ins for the rest', () => {
  assert.equal(templatePicturesNote({ own: 2, missing: 4 }), 'Your photos are used. The other places get drawn stand-ins until you add yours in Website Studio.');
  assert.equal(templatePicturesNote({ own: 0, missing: 6 }), 'Drawn stand-ins until you add your own photos in Website Studio.');
  assert.equal(templatePicturesNote({ own: 6, missing: 0 }), 'Your own photos are used.');
  assert.equal(templatePicturesNote({ own: 0, missing: 0 }), null);
});

function fakeDeps(over = {}) {
  const saves = [];
  const progress = [];
  const calls = { emitter: 0, pictures: [] };
  return {
    saves, progress, calls,
    store: { saveProgress: async (_p, _id, x) => { progress.push(JSON.parse(JSON.stringify(x))); } },
    callEmitter: async ({ kind }) => { calls.emitter += 1; const e = getEmitter(kind); return { ok: true, block: e.validate(e.example).data, costUsd: 0.004 }; },
    saveBusiness: async () => {}, saveBrand: async () => {},
    setUpAddress: async () => ({ url: 'http://127.0.0.1:5190/__site/summit/', note: 'summit.idasites.com' }),
    makePictures: async (_t, slots) => { calls.pictures.push(slots.length); return { pictures: {}, problems: [], skipped: null }; },
    putDesign: async (_p, d) => saves.push(JSON.parse(d.text)),
    keepPrevious: async () => null,
    ...over,
  };
}

test('a template build with two of the owner\'s photos: they are on the website, the line says so, no AI picture is made', async () => {
  const deps = fakeDeps({ templateSetting: 'free' });
  const inputs = {
    business: { ...LAWN, foundedYear: 2016 }, look: 'classic', pages: ['home', 'services', 'about', 'contact'], siteType: 'static', address: { kind: 'free', label: 'summitlawn' }, tier: 'lite', pageLimit: 5,
    brand: { colors: { primary: '#14532D' }, pictureChoice: 'upload', pictures: { hero: { src: 'https://media.example/hero.jpg', alt: 'Summit Lawn Care at work' }, 'service:weekly mowing': { src: 'https://media.example/mow.jpg', alt: 'Weekly mowing' } } },
  };
  const r = await runBuild({ pool: {}, build: { build_id: 'p1', steps: [], created_at: '2026-11-16T12:00:00Z' }, site: FREE_SITE, inputs }, deps);
  assert.ok(r.ok, r.error);
  assert.deepEqual(deps.calls.pictures, [], 'no AI pictures');
  assert.equal(deps.progress.at(-1).steps.find((s) => s.id === 'pictures').note, 'Your photos are used. The other places get drawn stand-ins until you add yours in Website Studio.');
  const text = JSON.stringify(deps.saves[0]);
  assert.ok(text.includes('https://media.example/hero.jpg'), 'the top of Home');
  assert.ok(text.includes('https://media.example/mow.jpg'), 'the Weekly Mowing page');
});

/* ── G. Ready: what was left out, and another style ────────────────────── */

test('what was left out says which answer would fill it, in step A\'s words', () => {
  const ind = LIB.industries.find((i) => i.id === 'lawn-care');
  assert.deepEqual(needsFor(ind.sections.faq, factsFrom({ business: { name: 'Acme Co', services: ['Mowing'] } }), 'faq').length, 2);
  assert.deepEqual(needsFor([], {}, 'service_areas'), ['the towns you work in']);
  assert.deepEqual(needsFor([{ id: 'x', headline: 'Call {phone}', body: ['{phone} or {email}'] }], { phone: '1' }), ['your email']);
  // A library whose Services FAQ needs the hours on every answer: a business with no hours has it left out, and is told why.
  const lawn = structuredClone(ind);
  lawn.sections.faq = [{ id: 'x.faq', voice: ['friendly'], headline: 'Questions', items: [1, 2, 3].map((n) => ({ q: `Question ${n}?`, a: `We are open {hours_line} (${n}).` })) }];
  const library = { ...LIB, industries: [lawn] };
  const plan = pagePlan({ picked: ['home', 'services', 'about', 'contact'], services: ['Mowing'], tier: 'lite' });
  const t = planTemplateContent({ inputs: { business: { name: 'Acme Co', industry: 'Lawn care', services: ['Mowing'] }, look: 'classic' }, site: FREE_SITE, plan, year: 2026, library });
  const faq = t.left.find((l) => l.kind === 'faq');
  assert.deepEqual(faq, { page: 'services', pageTitle: 'Services', kind: 'faq', section: 'Questions and answers', needs: ['your opening hours'] });
  const told = planTemplateContent({ inputs: { business: { name: 'Acme Co', industry: 'Lawn care', services: ['Mowing'], hoursLine: 'Mon to Fri, 8am to 5pm' }, look: 'classic' }, site: FREE_SITE, plan, year: 2026, library });
  assert.equal(told.left.some((l) => l.kind === 'faq'), false, 'with the hours, nothing is left out');
  assert.equal(SECTION_NAMES.faq, 'Questions and answers');
});

test('another style: a new seed every time, the same for the same seed', () => {
  assert.notEqual(nextSeed(5), 5);
  assert.equal(nextSeed(5), nextSeed(5));
  assert.notEqual(nextSeed(nextSeed(5)), nextSeed(5));
  assert.ok(Number.isInteger(nextSeed(undefined)) && nextSeed(undefined) >= 0);
  assert.ok(nextSeed(0xffffffff) <= 0xffffffff, 'stays a 32-bit seed');
});

/* ── The interview: the small model when the library writes the words ──── */

test('the interview model: Haiku 5.5 only when the setting is on for the website AND the library covers the business', () => {
  assert.equal(interviewModelFor({ setting: 'off', site: FREE_SITE, business: LAWN, env: {} }), null);
  assert.equal(interviewModelFor({ setting: 'free', site: FREE_SITE, business: LAWN, env: {} }), 'claude-haiku-5-5');
  assert.equal(interviewModelFor({ setting: 'free', site: { ...FREE_SITE, free_site: 0 }, tier: 'pro', business: LAWN, env: {} }), null, 'a Pro website under "free"');
  assert.equal(interviewModelFor({ setting: 'all', site: FREE_SITE, business: { name: 'IA Game Lab', industry: 'Board games', services: ['board game retail'] }, env: {} }), null, 'not in the library: the larger model');
  assert.equal(interviewModelFor({ setting: 'all', site: FREE_SITE, business: LAWN, env: { ARION_TEMPLATE_INTERVIEW_MODEL: 'claude-sonnet-5-5' } }), 'claude-sonnet-5-5');
  assert.equal(templateInterviewModelFrom({ ARION_TEMPLATE_INTERVIEW_MODEL: 'gpt-something' }), 'claude-haiku-5-5');
  assert.equal(interviewModelFor({ setting: 'all', site: FREE_SITE, business: LAWN, library: { get industries() { throw new Error('bad'); } } }), null, 'never throws');
});

/* ── The routes (signup-session door), on fakes ───────────────────────── */

function routePool(state) {
  return {
    request() {
      const inputs = {};
      const r = {
        input(n, _t, v) { inputs[n] = v; return r; },
        async query(q) {
          if (/FROM arion\.signup_session/.test(q)) return { recordset: inputs.s === 'cs_test_ok' ? [{ tenant_id: TENANT, site_id: SITE_ID, email: 'owner@summitlawn.com' }] : [] };
          if (/SELECT \* FROM arion\.site WHERE tenant_id/.test(q)) return { recordset: [state.site] };
          if (/UPDATE arion\.site SET publish_mode/.test(q)) { state.site.publish_mode = inputs.m; return { recordset: [] }; }
          return { recordset: [] };
        },
      };
      return r;
    },
  };
}

async function withApp(fn, { setting = 'off' } = {}) {
  const state = { site: { site_id: SITE_ID, tenant_id: TENANT, arion_tier: 'standard', publish_mode: 'static', domain: '' }, builds: [], runs: [], kept: [], models: [] };
  const saved = { ...buildDeps };
  let n = 0;
  const row = (x) => ({ build_id: `22222222-2222-2222-2222-22222222222${n++}`, site_id: SITE_ID, tenant_id: TENANT, status: 'queued', path: 'self_serve', site_type: 'static', look: 'classic', steps_json: '[]', created_at: 'now', ...x });
  Object.assign(buildDeps, {
    getPool: async () => routePool(state),
    prefill: {
      readPrefill: async () => ({ business: { name: 'Summit Lawn Care', industry: 'Lawn care', kind: '', foundedYear: '2016' }, brand: { colors: { primary: '#14532D', secondary: '#F59E0B', accent: '#F8FAF5' } }, readProblems: [] }),
      saveBusiness: async () => {}, saveBrand: async () => {},
    },
    store: {
      latestBuild: async () => state.builds.at(-1) || null,
      getBuild: async () => state.builds.at(-1) || null,
      createBuild: async (_p, x) => { const b = row({ steps_json: JSON.stringify(x.steps), inputs_json: JSON.stringify(x.inputs), site_type: x.siteType, look: x.look, path: x.path }); state.builds.push(b); return b; },
      saveProgress: async () => {},
      settleAbandoned: async (_p, b) => b,
      viewOf: saved.store.viewOf,
    },
    runBuild: async (args, deps) => { state.runs.push({ args, deps }); return { ok: true }; },
    background: (fn) => fn(),
    domains: { orderFor: async () => null },
    entitlements: async () => null,
    givenBusinessName: async () => 'Summit Lawn Care',
    getTarget: async () => null,
    getAddChoice: async () => null,
    interviewCost: async () => ({ costUsd: 0.001 }),
    templateSetting: () => setting,
    templatePictureCap: () => 0,
    logo: { ...saved.logo, keepLogo: async (t, x) => { state.kept.push({ t, ...x }); if (state.keepFails) throw Object.assign(new Error('The logo could not be kept. Try again.'), { status: 500, code: 'logo_failed' }); return { url: 'https://lumen.example/email-image/tok.png', assetId: 'a1', previewUrl: 'https://lumen.example/p.png' }; } },
    interviewModel: () => async (call) => { state.models.push(call.model); return { ok: true, data: { kind: 'question', question: 'What do you mow?' }, text: '{}', inputTokens: 1, outputTokens: 1, model: call.model, latencyMs: 1 }; },
    logUsage: async () => {},
  });
  const app = express();
  app.use(express.json({ limit: '25mb' }));
  app.use('/onboarding/build', createWebsiteBuildRouter({ mode: 'session' }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/onboarding/build`;
  try { await fn({ base, state }); } finally { Object.assign(buildDeps, saved); server.close(); }
}

const json = (r) => r.json();
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session_id: 'cs_test_ok', ...body }) });
const STEPS_AE = { business: { name: 'Summit Lawn Care', industry: 'Lawn care', services: ['Weekly mowing', 'Snow removal'], foundedYear: '2016' }, brand: { colors: { primary: '#14532D' } }, look: 'classic', pages: ['home', 'services', 'about', 'contact'], siteType: 'static', address: { kind: 'free', label: 'summitlawn' } };
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';

test('prefill says whether the template screens show: off by default, on with the setting', async () => {
  await withApp(async ({ base }) => {
    const r = await fetch(`${base}/prefill?session_id=cs_test_ok`).then(json);
    assert.deepEqual(r.data.templatePath, { on: false, pictureCap: 0 });
    assert.equal(r.data.business.foundedYear, '2016');
  });
  await withApp(async ({ base }) => {
    const r = await fetch(`${base}/prefill?session_id=cs_test_ok`).then(json);
    assert.equal(r.data.templatePath.on, true);
  }, { setting: 'free_standard' });
});

test('POST /photo: refused while the setting is off; on, an image goes to the Media Library and its lasting address comes back', async () => {
  await withApp(async ({ base, state }) => {
    const r = await post(`${base}/photo`, { data: PHOTO, filename: 'mow.jpg' });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error.code, 'TEMPLATE_PATH_OFF');
    assert.equal(state.kept.length, 0);
  });
  await withApp(async ({ base, state }) => {
    assert.equal((await post(`${base}/photo`, { data: 'data:image/svg+xml;base64,PHN2Zz4=' })).status, 400);
    const ok = await post(`${base}/photo`, { data: PHOTO, filename: 'mow<script>.jpg' }).then(json);
    assert.deepEqual(ok.data, { url: 'https://lumen.example/email-image/tok.png', assetId: 'a1', previewUrl: 'https://lumen.example/p.png' });
    assert.deepEqual([state.kept[0].t, state.kept[0].filename], [TENANT, 'mowscript.jpg']);
    state.keepFails = true;
    const bad = await post(`${base}/photo`, { data: PHOTO });
    assert.equal(bad.status, 502);
    assert.equal((await bad.json()).error.message, 'The photo could not be kept. Try again.', 'a photo, never "logo"');
  }, { setting: 'all' });
});

test('POST /restyle: only a ready template build; the same answers with the next seed, nothing saved back, no second ready email', async () => {
  await withApp(async ({ base, state }) => {
    assert.equal((await post(`${base}/restyle`, {})).status, 409, 'no build yet');
    const started = await post(`${base}/start`, STEPS_AE);
    assert.equal(started.status, 202);
    assert.equal(state.runs[0].args.inputs.business.foundedYear, 2016);
    assert.equal(typeof state.runs[0].deps.saveBusiness, 'function', 'a first build saves the answers back');
    // An AI-written build has no styles.
    Object.assign(state.builds[0], { status: 'ready', result_json: JSON.stringify({ content: { source: 'ai' } }) });
    assert.equal((await post(`${base}/restyle`, {})).status, 409);
    Object.assign(state.builds[0], { result_json: JSON.stringify({ content: { source: 'template', seed: 77 } }) });
    const r = await post(`${base}/restyle`, {});
    assert.equal(r.status, 202);
    assert.equal(state.runs.length, 2);
    const again = state.runs[1];
    assert.equal(again.args.inputs.templateSeed, nextSeed(77));
    assert.deepEqual(again.args.inputs.business, state.runs[0].args.inputs.business, 'the same answers');
    assert.equal(again.deps.saveBusiness, null);
    assert.equal(again.deps.saveBrand, null);
    assert.equal(again.deps.afterReady, null, 'no second ready email');
    // While it runs, a second press is the same build.
    assert.equal((await post(`${base}/restyle`, {}).then(json)).data.reused, true);
  }, { setting: 'all' });
  await withApp(async ({ base, state }) => {
    await post(`${base}/start`, STEPS_AE);
    Object.assign(state.builds[0], { status: 'ready', result_json: JSON.stringify({ content: { source: 'template', seed: 77 } }) });
    const r = await post(`${base}/restyle`, {});
    assert.equal(r.status, 409, 'the setting turned off');
    assert.equal((await r.json()).error.code, 'TEMPLATE_PATH_OFF');
  });
});

test('POST /interview: the small model for a lawn care business while the setting is on; the larger one otherwise', async () => {
  const body = { business: { name: 'Summit Lawn Care', industry: 'Lawn care', services: ['Weekly mowing'] }, pages: ['home'], messages: [] };
  await withApp(async ({ base, state }) => {
    const r = await post(`${base}/interview`, body);
    assert.equal(r.status, 200, await r.text());
    assert.deepEqual(state.models, ['claude-haiku-5-5']);
  }, { setting: 'all' });
  await withApp(async ({ base, state }) => {
    await post(`${base}/interview`, body);
    assert.notEqual(state.models[0], 'claude-haiku-5-5');
  });
});

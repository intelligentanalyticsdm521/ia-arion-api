// test/website-build-logo.test.mjs — setup step B, "Your logo" (Brandon's
// approved mockup, 6 Nov 2026; "pass, show it locked with the upgrade link"):
// Upload my logo (every plan) keeps the file in the Media Library and sets it
// as the business logo in the Brand kit; "make one here" and its Ask ARGUS are
// Creative Studio's (Media Studio's key my_brand_assets, ARION Pro and up):
// a refused plan says what to buy, an UNDECIDED plan is locked too, and nothing
// is kept, written or charged without a decided yes. Fakes only.
//
// MUTATION (run by hand 6 Nov 2026): buildLogo.opens returning true for an
// undecided answer (allowed !== false) turns "undecided is locked" RED;
// dropping the saveBrand call turns "upload sets the business logo" RED.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import { createWebsiteBuildRouter, buildDeps } from '../routes/websiteBuild.js';
import * as Logo from '../lib/websiteBuilder/buildLogo.js';

const TENANT = 'a0000001-0000-0000-0000-000000000001';
const SITE_ID = '11111111-1111-1111-1111-111111111111';
const PNG = `data:image/png;base64,${Buffer.from('a png').toString('base64')}`;
const SVG = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`;

const entry = (allowed, needs = null) => ({ allowed, needs, reason: '', product: 'my_brand', min_tier: 'pro', addon: null, kind: 'page', availability: 'live' });
const PLANS = {
  pro: { decided: true, features: { my_brand_assets: entry(true), my_brand_write_assist: entry(true), my_brand_image_studio: entry(true) } },
  standard: { decided: true, features: { my_brand_assets: entry(false, 'ARION Pro'), my_brand_write_assist: entry(true), my_brand_image_studio: entry(false, 'ARION Pro') } },
  lite: { decided: true, features: { my_brand_assets: entry(false, 'ARION Pro'), my_brand_write_assist: entry(false, 'ARION Standard or SPARK'), my_brand_image_studio: entry(false, 'ARION Pro') } },
  undecided: null,
};

function pool() {
  return {
    request() {
      const inputs = {};
      const r = {
        input(n, _t, v) { inputs[n] = v; return r; },
        async query(q) {
          if (/FROM arion\.signup_session/.test(q)) return { recordset: inputs.s === 'cs_test_ok' ? [{ tenant_id: TENANT, site_id: SITE_ID, email: 'owner@summitlawn.com' }] : [] };
          if (/SELECT \* FROM arion\.site WHERE tenant_id/.test(q)) return { recordset: [{ site_id: SITE_ID, tenant_id: TENANT, arion_tier: 'pro', publish_mode: 'static', domain: '' }] };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
}

async function withApp(plan, fn) {
  const state = { kept: [], brand: [], asked: [], cleared: 0, forced: 0 };
  const saved = { ...buildDeps };
  Object.assign(buildDeps, {
    // The sign-in-at-payment deps read the platform database; a stub keeps this file off the real pool (an open pool kept the run from ending).
    givenBusinessName: async () => 'Summit Lawn',
    ownerSignInMade: async () => true,
    getPool: async () => pool(),
    prefill: {
      readPrefill: async () => ({ business: { name: 'Summit Lawn', industry: 'Lawn care', kind: '' }, brand: { colors: { primary: '#14532D', secondary: null, accent: null }, logoUrl: null }, readProblems: [] }),
      saveBusiness: async () => {}, saveBrand: async (t, b) => { state.brand.push([t, b]); },
    },
    store: { ...saved.store, latestBuild: async () => null },
    entitlements: async (_t, opts) => { if (opts?.force) state.forced += 1; return state.plan === undefined ? PLANS[plan] : PLANS[state.plan]; },
    clearEntitlements: () => { state.cleared += 1; },
    logo: {
      ...Logo,
      keepLogo: async (t, x) => { state.kept.push([t, x]); return { assetId: 'b0000002-0000-0000-0000-000000000002', url: 'https://lumen.example/api/v1/email-image/tok.png', previewUrl: 'https://blob.example/sas.png' }; },
      writeWords: async (t, x) => { state.asked.push(['write', t, x]); return ['SUMMIT', 'Summit Lawn', 'Since 2009']; },
      makePicture: async (t, x) => { state.asked.push(['picture', t, x]); return { src: 'https://blob.example/mark.png', assetId: 'c1', alt: x.prompt }; },
    },
  });
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use('/onboarding/build', createWebsiteBuildRouter({ mode: 'session' }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/onboarding/build`;
  try { await fn({ base, state }); } finally { Object.assign(buildDeps, saved); server.close(); }
}
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session_id: 'cs_test_ok', ...body }) });

test('prefill carries the Creative Studio answer: Pro opens, Standard and Lite say ARION Pro, undecided is null', async () => {
  for (const [plan, want] of [['pro', true], ['standard', false], ['lite', false], ['undecided', null]]) {
    await withApp(plan, async ({ base }) => {
      const r = await fetch(`${base}/prefill?session_id=cs_test_ok`).then((x) => x.json());
      assert.equal(r.data.logo.creativeStudio.allowed, want, plan);
      assert.equal(r.data.logo.creativeStudio.key, 'my_brand_assets');
      // The entry's own words when it has them; the fallback (10 Nov 2026: ARION Standard) when it does not.
      assert.equal(r.data.logo.creativeStudio.needs, ['standard', 'lite'].includes(plan) ? 'ARION Pro' : 'ARION Standard', plan);
    });
  }
});

test('upload sets the business logo: kept in the Media Library, then the Brand kit, on every plan', async () => {
  for (const plan of ['lite', 'standard', 'undecided']) {
    await withApp(plan, async ({ base, state }) => {
      const r = await post(`${base}/logo`, { data: PNG, filename: 'summit.png' });
      assert.equal(r.status, 200, plan);
      const j = await r.json();
      assert.deepEqual(state.kept, [[TENANT, { data: PNG, filename: 'summit.png' }]]);
      assert.deepEqual(state.brand, [[TENANT, { logoUrl: 'https://lumen.example/api/v1/email-image/tok.png' }]], 'the keepable address, never the hour-long SAS');
      assert.equal(j.data.logoUrl, 'https://lumen.example/api/v1/email-image/tok.png');
      assert.equal(j.data.previewUrl, 'https://blob.example/sas.png');
      assert.equal(j.data.made, false);
    });
  }
});

test('a made logo ("Use this logo") is kept and set the same way, on a plan with Creative Studio', async () => {
  await withApp('pro', async ({ base, state }) => {
    const r = await post(`${base}/logo`, { data: SVG, made: true });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).data.made, true);
    assert.deepEqual(state.kept, [[TENANT, { data: SVG, filename: 'logo.svg' }]]);
    assert.equal(state.brand.length, 1);
  });
});

test('a made logo without Creative Studio: refused with what to buy; undecided is locked too; nothing kept', async () => {
  await withApp('standard', async ({ base, state }) => {
    const r = await post(`${base}/logo`, { data: SVG, made: true });
    assert.equal(r.status, 402);
    assert.match((await r.json()).error.message, /comes with ARION Pro/);
    assert.equal(state.kept.length + state.brand.length, 0);
  });
  await withApp('undecided', async ({ base, state }) => {
    const r = await post(`${base}/logo`, { data: SVG, made: true });
    assert.equal(r.status, 503);
    assert.equal((await r.json()).error.code, 'PLAN_UNDECIDED');
    assert.equal(state.kept.length + state.brand.length, 0);
  });
});

test('a file that is not a picture is refused in plain words', async () => {
  await withApp('pro', async ({ base, state }) => {
    const r = await post(`${base}/logo`, { data: 'data:text/html;base64,PGh0bWw+' });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error.message, 'Use a PNG, JPG or SVG file.');
    assert.equal((await post(`${base}/logo`, {})).status, 400);
    assert.equal(state.kept.length, 0);
  });
});

test('Ask ARGUS in the logo editor: words and a picture on Pro; refused on Standard; undecided holds; nothing charged', async () => {
  await withApp('pro', async ({ base, state }) => {
    const w = await post(`${base}/logo/ask`, { action: 'write', prompt: 'a tagline', current: 'Summit Lawn' }).then((x) => x.json());
    assert.deepEqual(w.data.options, ['SUMMIT', 'Summit Lawn', 'Since 2009']);
    const p = await post(`${base}/logo/ask`, { action: 'picture', prompt: 'a leaf mark' }).then((x) => x.json());
    assert.equal(p.data.picture.src, 'https://blob.example/mark.png');
    assert.deepEqual(state.asked.map((a) => a[0]), ['write', 'picture']);
  });
  for (const [plan, status] of [['standard', 402], ['lite', 402], ['undecided', 503]]) {
    await withApp(plan, async ({ base, state }) => {
      for (const action of ['write', 'picture']) {
        const r = await post(`${base}/logo/ask`, { action, prompt: 'a leaf mark' });
        assert.equal(r.status, status, `${plan} ${action}`);
        assert.match((await r.json()).error.message, /Nothing was charged/);
      }
      assert.equal(state.asked.length, 0, plan);
    });
  }
});

test('the plan is asked again when the owner comes back from changing it', async () => {
  await withApp('standard', async ({ base, state }) => {
    state.plan = 'standard';
    assert.equal((await fetch(`${base}/logo/plan?session_id=cs_test_ok`).then((x) => x.json())).data.creativeStudio.allowed, false);
    state.plan = 'pro';
    const r = await fetch(`${base}/logo/plan?session_id=cs_test_ok`).then((x) => x.json());
    assert.equal(r.data.creativeStudio.allowed, true);
    assert.equal(state.cleared, 2, 'the cached answer is dropped each time');
    assert.equal(state.forced, 2);
  });
});

test('the editor\'s Ask ARGUS entries ride with the answer: Pro words and picture, Standard words only, undecided neither', async () => {
  for (const [plan, want] of [['pro', [true, true]], ['standard', [true, false]], ['undecided', [null, null]]]) {
    await withApp(plan, async ({ base }) => {
      const r = await fetch(`${base}/prefill?session_id=cs_test_ok`).then((x) => x.json());
      assert.deepEqual([r.data.logo.features.my_brand_write_assist.allowed, r.data.logo.features.my_brand_image_studio.allowed], want, plan);
      assert.equal(r.data.logo.features.my_brand_assets.allowed, r.data.logo.creativeStudio.allowed);
    });
  }
});

test('a picture mark rides in the logo as its own bytes (the library address expires in an hour)', async () => {
  const fetchImpl = async (url) => (url.includes('/internal/')
    ? new Response(JSON.stringify({ data: { pictures: [{ slot: 'logo-mark', url: 'https://blob.example/p.png?sas', assetId: 'p1' }] } }), { status: 200 })
    : new Response(Buffer.from('PNG'), { status: 200, headers: { 'content-type': 'image/png' } }));
  const env = { LUMEN_API_BASE_URL: 'https://lumen.example', LUMEN_INTERNAL_SERVICE_TOKEN: 'tok' };
  const p = await Logo.makePicture(TENANT, { prompt: 'leaf' }, { env, fetchImpl });
  assert.equal(p.src, `data:image/png;base64,${Buffer.from('PNG').toString('base64')}`);
  const broken = async (url) => (url.includes('/internal/') ? fetchImpl(url) : new Response('no', { status: 403 }));
  assert.equal((await Logo.makePicture(TENANT, { prompt: 'leaf' }, { env, fetchImpl: broken })).src, 'https://blob.example/p.png?sas');
});

test('the pure rules: only a decided yes opens; the words fall back to ARION Standard (10 Nov 2026)', () => {
  assert.equal(Logo.opens({ allowed: true }), true);
  assert.equal(Logo.opens({ allowed: null }), false);
  assert.equal(Logo.opens({ allowed: false }), false);
  assert.equal(Logo.opens(null), false);
  assert.deepEqual(Logo.creativeStudioAnswer(null), { key: 'my_brand_assets', allowed: null, needs: 'ARION Standard' });
  assert.deepEqual(Logo.creativeStudioAnswer({ features: { my_brand_assets: { allowed: false, needs: 'ARION Pro' } } }).allowed, false);
  assert.equal(Logo.logoProblem(''), 'Pick your logo file first.');
  assert.equal(Logo.logoProblem(PNG), null);
  assert.equal(Logo.logoProblem(SVG), null);
});

test('the LUMEN door: the logo, the words and a square picture go to its internal website-build routes with the token', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push([url, JSON.parse(init.body), init.headers['x-internal-token']]); return new Response(JSON.stringify({ data: url.endsWith('/logo') ? { assetId: 'a1', url: 'https://k/x.png', previewUrl: 'https://s' } : url.endsWith('/write') ? { options: ['A', ' B '] } : { pictures: [{ slot: 'logo-mark', url: 'https://p', assetId: 'p1' }] } }), { status: 200 }); };
  const env = { LUMEN_API_BASE_URL: 'https://lumen.example/', LUMEN_INTERNAL_SERVICE_TOKEN: 'tok' };
  assert.equal((await Logo.keepLogo(TENANT, { data: PNG, filename: 'x.png' }, { env, fetchImpl })).url, 'https://k/x.png');
  assert.deepEqual(await Logo.writeWords(TENANT, { prompt: 'p', current: null }, { env, fetchImpl }), ['A', 'B']);
  assert.equal((await Logo.makePicture(TENANT, { prompt: 'leaf' }, { env, fetchImpl })).src, 'https://p');
  assert.deepEqual(calls.map((c) => [c[0], c[2]]), [
    ['https://lumen.example/api/v1/internal/website-build/logo', 'tok'],
    ['https://lumen.example/api/v1/internal/website-build/write', 'tok'],
    ['https://lumen.example/api/v1/internal/website-build/pictures', 'tok'],
  ]);
  assert.equal(calls[2][1].pictures[0].size, '1024x1024');
  await assert.rejects(Logo.keepLogo(TENANT, { data: PNG }, { env: {}, fetchImpl }), /Media Library cannot be reached/);
});

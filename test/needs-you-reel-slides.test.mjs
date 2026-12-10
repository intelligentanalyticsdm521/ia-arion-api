// test/needs-you-reel-slides.test.mjs - the Needs you card for an IDA-made social draft carries its reel
// and its carousel slides (20 Nov 2026): signed addresses (their own signature each), the row's
// video_url / slide_urls / reel_screens, the public route that serves a slide, and the read that asks
// for the reel columns.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { slidePath, signSlide, slideSignatureOk, signImage, signVideo } from '../lib/contentPlan/imageLink.js';
import { normaliseContentRow, fetchContent } from '../lib/agents/activity.js';
import contentImageRouter, { contentImageDeps } from '../routes/publicContentImage.js';
import { _setReelReady } from '../lib/socialPlan/reelStore.js';
import { _setPlanSchemaReady } from '../lib/contentPlan/store.js';
import { _setDraftPreviewReady } from '../lib/contentAgent/chatDraft.js';

const T = 'a1111111-1111-4111-8111-111111111111';
const OUT = 'd4444444-4444-4444-8444-444444444444';
const ENV = { CONTENT_IMAGE_LINK_KEY: 'k'.repeat(32), ARION_PUBLIC_BASE_URL: 'https://arion.example' };
const base = { output_id: OUT, tenant_id: T, review_status: 'pending', created_at: new Date(), decision_rule_flags_json: '[]' };

test('a slide address has its own signature, never an image or reel one', () => {
  const s = signSlide(OUT, 1, ENV);
  assert.match(s, /^[0-9a-f]{32}$/);
  assert.notEqual(s, signImage(OUT, ENV));
  assert.notEqual(s, signVideo(OUT, ENV));
  assert.notEqual(s, signSlide(OUT, 2, ENV));
  assert.equal(slideSignatureOk(OUT, 1, s, ENV), true);
  assert.equal(slideSignatureOk(OUT, 2, s, ENV), false);
  assert.equal(slideSignatureOk(OUT, 1, 'x'.repeat(32), ENV), false);
});

test('slidePath lists one address per stored slide, none without slides', () => {
  const a = slidePath(OUT, 3, ENV);
  assert.equal(a.length, 3);
  assert.match(a[0], /^https:\/\/arion\.example\/public\/content-image\/d4444444-4444-4444-8444-444444444444\/slide-1-[0-9a-f]{32}\.png$/);
  assert.deepEqual(slidePath(OUT, 0, ENV), []);
});

test('a reel row on Needs you carries the playable address and the screens', () => {
  const row = { ...base, content_type: 'social_reel', video_uri: 't/o/reel.mp4', reel_json: JSON.stringify({ screens: ['One', 'Two'] }), title: 'R' };
  const d = normaliseContentRow(row, { env: ENV }).detail;
  assert.match(d.video_url, /\.mp4$/);
  assert.deepEqual(d.reel_screens, ['One', 'Two']);
  assert.deepEqual(d.slide_urls, []);
});

test('a carousel row on Needs you carries one address per slide', () => {
  const row = { ...base, content_type: 'social_carousel', asset_uri: 't/o/slide-01.png,t/o/slide-02.png,t/o/slide-03.png', title: 'C' };
  const d = normaliseContentRow(row, { env: ENV }).detail;
  assert.equal(d.slide_urls.length, 3);
  assert.match(d.slide_urls[2], /slide-3-[0-9a-f]{32}\.png$/);
  assert.equal(d.video_url, null);
});

test('a blog row and a plain post carry no reel and no slides', () => {
  for (const t of ['blog_post', 'social_post']) {
    const d = normaliseContentRow({ ...base, content_type: t, asset_uri: 'a/b.png' }, { env: ENV }).detail;
    assert.equal(d.video_url, null);
    assert.deepEqual(d.slide_urls, []);
  }
});

test('the read asks for the reel columns once migration 175 is on', async () => {
  _setPlanSchemaReady(true); _setDraftPreviewReady(true); _setReelReady(true);
  const seen = [];
  // The read itself (10 Dec 2026: a column probe for voice_pick_json, ARION migration 187, may come first).
  const pool = { request() { const r = { input: () => r, query: async (q) => { if (!/COL_LENGTH/.test(q)) seen.push(q); return { recordset: [] }; } }; return r; } };
  await fetchContent(pool, T, { waiting: true, deps: { planSchemaReady: async () => true, draftPreviewReady: async () => true } });
  assert.match(seen[0], /o\.reel_json/);
  assert.match(seen[0], /o\.video_uri/);
  seen.length = 0;
  await fetchContent(pool, T, { waiting: true, deps: { planSchemaReady: async () => false, draftPreviewReady: async () => true } });
  assert.match(seen[0], /\breel_json\b/);
  assert.doesNotMatch(seen[0], /o\.reel_json/);
});

async function serve(env) {
  const app = express();
  app.use('/public/content-image', contentImageRouter);
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test('the public route serves slide N with its own signature and nothing else', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, ENV);
  const asked = [];
  contentImageDeps.getPool = async () => ({ request() { const r = { input: () => r, query: async () => ({ recordset: [{ tenant_id: T, asset_uri: 't/o/slide-01.png,t/o/slide-02.png' }] }) }; return r; } });
  contentImageDeps.readAsset = async ({ tenantId, path }) => { asked.push([tenantId, path]); return { buffer: Buffer.from('png'), contentType: 'image/png' }; };
  const { server, url } = await serve();
  try {
    const ok = await fetch(`${url}/public/content-image/${OUT}/slide-2-${signSlide(OUT, 2, ENV)}.png`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/png');
    assert.deepEqual(asked[0], [T, 't/o/slide-02.png']);
    const wrongSig = await fetch(`${url}/public/content-image/${OUT}/slide-2-${signSlide(OUT, 1, ENV)}.png`);
    assert.equal(wrongSig.status, 404);
    const beyond = await fetch(`${url}/public/content-image/${OUT}/slide-3-${signSlide(OUT, 3, ENV)}.png`);
    assert.equal(beyond.status, 404);
  } finally { server.close(); for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); }
});

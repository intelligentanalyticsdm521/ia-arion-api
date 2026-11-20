// lib/contentPlan/imageLink.js — the address the Portal shows a planned blog
// draft's featured image at, before it is on the website.
//
//   /public/content-image/<outputId>/<signature>.jpg     (on this API)
//
// The picture lives in the private content-agent blob container; the
// signature is an HMAC of the draft id with this service's internal key, so
// only an address this API handed out opens it (a draft id alone does not).
// The picture is an AI image with no text in it; the address carries no
// business name and no tenant id.

import crypto from 'node:crypto';
import { usableValue } from '../configHealth.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function key(env) {
  return usableValue(env.CONTENT_IMAGE_LINK_KEY) || usableValue(env.PLATFORM_INTERNAL_TOKEN) || usableValue(env.ARION_INGEST_KEY) || '';
}

/** The signature for one draft id, or null when this service has no key. PURE given env. */
export function signImage(outputId, env = process.env) {
  const k = key(env);
  const id = String(outputId || '').toLowerCase();
  if (!k || !GUID.test(id)) return null;
  return crypto.createHmac('sha256', k).update(`content-image:${id}`).digest('hex').slice(0, 32);
}

/** Does this signature open this draft's picture? Constant-time. */
export function imageSignatureOk(outputId, sig, env = process.env) {
  const want = signImage(outputId, env);
  const got = String(sig || '');
  if (!want || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

/**
 * The address, or null (no picture, or no key to sign it with). Absolute on
 * this service's public address (ARION_PUBLIC_BASE_URL): the Portal shows it
 * from its own domain, where a bare "/public/..." path opened nothing and
 * every featured image drew as a broken picture (26 Oct 2026).
 */
export function imagePath(outputId, hasImage, env = process.env) {
  if (!hasImage) return null;
  const sig = signImage(outputId, env);
  if (!sig) return null;
  const path = `/public/content-image/${String(outputId).toLowerCase()}/${sig}.jpg`;
  const base = usableValue(env.ARION_PUBLIC_BASE_URL).replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

/** A reel's signature (its own purpose, so an image address never opens a video). PURE given env. */
export function signVideo(outputId, env = process.env) {
  const k = key(env);
  const id = String(outputId || '').toLowerCase();
  if (!k || !GUID.test(id)) return null;
  return crypto.createHmac('sha256', k).update(`content-video:${id}`).digest('hex').slice(0, 32);
}

/** Does this signature open this draft's reel? Constant-time. */
export function videoSignatureOk(outputId, sig, env = process.env) {
  const want = signVideo(outputId, env);
  const got = String(sig || '');
  if (!want || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

/** A reel's address (IDA runs your social media, 16 Nov 2026): /public/content-image/<id>/<sig>.mp4, or null. */
export function videoPath(outputId, hasVideo, env = process.env) {
  if (!hasVideo) return null;
  const sig = signVideo(outputId, env);
  if (!sig) return null;
  const path = `/public/content-image/${String(outputId).toLowerCase()}/${sig}.mp4`;
  const base = usableValue(env.ARION_PUBLIC_BASE_URL).replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

/** A carousel slide's signature: its own purpose and its own number, so no other address opens it. PURE given env. */
export function signSlide(outputId, n, env = process.env) {
  const k = key(env);
  const id = String(outputId || '').toLowerCase();
  const i = Number(n);
  if (!k || !GUID.test(id) || !Number.isInteger(i) || i < 1) return null;
  return crypto.createHmac('sha256', k).update(`content-slide:${id}:${i}`).digest('hex').slice(0, 32);
}

/** Does this signature open slide n of this draft? Constant-time. */
export function slideSignatureOk(outputId, n, sig, env = process.env) {
  const want = signSlide(outputId, n, env);
  const got = String(sig || '');
  if (!want || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

/** The addresses of a carousel's stored slides, in order: /public/content-image/<id>/slide-<n>-<sig>.png. [] when none. */
export function slidePath(outputId, count, env = process.env) {
  const out = [];
  const base = usableValue(env.ARION_PUBLIC_BASE_URL).replace(/\/+$/, '');
  for (let n = 1; n <= Math.min(Number(count) || 0, 12); n += 1) {
    const sig = signSlide(outputId, n, env);
    if (!sig) return [];
    out.push(`${base}/public/content-image/${String(outputId).toLowerCase()}/slide-${n}-${sig}.png`);
  }
  return out;
}

export default { signImage, imageSignatureOk, imagePath, signVideo, videoSignatureOk, videoPath, signSlide, slideSignatureOk, slidePath };

/** An infographic draft's extra file (reel, story, pdf): its own signature per name, so no other address opens it. PURE given env. */
export function signExtra(outputId, name, env = process.env) {
  const k = key(env);
  const id = String(outputId || '').toLowerCase();
  if (!k || !GUID.test(id) || !/^(reel|story|pdf)$/.test(String(name))) return null;
  return crypto.createHmac('sha256', k).update(`content-extra:${name}:${id}`).digest('hex').slice(0, 32);
}

export function extraSignatureOk(outputId, name, sig, env = process.env) {
  const want = signExtra(outputId, name, env);
  const got = String(sig || '');
  if (!want || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

const EXTRA_EXT = { reel: 'mp4', story: 'mp4', pdf: 'pdf' };
/** The address of one extra file, or null. */
export function extraPath(outputId, name, has, env = process.env) {
  if (!has) return null;
  const sig = signExtra(outputId, name, env);
  if (!sig) return null;
  const path = `/public/content-image/${String(outputId).toLowerCase()}/${name}-${sig}.${EXTRA_EXT[name]}`;
  const base = usableValue(env.ARION_PUBLIC_BASE_URL).replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

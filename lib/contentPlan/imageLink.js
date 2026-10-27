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

export default { signImage, imageSignatureOk, imagePath };

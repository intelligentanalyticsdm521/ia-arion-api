// lib/sitePublish/media.js — pictures a published website keeps itself.
//
//   * Library pictures: the Creative Studio library hands out SIGNED storage
//     addresses that expire after an hour (LUMEN imageStudio READ_SAS_TTL_MIN),
//     so a page that names one breaks an hour after it is published. At every
//     publish each signed storage address in the pages and styles is fetched,
//     kept in the site as media/<hash>.<ext> and the pages point there.
//   * Site media (arion.site_media): pictures the platform kept for the site
//     (a WordPress import's), added to every publish at their path.
//
// What is fetched: only a SIGNED address on Azure storage (*.blob.core.windows.net
// with a sig), or, dev only with SITE_MEDIA_COPY_ALLOW_LOOPBACK=true, a signed
// address on a loopback host (Azurite). Never an address that points inside our
// network. Only pictures (image/*), at most 15 MB each.

import crypto from 'node:crypto';
import { isLoopbackHost } from '../pluginClient.js';

export const MAX_MEDIA_BYTES = 15 * 1024 * 1024;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/svg+xml': 'svg' };

/** Is this a signed storage address we copy into the site? */
export function isSignedStorageUrl(raw, env = process.env) {
  let u;
  try { u = new URL(String(raw).replace(/&amp;/g, '&')); } catch { return false; }
  if (!u.searchParams.get('sig')) return false;
  if (u.protocol === 'https:' && /^[a-z0-9]{3,24}\.blob\.core\.windows\.net$/i.test(u.hostname)) return true;
  return env.SITE_MEDIA_COPY_ALLOW_LOOPBACK === 'true' && isLoopbackHost(u.host);
}

/** Where a picture lives in the site: media/<first 16 of its sha256>.<ext>. */
export function mediaPath(bytes, contentType) {
  const ext = EXT[String(contentType || '').split(';')[0].trim().toLowerCase()];
  if (!ext) return null;
  return `media/${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${ext}`;
}

/** Fetch one picture: { bytes, type } or null (not a picture, too big, no answer). */
export async function fetchImage(url, { fetchImpl = fetch, timeoutMs = 20_000, allowSvg = true } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, redirect: 'error', headers: { Accept: 'image/*' } });
    if (!res.ok) return null;
    const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!EXT[type] || (type === 'image/svg+xml' && !allowSvg)) return null;
    const declared = Number(res.headers.get('content-length'));
    if (declared > MAX_MEDIA_BYTES) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_MEDIA_BYTES) return null;
    return { bytes, type };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const URL_RE = /https?:\/\/[^\s"'()<>]+/g;

/**
 * Copy every signed storage picture the pages and styles name into the site,
 * and point them there. Returns { files, copied, failed }. A picture that
 * cannot be fetched keeps its address (the publish still goes; the result says so).
 */
export async function copySignedMedia(files, { fetchImpl = fetch, env = process.env } = {}) {
  // The real address -> the ways it is written (&amp; in HTML, & in CSS).
  const wanted = new Map();
  for (const [path, buf] of files) {
    if (!/\.(html|css)$/i.test(path)) continue;
    for (const m of buf.toString('utf8').matchAll(URL_RE)) {
      if (!isSignedStorageUrl(m[0], env)) continue;
      const plain = m[0].replace(/&amp;/g, '&');
      if (!wanted.has(plain)) wanted.set(plain, new Set());
      wanted.get(plain).add(m[0]);
    }
  }
  if (!wanted.size) return { files, copied: 0, failed: 0 };
  const out = new Map(files);
  const swap = new Map();
  let copied = 0;
  let failed = 0;
  for (const [plain, written] of wanted) {
    const img = await fetchImage(plain, { fetchImpl });
    const path = img && mediaPath(img.bytes, img.type);
    if (!path) { failed++; continue; }
    out.set(path, img.bytes);
    copied++;
    for (const w of written) swap.set(w, `/${path}`);
  }
  // Longest first, so one address that starts another is never cut short.
  const order = [...swap.keys()].sort((a, b) => b.length - a.length);
  for (const [path, buf] of out) {
    if (!/\.(html|css)$/i.test(path)) continue;
    let text = buf.toString('utf8');
    let changed = false;
    for (const from of order) {
      if (text.includes(from)) { text = text.split(from).join(swap.get(from)); changed = true; }
    }
    if (changed) out.set(path, Buffer.from(text, 'utf8'));
  }
  return { files: out, copied, failed };
}

export default { MAX_MEDIA_BYTES, isSignedStorageUrl, mediaPath, fetchImage, copySignedMedia };

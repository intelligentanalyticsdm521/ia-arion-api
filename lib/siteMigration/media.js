// lib/siteMigration/media.js — the old website's pictures copied into the
// business's Media Library (the library's own upload, through LUMEN's
// internal website-build door, the one the website setup keeps a logo with),
// so the new pages never depend on the old host. Each picture is copied once
// per website (arion.site_migration_media remembers it), and every place the
// pages use it (picture widgets, backgrounds, the HTML blocks and their
// styles) points at the copy.
//
// Which pictures: the old website's own (its host, with or without www, or
// WordPress's picture service). A picture on another website is left where it
// is and counted. A picture that cannot be read or kept keeps its old address
// and is counted, never invented.

import { getUrl, sameSite, MAX_PAGE_BYTES } from './fetcher.js';

export const MAX_PICTURE_BYTES = 15 * 1024 * 1024;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml', 'image/avif']);

/** Every picture address a design part uses (absolute http(s) addresses only). Pure. */
export function picturesIn(value, out = new Set()) {
  if (Array.isArray(value)) { for (const v of value) picturesIn(v, out); return out; }
  if (!value || typeof value !== 'object') return out;
  for (const [k, v] of Object.entries(value)) {
    if (k === 'src' && typeof v === 'string' && /^https?:\/\//i.test(v)) out.add(v);
    else if (k === 'code' && typeof v === 'string') {
      for (const m of v.matchAll(/\b(?:src|srcset|data-src|poster)\s*=\s*"([^"]+)"/gi)) for (const part of m[1].split(',')) { const u = part.trim().split(/\s+/)[0]; if (/^https?:\/\//i.test(u)) out.add(u.replace(/&amp;/g, '&')); }
      for (const m of v.matchAll(/url\(\s*["']?(https?:\/\/[^"')\s]+)["']?\s*\)/gi)) out.add(m[1]);
    } else if (typeof v === 'object') picturesIn(v, out);
  }
  return out;
}

const looksLikePicture = (u) => /\.(jpe?g|png|gif|webp|avif|svg)(\?|$)/i.test(u) || /\/wp-content\/uploads\//i.test(u) || /^https:\/\/i[0-3]\.wp\.com\//i.test(u);

/** Point every use of the moved pictures at their copies. Pure; returns a new value. */
export function rewritePictures(value, moved) {
  if (!moved.size) return value;
  const swapText = (s) => {
    let out = s;
    for (const [from, to] of moved) {
      if (!out.includes(from) && !out.includes(from.replace(/&/g, '&amp;'))) continue;
      out = out.split(from.replace(/&/g, '&amp;')).join(to.url).split(from).join(to.url);
    }
    return out;
  };
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === 'src' && typeof x === 'string' && moved.has(x)) {
        const m = moved.get(x);
        out.src = m.url;
        if (m.assetId) { out.assetId = m.assetId; out.origin = 'library'; }
      } else if (k === 'code' && typeof x === 'string') out[k] = swapText(x);
      else out[k] = walk(x);
    }
    // A picture that moved says it is the library's (its origin was 'url').
    if (out.assetId && out.origin === 'url') out.origin = 'library';
    return out;
  };
  return walk(value);
}

/** Keep one picture in the Media Library through LUMEN. Returns { assetId, url } or throws. */
export async function uploadToLibrary({ tenantId, bytes, type, filename }, { env = process.env, fetchImpl = fetch } = {}) {
  const base = String(env.LUMEN_API_BASE_URL || env.SPARK_API_BASE_URL || '').replace(/\/+$/, '');
  const token = env.LUMEN_INTERNAL_SERVICE_TOKEN || env.LUMEN_EMAIL_INTERNAL_TOKEN || env.LUMEN_WALKTHROUGH_SEED_TOKEN || '';
  if (!base || !token) throw Object.assign(new Error('The Media Library is not reachable from here (LUMEN_API_BASE_URL / LUMEN_INTERNAL_SERVICE_TOKEN).'), { code: 'NO_LIBRARY' });
  const res = await fetchImpl(`${base}/api/v1/internal/website-build/logo`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': token },
    body: JSON.stringify({ tenantId, data: `data:${type};base64,${bytes.toString('base64')}`, filename }),
    signal: AbortSignal.timeout(60_000),
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j?.data?.url) throw Object.assign(new Error(j?.error?.message || `The Media Library answered ${res.status}.`), { code: 'LIBRARY_REFUSED' });
  return { assetId: String(j.data.assetId), url: j.data.url };
}

const fileName = (u) => { try { return decodeURIComponent(new URL(u).pathname.split('/').pop() || 'picture').replace(/[^\w. -]/g, '').slice(0, 120) || 'picture'; } catch { return 'picture'; } };

/**
 * Copy the pictures. deps: { known: Map(url -> { assetId, url }), remember(url, row),
 * fetchPicture(url) -> { bytes, type } | null, upload({ bytes, type, filename }) -> { assetId, url },
 * progress(done, total) }. Returns { moved: Map, copied, reused, failed: [url], elsewhere: [url] }.
 */
export async function copyPictures(urls, origin, deps) {
  const moved = new Map();
  let copied = 0; let reused = 0;
  const failed = [];
  const elsewhere = [];
  const list = [...urls].filter((u) => !/^data:/i.test(u));
  const todo = [];
  for (const u of list) {
    if (!sameSite(u, origin, { pictures: true })) { if (/\.(jpe?g|png|gif|webp|avif|svg)(\?|$)/i.test(u)) elsewhere.push(u); continue; }
    if (!looksLikePicture(u)) continue;
    const k = deps.known.get(u);
    if (k) { moved.set(u, k); reused++; continue; }
    todo.push(u);
  }
  let done = 0;
  const worker = async () => {
    while (todo.length) {
      const u = todo.shift();
      try {
        const pic = await deps.fetchPicture(u);
        if (!pic) { failed.push(u); continue; }
        const row = await deps.upload({ bytes: pic.bytes, type: pic.type, filename: fileName(u) });
        moved.set(u, row);
        await deps.remember(u, row);
        copied++;
      } catch (e) {
        failed.push(u);
        if (e.code === 'NO_LIBRARY') { failed.push(...todo.splice(0)); break; }
      } finally {
        done++;
        deps.progress?.(done, done + todo.length);
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return { moved, copied, reused, failed, elsewhere };
}

/** Read one picture of the old site: { bytes, type } or null. */
export async function fetchPicture(url, origin, opts = {}) {
  const r = await getUrl(url, { allow: (u) => sameSite(u, origin, { pictures: true }), as: 'bytes', accept: 'image/*', maxBytes: Math.min(MAX_PICTURE_BYTES, MAX_PAGE_BYTES * 3), ...opts });
  if (r.status !== 200 || !r.bytes?.length) return null;
  const type = r.type === 'image/jpg' ? 'image/jpeg' : r.type;
  if (!TYPES.has(type)) return null;
  return { bytes: r.bytes, type };
}

export default { picturesIn, rewritePictures, copyPictures, uploadToLibrary, fetchPicture, MAX_PICTURE_BYTES };

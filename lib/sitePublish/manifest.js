// lib/sitePublish/manifest.js — what a published site IS: every file's path,
// sha256 and size. Two manifests diff into "upload these, remove these", so a
// publish sends only what changed (SCOPE_ARION_REDESIGN step 5: "upload changed
// files only with a manifest"). Pure.

import crypto from 'node:crypto';

export const MANIFEST_FILE = '.ia-manifest.json';
export const MAX_FILES = 5000;
export const MAX_TOTAL_BYTES = 200 * 1024 * 1024;

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * A safe relative path: letters, digits, dot, dash, underscore and slashes;
 * no "..", no leading slash, no empty segment, no hidden file except the few
 * a website needs.
 */
export function safePath(p) {
  const s = String(p || '');
  if (!s || s.length > 300) return false;
  if (s.startsWith('/') || s.includes('\\') || s.includes('//')) return false;
  if (!/^[A-Za-z0-9._\-/]+$/.test(s)) return false;
  const parts = s.split('/');
  if (parts.some((x) => !x || x === '.' || x === '..')) return false;
  const hidden = parts.find((x) => x.startsWith('.'));
  if (hidden && !['.htaccess', '.well-known'].includes(hidden)) return false;
  if (s === MANIFEST_FILE) return false; // ours to write
  return true;
}

/** Files as Buffers, from strings or base64 ({ base64 }) as the route receives them. */
export function toBuffers(files) {
  const out = new Map();
  for (const [path, v] of Object.entries(files || {})) {
    if (Buffer.isBuffer(v)) out.set(path, v);
    else if (typeof v === 'string') out.set(path, Buffer.from(v, 'utf8'));
    else if (v && typeof v === 'object' && typeof v.base64 === 'string') out.set(path, Buffer.from(v.base64, 'base64'));
    else throw new Error(`file ${path} has no content`);
  }
  return out;
}

/** @param {Map<string, Buffer>} files */
export function buildManifest(files) {
  const m = {};
  for (const path of [...files.keys()].sort()) {
    const b = files.get(path);
    m[path] = { sha: sha256(b), size: b.length };
  }
  return m;
}

/**
 * @returns {{ upload: string[], remove: string[], same: string[] }}
 * `previous` null = nothing is there yet: everything uploads.
 */
export function diffManifest(previous, next) {
  const prev = previous || {};
  const upload = [];
  const same = [];
  for (const [path, f] of Object.entries(next)) {
    if (prev[path] && prev[path].sha === f.sha) same.push(path);
    else upload.push(path);
  }
  const remove = Object.keys(prev).filter((p) => !next[p]);
  return { upload, remove, same };
}

export function totals(manifest) {
  const files = Object.values(manifest || {});
  return { count: files.length, bytes: files.reduce((n, f) => n + (f.size || 0), 0) };
}

/** Validate a set of files before anything is written. Throws with a plain sentence. */
export function checkFiles(files) {
  if (!files.size) throw Object.assign(new Error('There is nothing to publish.'), { code: 'NO_FILES' });
  if (files.size > MAX_FILES) throw Object.assign(new Error(`A site can publish at most ${MAX_FILES} files at once.`), { code: 'TOO_MANY_FILES' });
  let total = 0;
  for (const [path, b] of files) {
    if (!safePath(path)) throw Object.assign(new Error(`"${String(path).slice(0, 80)}" is not a file name a website can use.`), { code: 'BAD_PATH' });
    total += b.length;
  }
  if (total > MAX_TOTAL_BYTES) throw Object.assign(new Error('The site is larger than one publish can take.'), { code: 'TOO_LARGE' });
  if (!files.has('index.html')) throw Object.assign(new Error('The site has no home page (index.html).'), { code: 'NO_HOME' });
}

/**
 * Folders the removed files leave with nothing of the site in them, deepest
 * first (a post taken off leaves posts/old-post/ empty; a host answers an empty
 * folder with "Forbidden" instead of the site's 404 page).
 */
export function emptiedDirs(removed, manifest) {
  const kept = Object.keys(manifest || {});
  const dirs = new Set();
  for (const rel of removed) {
    const parts = String(rel).split('/');
    for (let i = parts.length - 1; i > 0; i--) dirs.add(parts.slice(0, i).join('/'));
  }
  return [...dirs]
    .filter((d) => !kept.some((k) => k.startsWith(`${d}/`)))
    .sort((a, b) => b.split('/').length - a.split('/').length || a.localeCompare(b));
}

export default { MANIFEST_FILE, sha256, safePath, toBuffers, buildManifest, diffManifest, totals, checkFiles, emptiedDirs };

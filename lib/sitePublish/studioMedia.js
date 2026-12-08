// lib/sitePublish/studioMedia.js — Website > Media for a Website Studio site (8 Dec 2026).
//
// Brandon, walking an ARION Free business on production: "the media for the website,
// regardless of being created originally in media studio should be loaded to media and then
// I should be able to upload images to the website>media section ... Otherwise currently
// there would be no way for me to upload images to use on the website because the
// website>media has no upload or visible options for the current site media."
//
// GET and POST /arion/sites/:siteId/media are the website's own picture library. On a
// WordPress site they are the IA plugin's media library (routes/arion/pages.js, unchanged).
// A Website Studio (static) site has no plugin; its own pictures are arion.site_media
// (migration 094), which every publish already adds to the website at media/<hash>.<ext>
// and which /public/site-media/:siteId/media/<file> shows before the website is published.
// So, for a Website Studio site:
//
//   list    every picture the website keeps (an upload, a WordPress import's), and first
//           every Creative Studio library picture the website's design names (the AI build's
//           and Media Studio's pictures: signed storage addresses in this business's own
//           folder) is copied in, so the website keeps it for good. The signed address in the
//           design expires after an hour; the copy never does.
//   upload  a JPG, PNG, GIF or WebP picture (checked by its bytes, not its name), kept at
//           media/<first 16 of its sha256>.<ext>.
//
// Each picture's address is the public one (absolute on ARION_PUBLIC_BASE_URL), so the
// Portal shows it and Website Studio can use it in a page; a publish points every such
// address at /media/<file> on the website itself (pointKeptMediaHome), never back at this API.

import sql from 'mssql';
import { mediaPath } from './media.js';

/** What a Website Studio site's library takes, named by the bytes (the public route serves these). */
export const STUDIO_MEDIA_TYPES = Object.freeze({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' });
export const STUDIO_MEDIA_MAX_BYTES = 10 * 1024 * 1024;
/** Library pictures copied in on one list (the rest come in on the next). */
export const COPY_PER_LIST = 40;
export const LIBRARY_CONTAINER = 'ia-brand-assets';

const SERVED = /^media\/[0-9a-f]{16}\.(jpg|png|webp|gif|avif)$/;
const URL_RE = /https?:\/\/[^\s"'()<>\\]+/g;
const EXT_TYPE = Object.freeze({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' });

/** A Website Studio site (publish_mode 'static'); anything else is WordPress. PURE. */
export function isStudioSite(site) {
  return String(site?.publish_mode || '').trim().toLowerCase() === 'static';
}

/** The picture type its bytes say, or null (not a JPG, PNG, GIF or WebP). PURE. */
export function sniffImageType(bytes) {
  const b = bytes || Buffer.alloc(0);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * The Creative Studio library pictures a design names: a signed address on our storage, in
 * the library container, inside THIS business's folder (tenants/<tenantId>/...). Anything
 * else is left alone (another business's folder, any other host). Returns
 * [{ sourceUrl, ref }] once each, sourceUrl being the address without its signature. PURE.
 */
export function designLibraryRefs(designTexts, tenantId, { container = LIBRARY_CONTAINER } = {}) {
  const out = new Map();
  const tid = String(tenantId || '').toLowerCase();
  if (!tid) return [];
  for (const text of designTexts || []) {
    for (const m of String(text || '').matchAll(URL_RE)) {
      let u;
      try { u = new URL(m[0].replace(/&amp;/g, '&')); } catch { continue; }
      if (u.protocol !== 'https:' || !/^[a-z0-9]{3,24}\.blob\.core\.windows\.net$/i.test(u.hostname)) continue;
      const path = decodeURIComponent(u.pathname).replace(/^\/+/, '');
      if (!path.toLowerCase().startsWith(`${container.toLowerCase()}/tenants/${tid}/`)) continue;
      const ref = path.slice(container.length + 1);
      if (ref.includes('..')) continue;
      const sourceUrl = `${u.origin}${u.pathname}`;
      if (!out.has(sourceUrl.toLowerCase())) out.set(sourceUrl.toLowerCase(), { sourceUrl, ref });
    }
  }
  return [...out.values()];
}

/** The public address of one kept picture. PURE. */
export function keptMediaUrl(base, siteId, path) {
  return `${String(base || '').replace(/\/+$/, '')}/public/site-media/${String(siteId).toLowerCase()}/${path}`;
}

/** One kept picture, in the words the pickers use (routes/arion/pages.js publicMediaItem). PURE. */
export function studioMediaItem(row, base, siteId) {
  const url = keptMediaUrl(base, siteId, row.path);
  return {
    attachmentId: null,
    url,
    thumbnailUrl: url,
    alt: '',
    title: '',
    filename: String(row.path).split('/').pop(),
    mime: String(row.content_type || ''),
    width: null,
    height: null,
    bytes: row.size_bytes == null ? null : Number(row.size_bytes),
    uploadedAt: row.created_at || null,
    sizeCount: 0,
    from: row.source_url ? 'design' : 'upload',
  };
}

/**
 * Point every public kept-picture address of this site at the website's own /media/<file>
 * (the publish adds those files). Other sites' addresses are left alone. Returns a new Map
 * when anything changed. PURE.
 */
export function pointKeptMediaHome(files, siteId) {
  const id = String(siteId || '').toLowerCase().replace(/[^0-9a-f-]/g, '');
  if (!id) return files;
  const re = new RegExp(`https?:\\/\\/[^\\s"'()<>]+?\\/public\\/site-media\\/${id}\\/media\\/`, 'gi');
  let out = null;
  for (const [path, buf] of files) {
    if (!/\.(html|css)$/i.test(path)) continue;
    const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf);
    if (!re.test(text)) continue;
    re.lastIndex = 0;
    if (!out) out = new Map(files);
    out.set(path, Buffer.from(text.replace(re, '/media/'), 'utf8'));
  }
  return out || files;
}

/* ── the database and storage seam (tests hand in their own) ─────────────── */

async function rows(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId)
    .query(`SELECT path, content_type, size_bytes, source_url, created_at FROM arion.site_media WHERE site_id = @siteId ORDER BY created_at DESC`);
  return r.recordset || [];
}

async function designs(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId)
    .query(`SELECT design_json FROM arion.site_design WHERE site_id = @siteId`);
  return (r.recordset || []).map((x) => x.design_json);
}

async function readBlob(ref, env = process.env) {
  const cs = env.STORAGE_CONNECTION_STRING;
  if (!cs) return null;
  const { BlobServiceClient } = await import('@azure/storage-blob');
  return BlobServiceClient.fromConnectionString(cs).getContainerClient(env.MY_BRAND_BLOB_CONTAINER || LIBRARY_CONTAINER).getBlockBlobClient(ref).downloadToBuffer();
}

export const studioMediaDeps = {
  rows,
  designs,
  readBlob,
  save: async (pool, siteId, m) => (await import('./store.js')).saveSiteMedia(pool, siteId, m),
  container: (env = process.env) => env.MY_BRAND_BLOB_CONTAINER || LIBRARY_CONTAINER,
};

/**
 * The website's pictures, a page at a time: the library pictures its design names are
 * copied in first (at most COPY_PER_LIST a call; one that cannot be read is skipped and
 * tried again next time). Never throws for one picture.
 */
export async function listStudioMedia({ pool, site, base, page = 1, perPage = 24, search = '' }, deps = studioMediaDeps) {
  const siteId = String(site.site_id);
  let kept = await deps.rows(pool, siteId);
  const have = new Set(kept.map((r) => String(r.source_url || '').toLowerCase()).filter(Boolean));
  const wanted = designLibraryRefs(await deps.designs(pool, siteId), site.tenant_id, { container: deps.container() })
    .filter((x) => !have.has(x.sourceUrl.toLowerCase()))
    .slice(0, COPY_PER_LIST);
  let copied = 0;
  for (const w of wanted) {
    try {
      const bytes = await deps.readBlob(w.ref);
      if (!bytes || !bytes.length || bytes.length > STUDIO_MEDIA_MAX_BYTES) continue;
      const type = sniffImageType(bytes) || EXT_TYPE[String(w.ref).split('.').pop().toLowerCase()] || null;
      const path = type && STUDIO_MEDIA_TYPES[type] ? mediaPath(bytes, type) : null;
      if (!path) continue;
      await deps.save(pool, siteId, { path, bytes, type, sourceUrl: w.sourceUrl });
      copied += 1;
    } catch (e) {
      console.warn(`[studioMedia] ${siteId}: a design picture was not copied in (${e?.message || e})`);
    }
  }
  if (copied) kept = await deps.rows(pool, siteId);
  // One row per picture (an upload and a design copy of the same bytes share a path).
  const seen = new Set();
  const items = [];
  for (const r of kept) {
    if (!SERVED.test(String(r.path)) || seen.has(r.path)) continue;
    seen.add(r.path);
    items.push(studioMediaItem(r, base, siteId));
  }
  const q = String(search || '').trim().toLowerCase();
  const shown = q ? items.filter((i) => `${i.filename} ${i.from}`.toLowerCase().includes(q)) : items;
  const size = Math.min(60, Math.max(1, Number(perPage) || 24));
  const totalPages = Math.max(1, Math.ceil(shown.length / size));
  const at = Math.min(Math.max(1, Number(page) || 1), totalPages);
  return { items: shown.slice((at - 1) * size, at * size), page: at, perPage: size, total: shown.length, totalPages, search: q, copied };
}

/**
 * Keep one uploaded picture. { ok: true, data } or { ok: false, status, code, message }.
 * The type is the bytes' own (a renamed file is refused), never the one the browser sent.
 */
export async function uploadStudioMedia({ pool, site, base, dataBase64 }, deps = studioMediaDeps) {
  const raw = String(dataBase64 || '').replace(/^data:[^,]*,/, '');
  if (!raw) return { ok: false, status: 400, code: 'NO_IMAGE', message: 'Choose a picture to upload first.' };
  if (Math.floor((raw.length * 3) / 4) > STUDIO_MEDIA_MAX_BYTES) return { ok: false, status: 400, code: 'IMAGE_TOO_BIG', message: 'That picture is over 10 MB. Try a smaller one.' };
  const bytes = Buffer.from(raw, 'base64');
  const type = sniffImageType(bytes);
  if (!type) return { ok: false, status: 400, code: 'BAD_IMAGE_TYPE', message: 'That file type is not supported. Use a JPG, PNG, GIF or WebP picture.' };
  const path = mediaPath(bytes, type);
  await deps.save(pool, String(site.site_id), { path, bytes, type, sourceUrl: null });
  return { ok: true, data: { url: keptMediaUrl(base, site.site_id, path), attachmentId: null, alt: '' } };
}

export default { isStudioSite, sniffImageType, designLibraryRefs, keptMediaUrl, studioMediaItem, pointKeptMediaHome, listStudioMedia, uploadStudioMedia, studioMediaDeps };

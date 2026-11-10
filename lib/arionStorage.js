// lib/arionStorage.js: the ARION storage meter and cap (3.9, 10 Nov 2026).
//
// SCOPE_ARION_CATALOG_2026-11-10: storage 1 GB / 10 GB / 50 GB / 200 GB (Free / Standard / Pro /
// Business). The number is the catalog's (core.features arion_storage, kind usage), decided for
// this business by the entitlement answer (payload.features.arion_storage.limit, in GB; null = no
// limit or not known). Nothing is typed here.
//
// WHAT IS MEASURED (one business, every one of its websites):
//   websites       arion.site.storage_used_mb: the published website's files (written at each
//                  production publish, lib/sitePublish/publisher.js)
//   site_pictures  arion.site_media: pictures kept for a website (a WordPress import's)
//   media_library  lumen.brand_asset bytes (not deleted): the Media Library (uploads, Image Studio,
//                  designs saved as pictures, videos and each video's poster picture)
// STORAGE_USED_SQL is the same text in LUMEN-API src/lib/arionStorage.js (a test in each repo
// compares them), so both APIs measure the same thing.
//
// THE CAP. New bytes from outside are refused once the plan's storage is full: a Media Library
// upload / new picture (LUMEN) and a WordPress import (here). 402 storage_limit_reached. Nothing
// is ever deleted and nothing already stored stops working: publishing, editing and saving a
// post go on (a post's library picture is already counted). Extra storage ($4.99 per 100 GB) is
// a catalog add-on that cannot be bought yet. Fails open: no answer, no number or a failed count
// lets the upload through and logs it.
import sql from 'mssql';
import { getEntitlements } from './entitlements.js';
import { featureEntry } from './featureGate.js';

export const STORAGE_CAP_KEY = 'arion_storage';
export const STORAGE_CAP_ERROR = 'storage_limit_reached';
export const GB = 1024 * 1024 * 1024;

export const STORAGE_USED_SQL = `
DECLARE @websites BIGINT = 0, @pictures BIGINT = 0, @library BIGINT = 0;
IF OBJECT_ID('arion.site', 'U') IS NOT NULL
  SELECT @websites = ISNULL(SUM(CAST(storage_used_mb AS BIGINT)), 0) * 1048576 FROM arion.site WHERE tenant_id = @tenantId;
IF OBJECT_ID('arion.site_media', 'U') IS NOT NULL
  SELECT @pictures = ISNULL(SUM(CAST(m.size_bytes AS BIGINT)), 0)
    FROM arion.site_media m JOIN arion.site s ON s.site_id = m.site_id WHERE s.tenant_id = @tenantId;
IF OBJECT_ID('lumen.brand_asset', 'U') IS NOT NULL
  SELECT @library = ISNULL(SUM(CAST(COALESCE(bytes, byte_size, 0) AS BIGINT)), 0)
                  + ISNULL(SUM(ISNULL(TRY_CAST(JSON_VALUE(metadata_json, '$.poster_bytes') AS BIGINT), 0)), 0)
    FROM lumen.brand_asset WHERE tenant_id = @tenantId AND deleted_at IS NULL;
SELECT @websites AS websites, @pictures AS site_pictures, @library AS media_library;`;

/** What this business stores now: { bytes, parts: { websites, site_pictures, media_library } }. Throws on a failed read. */
export async function storageUsed(pool, tenantId) {
  const r = await pool.request().input('tenantId', sql.UniqueIdentifier, tenantId).query(STORAGE_USED_SQL);
  const row = (r.recordset || [])[0] || {};
  const parts = {
    websites: Number(row.websites) || 0,
    site_pictures: Number(row.site_pictures) || 0,
    media_library: Number(row.media_library) || 0,
  };
  return { bytes: parts.websites + parts.site_pictures + parts.media_library, parts };
}

/** The plan's storage in GB from the entitlement answer, or null (no limit / not known). PURE. */
export function storageLimitGb(payload) {
  const entry = featureEntry(payload, STORAGE_CAP_KEY);
  if (!entry || entry.allowed !== true) return null;
  return typeof entry.limit === 'number' && Number.isFinite(entry.limit) && entry.limit >= 0 ? entry.limit : null;
}

/** The words a refusal shows. PURE. */
export function storageMessage(limitGb) {
  return `Your plan includes ${limitGb} GB of storage and it is full. Delete files you no longer need, or upgrade for more.`;
}

/** The meter: { usedBytes, limitBytes, limitGb, full, parts }. PURE. */
export function storageMeter(used, limitGb, addingBytes = 0) {
  const limitBytes = limitGb == null ? null : limitGb * GB;
  const full = limitBytes != null && used.bytes + Math.max(0, Number(addingBytes) || 0) > limitBytes;
  const atCap = limitBytes != null && used.bytes >= limitBytes;
  return { usedBytes: used.bytes, limitBytes, limitGb, full: full || atCap, parts: used.parts };
}

export const storageDeps = {
  getEntitlements: (...a) => getEntitlements(...a),
  storageUsed: (...a) => storageUsed(...a),
};

/**
 * May this business store `addingBytes` more (0 = "is there room at all")? null = yes; else
 * { error: 'storage_limit_reached', message, limitGb, usedBytes, limitBytes }. Never throws.
 */
export async function storageRefusal(pool, tenantId, { addingBytes = 0 } = {}) {
  try {
    const limitGb = storageLimitGb(await storageDeps.getEntitlements(tenantId));
    if (limitGb == null) return null;
    const m = storageMeter(await storageDeps.storageUsed(pool, tenantId), limitGb, addingBytes);
    if (!m.full) return null;
    return { error: STORAGE_CAP_ERROR, message: storageMessage(limitGb), limitGb, usedBytes: m.usedBytes, limitBytes: m.limitBytes };
  } catch (err) {
    console.warn(`[arionStorage] check failed for ${tenantId}, allowed: ${err?.message || err}`);
    return null;
  }
}

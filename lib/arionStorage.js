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
// post go on (a post's library picture is already counted). Extra storage (the catalog's
// arion_extra_storage add-on, 100 GB blocks) adds to the plan's number once bought (the
// entitlement answer's addon_units.units.arion_extra_storage). Fails open: no answer, no number
// or a failed count lets the upload through and logs it.
//
// DARK (16 Nov 2026, lib/planCap.js): the refusal happens only when the setting
// CAP_ARION_STORAGE_ENFORCE is on (LUMEN reads the same setting for the Media Library). With it
// off (the default) the check still measures and logs what it would do and the upload goes
// through. With it on, an upload that leaves the business at 80% or more of its storage carries a
// "near your limit" note (storageCheck().note).
import sql from 'mssql';
import { getEntitlements } from './entitlements.js';
import { featureEntry } from './featureGate.js';
import { CAP_SETTING, capEnforced, capStatus, logCap, capShape } from './planCap.js';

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

/** The extra storage add-on's catalog key (100 GB blocks). */
export const EXTRA_STORAGE_KEY = 'arion_extra_storage';

/**
 * The extra storage bought, in GB: { gb, known }. known false = the answer could not say (its
 * add-on units undecided, or blocks bought with no block size in the catalog answer). PURE.
 */
export function extraStorageGb(payload) {
  const au = payload && payload.addon_units;
  if (!au || au.decided !== true) return { gb: 0, known: false };
  const blocks = Number(au.units && au.units[EXTRA_STORAGE_KEY]);
  if (!Number.isInteger(blocks) || blocks <= 0) return { gb: 0, known: true };
  const size = Number(featureEntry(payload, EXTRA_STORAGE_KEY)?.terms?.units);
  return Number.isFinite(size) && size > 0 ? { gb: blocks * size, known: true } : { gb: 0, known: false };
}

/** The plan's storage in GB from the entitlement answer (plus extra storage bought), or null (no limit / not known). PURE. */
export function storageLimitGb(payload) {
  const entry = featureEntry(payload, STORAGE_CAP_KEY);
  if (!entry || entry.allowed !== true) return null;
  const included = typeof entry.limit === 'number' && Number.isFinite(entry.limit) && entry.limit >= 0 ? entry.limit : null;
  return included == null ? null : included + extraStorageGb(payload).gb;
}

/** Can the extra storage add-on be bought now (its catalog row live)? PURE. */
function extraStorageSold(payload) {
  return featureEntry(payload, EXTRA_STORAGE_KEY)?.availability === 'live';
}

/** The way up: the extra storage add-on when it is sold, else a bigger plan. PURE. */
export function storageWayUp(payload) {
  return extraStorageSold(payload)
    ? 'Delete files you no longer need, add more storage on Plan & Pricing, or upgrade for more.'
    : 'Delete files you no longer need, or upgrade for more.';
}

/** The way up as data: the add-on when it is sold, else a bigger plan. PURE. */
//
// The add-on's price is the catalog row's (terms { price_cents, units }: 499 for 100 GB), a month:
// getida.ai Pricing says "Add 100 GB to any plan for $4.99/mo." (Brandon, 16 Nov 2026: the IDA retail
// prices are the correct ones), so the label names the block ("Add 100 GB") and priceMonthly carries
// it (plan limits mockup Question 6). The same as LUMEN src/lib/arionStorage.js.
export function storageWayUpShape(payload) {
  if (!extraStorageSold(payload)) return { kind: 'upgrade', label: 'Upgrade your plan' };
  const t = featureEntry(payload, EXTRA_STORAGE_KEY)?.terms || {};
  const units = Number(t.units);
  const cents = Number(t.price_cents);
  const way = { kind: 'addon', label: Number.isFinite(units) && units > 0 ? `Add ${units} GB` : 'Add more storage' };
  if (Number.isInteger(cents) && cents >= 0) way.priceMonthly = cents / 100;
  return way;
}

/** The shared cap shape (lib/planCap.js capShape) for the storage cap, in GB (two decimals). PURE. */
export function storageCapShape({ usedBytes, limitGb, payload = null, sentence }) {
  return capShape({
    setting: CAP_SETTING.arion_storage, limit: limitGb, used: Math.round((usedBytes / GB) * 100) / 100,
    unit: 'GB', wayUp: storageWayUpShape(payload), sentence,
  });
}

/** The words a refusal shows. PURE. */
export function storageMessage(limitGb, payload = null) {
  return `Your plan includes ${limitGb} GB of storage and it is full. ${storageWayUp(payload)}`;
}

/** "8.2 GB" (one decimal under 10 GB, whole above). PURE. */
function gbWords(bytes) {
  const g = bytes / GB;
  return `${g < 10 ? Math.round(g * 10) / 10 : Math.round(g)} GB`;
}

/** The "near your limit" words. PURE. */
export function storageNearMessage(afterBytes, limitGb, payload = null) {
  return `You are using ${gbWords(afterBytes)} of the ${limitGb} GB of storage your plan includes. ${storageWayUp(payload)}`;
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
  env: () => process.env,
};

/**
 * May this business store `addingBytes` more (0 = "is there room at all")? { refusal, note }:
 * refusal null = yes, else { error: 'storage_limit_reached', message, limitGb, usedBytes,
 * limitBytes, setting } plus the shared cap shape (used = GB stored now); note = the "near your
 * limit" words or null; cap = the shared shape { setting, limit, used, unit, wayUp, sentence } (used
 * = GB after this file) for a note or a refusal, else null. Refuses and notes only with
 * CAP_ARION_STORAGE_ENFORCE on. Never throws.
 */
export async function storageCheck(pool, tenantId, { addingBytes = 0 } = {}) {
  const none = { refusal: null, note: null, cap: null };
  try {
    const payload = await storageDeps.getEntitlements(tenantId);
    const limitGb = storageLimitGb(payload);
    if (limitGb == null) return none;
    const m = storageMeter(await storageDeps.storageUsed(pool, tenantId), limitGb, addingBytes);
    const enforced = capEnforced(CAP_SETTING.arion_storage, storageDeps.env());
    const st = capStatus({ used: m.usedBytes, limit: m.limitBytes, adding: Math.max(0, Number(addingBytes) || 0) });
    logCap('arion_storage', tenantId, { ...st, over: m.full, near: !m.full && st.near, enforced });
    if (!enforced) return none;
    if (!m.full) {
      if (!st.near) return none;
      const note = storageNearMessage(st.after, limitGb, payload);
      return { refusal: null, note, cap: storageCapShape({ usedBytes: st.after, limitGb, payload, sentence: note }) };
    }
    // Extra storage bought that could not be read: the business may have room we cannot see.
    if (!extraStorageGb(payload).known) {
      console.warn(`[arionStorage] extra storage could not be read for ${tenantId}, allowed`);
      return none;
    }
    const message = storageMessage(limitGb, payload);
    const cap = storageCapShape({ usedBytes: m.usedBytes, limitGb, payload, sentence: message });
    return {
      refusal: { error: STORAGE_CAP_ERROR, message, limitGb, usedBytes: m.usedBytes, limitBytes: m.limitBytes, setting: CAP_SETTING.arion_storage, ...cap },
      note: null,
      cap,
    };
  } catch (err) {
    console.warn(`[arionStorage] check failed for ${tenantId}, allowed: ${err?.message || err}`);
    return none;
  }
}

/** The refusal alone: null = go ahead. Never throws. */
export async function storageRefusal(pool, tenantId, opts = {}) {
  return (await storageCheck(pool, tenantId, opts)).refusal;
}

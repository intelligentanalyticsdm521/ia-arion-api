/**
 * lib/websiteBuilder/brandKitStore.js — a website's Brand kit purchase (arion.site_brand_kit, migration 185;
 * the Brand step's $9.99 Brand kit, Brandon 8 Dec 2026).
 *
 *   readPurchase   the website's row, or null (a missing table reads as "not bought", so the card never breaks)
 *   recordPaid     OLIVER's webhook says the Checkout is paid: the row is written once (the session id is unique,
 *                  the site is the key), then the kit is made once. The same session again answers what is there; a
 *                  row left at "making" (a crash between the two) is made on the next call.
 *   makeKit        delivery: the kit's contents (KIT_CONTENTS: the three logos our logo maker draws in the business's
 *                  colors, and the one-page guide) written to the row, which turns ready. Our own code, no AI call.
 *   pickLogo       the logo the owner used from the kit (Use this logo).
 */
import sql from 'mssql';
import { KIT_CONTENTS, KIT_LOGO_IDS } from './brandKitSale.js';

const missingTable = (e) => /Invalid object name 'arion\.site_brand_kit'/i.test(String(e?.message || ''));
const duplicate = (e) => /PRIMARY KEY|duplicate key|UNIQUE KEY|UX_site_brand_kit_session/i.test(String(e?.message || ''));

export const READ_SQL = `SELECT TOP 1 site_id, tenant_id, status, stripe_session_id, paid_cents, kit_json, picked_logo, paid_at, ready_at
  FROM arion.site_brand_kit WHERE site_id = @site AND tenant_id = @tenant`;

export async function readPurchase(pool, siteId, tenantId) {
  try {
    const r = await pool.request().input('site', sql.UniqueIdentifier, siteId).input('tenant', sql.UniqueIdentifier, tenantId).query(READ_SQL);
    return r.recordset?.[0] || null;
  } catch (e) {
    if (missingTable(e)) return null;
    throw e;
  }
}

/** Delivery: the kit's contents on the row, ready. */
export async function makeKit(pool, row) {
  const kit = { ...KIT_CONTENTS, madeAt: new Date().toISOString() };
  await pool.request()
    .input('site', sql.UniqueIdentifier, row.site_id)
    .input('kit', sql.NVarChar(sql.MAX), JSON.stringify(kit))
    .query(`UPDATE arion.site_brand_kit SET status = N'ready', kit_json = @kit, error = NULL, ready_at = SYSDATETIMEOFFSET(), updated_at = SYSDATETIMEOFFSET()
            WHERE site_id = @site AND status <> N'ready'`);
  return { ...row, status: 'ready', kit_json: JSON.stringify(kit) };
}

/**
 * OLIVER says paid. → { status, already, otherSession? }. `deps.makeKit` is the delivery seam (a test counts it).
 * The site must be the business's own (site + tenant), else { notFound: true }.
 */
export async function recordPaid(pool, { siteId, tenantId, sessionId, paidCents = null }, deps = { makeKit }) {
  const site = await pool.request().input('site', sql.UniqueIdentifier, siteId).input('tenant', sql.UniqueIdentifier, tenantId)
    .query('SELECT TOP 1 site_id FROM arion.site WHERE site_id = @site AND tenant_id = @tenant');
  if (!site.recordset?.[0]) return { notFound: true };
  let row = await readPurchase(pool, siteId, tenantId);
  let created = false;
  if (!row) {
    try {
      await pool.request()
        .input('site', sql.UniqueIdentifier, siteId)
        .input('tenant', sql.UniqueIdentifier, tenantId)
        .input('session', sql.NVarChar(200), sessionId)
        .input('cents', sql.Int, Number.isInteger(paidCents) ? paidCents : null)
        .query(`INSERT INTO arion.site_brand_kit (site_id, tenant_id, status, stripe_session_id, paid_cents)
                VALUES (@site, @tenant, N'making', @session, @cents)`);
      created = true;
    } catch (e) {
      if (!duplicate(e)) throw e;
    }
    row = await readPurchase(pool, siteId, tenantId);
  }
  if (!row) throw new Error('The Brand kit purchase was not kept.');
  const otherSession = row.stripe_session_id !== sessionId;
  if (otherSession) {
    // A second paid Checkout for a website that has the kit (two tabs): kept for a refund by hand, never a second kit.
    console.warn(`[brandKit] site ${siteId} paid again (session ${sessionId}); it has the kit from ${row.stripe_session_id}. Refund the second by hand.`);
    return { status: row.status, already: true, otherSession: true };
  }
  if (row.status === 'ready') return { status: 'ready', already: !created };
  try {
    const made = await deps.makeKit(pool, row);
    return { status: made.status, already: !created };
  } catch (e) {
    await pool.request().input('site', sql.UniqueIdentifier, siteId).input('err', sql.NVarChar(1000), String(e?.message || e).slice(0, 1000))
      .query(`UPDATE arion.site_brand_kit SET error = @err, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @site`).catch(() => {});
    throw e;
  }
}

/** Use this logo, from the kit: which one is in use now. */
export async function pickLogo(pool, { siteId, tenantId, logoId }) {
  if (!KIT_LOGO_IDS.includes(logoId)) return false;
  try {
    const r = await pool.request().input('site', sql.UniqueIdentifier, siteId).input('tenant', sql.UniqueIdentifier, tenantId).input('logo', sql.NVarChar(40), logoId)
      .query(`UPDATE arion.site_brand_kit SET picked_logo = @logo, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @site AND tenant_id = @tenant`);
    return (r.rowsAffected?.[0] || 0) > 0;
  } catch (e) {
    if (missingTable(e)) return false;
    throw e;
  }
}

export default { readPurchase, recordPaid, makeKit, pickLogo, READ_SQL };

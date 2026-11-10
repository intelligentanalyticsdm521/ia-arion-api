// lib/ads/wonJobs.js - which won jobs go back to Google Ads as conversions (HH2,
// SCOPE_ARION_PAID_ADS_2026-11-10 s5 "the won-job reader").
//
// A won job = a PAID OLIVER invoice of this business. It goes back to Google
// only when the customer came from a Google ad, as the business's own data
// shows it:
//   * the customer's first lead came from the Google Ads lead form
//     (lumen.lead.source = 'google_ads_leadform'; its "Google click id" answer
//     in intake_fields_json is the click id), or
//   * the customer's first website form came from a Google paid click
//     (lumen.form_submission utm_source google + utm_medium cpc/ppc/paid...).
// Every other paid invoice stays home (held "not from a Google ad"): a customer
// who never clicked an ad is never sent to Google, hashed or not.
//
// CONSENT: never assumed. The business states it once on its Google connection
// (arion.ads_connection ad_user_data_consent / ad_personalization_consent,
// migration 121; asked on the connect screen, which waits for the mockup). With
// nothing stated, every job is held "no consent on record" (dataManager.js).
//
// ONE BUSINESS: every table in the read is tied to the one tenant_id (HL1 rule).
// A job is sent once: transaction_id = the invoice id, recorded on
// arion.ads_conversion_upload; a SENT row is never read again.

import sql from 'mssql';

export const LEAD_FORM_SOURCE = 'google_ads_leadform';
const PAID_MEDIUMS = new Set(['cpc', 'ppc', 'paid', 'paidsearch', 'paid_search', 'paid-search', 'sem']);
const CLICK_ID_LABEL = /^google click id$/i;

/** The click id kept on a Google Ads lead-form lead ([{label, value}] JSON), or null. PURE. */
export function clickIdFromFields(json) {
  let fields;
  try { fields = typeof json === 'string' ? JSON.parse(json) : json; } catch { return null; }
  if (!Array.isArray(fields)) return null;
  const hit = fields.find((f) => f && CLICK_ID_LABEL.test(String(f.label || '').trim()));
  const v = hit ? String(hit.value || '').trim() : '';
  return /^[\w-]{10,200}$/.test(v) ? v : null;
}

/** Did this customer come from a Google ad? -> 'lead_form' | 'paid_click' | null. PURE. */
export function adOrigin(row) {
  if (String(row?.lead_source || '').toLowerCase() === LEAD_FORM_SOURCE) return 'lead_form';
  const src = String(row?.utm_source || '').trim().toLowerCase();
  const med = String(row?.utm_medium || '').trim().toLowerCase();
  if (/(^|\b)google(\b|$)|googleads|adwords/.test(src) && PAID_MEDIUMS.has(med)) return 'paid_click';
  return null;
}

const CONSENT = new Set(['CONSENT_GRANTED', 'CONSENT_DENIED']);

/**
 * Read rows -> { jobs (for dataManager.wonJobEvents), stayHome: [{ transactionId, valueCents, reason }] }. PURE.
 * consent: the connection's { adUserData, adPersonalization } as the business stated them (or nulls).
 */
export function toWonJobs(rows, consent = {}) {
  const jobs = [];
  const stayHome = [];
  const stated = CONSENT.has(consent?.adUserData) && CONSENT.has(consent?.adPersonalization)
    ? { adUserData: consent.adUserData, adPersonalization: consent.adPersonalization }
    : null;
  for (const r of Array.isArray(rows) ? rows : []) {
    const id = String(r?.invoice_id || '').trim().toLowerCase();
    if (!id) continue;
    const valueCents = Math.round(Number(r.amount) * 100);
    const origin = adOrigin(r);
    if (!origin) { stayHome.push({ transactionId: id, valueCents: Number.isFinite(valueCents) ? valueCents : 0, reason: 'not from a Google ad' }); continue; }
    jobs.push({
      transactionId: id,
      valueCents,
      currency: 'USD',
      wonAt: r.paid_at instanceof Date ? r.paid_at.toISOString() : r.paid_at,
      gclid: origin === 'lead_form' ? clickIdFromFields(r.intake_fields_json) : null,
      email: r.email || null,
      phone: r.phone || null,
      consent: stated || { adUserData: null, adPersonalization: null },
      origin,
    });
  }
  return { jobs, stayHome };
}

/**
 * Paid invoices of ONE business since `since`, not yet sent, with the customer's
 * first lead and first form. Every table is tied to @tenantId.
 */
export async function readWonJobRows(pool, tenantId, { since, limit = 500 } = {}) {
  const r = await pool.request()
    .input('tenantId', sql.NVarChar(64), String(tenantId).toLowerCase())
    .input('since', sql.DateTime2, new Date(since))
    .input('limit', sql.Int, Math.max(1, Math.min(2000, Number(limit) || 500)))
    .query(`
      SELECT TOP (@limit)
             LOWER(CONVERT(NVARCHAR(36), i.invoice_id)) AS invoice_id, i.paid_at,
             CASE WHEN ISNULL(i.amount_paid, 0) > 0 THEN i.amount_paid ELSE i.total END AS amount,
             c.email, c.phone, fl.source AS lead_source, fl.intake_fields_json, ff.utm_source, ff.utm_medium
        FROM oliver.invoice i
        JOIN lumen.contact c ON c.legacy_oliver_uuid = i.contact_id AND c.tenant_id = @tenantId
        OUTER APPLY (SELECT TOP 1 l.source, l.intake_fields_json FROM lumen.lead l
                      WHERE l.tenant_id = @tenantId AND l.contact_id = c.id ORDER BY l.created_at ASC) fl
        OUTER APPLY (SELECT TOP 1 fs.utm_source, fs.utm_medium FROM lumen.form_submission fs
                      WHERE fs.tenant_id = @tenantId AND fs.contact_id = c.id ORDER BY fs.submitted_at ASC) ff
       WHERE i.tenant_id = TRY_CAST(@tenantId AS UNIQUEIDENTIFIER)
         AND i.status = N'paid' AND i.paid_at IS NOT NULL AND i.paid_at >= @since
         AND NOT EXISTS (SELECT 1 FROM arion.ads_conversion_upload u
                          WHERE u.tenant_id = TRY_CAST(@tenantId AS UNIQUEIDENTIFIER) AND u.platform = N'google'
                            AND u.transaction_id = LOWER(CONVERT(NVARCHAR(36), i.invoice_id)) AND u.status = N'sent')
       ORDER BY i.paid_at ASC`);
  return r.recordset || [];
}

/** Record what happened to each won job (sent | held | failed). A sent row is final. */
export async function recordUploads(pool, tenantId, entries) {
  for (const e of entries) {
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('tx', sql.NVarChar(200), e.transactionId)
      .input('value', sql.BigInt, Math.max(0, Math.round(Number(e.valueCents) || 0)))
      .input('status', sql.NVarChar(10), e.status)
      .input('reason', sql.NVarChar(200), e.reason ? String(e.reason).slice(0, 200) : null)
      .query(`
        MERGE arion.ads_conversion_upload AS t
        USING (SELECT @tenantId AS tenant_id, N'google' AS platform, @tx AS transaction_id) AS s
          ON t.tenant_id = @tenantId AND t.tenant_id = s.tenant_id AND t.platform = s.platform AND t.transaction_id = s.transaction_id
        WHEN MATCHED AND t.status <> N'sent' THEN UPDATE SET status = @status, reason = @reason, value_cents = @value, sent_at = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (tenant_id, platform, transaction_id, value_cents, status, reason) VALUES (@tenantId, N'google', @tx, @value, @status, @reason);`);
  }
  return entries.length;
}

/** The days a won job is looked back for (Google takes click conversions up to 90 days after the click). */
export const WON_JOB_LOOKBACK_DAYS = 60;

/**
 * Won jobs for one linked account: read, decide, send, record. deps: { readRows, record, send, now }.
 * account: { tenantId, customerId, conversionActionId, consent: { adUserData, adPersonalization } }
 * -> { sent, held, stayedHome, failed: reason|null }
 */
export async function sendWonJobsFor(pool, cfg, account, deps = {}) {
  if (!account.conversionActionId) return { sent: 0, held: 0, stayedHome: 0, failed: null, skipped: 'no conversion action for won jobs yet' };
  const now = deps.now ? new Date(deps.now()) : new Date();
  const since = new Date(now.getTime() - WON_JOB_LOOKBACK_DAYS * 86400000);
  const rows = await (deps.readRows || readWonJobRows)(pool, account.tenantId, { since });
  const { jobs, stayHome } = toWonJobs(rows, account.consent);
  const send = deps.send || (await import('./dataManager.js')).sendWonJobs;
  const res = jobs.length ? await send(cfg, { customerId: account.customerId, conversionActionId: account.conversionActionId, jobs }, deps) : { ok: true, sent: 0, held: [], sentIds: [] };
  const valueOf = new Map(jobs.map((j) => [j.transactionId, j.valueCents]));
  const entries = [
    ...stayHome.map((s) => ({ transactionId: s.transactionId, valueCents: s.valueCents, status: 'held', reason: s.reason })),
    ...(res.held || []).filter((h) => h.transactionId).map((h) => ({ transactionId: h.transactionId, valueCents: valueOf.get(h.transactionId) || 0, status: 'held', reason: h.reason })),
  ];
  if (res.ok) entries.push(...(res.sentIds || []).map((id) => ({ transactionId: id, valueCents: valueOf.get(id) || 0, status: 'sent', reason: null })));
  else {
    const heldIds = new Set((res.held || []).map((h) => h.transactionId));
    entries.push(...jobs.filter((j) => !heldIds.has(j.transactionId)).map((j) => ({ transactionId: j.transactionId, valueCents: j.valueCents, status: 'failed', reason: res.reason })));
  }
  await (deps.record || recordUploads)(pool, account.tenantId, entries);
  return {
    sent: entries.filter((e) => e.status === 'sent').length,
    held: entries.filter((e) => e.status === 'held' && e.reason !== 'not from a Google ad').length,
    stayedHome: stayHome.length,
    failed: res.ok ? null : res.reason,
  };
}

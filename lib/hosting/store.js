// lib/hosting/store.js — the hosting checks' reads and writes (migration 088).
// Every function takes the pool; nothing here decides anything.

import sql from 'mssql';

/** The websites the timer checks: live, with a domain. */
export async function sitesToCheck(pool, { onlySites = null } = {}) {
  const r = await pool.request().query(`
    SELECT site_id, tenant_id, domain, status, uptime_url, ssl_expiry, ssl_issuer, ssl_checked_at,
           domain_expires_at, domain_auto_renew, domain_auto_renew_by, domain_registrar, domain_source,
           domain_checked_at, dns_checked_at
      FROM arion.site
     WHERE domain IS NOT NULL AND LTRIM(RTRIM(domain)) <> N''
       AND status IN (N'live', N'active')
     ORDER BY site_id`);
  let rows = r.recordset || [];
  if (onlySites && onlySites.length) {
    const want = new Set(onlySites.map((s) => String(s).toLowerCase()));
    rows = rows.filter((s) => want.has(String(s.site_id).toLowerCase()));
  }
  return rows;
}

export async function loadSite(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('SELECT * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
  return r.recordset[0] || null;
}

export async function recordUptime(pool, siteId, probe) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('up', sql.Bit, probe.up ? 1 : 0)
    .input('status', sql.Int, probe.status ?? null)
    .input('ms', sql.Int, Number.isFinite(probe.ms) ? Math.round(probe.ms) : null)
    .input('error', sql.NVarChar(300), probe.error ? String(probe.error).slice(0, 300) : null)
    .query(`INSERT INTO arion.site_uptime_check (site_id, up, status_code, ms, error) VALUES (@siteId, @up, @status, @ms, @error)`);
}

/** The last n checks, newest first. */
export async function recentChecks(pool, siteId, n = 5) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('n', sql.Int, n)
    .query(`SELECT TOP (@n) checked_at, up, status_code, ms, error FROM arion.site_uptime_check WHERE site_id = @siteId ORDER BY checked_at DESC, check_id DESC`);
  return r.recordset || [];
}

/** Checks since a moment (for "uptime this month"). */
export async function checksSince(pool, siteId, since) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('since', sql.DateTimeOffset, since)
    .query(`SELECT COUNT(*) AS total, SUM(CASE WHEN up = 1 THEN 1 ELSE 0 END) AS up_count,
                   MAX(checked_at) AS last_at
              FROM arion.site_uptime_check WHERE site_id = @siteId AND checked_at >= @since`);
  const row = r.recordset[0] || {};
  return { total: Number(row.total || 0), up: Number(row.up_count || 0), lastAt: row.last_at || null };
}

export async function openAlert(pool, siteId, kind) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('kind', sql.NVarChar(30), kind)
    .query(`SELECT TOP 1 * FROM arion.site_hosting_alert WHERE site_id = @siteId AND kind = @kind AND resolved_at IS NULL ORDER BY opened_at DESC`);
  return r.recordset[0] || null;
}

/** Problems still open on a site (the Overview's "only when there is a problem"). */
export async function openAlerts(pool, siteId) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`SELECT alert_id, kind, alert_key, opened_at, detail FROM arion.site_hosting_alert
             WHERE site_id = @siteId AND resolved_at IS NULL AND kind IN (N'site_down') ORDER BY opened_at DESC`);
  return r.recordset || [];
}

/**
 * Claim an alert key. true when this call made the row (so this call sends);
 * false when the key was already there (sent before).
 */
export async function claimAlert(pool, { siteId, tenantId, kind, alertKey, detail, resolved = false }) {
  try {
    await pool.request()
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('kind', sql.NVarChar(30), kind)
      .input('key', sql.NVarChar(160), alertKey)
      .input('detail', sql.NVarChar(1000), detail ? JSON.stringify(detail).slice(0, 1000) : null)
      .input('resolved', sql.Bit, resolved ? 1 : 0)
      .query(`INSERT INTO arion.site_hosting_alert (site_id, tenant_id, kind, alert_key, detail, resolved_at)
              VALUES (@siteId, @tenantId, @kind, @key, @detail, CASE WHEN @resolved = 1 THEN SYSDATETIMEOFFSET() ELSE NULL END)`);
    return true;
  } catch (e) {
    if (e?.number === 2601 || e?.number === 2627) return false;
    throw e;
  }
}

export async function resolveAlert(pool, alertId) {
  await pool.request()
    .input('id', sql.BigInt, alertId)
    .query(`UPDATE arion.site_hosting_alert SET resolved_at = SYSDATETIMEOFFSET() WHERE alert_id = @id AND resolved_at IS NULL`);
}

export async function recordAlertOutcome(pool, { siteId, alertKey, outcome }) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('key', sql.NVarChar(160), alertKey)
    .input('owner', sql.NVarChar(40), outcome?.owner || null)
    .input('ia', sql.NVarChar(40), outcome?.ia || null)
    .query(`UPDATE arion.site_hosting_alert SET owner_outcome = @owner, ia_outcome = @ia WHERE site_id = @siteId AND alert_key = @key`);
}

/** Older warning steps for an end date that has moved on (renewed) are closed. */
export async function resolveAlertsOfKind(pool, siteId, kind, exceptPrefix) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('kind', sql.NVarChar(30), kind)
    .input('prefix', sql.NVarChar(160), `${exceptPrefix}%`)
    .query(`UPDATE arion.site_hosting_alert SET resolved_at = SYSDATETIMEOFFSET()
             WHERE site_id = @siteId AND kind = @kind AND resolved_at IS NULL AND alert_key NOT LIKE @prefix`);
}

/** What the last answer said about a CDN (only from an answer: a failed check says nothing). */
export async function saveCdn(pool, siteId, cdn) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('on', sql.Bit, cdn ? 1 : 0)
    .query(`UPDATE arion.site SET cdn_on = @on WHERE site_id = @siteId`);
}

export async function saveCertificate(pool, siteId, cert) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('expiry', sql.DateTimeOffset, cert.validTo ? new Date(cert.validTo) : null)
    .input('issuer', sql.NVarChar(200), cert.issuer ? String(cert.issuer).slice(0, 200) : null)
    .query(`UPDATE arion.site SET ssl_expiry = COALESCE(@expiry, ssl_expiry), ssl_issuer = COALESCE(@issuer, ssl_issuer),
                                 ssl_checked_at = SYSDATETIMEOFFSET() WHERE site_id = @siteId`);
}

export async function saveDomain(pool, siteId, d) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('expires', sql.DateTimeOffset, d.expiresAt ? new Date(d.expiresAt) : null)
    .input('registrar', sql.NVarChar(200), d.registrar ? String(d.registrar).slice(0, 200) : null)
    .input('source', sql.NVarChar(20), d.source || null)
    .input('autoRenew', sql.Bit, d.autoRenew === true ? 1 : d.autoRenew === false ? 0 : null)
    .query(`UPDATE arion.site
               SET domain_expires_at = COALESCE(@expires, domain_expires_at),
                   domain_registrar = COALESCE(@registrar, domain_registrar),
                   domain_source = COALESCE(@source, domain_source),
                   domain_auto_renew = CASE WHEN @autoRenew IS NOT NULL AND ISNULL(domain_auto_renew_by, N'') <> N'owner'
                                            THEN @autoRenew ELSE domain_auto_renew END,
                   domain_auto_renew_by = CASE WHEN @autoRenew IS NOT NULL AND ISNULL(domain_auto_renew_by, N'') <> N'owner'
                                               THEN N'registrar' ELSE domain_auto_renew_by END,
                   domain_checked_at = SYSDATETIMEOFFSET()
             WHERE site_id = @siteId`);
}

/** The owner says whether the domain renews by itself. */
export async function setOwnerAutoRenew(pool, siteId, autoRenew) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('autoRenew', sql.Bit, autoRenew ? 1 : 0)
    .query(`UPDATE arion.site SET domain_auto_renew = @autoRenew, domain_auto_renew_by = N'owner' WHERE site_id = @siteId`);
}

export async function saveDnsHealth(pool, siteId, health) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('json', sql.NVarChar(sql.MAX), JSON.stringify(health))
    .query(`UPDATE arion.site SET dns_health_json = @json, dns_checked_at = SYSDATETIMEOFFSET() WHERE site_id = @siteId`);
}

/**
 * The owner's address, from iadm_platform. (The business NAME comes from the
 * one business identity, lib/businessIdentityClient.js, never from here.)
 */
export async function ownerEmail(platformPool, tenantId) {
  if (!platformPool) return null;
  const r = await platformPool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .query(`SELECT TOP 1 primary_contact_email FROM core.tenants WHERE tenant_id = @tenantId`);
  return r.recordset[0]?.primary_contact_email || null;
}

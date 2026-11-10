import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';

const router = Router({ mergeParams: true });

// GET /gsc - Google Search Console data (feature arion_search_performance,
// gated by middleware/arionRouteFeatures.js)
router.get('/gsc', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.params.siteId;

  const days = Math.min(90, Math.max(1, parseInt(req.query.days) || 30));

  try {
    const pool = await getServicesPool();
    const result = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('days', sql.Int, days)
      .query('SELECT * FROM arion.gsc_data WHERE tenant_id = @tenantId AND site_id = @siteId AND report_date >= DATEADD(day, -@days, GETUTCDATE()) ORDER BY report_date DESC');

    res.json({ data: result.recordset, meta: { tenant_id: tenantId, days, count: result.recordset.length, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[integrations:gsc]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// GET /seo-summary - SE Ranking data
router.get('/seo-summary', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.params.siteId;

  try {
    const pool = await getServicesPool();
    const result = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query('SELECT TOP 1 * FROM arion.se_ranking_summary WHERE tenant_id = @tenantId AND site_id = @siteId ORDER BY fetched_at DESC');

    if (result.recordset.length === 0) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No SEO summary data available', status: 404 } });
    }

    res.json({ data: result.recordset[0], meta: { tenant_id: tenantId, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[integrations:seo-summary]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// GET /ads - Google Ads data (read-only)
router.get('/ads', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const siteId = req.params.siteId;
  const days = Math.min(90, Math.max(1, parseInt(req.query.days) || 30));

  try {
    const pool = await getServicesPool();
    const result = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('days', sql.Int, days)
      .query('SELECT * FROM arion.google_ads_data WHERE tenant_id = @tenantId AND site_id = @siteId AND report_date >= DATEADD(day, -@days, GETUTCDATE()) ORDER BY report_date DESC');

    res.json({ data: result.recordset, meta: { tenant_id: tenantId, days, count: result.recordset.length, timestamp: new Date().toISOString() } });
  } catch (err) {
    console.error('[integrations:ads]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// GET /ads/connection - the paid ads connections for this business (HH2): Google
// Ads (linked to IA's manager account) and Meta. Read-only; no screen reads it
// until the mockup is approved. Fails closed: with IA's Google Ads settings
// missing every Google line says "not connected", whatever the row says.
router.get('/ads/connection', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  try {
    const { googleAdsConfig, NOT_CONNECTED } = await import('../../lib/ads/googleAds.js');
    const cfg = googleAdsConfig();
    const pool = await getServicesPool();
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .query(`SELECT platform, external_account_id, link_status, last_sync_at, last_error, daily_cap_cents
              FROM arion.ads_connection WHERE tenant_id = @tenantId AND removed_at IS NULL`);
    const lines = r.recordset.map((x) => {
      const google = x.platform === 'google';
      const connected = google ? cfg.connected && x.link_status === 'active' : x.link_status === 'active';
      return {
        platform: x.platform, account: x.external_account_id, status: connected ? 'connected' : x.link_status,
        words: connected ? null : (google && !cfg.connected ? NOT_CONNECTED : x.link_status === 'pending' ? 'Waiting for you to accept IA in your Google Ads account.' : 'Not connected.'),
        lastSyncAt: x.last_sync_at, lastError: x.last_error, dailyCapCents: x.daily_cap_cents,
      };
    });
    res.json({ data: { iaManagerReady: cfg.connected, connections: lines } });
  } catch (err) {
    console.error('[integrations:ads/connection]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Paid ads could not be read just now.', status: 500 } });
  }
});

export default router;

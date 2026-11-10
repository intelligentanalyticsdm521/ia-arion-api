// lib/ads/adsSync.js - the nightly Google Ads results copy into
// arion.google_ads_data (and Local Services lead counts), for every business
// whose Google Ads account is linked to IA's manager account (HH2).
//
// Rung by POST /internal/ads/tick (routes/internal/adsTick.js), which arion-func's
// adsNightlySync timer calls. With no Google Ads config the run does nothing and
// says "not connected" (fail closed). Each business is read with its own
// customer id and written with its own tenant_id; one business's failure is
// recorded on its connection row and never stops the others.
//
// Won jobs (wonJobs.js + dataManager.js): for each account with a "Won job"
// conversion action, the business's paid invoices of customers who came from a
// Google ad go back as conversions, once each; the consent the business stated
// on the connection goes with them (none stated = held, never assumed).

import sql from 'mssql';
import { sendWonJobsFor } from './wonJobs.js';
import { metaAdsConfig, insights as metaInsights } from './metaAds.js';
import { isSealed, open as openSealed } from '../gbpTokenAtRest.js';
import { googleAdsConfig, search, resultsQuery, resultRows, localServicesQuery, localServicesRows, nightlyWindow, accessToken } from './googleAds.js';

/** Linked Google Ads accounts. */
export async function linkedAccounts(pool) {
  const r = await pool.request().query(`
    SELECT tenant_id, site_id, external_account_id, conversion_action_id, ad_user_data_consent, ad_personalization_consent
    FROM arion.ads_connection
    WHERE platform = N'google' AND link_status = N'active' AND removed_at IS NULL`);
  return r.recordset.map((x) => ({
    tenantId: String(x.tenant_id).toLowerCase(), siteId: x.site_id ? String(x.site_id).toLowerCase() : null, customerId: x.external_account_id,
    conversionActionId: x.conversion_action_id || null,
    consent: { adUserData: x.ad_user_data_consent || null, adPersonalization: x.ad_personalization_consent || null },
  }));
}

export async function saveResults(pool, rows) {
  let n = 0;
  for (const r of rows) {
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, r.tenantId)
      .input('siteId', sql.UniqueIdentifier, r.siteId)
      .input('customerId', sql.NVarChar(10), r.customerId)
      .input('reportDate', sql.Date, r.reportDate)
      .input('campaignId', sql.NVarChar(30), r.campaignId)
      .input('campaignName', sql.NVarChar(255), r.campaignName)
      .input('campaignStatus', sql.NVarChar(20), r.campaignStatus)
      .input('channelType', sql.NVarChar(40), r.channelType)
      .input('impressions', sql.BigInt, r.impressions)
      .input('clicks', sql.BigInt, r.clicks)
      .input('costCents', sql.BigInt, r.costCents)
      .input('conversions', sql.Decimal(18, 2), r.conversions)
      .input('conversionValueCents', sql.BigInt, r.conversionValueCents)
      .query(`
        MERGE arion.google_ads_data AS t
        USING (SELECT @tenantId AS tenant_id, @customerId AS customer_id, @campaignId AS campaign_id, @reportDate AS report_date) AS s
          ON t.tenant_id = s.tenant_id AND t.customer_id = s.customer_id AND t.campaign_id = s.campaign_id AND t.report_date = s.report_date
        WHEN MATCHED THEN UPDATE SET site_id = @siteId, campaign_name = @campaignName, campaign_status = @campaignStatus, channel_type = @channelType,
          impressions = @impressions, clicks = @clicks, cost_cents = @costCents, conversions = @conversions,
          conversion_value_cents = @conversionValueCents, synced_at = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (tenant_id, site_id, customer_id, report_date, campaign_id, campaign_name, campaign_status, channel_type,
          impressions, clicks, cost_cents, conversions, conversion_value_cents)
          VALUES (@tenantId, @siteId, @customerId, @reportDate, @campaignId, @campaignName, @campaignStatus, @channelType,
          @impressions, @clicks, @costCents, @conversions, @conversionValueCents);`);
    n += 1;
  }
  return n;
}

export async function saveLocalServices(pool, { tenantId, customerId }, rows) {
  for (const r of rows) {
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('customerId', sql.NVarChar(10), customerId)
      .input('reportDate', sql.Date, r.reportDate)
      .input('leadType', sql.NVarChar(30), r.leadType)
      .input('leads', sql.Int, r.leads)
      .input('charged', sql.Int, r.charged)
      .query(`
        MERGE arion.local_services_lead_daily AS t
        USING (SELECT @tenantId AS tenant_id, @customerId AS customer_id, @reportDate AS report_date, @leadType AS lead_type) AS s
          ON t.tenant_id = s.tenant_id AND t.customer_id = s.customer_id AND t.report_date = s.report_date AND t.lead_type = s.lead_type
        WHEN MATCHED THEN UPDATE SET leads = @leads, charged_leads = @charged, synced_at = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (tenant_id, customer_id, report_date, lead_type, leads, charged_leads)
          VALUES (@tenantId, @customerId, @reportDate, @leadType, @leads, @charged);`);
  }
  return rows.length;
}

async function markSync(pool, a, error) {
  await pool.request()
    .input('tenantId', sql.UniqueIdentifier, a.tenantId)
    .input('customerId', sql.NVarChar(20), a.customerId)
    .input('error', sql.NVarChar(400), error ? String(error).slice(0, 400) : null)
    .query(`UPDATE arion.ads_connection SET last_sync_at = SYSUTCDATETIME(), last_error = @error, updated_at = SYSUTCDATETIME()
            WHERE tenant_id = @tenantId AND platform = N'google' AND external_account_id = @customerId`);
}

/**
 * One nightly run. deps: { env, fetch, now, accounts(pool), saveResults, saveLocalServices, markSync, log }.
 * -> { connected, accounts, rows, lsaRows, wonJobs: { sent, held, stayedHome }, failed: [{ tenantId, reason }], notes }
 */
export async function runNightlyAdsSync(pool, deps = {}) {
  const log = deps.log || (() => {});
  const cfg = googleAdsConfig(deps.env || process.env);
  if (!cfg.connected) return { connected: false, accounts: 0, rows: 0, lsaRows: 0, failed: [], notes: ['Google Ads is not connected yet (IA manager account settings are missing).'] };
  const accounts = await (deps.accounts || linkedAccounts)(pool);
  const tok = await accessToken(cfg, deps);
  if (!tok.ok) return { connected: true, accounts: accounts.length, rows: 0, lsaRows: 0, failed: [], notes: [tok.reason] };
  const { from, to } = nightlyWindow(deps.now ? new Date(deps.now()) : new Date());
  const out = { connected: true, accounts: accounts.length, rows: 0, lsaRows: 0, wonJobs: { sent: 0, held: 0, stayedHome: 0 }, failed: [], notes: [] };
  for (const a of accounts) {
    try {
      const res = await search(cfg, a.customerId, resultsQuery(from, to), { ...deps, token: tok.token });
      if (!res.ok) throw new Error(res.reason);
      out.rows += await (deps.saveResults || saveResults)(pool, resultRows(res.rows, a));
      const lsa = await search(cfg, a.customerId, localServicesQuery(from, to), { ...deps, token: tok.token });
      // Local Services is reporting only; an account with no Local Services answers an error we do not count as a failure.
      if (lsa.ok) out.lsaRows += await (deps.saveLocalServices || saveLocalServices)(pool, a, localServicesRows(lsa.rows));
      // Won jobs back to Google: their own failure is recorded on the connection, never stops the results copy.
      let wonError = null;
      try {
        const w = await (deps.sendWonJobsFor || sendWonJobsFor)(pool, cfg, a, { ...deps, token: tok.token });
        out.wonJobs.sent += w.sent; out.wonJobs.held += w.held; out.wonJobs.stayedHome += w.stayedHome;
        if (w.failed) wonError = `won jobs: ${w.failed}`;
      } catch (err) { wonError = `won jobs: ${err.message}`; }
      await (deps.markSync || markSync)(pool, a, wonError);
    } catch (err) {
      out.failed.push({ tenantId: a.tenantId, reason: err.message });
      log(`google ads sync failed for ${a.tenantId}: ${err.message}`);
      try { await (deps.markSync || markSync)(pool, a, err.message); } catch { /* recorded in the summary */ }
    }
  }
  return out;
}

/* ── Meta (phase 2): Facebook / Instagram ads results, boosts included ───────── */

/** Connected Meta ad accounts with their sealed token (never a clear one). */
export async function linkedMetaAccounts(pool) {
  const r = await pool.request().query(`
    SELECT tenant_id, external_account_id, token_ref
    FROM arion.ads_connection
    WHERE platform = N'meta' AND link_status = N'active' AND removed_at IS NULL`);
  return r.recordset.map((x) => ({ tenantId: String(x.tenant_id).toLowerCase(), adAccountId: x.external_account_id, tokenRef: x.token_ref || null }));
}

export async function saveMetaResults(pool, { tenantId, adAccountId }, rows) {
  for (const r of rows) {
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('account', sql.NVarChar(20), adAccountId)
      .input('reportDate', sql.Date, r.reportDate)
      .input('campaignId', sql.NVarChar(40), r.campaignId)
      .input('campaignName', sql.NVarChar(255), r.campaignName)
      .input('impressions', sql.BigInt, r.impressions)
      .input('clicks', sql.BigInt, r.clicks)
      .input('costCents', sql.BigInt, r.costCents)
      .query(`
        MERGE arion.meta_ads_data AS t
        USING (SELECT @tenantId AS tenant_id, @account AS ad_account_id, @campaignId AS campaign_id, @reportDate AS report_date) AS s
          ON t.tenant_id = @tenantId AND t.tenant_id = s.tenant_id AND t.ad_account_id = s.ad_account_id AND t.campaign_id = s.campaign_id AND t.report_date = s.report_date
        WHEN MATCHED THEN UPDATE SET campaign_name = @campaignName, impressions = @impressions, clicks = @clicks, cost_cents = @costCents, synced_at = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (tenant_id, ad_account_id, report_date, campaign_id, campaign_name, impressions, clicks, cost_cents)
          VALUES (@tenantId, @account, @reportDate, @campaignId, @campaignName, @impressions, @clicks, @costCents);`);
  }
  return rows.length;
}

async function markMetaSync(pool, a, error) {
  await pool.request()
    .input('tenantId', sql.UniqueIdentifier, a.tenantId)
    .input('account', sql.NVarChar(20), a.adAccountId)
    .input('error', sql.NVarChar(400), error ? String(error).slice(0, 400) : null)
    .query(`UPDATE arion.ads_connection SET last_sync_at = SYSUTCDATETIME(), last_error = @error, updated_at = SYSUTCDATETIME()
            WHERE tenant_id = @tenantId AND platform = N'meta' AND external_account_id = @account`);
}

/**
 * The nightly Meta results copy. A token is used only when it is sealed (enc:v1:) and opens;
 * a clear or unreadable token is that account's failure, never a call. One account's failure
 * never stops the others. deps: { env, fetch, now, accounts, save, mark, openToken }.
 */
export async function runNightlyMetaSync(pool, deps = {}) {
  const cfg = metaAdsConfig(deps.env || process.env);
  const accounts = await (deps.accounts || linkedMetaAccounts)(pool);
  const { from, to } = nightlyWindow(deps.now ? new Date(deps.now()) : new Date());
  const out = { accounts: accounts.length, rows: 0, failed: [] };
  for (const a of accounts) {
    try {
      if (!isSealed(a.tokenRef)) throw new Error('The saved Facebook connection is not sealed, so it was not used. Connect Facebook ads again.');
      const token = (deps.openToken || ((v) => openSealed(v, deps.env || process.env)))(a.tokenRef);
      const r = await metaInsights(cfg, { adAccountId: a.adAccountId, token, from, to }, deps);
      if (!r.ok) throw new Error(r.reason);
      out.rows += await (deps.save || saveMetaResults)(pool, a, r.rows);
      await (deps.mark || markMetaSync)(pool, a, null);
    } catch (err) {
      out.failed.push({ tenantId: a.tenantId, reason: err.message });
      try { await (deps.mark || markMetaSync)(pool, a, err.message); } catch { /* in the summary */ }
    }
  }
  return out;
}

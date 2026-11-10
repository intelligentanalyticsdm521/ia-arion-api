// lib/ads/adsActions.js - what the paid-ads screens and ARGUS will call (HH2,
// SCOPE_ARION_PAID_ADS_2026-11-10). NO ROUTE MOUNTS THIS YET: the screens wait for
// Brandon's mockup approval, and the ARGUS kinds (ads.spend / ads.pause, scope s6)
// wait with them. This is the service layer under both, so they only add words.
//
//   linkGoogleAccount     IA's manager account invites the business's Google Ads account;
//                         the connection is stored pending (the owner accepts in Google Ads)
//   refreshLink           reads the link status; pending -> active / refused
//   stateConsent          the consent the business states for sending won jobs to Google
//   setWonJobAction       the "Won job" conversion action id that receives won jobs
//   setDailyCap           the daily cap the owner allows (no cap = nothing can be created)
//   createSearchCampaign  a Search campaign under the cap, created PAUSED, recorded
//   setCampaignRunning    Start / Pause one of this business's campaigns
//
// RULES: the business comes only from the caller (the signed-in business); every
// store read and write names it; a campaign id is looked up in THIS business's rows
// before Google is called; spend starts only on Start; Pause always works.

import sql from 'mssql';
import { digits, inviteClient, linkStatus, createSearchCampaign as gCreate, setCampaignStatus as gStatus, NOT_CONNECTED } from './googleAds.js';

const CONSENT = new Set(['CONSENT_GRANTED', 'CONSENT_DENIED']);

/** The SQL store: every statement names the business (tenant_id = @tenantId). */
export function sqlAdsStore(pool) {
  const q = () => pool.request();
  return {
    async getConnection(tenantId, platform, account) {
      const r = await q().input('tenantId', sql.UniqueIdentifier, tenantId).input('platform', sql.NVarChar(10), platform).input('account', sql.NVarChar(20), account)
        .query(`SELECT id, external_account_id, link_status, daily_cap_cents, conversion_action_id, ad_user_data_consent, ad_personalization_consent
                FROM arion.ads_connection WHERE tenant_id = @tenantId AND platform = @platform AND external_account_id = @account AND removed_at IS NULL`);
      return r.recordset[0] || null;
    },
    async upsertConnection(tenantId, platform, account, fields) {
      await q().input('tenantId', sql.UniqueIdentifier, tenantId).input('platform', sql.NVarChar(10), platform).input('account', sql.NVarChar(20), account)
        .input('status', sql.NVarChar(10), fields.linkStatus).input('ref', sql.NVarChar(200), fields.managerLinkRef || null).input('by', sql.NVarChar(320), fields.by || null)
        .query(`MERGE arion.ads_connection AS t
                USING (SELECT @tenantId AS tenant_id, @platform AS platform, @account AS external_account_id) AS s
                  ON t.tenant_id = @tenantId AND t.tenant_id = s.tenant_id AND t.platform = s.platform AND t.external_account_id = s.external_account_id
                WHEN MATCHED THEN UPDATE SET link_status = @status, manager_link_ref = COALESCE(@ref, t.manager_link_ref), removed_at = NULL,
                  linked_by = COALESCE(@by, t.linked_by), linked_at = CASE WHEN @status = N'active' THEN SYSUTCDATETIME() ELSE t.linked_at END, updated_at = SYSUTCDATETIME()
                WHEN NOT MATCHED THEN INSERT (tenant_id, platform, external_account_id, link_status, manager_link_ref, linked_by)
                  VALUES (@tenantId, @platform, @account, @status, @ref, @by);`);
    },
    async updateConnection(tenantId, platform, account, set) {
      const cols = { daily_cap_cents: sql.BigInt, conversion_action_id: sql.NVarChar(30), ad_user_data_consent: sql.NVarChar(20), ad_personalization_consent: sql.NVarChar(20), consent_stated_by: sql.NVarChar(320), link_status: sql.NVarChar(10) };
      const keys = Object.keys(set).filter((k) => cols[k]);
      if (!keys.length) return 0;
      const req = q().input('tenantId', sql.UniqueIdentifier, tenantId).input('platform', sql.NVarChar(10), platform).input('account', sql.NVarChar(20), account);
      keys.forEach((k, i) => req.input(`v${i}`, cols[k], set[k]));
      const extra = keys.includes('ad_user_data_consent') ? ', consent_stated_at = SYSUTCDATETIME()' : '';
      const r = await req.query(`UPDATE arion.ads_connection SET ${keys.map((k, i) => `${k} = @v${i}`).join(', ')}${extra}, updated_at = SYSUTCDATETIME()
                                 WHERE tenant_id = @tenantId AND platform = @platform AND external_account_id = @account AND removed_at IS NULL`);
      return r.rowsAffected?.[0] || 0;
    },
    async insertCampaign(tenantId, row) {
      const r = await q().input('tenantId', sql.UniqueIdentifier, tenantId).input('platform', sql.NVarChar(10), row.platform).input('kind', sql.NVarChar(20), row.kind)
        .input('account', sql.NVarChar(20), row.account).input('ext', sql.NVarChar(40), row.externalCampaignId || null).input('name', sql.NVarChar(255), row.name)
        .input('budget', sql.BigInt, row.dailyBudgetCents).input('cap', sql.BigInt, row.capCents).input('status', sql.NVarChar(10), row.status).input('by', sql.NVarChar(320), row.allowedBy || null)
        .query(`INSERT INTO arion.ads_campaign (tenant_id, platform, kind, external_account_id, external_campaign_id, name, daily_budget_cents, cap_cents_at_create, status, allowed_by)
                OUTPUT LOWER(CONVERT(NVARCHAR(36), INSERTED.id)) AS id
                VALUES (@tenantId, @platform, @kind, @account, @ext, @name, @budget, @cap, @status, @by)`);
      return r.recordset[0]?.id || null;
    },
    async getCampaign(tenantId, id) {
      const r = await q().input('tenantId', sql.UniqueIdentifier, tenantId).input('id', sql.UniqueIdentifier, id)
        .query(`SELECT id, platform, kind, external_account_id, external_campaign_id, name, daily_budget_cents, status
                FROM arion.ads_campaign WHERE tenant_id = @tenantId AND id = @id`);
      return r.recordset[0] || null;
    },
    async setCampaignStatus(tenantId, id, status) {
      await q().input('tenantId', sql.UniqueIdentifier, tenantId).input('id', sql.UniqueIdentifier, id).input('status', sql.NVarChar(10), status)
        .query(`UPDATE arion.ads_campaign SET status = @status, updated_at = SYSUTCDATETIME() WHERE tenant_id = @tenantId AND id = @id`);
    },
  };
}

const no = (reason) => ({ ok: false, reason });

export async function linkGoogleAccount(cfg, store, { tenantId, customerId, by }, deps = {}) {
  if (!cfg?.connected) return no(NOT_CONNECTED);
  const cid = digits(customerId);
  if (!cid) return no('That is not a Google Ads account number (10 digits).');
  const have = await store.getConnection(tenantId, 'google', cid);
  if (have && have.link_status === 'active') return { ok: true, status: 'active', words: 'This Google Ads account is already connected.' };
  const r = await inviteClient(cfg, cid, deps);
  if (!r.ok) return no(r.reason);
  await store.upsertConnection(tenantId, 'google', cid, { linkStatus: 'pending', managerLinkRef: r.resourceName || null, by });
  return { ok: true, status: 'pending', words: 'Invitation sent. Accept IA in your Google Ads account (Admin > Access and security > Managers).' };
}

const LINK = { ACTIVE: 'active', PENDING: 'pending', REFUSED: 'refused', CANCELED: 'refused', INACTIVE: 'removed' };

export async function refreshLink(cfg, store, { tenantId, customerId }, deps = {}) {
  if (!cfg?.connected) return no(NOT_CONNECTED);
  const cid = digits(customerId);
  const have = cid ? await store.getConnection(tenantId, 'google', cid) : null;
  if (!have) return no('That Google Ads account is not connected to this business.');
  const r = await linkStatus(cfg, cid, deps);
  if (!r.ok) return no(r.reason);
  const status = LINK[r.status] || have.link_status;
  if (status !== have.link_status) await store.upsertConnection(tenantId, 'google', cid, { linkStatus: status });
  return { ok: true, status };
}

export async function stateConsent(store, { tenantId, customerId, adUserData, adPersonalization, by }) {
  if (!CONSENT.has(adUserData) || !CONSENT.has(adPersonalization)) return no('Say yes or no for both: sharing customer data with Google, and personalized ads.');
  const n = await store.updateConnection(tenantId, 'google', digits(customerId), { ad_user_data_consent: adUserData, ad_personalization_consent: adPersonalization, consent_stated_by: by || null });
  return n ? { ok: true } : no('That Google Ads account is not connected to this business.');
}

export async function setWonJobAction(store, { tenantId, customerId, conversionActionId }) {
  const id = String(conversionActionId || '').trim();
  if (!/^\d{1,20}$/.test(id)) return no('That is not a conversion action id (numbers only).');
  const n = await store.updateConnection(tenantId, 'google', digits(customerId), { conversion_action_id: id });
  return n ? { ok: true } : no('That Google Ads account is not connected to this business.');
}

export async function setDailyCap(store, { tenantId, platform = 'google', account, capCents }) {
  const cap = Math.round(Number(capCents));
  if (!Number.isInteger(cap) || cap < 100) return no('The daily cap must be at least $1.');
  const n = await store.updateConnection(tenantId, platform, platform === 'google' ? digits(account) : String(account || ''), { daily_cap_cents: cap });
  return n ? { ok: true } : no('That ad account is not connected to this business.');
}

/** A Search campaign under the business's cap, PAUSED, recorded. Nothing spends until Start. */
export async function createSearchCampaign(cfg, store, { tenantId, customerId, name, dailyBudgetCents, allowedBy }, deps = {}) {
  if (!cfg?.connected) return no(NOT_CONNECTED);
  const cid = digits(customerId);
  const conn = cid ? await store.getConnection(tenantId, 'google', cid) : null;
  if (!conn || conn.link_status !== 'active') return no('Connect this Google Ads account first.');
  const cap = Number(conn.daily_cap_cents);
  if (!Number.isFinite(cap) || cap < 1) return no('Set a daily cap first; no campaign is made without one.');
  const r = await gCreate(cfg, cid, { name, dailyBudgetCents, maxDailyBudgetCents: cap }, deps);
  if (!r.ok) return no(r.reason);
  const results = r.json?.mutateOperationResponses || [];
  const campaignName = results.map((x) => x?.campaignResult?.resourceName).find(Boolean) || '';
  const externalCampaignId = (/campaigns\/(\d+)$/.exec(campaignName) || [])[1] || null;
  const id = await store.insertCampaign(tenantId, { platform: 'google', kind: 'search', account: cid, externalCampaignId, name: String(name).trim(), dailyBudgetCents: Math.round(Number(dailyBudgetCents)), capCents: cap, status: 'paused', allowedBy });
  return { ok: true, id, externalCampaignId, status: 'paused', words: 'Created, paused. Nothing is spent until you press Start.' };
}

/** Start or pause one of THIS business's campaigns (looked up in its own rows first). */
export async function setCampaignRunning(cfg, store, { tenantId, campaignRowId, running }, deps = {}) {
  if (!cfg?.connected) return no(NOT_CONNECTED);
  const c = await store.getCampaign(tenantId, campaignRowId);
  if (!c || c.platform !== 'google' || !c.external_campaign_id) return no('That campaign is not one of this business\'s.');
  const r = await gStatus(cfg, c.external_account_id, c.external_campaign_id, running ? 'ENABLED' : 'PAUSED', deps);
  if (!r.ok) return no(r.reason);
  await store.setCampaignStatus(tenantId, campaignRowId, running ? 'running' : 'paused');
  return { ok: true, status: running ? 'running' : 'paused' };
}

// lib/ads/googleAds.js - Google Ads API client for ARION paid ads (HH2,
// SCOPE_ARION_PAID_ADS_2026-11-10). REST, no SDK.
//
// VENDOR FACTS (read 10 Nov 2026 from developers.google.com, not memory):
//   * Latest API version v26.1 (28 Oct 2026); REST base
//     https://googleads.googleapis.com/v26/customers/{id}/...
//   * Developer tokens were sunset 9 Sep 2026: access levels now belong to the
//     Google Cloud project; a token header is optional and ignored, and a later
//     major version will reject it. So this client NEVER sends developer-token.
//   * login-customer-id = the manager account (IA's MCC) when acting through it.
//   * Linking: the manager creates customerClientLinks (client_customer,
//     status PENDING); the client accepts (CustomerManagerLink status ACTIVE),
//     in the client's own Google Ads account.
//   * Offline conversion uploads (UploadClickConversions) are restricted for
//     new adopters since 15 Jun 2026: won jobs go through the Data Manager API
//     (dataManager.js), not this client.
//
// FAIL CLOSED: with no config every call answers { connected: false, reason }
// and nothing is sent. Every function takes deps.fetch so tests use recorded
// responses. Money from Google is in micros (1,000,000 = one unit of the
// account's currency); we store cents.

const DEFAULT_VERSION = 'v26';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const NOT_CONNECTED = 'Google Ads is not connected yet.';

/** The IA manager-account config from the environment. PURE over env. */
export function googleAdsConfig(env = process.env) {
  const cfg = {
    clientId: (env.GOOGLE_ADS_CLIENT_ID || '').trim(),
    clientSecret: (env.GOOGLE_ADS_CLIENT_SECRET || '').trim(),
    refreshToken: (env.GOOGLE_ADS_REFRESH_TOKEN || '').trim(),
    managerId: digits(env.GOOGLE_ADS_MANAGER_CUSTOMER_ID),
    version: /^v\d+$/.test(String(env.GOOGLE_ADS_API_VERSION || '')) ? env.GOOGLE_ADS_API_VERSION : DEFAULT_VERSION,
  };
  const missing = [];
  if (!cfg.clientId) missing.push('GOOGLE_ADS_CLIENT_ID');
  if (!cfg.clientSecret) missing.push('GOOGLE_ADS_CLIENT_SECRET');
  if (!cfg.refreshToken) missing.push('GOOGLE_ADS_REFRESH_TOKEN');
  if (!cfg.managerId) missing.push('GOOGLE_ADS_MANAGER_CUSTOMER_ID');
  return { ...cfg, connected: missing.length === 0, missing };
}

/** A Google Ads customer id as 10 digits ("123-456-7890" -> "1234567890"), else null. PURE. */
export function digits(v) {
  const d = String(v ?? '').replace(/[\s-]/g, '');
  return /^\d{10}$/.test(d) ? d : null;
}

const microsToCents = (m) => {
  const n = Number(m);
  return Number.isFinite(n) ? Math.round(n / 10000) : 0;
};
export const centsToMicros = (c) => Math.round(Number(c) * 10000);

/** Exchange the manager account's refresh token for an access token. */
export async function accessToken(cfg, deps = {}) {
  if (!cfg?.connected) return { ok: false, reason: NOT_CONNECTED };
  const f = deps.fetch || fetch;
  const body = new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken, grant_type: 'refresh_token' });
  const res = await f(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) return { ok: false, reason: 'Google did not accept the Google Ads sign-in. Reconnect Google Ads.' };
  return { ok: true, token: j.access_token };
}

/** One authorized call. path is under /{version}/. -> { ok, status, json } | { ok: false, reason } */
export async function call(cfg, { method = 'POST', path, body, loginCustomerId = null }, deps = {}) {
  if (!cfg?.connected) return { ok: false, reason: NOT_CONNECTED };
  const t = deps.token ? { ok: true, token: deps.token } : await accessToken(cfg, deps);
  if (!t.ok) return t;
  const f = deps.fetch || fetch;
  const headers = { authorization: `Bearer ${t.token}`, 'content-type': 'application/json' };
  const login = digits(loginCustomerId ?? cfg.managerId);
  if (login) headers['login-customer-id'] = login;
  const res = await f(`https://googleads.googleapis.com/${cfg.version}/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = json?.error?.message || json?.[0]?.error?.message || `Google Ads answered ${res.status}`;
    return { ok: false, status: res.status, reason: String(msg).slice(0, 300), json };
  }
  return { ok: true, status: res.status, json };
}

/** GAQL through searchStream; the stream's batches flattened to rows. */
export async function search(cfg, customerId, query, deps = {}) {
  const cid = digits(customerId);
  if (!cid) return { ok: false, reason: 'That is not a Google Ads account number (10 digits).' };
  const r = await call(cfg, { path: `customers/${cid}/googleAds:searchStream`, body: { query } }, deps);
  if (!r.ok) return r;
  const rows = [];
  for (const batch of Array.isArray(r.json) ? r.json : [r.json]) for (const row of batch?.results || []) rows.push(row);
  return { ok: true, rows };
}

const isoDay = (d) => d.toISOString().slice(0, 10);

/** The nightly results query for [from, to] (YYYY-MM-DD, inclusive). PURE. */
export function resultsQuery(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error('dates must be YYYY-MM-DD');
  return [
    'SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type,',
    'metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value',
    'FROM campaign',
    `WHERE segments.date BETWEEN '${from}' AND '${to}'`,
  ].join(' ');
}

/** searchStream rows -> arion.google_ads_data rows. PURE. */
export function resultRows(rows, { tenantId, siteId, customerId }) {
  const out = [];
  for (const r of rows || []) {
    const day = r?.segments?.date;
    const cid = r?.campaign?.id;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day)) || !cid) continue;
    out.push({
      tenantId, siteId, customerId: digits(customerId), reportDate: day,
      campaignId: String(cid), campaignName: String(r.campaign.name || '').slice(0, 255),
      campaignStatus: String(r.campaign.status || '').slice(0, 20), channelType: String(r.campaign.advertisingChannelType || '').slice(0, 40),
      impressions: Number(r.metrics?.impressions) || 0, clicks: Number(r.metrics?.clicks) || 0,
      costCents: microsToCents(r.metrics?.costMicros), conversions: Number(r.metrics?.conversions) || 0,
      conversionValueCents: Math.round((Number(r.metrics?.conversionsValue) || 0) * 100),
    });
  }
  return out;
}

/** The window a nightly run re-reads: the last `days` full days (Google revises recent days). PURE. */
export function nightlyWindow(now = new Date(), days = 3) {
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  const from = new Date(to.getTime() - (Math.max(1, days) - 1) * 86400000);
  return { from: isoDay(from), to: isoDay(to) };
}

/** Local Services leads (reporting only). PURE. */
export function localServicesQuery(from, to) {
  return [
    'SELECT local_services_lead.id, local_services_lead.lead_type, local_services_lead.lead_status,',
    'local_services_lead.category_id, local_services_lead.service_id, local_services_lead.creation_date_time, local_services_lead.lead_charged',
    'FROM local_services_lead',
    `WHERE local_services_lead.creation_date_time BETWEEN '${from} 00:00:00' AND '${to} 23:59:59'`,
  ].join(' ');
}

/** Local Services lead rows -> counts per day and type (no consumer details are kept). PURE. */
export function localServicesRows(rows) {
  const by = new Map();
  for (const r of rows || []) {
    const l = r?.localServicesLead;
    const day = String(l?.creationDateTime || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const k = `${day}|${l.leadType || 'UNKNOWN'}`;
    const cur = by.get(k) || { reportDate: day, leadType: l.leadType || 'UNKNOWN', leads: 0, charged: 0 };
    cur.leads += 1;
    if (l.leadCharged === true) cur.charged += 1;
    by.set(k, cur);
  }
  return [...by.values()].sort((a, b) => a.reportDate.localeCompare(b.reportDate) || a.leadType.localeCompare(b.leadType));
}

/* ── linking a client account to IA's manager account ─────────────────── */

/** The manager's invitation (customerClientLinks:mutate body). PURE. */
export function linkInvitation(clientCustomerId) {
  const cid = digits(clientCustomerId);
  if (!cid) return { error: 'That is not a Google Ads account number (10 digits).' };
  return { operation: { create: { clientCustomer: `customers/${cid}`, status: 'PENDING' } } };
}

export async function inviteClient(cfg, clientCustomerId, deps = {}) {
  const body = linkInvitation(clientCustomerId);
  if (body.error) return { ok: false, reason: body.error };
  const r = await call(cfg, { path: `customers/${cfg.managerId}/customerClientLinks:mutate`, body, loginCustomerId: cfg.managerId }, deps);
  if (!r.ok) return r;
  const name = r.json?.result?.resourceName || '';
  const m = /customerClientLinks\/(\d+)~(\d+)$/.exec(name);
  return { ok: true, resourceName: name, managerLinkId: m ? m[2] : null };
}

/** Is the link active? (customer_client_link.status from the manager's side) */
export async function linkStatus(cfg, clientCustomerId, deps = {}) {
  const cid = digits(clientCustomerId);
  if (!cid) return { ok: false, reason: 'That is not a Google Ads account number (10 digits).' };
  const r = await search(cfg, cfg.managerId, `SELECT customer_client_link.status, customer_client_link.client_customer FROM customer_client_link WHERE customer_client_link.client_customer = 'customers/${cid}'`, deps);
  if (!r.ok) return r;
  const status = r.rows[0]?.customerClientLink?.status || 'NONE';
  return { ok: true, status };
}

/* ── Search campaigns with a daily cap ─────────────────────────────────── */

/**
 * The operations for a Search campaign with its own daily budget, created
 * PAUSED (nothing spends until the owner presses Start). googleAds:mutate body.
 * input: { name, dailyBudgetCents, maxDailyBudgetCents } (the cap the owner allowed). PURE.
 */
export function searchCampaignOps(customerId, { name, dailyBudgetCents, maxDailyBudgetCents }) {
  const cid = digits(customerId);
  if (!cid) return { error: 'That is not a Google Ads account number (10 digits).' };
  const title = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!title) return { error: 'Name the campaign.' };
  const cents = Math.round(Number(dailyBudgetCents));
  if (!Number.isInteger(cents) || cents < 100) return { error: 'The daily budget must be at least $1.' };
  const cap = Math.round(Number(maxDailyBudgetCents));
  if (!Number.isInteger(cap) || cap < 1) return { error: 'There is no daily budget cap, so nothing is created.' };
  if (cents > cap) return { error: `That is more than your daily cap of $${(cap / 100).toFixed(2)}.` };
  const budget = `customers/${cid}/campaignBudgets/-1`;
  return {
    mutateOperations: [
      { campaignBudgetOperation: { create: { resourceName: budget, name: `${title} budget`, amountMicros: String(centsToMicros(cents)), deliveryMethod: 'STANDARD', explicitlyShared: false } } },
      { campaignOperation: { create: {
        name: title, status: 'PAUSED', advertisingChannelType: 'SEARCH', campaignBudget: budget,
        manualCpc: {}, networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false },
      } } },
    ],
  };
}

/** Pause or start one campaign. PURE. */
export function campaignStatusOps(customerId, campaignId, status) {
  const cid = digits(customerId);
  if (!cid || !/^\d+$/.test(String(campaignId))) return { error: 'That campaign is not one I know.' };
  if (!['PAUSED', 'ENABLED'].includes(status)) return { error: 'A campaign can only be paused or started.' };
  return { operations: [{ update: { resourceName: `customers/${cid}/campaigns/${campaignId}`, status }, updateMask: 'status' }] };
}

/** Change a campaign budget, never above the cap. PURE. */
export function budgetOps(customerId, budgetId, dailyBudgetCents, maxDailyBudgetCents) {
  const cid = digits(customerId);
  const cents = Math.round(Number(dailyBudgetCents));
  const cap = Math.round(Number(maxDailyBudgetCents));
  if (!cid || !/^\d+$/.test(String(budgetId))) return { error: 'That budget is not one I know.' };
  if (!Number.isInteger(cap) || cap < 1) return { error: 'There is no daily budget cap, so nothing is changed.' };
  if (!Number.isInteger(cents) || cents < 100 || cents > cap) return { error: `The daily budget must be between $1 and your cap of $${(cap / 100).toFixed(2)}.` };
  return { operations: [{ update: { resourceName: `customers/${cid}/campaignBudgets/${budgetId}`, amountMicros: String(centsToMicros(cents)) }, updateMask: 'amount_micros' }] };
}

export async function createSearchCampaign(cfg, customerId, input, deps = {}) {
  const body = searchCampaignOps(customerId, input);
  if (body.error) return { ok: false, reason: body.error };
  return call(cfg, { path: `customers/${digits(customerId)}/googleAds:mutate`, body }, deps);
}

export async function setCampaignStatus(cfg, customerId, campaignId, status, deps = {}) {
  const body = campaignStatusOps(customerId, campaignId, status);
  if (body.error) return { ok: false, reason: body.error };
  return call(cfg, { path: `customers/${digits(customerId)}/campaigns:mutate`, body }, deps);
}

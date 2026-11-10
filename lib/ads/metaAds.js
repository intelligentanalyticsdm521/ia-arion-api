// lib/ads/metaAds.js - Meta (Facebook / Instagram) ads results and boosting a
// published post (HH2 phase 2, SCOPE_ARION_PAID_ADS_2026-11-10).
//
// VENDOR FACTS (developers.facebook.com, read 10 Nov 2026):
//   * Marketing API v27.0 released 4 Nov 2026 (v25.0 expires 23 Feb 2027,
//     v24.0 expires 10 Nov 2026). Default v27.0 (lib/metaGraph.js), META_GRAPH_VERSION overrides.
//   * ads_management: "read and manage the Ads account it owns or has been granted
//     access to"; depends on pages_read_engagement and pages_show_list; Business
//     Verification is required for Advanced Access; App Review asks why the app
//     manages ads for other businesses.
//   * A boost = an ad whose creative is an existing Page post:
//     POST /act_{ad_account_id}/adcreatives with object_story_id = {page_id}_{post_id}.
// Campaign, ad set and ad are created PAUSED here; the owner starts them.
// Objective and optimization names below are to be re-checked against the
// v27.0 reference before the first live call (scope: "before go-live").
//
// FAIL CLOSED: no token or no ad account -> { ok: false, reason: NOT_CONNECTED }.

import { metaGraphVersion, metaGraphBase } from '../metaGraph.js';

export const NOT_CONNECTED = 'Facebook and Instagram ads are not connected yet.';

// 5.7: the version is the one platform setting META_GRAPH_VERSION
// (lib/metaGraph.js), the same one every other Graph call in IDA reads.
export function metaAdsConfig(env = process.env) {
  return { version: metaGraphVersion(env), base: metaGraphBase(env) };
}

const actId = (v) => {
  const d = String(v ?? '').replace(/^act_/, '');
  return /^\d{5,20}$/.test(d) ? d : null;
};

async function graph(cfg, { method = 'GET', path, params = {}, token }, deps = {}) {
  if (!token) return { ok: false, reason: NOT_CONNECTED };
  const f = deps.fetch || fetch;
  const url = new URL(`${cfg.base}/${path}`);
  let body;
  if (method === 'GET') for (const [k, v] of Object.entries(params)) url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  else body = new URLSearchParams(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])));
  // The token goes in a header, never in the URL.
  const res = await f(url.toString(), { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: body ? body.toString() : undefined });
  const json = await res.json().catch(() => null);
  if (!res.ok || json?.error) return { ok: false, status: res.status, reason: String(json?.error?.message || `Meta answered ${res.status}`).slice(0, 300) };
  return { ok: true, json };
}

/** Daily results per campaign for [from, to]. */
export async function insights(cfg, { adAccountId, token, from, to }, deps = {}) {
  const act = actId(adAccountId);
  if (!act) return { ok: false, reason: NOT_CONNECTED };
  const r = await graph(cfg, { path: `act_${act}/insights`, token, params: {
    level: 'campaign', time_increment: '1', time_range: { since: from, until: to },
    fields: 'campaign_id,campaign_name,impressions,clicks,spend,date_start',
  } }, deps);
  if (!r.ok) return r;
  return { ok: true, rows: insightRows(r.json?.data || []) };
}

/** Graph insight rows -> { reportDate, campaignId, campaignName, impressions, clicks, costCents }. PURE. */
export function insightRows(data) {
  const out = [];
  for (const d of data || []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d?.date_start)) || !d?.campaign_id) continue;
    out.push({
      reportDate: d.date_start, campaignId: String(d.campaign_id), campaignName: String(d.campaign_name || '').slice(0, 255),
      impressions: Number(d.impressions) || 0, clicks: Number(d.clicks) || 0, costCents: Math.round((Number(d.spend) || 0) * 100),
    });
  }
  return out;
}

/**
 * The four calls that boost one published post, in order, all PAUSED. PURE.
 * input: { pageId, postId, dailyBudgetCents, maxDailyBudgetCents, days, countries: ['US'], name }
 */
export function boostPlan(adAccountId, input) {
  const act = actId(adAccountId);
  if (!act) return { error: NOT_CONNECTED };
  const page = String(input?.pageId || '');
  const post = String(input?.postId || '').replace(new RegExp(`^${page}_`), '');
  if (!/^\d+$/.test(page) || !/^\d+$/.test(post)) return { error: 'That post is not one I can boost.' };
  const cents = Math.round(Number(input.dailyBudgetCents));
  const cap = Math.round(Number(input.maxDailyBudgetCents));
  if (!Number.isInteger(cap) || cap < 1) return { error: 'There is no daily budget cap, so nothing is created.' };
  if (!Number.isInteger(cents) || cents < 100 || cents > cap) return { error: `The daily budget must be between $1 and your cap of $${(cap / 100).toFixed(2)}.` };
  const days = Math.round(Number(input.days));
  if (!Number.isInteger(days) || days < 1 || days > 30) return { error: 'A boost runs 1 to 30 days.' };
  const countries = (Array.isArray(input.countries) && input.countries.length ? input.countries : ['US']).filter((c) => /^[A-Z]{2}$/.test(c));
  const name = String(input.name || 'Boosted post').replace(/\s+/g, ' ').trim().slice(0, 100);
  return {
    steps: [
      { key: 'campaign', path: `act_${act}/campaigns`, params: { name, objective: 'OUTCOME_ENGAGEMENT', status: 'PAUSED', special_ad_categories: [] } },
      { key: 'adset', path: `act_${act}/adsets`, params: { name, campaign_id: '{campaign}', status: 'PAUSED', daily_budget: String(cents), billing_event: 'IMPRESSIONS', optimization_goal: 'POST_ENGAGEMENT', targeting: { geo_locations: { countries } }, end_time_days: days } },
      { key: 'creative', path: `act_${act}/adcreatives`, params: { name, object_story_id: `${page}_${post}` } },
      { key: 'ad', path: `act_${act}/ads`, params: { name, adset_id: '{adset}', creative: { creative_id: '{creative}' }, status: 'PAUSED' } },
    ],
  };
}

const fill = (v, ids) => (typeof v === 'string' ? v.replace(/\{(campaign|adset|creative)\}/g, (_, k) => ids[k] || '') : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, ids)])) : v);

/** Run a boost plan; stops at the first failure and says which step. */
export async function boostPost(cfg, { adAccountId, token, ...input }, deps = {}) {
  const plan = boostPlan(adAccountId, input);
  if (plan.error) return { ok: false, reason: plan.error };
  const now = deps.now ? deps.now() : Date.now();
  const ids = {};
  for (const s of plan.steps) {
    const params = fill({ ...s.params }, ids);
    if (params.end_time_days) { params.end_time = new Date(now + params.end_time_days * 86400000).toISOString(); delete params.end_time_days; }
    const r = await graph(cfg, { method: 'POST', path: s.path, token, params }, deps);
    if (!r.ok) return { ok: false, step: s.key, created: ids, reason: r.reason };
    ids[s.key] = String(r.json?.id || '');
  }
  return { ok: true, created: ids, status: 'PAUSED' };
}

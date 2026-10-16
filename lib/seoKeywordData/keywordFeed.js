// lib/seoKeywordData/keywordFeed.js - keyword data from the data feed
// (DataForSEO Keywords Data, Google Ads search volume; Brandon, 10 and 11 Oct
// 2026), purpose 'keyword_data': search volume, price per click and
// competition for up to 1,000 keywords in one task, $0.06 a task (scope
// section 4; lib/serpFeed.js FEED_PRICES_USD.keyword_volume_task).
//
// Through lib/seoFeedLive.js buyLive: with the account not set up nothing is
// called (feed_not_configured), and the cost row is written BEFORE the answer
// is used.

import { buyLive } from '../seoFeedLive.js';
import { priceUsd } from '../serpFeed.js';
import { keywordDifficulty } from './difficulty.js';

export const KEYWORD_DATA_ENDPOINT = '/v3/keywords_data/google_ads/search_volume/live';
/** Keywords one task carries at most. */
export const KEYWORDS_PER_TASK = 1000;
/** The provider takes a keyword of at most 80 characters and 10 words. */
export const MAX_KEYWORD_CHARS = 80;
export const MAX_KEYWORD_WORDS = 10;
/** The country a keyword is asked for when it names no place. */
export const DEFAULT_LOCATION_CODE = 2840;

/** Can the provider take this keyword? Pure. */
export function acceptableKeyword(k) {
  const s = String(k || '').trim();
  if (!s || s.length > MAX_KEYWORD_CHARS) return false;
  if (s.split(/\s+/).length > MAX_KEYWORD_WORDS) return false;
  return !/[!@%^()={};~`<>?\\|]/.test(s);
}

/** The place fields of a task: '' = the United States, else the place name. Pure. */
export function placeFields(placeKey) {
  const name = String(placeKey || '').split(',').map((s) => s.trim()).filter(Boolean).join(',');
  return name ? { location_name: name } : { location_code: DEFAULT_LOCATION_CODE };
}

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** One result row -> our row. Pure. */
export function parseKeywordRow(r) {
  const ci = num(r?.competition_index);
  const volume = num(r?.search_volume);
  const cpc = num(r?.cpc);
  const monthly = Array.isArray(r?.monthly_searches)
    ? r.monthly_searches
      .filter((m) => m && m.year && m.month)
      .map((m) => ({ ym: `${m.year}-${String(m.month).padStart(2, '0')}`, searches: num(m.search_volume) }))
      .sort((a, b) => a.ym.localeCompare(b.ym))
    : null;
  return {
    keyword: String(r?.keyword || '').trim(),
    searchVolume: volume == null ? null : Math.round(volume),
    cpc: cpc == null ? null : Math.round(cpc * 100) / 100,
    competition: ci == null ? null : Math.max(0, Math.min(1, ci / 100)),
    competitionIndex: ci,
    competitionLevel: r?.competition ? String(r.competition).toUpperCase().slice(0, 10) : null,
    difficulty: keywordDifficulty({ competitionIndex: ci, cpc, searchVolume: volume }),
    monthly,
  };
}

/**
 * Buy keyword data for up to 1,000 keywords in one place. Answers
 * { ok: true, rows, usd, costId } or { ok: false, code, message }.
 * @param {{ keywords: string[], placeKey, languageCode, tenantId, siteId }} spec
 * @param {{ env, fetchImpl, recordCost, log }} deps
 */
export async function buyKeywordData(spec, deps = {}) {
  const keywords = [...new Set((spec?.keywords || []).map((k) => String(k || '').trim()).filter(acceptableKeyword))].slice(0, KEYWORDS_PER_TASK);
  if (!keywords.length) return { ok: false, code: 'bad_request', message: 'No keyword the data feed can look up.' };
  const got = await buyLive({
    endpoint: KEYWORD_DATA_ENDPOINT,
    purpose: 'keyword_data',
    tenantId: spec.tenantId,
    siteId: spec.siteId,
    body: { keywords, language_code: spec.languageCode || 'en', ...placeFields(spec.placeKey) },
    usdFor: () => priceUsd('keyword_volume_task', 1),
  }, deps);
  if (!got.ok) return got;
  return { ok: true, rows: got.results.map(parseKeywordRow).filter((r) => r.keyword), asked: keywords, usd: got.usd, costId: got.costId };
}

export default { KEYWORD_DATA_ENDPOINT, KEYWORDS_PER_TASK, DEFAULT_LOCATION_CODE, acceptableKeyword, placeFields, parseKeywordRow, buyKeywordData };

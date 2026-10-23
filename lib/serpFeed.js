// lib/serpFeed.js — THE data feed adapter for our own rank checks (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3, 4 and 5.2;
// Brandon's decisions of 10 and 11 Oct 2026: the provider is DataForSEO).
//
// ONE FILE, TWO HOMES. arion-func's rank-check timer (src/shared/serpFeed.js)
// runs a BYTE-IDENTICAL copy of this file, because arion-func cannot import
// arion-api. test/seo-feed-copies.test.mjs in arion-func compares the two when
// both checkouts are present. Change this file, then copy it there unchanged.
// That is why this file imports nothing but its sibling configHealth.js (pure,
// present beside it in both homes): the database, the cost writer and fetch
// are handed in.
//
// SETTINGS (never in code):
//   DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD  the account (the vault, then the
//                                          App Service settings)
//   DATAFORSEO_BASE                        https://sandbox.dataforseo.com on
//                                          dev (free, sample answers); the
//                                          production base only from the App
//                                          Service settings
// With any of the three missing, every call answers feed_not_configured
// WITHOUT a network call. The three are REQUIRED in production: an absent or
// unresolved one ("@Microsoft.KeyVault(" text left by App Service) is said at
// error level, naming the setting, at most hourly (configHealth.js reportSkip;
// 23 Oct 2026: the account sat unresolved on arion-func for six months and the
// runs only said "not switched on yet").
//
// HOW A CHECK IS BOUGHT (the standard queue, the price scope section 4 uses):
//   postSerpTask  POST /v3/serp/{google|bing}/{organic|maps}/task_post. This is
//                 the call that costs money. When the provider accepts the task,
//                 the cost row (arion.seo_feed_cost, through deps.recordCost) is
//                 written BEFORE the task id is handed back; if that write fails
//                 the task id is never handed back, so nothing bought goes
//                 unrecorded into use. A request the provider refuses, or that
//                 never arrives, answers a plain error and records nothing.
//   getSerpTask   GET  /v3/serp/{...}/task_get/advanced/{id}. Free. Answers
//                 pending (still in the provider's queue), done (with the
//                 parsed result) or failed.
// The price is ours, from FEED_PRICES_USD (scope section 4), not the
// provider's answer; a difference is logged so the table can be corrected.

import { reportSkip, usableValue } from './configHealth.js';

/** The provider's name on every cost row. */
export const FEED_PROVIDER = 'dataforseo';

/** The plain sentence every screen and log shows while the account is not set up. */
export const FEED_NOT_CONFIGURED_MESSAGE = 'Rank checks are not switched on yet: the data feed account is not set up.';

/**
 * List prices (scope section 4, read 9 and 10 Oct 2026), in US dollars.
 *   serp_page            Google or Bing results, standard queue, per page of 10
 *   ai_page              an AI results page, per page
 *   maps_page            Google Maps results, standard queue, per 100 results
 *   backlinks_request    one backlinks request (rows are extra; run 3)
 *   keyword_volume_task  one keyword volume task of up to 1,000 keywords (run 3)
 *   web_search_request   one web search of pages that name a business (the
 *                        mention finder; rows are extra, $0.000036 each)
 *   business_info_live   one Google My Business Info lookup, live (a place's
 *                        coordinates from its place id; lib/seoOwn/locationCoords.js)
 */
export const FEED_PRICES_USD = Object.freeze({
  serp_page: 0.0006,
  ai_page: 0.0012,
  maps_page: 0.0006,
  backlinks_request: 0.024,
  keyword_volume_task: 0.06,
  web_search_request: 0.024,
  business_info_live: 0.0054,
});

/** What a cost row may say it was for (CHECK CK_seo_feed_cost_purpose, migrations 081, 093, 096 and 098).
 *  'page_read' = the fallback page reader (lib/youContents.js), never bought through this feed.
 *  'location_coords' = a business location's coordinates from its place id (lib/seoOwn/locationCoords.js). */
export const FEED_PURPOSES = Object.freeze(['rank', 'local_rank', 'ai', 'backlinks', 'keyword_data', 'mentions', 'page_read', 'location_coords']);

/** Dollars for `units` of one price kind, rounded to the cost column's six places. */
export function priceUsd(kind, units = 1) {
  const each = FEED_PRICES_USD[kind];
  if (each === undefined) throw new Error(`no price for "${kind}"`);
  const n = Number(units);
  if (!Number.isFinite(n) || n < 0) throw new Error(`units must be zero or more (got ${units})`);
  return Math.round(each * n * 1e6) / 1e6;
}

/**
 * The engines our rank checks read (arion.seo_position.engine). google_local
 * is the local map results for a keyword in a place (scope section 3, Local
 * rank), pulled with the place's coordinates when we know them.
 */
export const FEED_ENGINES = Object.freeze({
  google_desktop: Object.freeze({ se: 'google', type: 'organic', device: 'desktop', priceKind: 'serp_page', perUnit: 10, purpose: 'rank' }),
  google_mobile: Object.freeze({ se: 'google', type: 'organic', device: 'mobile', priceKind: 'serp_page', perUnit: 10, purpose: 'rank' }),
  bing_desktop: Object.freeze({ se: 'bing', type: 'organic', device: 'desktop', priceKind: 'serp_page', perUnit: 10, purpose: 'rank' }),
  bing_mobile: Object.freeze({ se: 'bing', type: 'organic', device: 'mobile', priceKind: 'serp_page', perUnit: 10, purpose: 'rank' }),
  google_local: Object.freeze({ se: 'google', type: 'maps', device: 'desktop', priceKind: 'maps_page', perUnit: 100, purpose: 'local_rank' }),
});

/** How deep a check reads: top 10 or top 30 (scope section 4), 20 on the map. */
export const FEED_DEPTHS = Object.freeze([10, 30]);
export const LOCAL_DEPTH = 20;

/** How many price units one check of `engine` at `depth` costs. */
export function unitsFor(engine, depth) {
  const spec = FEED_ENGINES[engine];
  if (!spec) throw new Error(`unknown engine "${engine}"`);
  return Math.max(1, Math.ceil(Number(depth) / spec.perUnit));
}

/** Dollars one check of `engine` at `depth` costs. */
export function checkPriceUsd(engine, depth) {
  return priceUsd(FEED_ENGINES[engine].priceKind, unitsFor(engine, depth));
}

/** The account settings, or why they are not there. Never returns the password in a message. */
export function feedConfig(env = process.env) {
  const login = usableValue(env.DATAFORSEO_LOGIN);
  const password = usableValue(env.DATAFORSEO_PASSWORD) ? String(env.DATAFORSEO_PASSWORD) : '';
  const base = usableValue(env.DATAFORSEO_BASE).replace(/\/+$/, '');
  if (!login || !password || !base) {
    for (const [name, v] of [['DATAFORSEO_LOGIN', login], ['DATAFORSEO_PASSWORD', password], ['DATAFORSEO_BASE', base]]) {
      if (!v) reportSkip(name, FEED_SKIPPED, { env });
    }
    return { ok: false, code: 'feed_not_configured', message: FEED_NOT_CONFIGURED_MESSAGE };
  }
  if (!/^https:\/\/[^/\s]+$/i.test(base)) {
    reportSkip('DATAFORSEO_BASE', `${FEED_SKIPPED} (it must be an https address with no path)`, { env });
    return { ok: false, code: 'feed_not_configured', message: `${FEED_NOT_CONFIGURED_MESSAGE} (DATAFORSEO_BASE must be an https address with no path)` };
  }
  return { ok: true, login, password, base };
}

const FEED_SKIPPED = 'the data feed bought and read nothing (rank checks, AI answers, map grid, links, keyword data, mentions)';

const notConfigured = (cfg) => ({ ok: false, code: cfg.code, message: cfg.message });

/**
 * A place in the provider's words. The provider takes a place name such as
 * "Des Moines,Iowa,United States" (commas, no spaces after them), a country
 * code, or coordinates.
 *   { coordinates: { lat, lng } }  -> location_coordinate on the map
 *                                     ("lat,lng,15z"); ordinary results use the
 *                                     place name (or the country) instead
 *   { name: 'City, State, Country' } -> location_name
 *   { code: 2840 }                    -> location_code
 */
export function locationFields(engine, place = {}) {
  const spec = FEED_ENGINES[engine];
  const lat = Number(place?.coordinates?.lat);
  const lng = Number(place?.coordinates?.lng);
  const hasCoords = place?.coordinates && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const name = String(place?.name || '').split(',').map((s) => s.trim()).filter(Boolean).join(',');
  if (spec.type === 'maps' && hasCoords) return { location_coordinate: `${lat.toFixed(7).replace(/\.?0+$/, '')},${lng.toFixed(7).replace(/\.?0+$/, '')},15z` };
  if (name) return { location_name: name };
  if (Number.isInteger(Number(place?.code)) && Number(place.code) > 0) return { location_code: Number(place.code) };
  return null;
}

/** The task body one check sends. Pure. */
export function buildTaskBody({ engine, keyword, place, depth, languageCode = 'en', tag = null, extra = null }) {
  const spec = FEED_ENGINES[engine];
  if (!spec) throw new Error(`unknown engine "${engine}"`);
  const kw = String(keyword || '').trim();
  if (!kw) throw new Error('a keyword is required');
  const loc = locationFields(engine, place);
  if (!loc) throw new Error('a place is required (a name, a country code or coordinates)');
  const d = spec.type === 'maps' ? LOCAL_DEPTH : Number(depth);
  if (spec.type !== 'maps' && !FEED_DEPTHS.includes(d)) throw new Error(`depth must be one of ${FEED_DEPTHS.join(', ')} (got ${depth})`);
  const body = { keyword: kw, language_code: languageCode || 'en', device: spec.device, depth: d, ...loc };
  if (spec.device === 'mobile') body.os = 'android';
  if (tag) body.tag = String(tag).slice(0, 255);
  return { ...body, ...(extra && typeof extra === 'object' ? extra : {}) };
}

function authHeader(cfg) {
  return `Basic ${Buffer.from(`${cfg.login}:${cfg.password}`).toString('base64')}`;
}

async function callFeed(cfg, method, path, body, { fetchImpl = globalThis.fetch, timeoutMs = 30_000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${cfg.base}${path}`, {
      method,
      headers: { Authorization: authHeader(cfg), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    return { ok: false, code: 'feed_unreachable', message: `The data feed could not be reached (${err?.name === 'AbortError' ? 'no answer in time' : err?.message || 'network error'}).` };
  } finally {
    clearTimeout(timer);
  }
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (!res.ok) {
    const said = json?.status_message ? `: ${json.status_message}` : '';
    return { ok: false, code: 'feed_http_error', status: res.status, message: `The data feed answered HTTP ${res.status}${said}.` };
  }
  if (!json || json.status_code !== 20000) {
    return { ok: false, code: 'feed_refused', status: res.status, message: `The data feed refused the request${json?.status_message ? `: ${json.status_message}` : ''}.` };
  }
  return { ok: true, json };
}

/**
 * Buy one check. Answers { ok: true, taskId, costId, endpoint, units, usd } or
 * { ok: false, code, message }.
 *
 * @param {object} spec  { engine, keyword, place, depth, languageCode, tenantId, siteId,
 *                         purpose?, priceKind?, extra?, tag? }
 *                       purpose / priceKind / extra let another runner (the AI
 *                       check) buy a page of the same kind at its own price.
 * @param {object} deps  { env, fetchImpl, recordCost(row) -> costId, log }
 */
export async function postSerpTask(spec, deps = {}) {
  const cfg = feedConfig(deps.env || process.env);
  if (!cfg.ok) return notConfigured(cfg);
  if (typeof deps.recordCost !== 'function') throw new Error('postSerpTask needs deps.recordCost: every check records its cost first');
  const engineSpec = FEED_ENGINES[spec?.engine];
  if (!engineSpec) return { ok: false, code: 'bad_request', message: `Unknown engine "${spec?.engine}".` };
  const purpose = spec.purpose || engineSpec.purpose;
  if (!FEED_PURPOSES.includes(purpose)) return { ok: false, code: 'bad_request', message: `Unknown purpose "${purpose}".` };
  let body;
  try {
    body = buildTaskBody(spec);
  } catch (err) {
    return { ok: false, code: 'bad_request', message: `The check was not sent: ${err.message}.` };
  }
  const priceKind = spec.priceKind || engineSpec.priceKind;
  const units = spec.priceKind ? 1 : unitsFor(spec.engine, body.depth);
  const usd = priceUsd(priceKind, units);
  const endpoint = `/v3/serp/${engineSpec.se}/${engineSpec.type}/task_post`;

  const answer = await callFeed(cfg, 'POST', endpoint, [body], deps);
  if (!answer.ok) return answer;
  const task = Array.isArray(answer.json.tasks) ? answer.json.tasks[0] : null;
  if (!task || task.status_code !== 20100 || !task.id) {
    return { ok: false, code: 'feed_task_refused', message: `The data feed did not take the check${task?.status_message ? `: ${task.status_message}` : ''}.` };
  }

  // THE COST ROW FIRST: the task id is handed back only after it is recorded.
  let costId;
  try {
    costId = await deps.recordCost({
      provider: FEED_PROVIDER, endpoint, purpose, units, usd,
      requestRef: String(task.id), tenantId: spec.tenantId, siteId: spec.siteId,
    });
  } catch (err) {
    return { ok: false, code: 'cost_not_recorded', taskId: null, message: `The check was bought but its cost could not be recorded, so it will not be used (${err.message}).` };
  }
  const said = Number(task.cost);
  if (Number.isFinite(said) && Math.abs(said - usd) > 1e-6) {
    deps.log?.(`[serpFeed] the provider priced ${endpoint} at $${said} where our table says $${usd}; recorded our table's price`);
  }
  return { ok: true, taskId: String(task.id), costId, endpoint, units, usd, purpose };
}

/** The provider's "still working on it" answers for a task. */
const PENDING_CODES = new Set([40601, 40602]);
/** The provider found no results at all for the search: a finished check with nothing in it. */
const NO_RESULTS_CODE = 40102;

/**
 * Collect one check. Free. Answers
 *   { ok: true, state: 'pending' }
 *   { ok: true, state: 'done', result }   result = the provider's result object (or null: no results)
 *   { ok: true, state: 'failed', message }
 *   { ok: false, code, message }          could not ask (not configured, unreachable)
 */
export async function getSerpTask(engine, taskId, deps = {}) {
  const cfg = feedConfig(deps.env || process.env);
  if (!cfg.ok) return notConfigured(cfg);
  const spec = FEED_ENGINES[engine];
  if (!spec) return { ok: false, code: 'bad_request', message: `Unknown engine "${engine}".` };
  const id = String(taskId || '');
  if (!/^[0-9a-z-]{8,64}$/i.test(id)) return { ok: false, code: 'bad_request', message: 'That is not a task id the data feed gave.' };
  const answer = await callFeed(cfg, 'GET', `/v3/serp/${spec.se}/${spec.type}/task_get/advanced/${id}`, undefined, deps);
  if (!answer.ok) return answer;
  const task = Array.isArray(answer.json.tasks) ? answer.json.tasks[0] : null;
  if (!task) return { ok: true, state: 'failed', message: 'The data feed answered without the check.' };
  if (PENDING_CODES.has(task.status_code)) return { ok: true, state: 'pending' };
  if (task.status_code === NO_RESULTS_CODE) return { ok: true, state: 'done', result: null };
  if (task.status_code !== 20000) return { ok: true, state: 'failed', message: `The data feed could not finish the check: ${task.status_message || task.status_code}.` };
  const result = Array.isArray(task.result) ? task.result[0] || null : null;
  return { ok: true, state: 'done', result };
}

/** "https://www.Example.com/x" or "www.example.com" -> "example.com". */
export function bareHost(value) {
  let s = String(value || '').trim().toLowerCase();
  if (!s) return '';
  s = s.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].split('@').pop().split(':')[0];
  return s.replace(/^www\./, '').replace(/\.$/, '');
}

/** Is `host` the site `domain` or one of its subdomains? */
export function sameSite(host, domain) {
  const h = bareHost(host);
  const d = bareHost(domain);
  if (!h || !d) return false;
  return h === d || h.endsWith(`.${d}`);
}

const NOT_A_FEATURE = new Set(['organic', 'paid']);

/**
 * One results page, read for one site and its competitors. Pure.
 * Organic: the position is the result's place among the ordinary results
 * (rank_group of type 'organic'), the first one on the site. Maps: the
 * listing's place on the map (matched by Google place id, else website).
 *
 * @returns {{ position: number|null, landingUrl: string|null, serpFeatures: string[],
 *             competitors: Record<string, {position: number|null, landingUrl: string|null}>,
 *             itemsRead: number }}
 */
export function parseSerpResult(engine, result, { domain, placeId = null, competitors = [] } = {}) {
  const spec = FEED_ENGINES[engine];
  if (!spec) throw new Error(`unknown engine "${engine}"`);
  const items = Array.isArray(result?.items) ? result.items : [];
  const wantType = spec.type === 'maps' ? 'maps_search' : 'organic';
  const ranked = items.filter((it) => it && it.type === wantType);
  const types = Array.isArray(result?.item_types) ? result.item_types : [...new Set(items.map((it) => it?.type).filter(Boolean))];
  const features = [...new Set(types.map(String))].filter((t) => !NOT_A_FEATURE.has(t) && t !== 'maps_search');
  if (spec.type === 'organic' && ranked.some((it) => it.is_featured_snippet === true) && !features.includes('featured_snippet')) features.push('featured_snippet');

  const posOf = (it) => {
    const n = Number(it?.rank_group);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const hostOf = (it) => it?.domain || it?.url || '';
  const find = (d, pid) => ranked.find((it) => (pid && it.place_id && String(it.place_id) === String(pid)) || sameSite(hostOf(it), d));

  const own = find(domain, placeId);
  const out = {
    position: own ? posOf(own) : null,
    landingUrl: own && own.url ? String(own.url).slice(0, 1000) : null,
    serpFeatures: features,
    competitors: {},
    itemsRead: ranked.length,
  };
  for (const c of competitors) {
    const key = bareHost(c);
    if (!key || out.competitors[key]) continue;
    const hit = find(key, null);
    out.competitors[key] = { position: hit ? posOf(hit) : null, landingUrl: hit && hit.url ? String(hit.url).slice(0, 1000) : null };
  }
  return out;
}

export default {
  FEED_PROVIDER, FEED_NOT_CONFIGURED_MESSAGE, FEED_PRICES_USD, FEED_PURPOSES, FEED_ENGINES, FEED_DEPTHS, LOCAL_DEPTH,
  priceUsd, unitsFor, checkPriceUsd, feedConfig, locationFields, buildTaskBody, postSerpTask, getSerpTask,
  bareHost, sameSite, parseSerpResult,
};

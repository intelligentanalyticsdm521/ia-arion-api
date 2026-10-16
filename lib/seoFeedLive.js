// lib/seoFeedLive.js - one LIVE call to the data feed (DataForSEO) for the
// link checks (lib/seoLinks) and the keyword data (lib/seoKeywordData): a
// call that is bought and answered in one request.
//
// THE ONE ADAPTER. The account settings, the provider's name, the price table
// and the purposes a cost row may name all come from lib/serpFeed.js
// (feedConfig, FEED_PROVIDER, priceUsd, FEED_PURPOSES). serpFeed.js exports no
// call for an address other than its results pages, and this run may only CALL
// it, so the request itself is made here, as lib/seoAi/aiFeed.js does for the
// AI answers. With the account not set up (DATAFORSEO_LOGIN, _PASSWORD or
// _BASE missing) this answers feed_not_configured WITHOUT a network call.
//
// THE COST ROW FIRST. buyLive hands back what was bought only after
// deps.recordCost has written its arion.seo_feed_cost row. If that write fails
// the answer is dropped (code cost_not_recorded). A request the provider
// refuses, or that never arrives, records nothing.
//
// THE PRICE ON THE ROW is never less than what was charged: the larger of our
// own reckoning (from serpFeed's table, scope section 4) and the provider's own
// figure for the task, when it gives one.

import { feedConfig, FEED_PROVIDER, FEED_PURPOSES } from './serpFeed.js';

function authHeader(cfg) {
  return `Basic ${Buffer.from(`${cfg.login}:${cfg.password}`).toString('base64')}`;
}

async function call(cfg, path, body, { fetchImpl = globalThis.fetch, timeoutMs = 60_000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${cfg.base}${path}`, {
      method: 'POST',
      headers: { Authorization: authHeader(cfg), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    return { ok: false, code: 'feed_unreachable', message: `The data feed could not be reached (${err?.name === 'AbortError' ? 'no answer in time' : err?.message || 'network error'}).` };
  } finally {
    clearTimeout(timer);
  }
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (!res.ok) return { ok: false, code: 'feed_http_error', status: res.status, message: `The data feed answered HTTP ${res.status}${json?.status_message ? `: ${json.status_message}` : ''}.` };
  if (!json || json.status_code !== 20000) return { ok: false, code: 'feed_refused', message: `The data feed refused the request${json?.status_message ? `: ${json.status_message}` : ''}.` };
  return { ok: true, json };
}

const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6;

/**
 * Buy one live answer. Answers { ok: true, result, results, task, costId, usd, endpoint }
 * (result = the first result object; results = every one, as keyword data
 * answers one per keyword)
 * or { ok: false, code, message }.
 *
 * @param {object} spec  { endpoint, body, purpose, tenantId, siteId, usdFor(task) -> number, units? }
 *                       usdFor is our own price for the task as answered (it
 *                       may count the rows the answer carries).
 * @param {object} deps  { env, fetchImpl, recordCost(row) -> costId, log }
 */
export async function buyLive(spec, deps = {}) {
  const cfg = feedConfig(deps.env || process.env);
  if (!cfg.ok) return { ok: false, code: cfg.code, message: cfg.message };
  if (typeof deps.recordCost !== 'function') throw new Error('buyLive needs deps.recordCost: every call records its cost first');
  if (!FEED_PURPOSES.includes(spec?.purpose)) return { ok: false, code: 'bad_request', message: `Unknown purpose "${spec?.purpose}".` };
  if (!/^\/v3\/[a-z0-9_/]+\/live$/.test(String(spec.endpoint || ''))) return { ok: false, code: 'bad_request', message: 'That is not a live address of the data feed.' };
  const answer = await call(cfg, spec.endpoint, [spec.body], deps);
  if (!answer.ok) return answer;
  const task = Array.isArray(answer.json.tasks) ? answer.json.tasks[0] : null;
  if (!task || task.status_code !== 20000) {
    return { ok: false, code: 'feed_task_refused', message: `The data feed did not answer${task?.status_message ? `: ${task.status_message}` : ''}.` };
  }
  const ours = round6(typeof spec.usdFor === 'function' ? spec.usdFor(task) : 0);
  const said = Number(task.cost);
  const usd = Number.isFinite(said) && said > ours ? round6(said) : ours;
  if (Number.isFinite(said) && Math.abs(said - ours) > 1e-6) {
    deps.log?.(`[seoFeedLive] the provider priced ${spec.endpoint} at $${said} where our reckoning says $${ours}; recorded $${usd}`);
  }
  let costId;
  try {
    costId = await deps.recordCost({
      provider: FEED_PROVIDER, endpoint: spec.endpoint, purpose: spec.purpose, units: Number.isInteger(spec.units) ? spec.units : 1, usd,
      requestRef: task.id ? String(task.id) : null, tenantId: spec.tenantId, siteId: spec.siteId,
    });
  } catch (err) {
    return { ok: false, code: 'cost_not_recorded', message: `The call was bought but its cost could not be recorded, so it will not be used (${err.message}).` };
  }
  const results = Array.isArray(task.result) ? task.result : [];
  return { ok: true, result: results[0] || null, results, task, costId, usd, endpoint: spec.endpoint };
}

export default { buyLive };

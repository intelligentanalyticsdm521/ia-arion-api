// lib/seoAi/aiFeed.js — how the AI answer runner asks each engine, through
// the one data feed account (DataForSEO; Brandon, 10 and 11 Oct 2026).
//
//   google_ai_overview  an ordinary Google results page for the prompt, in
//                       the standard queue (/v3/serp/google/organic/task_post,
//                       body from lib/serpFeed.js buildTaskBody) with
//                       load_async_ai_overview: true so an AI Overview Google
//                       loads a moment late is still read; collected later,
//                       free, through serpFeed's getSerpTask. See
//                       lib/seoAi/citations.js for what the plain pull carries.
//                       It is posted here, not through postSerpTask, because
//                       its price is the results page PLUS the AI Overview
//                       fee (AI_OVERVIEW_USD) and postSerpTask records only
//                       its own table's price.
//   google_ai_mode      Google AI Mode for the prompt: the same queue, its own
//                       address (/v3/serp/google/ai_mode/task_post, then
//                       task_get/advanced), not one of serpFeed's engines, so it
//                       is asked here with serpFeed's account settings.
//   chatgpt, gemini,    the provider's AI answers with web search on, so the
//   claude              answer carries its sources
//                       (/v3/ai_optimization/{chat_gpt|gemini|claude}/llm_responses/live).
//                       The provider answers these with citations, so the
//                       engines' own accounts are not needed (scope section 3:
//                       "through the feed's LLM pages or their APIs").
//
// MONEY RULES. With the account not set up (DATAFORSEO_LOGIN, _PASSWORD or
// _BASE missing) every function answers { ok: false, code:
// 'feed_not_configured' } WITHOUT a network call (serpFeed.feedConfig decides).
// The base comes from the settings only (the sandbox on dev). Every bought
// call writes its arion.seo_feed_cost row (purpose 'ai') through
// deps.recordCost BEFORE anything it bought is handed back; if that write
// fails, what was bought is not used. A refused or unreachable call records
// nothing.
//
// PRICES. AI Mode is priced from serpFeed's table (scope section 4: ai_page,
// $0.0012). The AI Overview check is a Google results page (serp_page,
// $0.0006) plus the provider's load_async_ai_overview fee ($0.002, refunded
// when no AI Overview is found): AI_OVERVIEW_USD = $0.0026, recorded in full
// (the refund is not known when the row is written, so the row never says
// less than was charged). The AI answers are priced by the provider per answer
// (a task fee plus the model's own charge, which is not known before the
// answer), so the cost row carries the provider's own figure for that answer,
// and LIVE_ESTIMATE_USD (never less) when the provider gives none.

import { feedConfig, FEED_PROVIDER, priceUsd, buildTaskBody, getSerpTask } from '../serpFeed.js';

/** The provider's fee for load_async_ai_overview on one results page (refunded when there is no AI Overview). */
export const AI_OVERVIEW_ASYNC_USD = 0.002;
/** One AI Overview check: a Google results page plus the AI Overview fee. */
export const AI_OVERVIEW_USD = Math.round((priceUsd('serp_page', 1) + AI_OVERVIEW_ASYNC_USD) * 1e6) / 1e6;
/** What one live AI answer is reckoned at before the provider says (a task fee and the model's charge). */
export const LIVE_ESTIMATE_USD = 0.02;

/** The engines asked through the queue (bought now, collected on a later run). */
export const QUEUED_ENGINES = Object.freeze(['google_ai_overview', 'google_ai_mode']);
/** The engines asked live (bought and answered in one call). */
export const LIVE_ENGINES = Object.freeze(['chatgpt', 'gemini', 'claude']);

const LLM_PLATFORM = Object.freeze({ chatgpt: 'chat_gpt', gemini: 'gemini', claude: 'claude' });
/** Live AI endpoints that refuse web_search_country_iso_code. */
export const NO_COUNTRY_FIELD = new Set(['gemini']);
/** The model each AI answer is asked of; a setting can change it (the provider lists models with web search). */
// Gemini default: the feed dropped gemini-2.5-flash from its model list on 5 Dec 2026 ("Invalid Field: 'model_name'", 30 of 30 runs).
// Valid ids come from GET /v3/ai_optimization/gemini/llm_responses/models.
const DEFAULT_MODELS = Object.freeze({ chatgpt: 'gpt-4o-mini', gemini: 'gemini-3.1-flash-lite', claude: 'claude-haiku-4-5' });
const MODEL_SETTING = Object.freeze({ chatgpt: 'SEO_AI_MODEL_CHATGPT', gemini: 'SEO_AI_MODEL_GEMINI', claude: 'SEO_AI_MODEL_CLAUDE' });

/** The country every AI check is asked from (the prompt itself names the town). */
export const AI_COUNTRY = Object.freeze({ location_code: 2840, iso: 'US', language_code: 'en' });
/** The provider takes a prompt of up to 500 characters for AI answers. */
export const AI_PROMPT_MAX = 500;

export function modelFor(engine, env = process.env) {
  const set = String(env[MODEL_SETTING[engine]] || '').trim();
  return set || DEFAULT_MODELS[engine] || null;
}

function authHeader(cfg) {
  return `Basic ${Buffer.from(`${cfg.login}:${cfg.password}`).toString('base64')}`;
}

async function call(cfg, method, path, body, { fetchImpl = globalThis.fetch, timeoutMs = 30_000 } = {}) {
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
  if (!res.ok) return { ok: false, code: 'feed_http_error', status: res.status, message: `The data feed answered HTTP ${res.status}${json?.status_message ? `: ${json.status_message}` : ''}.` };
  if (!json || json.status_code !== 20000) return { ok: false, code: 'feed_refused', message: `The data feed refused the request${json?.status_message ? `: ${json.status_message}` : ''}.` };
  return { ok: true, json };
}

function promptText(prompt) {
  return String(prompt || '').trim().slice(0, AI_PROMPT_MAX);
}

async function recordFirst(deps, row) {
  try {
    return { ok: true, costId: await deps.recordCost(row) };
  } catch (err) {
    return { ok: false, code: 'cost_not_recorded', message: `The check was bought but its cost could not be recorded, so it will not be used (${err.message}).` };
  }
}

/**
 * Buy one queued check (google_ai_overview, google_ai_mode). Answers
 * { ok: true, taskId, costId, usd, endpoint } or { ok: false, code, message }.
 * @param {{ engine, prompt, tenantId, siteId, tag? }} spec
 * @param {{ env, fetchImpl, recordCost(row) -> costId, log }} deps
 */
export async function postQueuedCheck(spec, deps = {}) {
  const cfg = feedConfig(deps.env || process.env);
  if (!cfg.ok) return { ok: false, code: cfg.code, message: cfg.message };
  if (typeof deps.recordCost !== 'function') throw new Error('postQueuedCheck needs deps.recordCost: every check records its cost first');
  const keyword = promptText(spec?.prompt);
  if (!keyword) return { ok: false, code: 'bad_request', message: 'The prompt is empty.' };

  if (spec.engine === 'google_ai_overview' || spec.engine === 'google_ai_mode') {
    const aio = spec.engine === 'google_ai_overview';
    const endpoint = aio ? '/v3/serp/google/organic/task_post' : '/v3/serp/google/ai_mode/task_post';
    let body;
    if (aio) {
      body = buildTaskBody({
        engine: 'google_desktop', keyword, place: { code: AI_COUNTRY.location_code }, depth: 10,
        languageCode: AI_COUNTRY.language_code, extra: { load_async_ai_overview: true }, tag: spec.tag || null,
      });
    } else {
      body = { keyword, location_code: AI_COUNTRY.location_code, language_code: AI_COUNTRY.language_code, device: 'desktop' };
      if (spec.tag) body.tag = String(spec.tag).slice(0, 255);
    }
    const answer = await call(cfg, 'POST', endpoint, [body], deps);
    if (!answer.ok) return answer;
    const task = Array.isArray(answer.json.tasks) ? answer.json.tasks[0] : null;
    if (!task || task.status_code !== 20100 || !task.id) {
      return { ok: false, code: 'feed_task_refused', message: `The data feed did not take the check${task?.status_message ? `: ${task.status_message}` : ''}.` };
    }
    const usd = aio ? AI_OVERVIEW_USD : priceUsd('ai_page', 1);
    // THE COST ROW FIRST: the task id is handed back only after it is recorded.
    const rec = await recordFirst(deps, { provider: FEED_PROVIDER, endpoint, purpose: 'ai', units: 1, usd, requestRef: String(task.id), tenantId: spec.tenantId, siteId: spec.siteId });
    if (!rec.ok) return rec;
    return { ok: true, taskId: String(task.id), costId: rec.costId, usd, endpoint };
  }

  return { ok: false, code: 'bad_request', message: `"${spec?.engine}" is not asked through the queue.` };
}

const PENDING_CODES = new Set([40601, 40602]);

/**
 * Collect one queued check. Free. Answers { ok: true, state: 'pending' | 'done' | 'failed', result?, message? }
 * or { ok: false, code, message } when the feed could not be asked.
 */
export async function getQueuedCheck(engine, taskId, deps = {}) {
  if (engine === 'google_ai_overview') return getSerpTask('google_desktop', taskId, deps);
  if (engine !== 'google_ai_mode') return { ok: false, code: 'bad_request', message: `"${engine}" is not asked through the queue.` };
  const cfg = feedConfig(deps.env || process.env);
  if (!cfg.ok) return { ok: false, code: cfg.code, message: cfg.message };
  const id = String(taskId || '');
  if (!/^[0-9a-z-]{8,64}$/i.test(id)) return { ok: false, code: 'bad_request', message: 'That is not a task id the data feed gave.' };
  const answer = await call(cfg, 'GET', `/v3/serp/google/ai_mode/task_get/advanced/${id}`, undefined, deps);
  if (!answer.ok) return answer;
  const task = Array.isArray(answer.json.tasks) ? answer.json.tasks[0] : null;
  if (!task) return { ok: true, state: 'failed', message: 'The data feed answered without the check.' };
  if (PENDING_CODES.has(task.status_code)) return { ok: true, state: 'pending' };
  if (task.status_code === 40102) return { ok: true, state: 'done', result: null };
  if (task.status_code !== 20000) return { ok: true, state: 'failed', message: `The data feed could not finish the check: ${task.status_message || task.status_code}.` };
  return { ok: true, state: 'done', result: Array.isArray(task.result) ? task.result[0] || null : null };
}

/**
 * Ask one AI answer engine live (chatgpt, gemini, claude), web search on.
 * Answers { ok: true, result, costId, usd, endpoint, taskId } or { ok: false, code, message }.
 * @param {{ engine, prompt, tenantId, siteId, tag? }} spec
 * @param {{ env, fetchImpl, recordCost(row) -> costId, log }} deps
 */
export async function askLive(spec, deps = {}) {
  const env = deps.env || process.env;
  const cfg = feedConfig(env);
  if (!cfg.ok) return { ok: false, code: cfg.code, message: cfg.message };
  if (typeof deps.recordCost !== 'function') throw new Error('askLive needs deps.recordCost: every check records its cost first');
  const platform = LLM_PLATFORM[spec?.engine];
  if (!platform) return { ok: false, code: 'bad_request', message: `"${spec?.engine}" is not an AI answer engine we ask.` };
  const userPrompt = promptText(spec.prompt);
  if (!userPrompt) return { ok: false, code: 'bad_request', message: 'The prompt is empty.' };
  const endpoint = `/v3/ai_optimization/${platform}/llm_responses/live`;
  const body = { user_prompt: userPrompt, model_name: modelFor(spec.engine, env), web_search: true };
  // Gemini's endpoint refuses the country field ("Invalid Field: 'web_search_country_iso_code'",
  // production 23 Oct 2026); ChatGPT and Claude take it.
  if (!NO_COUNTRY_FIELD.has(platform)) body.web_search_country_iso_code = AI_COUNTRY.iso;
  if (spec.tag) body.tag = String(spec.tag).slice(0, 255);
  // A live AI answer can take up to two minutes at the provider.
  const answer = await call(cfg, 'POST', endpoint, [body], { ...deps, timeoutMs: deps.liveTimeoutMs || 150_000 });
  if (!answer.ok) return answer;
  const task = Array.isArray(answer.json.tasks) ? answer.json.tasks[0] : null;
  if (!task || task.status_code !== 20000) {
    return { ok: false, code: 'feed_task_refused', message: `The data feed did not answer the prompt${task?.status_message ? `: ${task.status_message}` : ''}.` };
  }
  const said = Number(task.cost);
  const usd = Number.isFinite(said) && said >= 0 ? Math.round(said * 1e6) / 1e6 : LIVE_ESTIMATE_USD;
  // THE COST ROW FIRST: the answer is handed back only after it is recorded.
  const rec = await recordFirst(deps, { provider: FEED_PROVIDER, endpoint, purpose: 'ai', units: 1, usd, requestRef: task.id ? String(task.id) : null, tenantId: spec.tenantId, siteId: spec.siteId });
  if (!rec.ok) return rec;
  const result = Array.isArray(task.result) ? task.result[0] || null : null;
  return { ok: true, result, costId: rec.costId, usd, endpoint, taskId: task.id ? String(task.id) : null };
}

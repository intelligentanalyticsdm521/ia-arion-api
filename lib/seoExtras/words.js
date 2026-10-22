// lib/seoExtras/words.js - the ONE place the SEO pages ask a model for words:
// the "What to do next" sentences (arion.seo_wording), a link request email
// (arion.seo_link_ask) and a proposed search title or description
// (arion.seo_fix_draft). Every call is metered on the business's AI usage
// through meterAndAudit (migration 093 prices the three actions). The facts
// always come from our own rows; the model only words them.
//
// NEVER BLOCKING. A refused spend (not priced, spend switched off, out of
// credits), a missing key or a failed call answers { ok: false } and the
// caller uses its own plain sentences. Off the live service a missing
// ANTHROPIC_API_KEY never reaches the production vault (lib/gbpAiReply.js
// getApiKey).

import { meterAndAudit } from '../argus/callWrapper.js';
import { getApiKey } from '../gbpAiReply.js';

export const WORDS_MODEL = 'claude-haiku-4-5';
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

async function callModel(apiKey, { system, user, maxTokens = 600 }, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(ANTHROPIC_URL, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: WORDS_MODEL, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`model ${res.status}: ${t.slice(0, 200)}`);
  }
  const data = await res.json();
  const text = (Array.isArray(data.content) ? data.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('').trim();
  return { text, inputTokens: data.usage?.input_tokens || 0, outputTokens: data.usage?.output_tokens || 0 };
}

/**
 * Ask for words. Answers { ok: true, text, creditsCharged } or { ok: false, code }.
 * @param {{ pool, tenantId, userId, actionType, prompt: { system, user, maxTokens }, meta, callImpl? }} args
 *   callImpl: a stand-in for tests and dev exercises: (prompt) => { text, inputTokens, outputTokens }.
 */
export async function askForWords({ pool, tenantId, userId = null, actionType, prompt, meta = {}, callImpl = null }) {
  const apiKey = callImpl ? 'stand-in' : await getApiKey().catch(() => null);
  if (!apiKey) return { ok: false, code: 'not_configured' };
  const call = callImpl ? async (p) => callImpl(p) : (p) => callModel(apiKey, p);
  let metered;
  try {
    metered = await meterAndAudit({
      pool, tenantId, userId, actionType, provider: 'anthropic', model: WORDS_MODEL,
      meta: { surface: 'arion.seo', ...meta },
      runCall: async () => {
        const out = await call(prompt);
        if (!out?.text) { const e = new Error('the model answered with no words'); e.usage = out; throw e; }
        return { inputTokens: out.inputTokens, outputTokens: out.outputTokens, data: out.text };
      },
    });
  } catch (err) {
    return { ok: false, code: 'meter_failed', message: err.message };
  }
  if (!metered?.ok) return { ok: false, code: metered?.error?.code || 'refused', message: metered?.error?.message || null };
  return { ok: true, text: String(metered.result || '').trim(), creditsCharged: metered.audit?.credits_charged ?? null };
}

/** The first JSON object in a model answer, or null. Pure. */
export function firstJson(text) {
  const s = String(text || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

export default { askForWords, firstJson, WORDS_MODEL };

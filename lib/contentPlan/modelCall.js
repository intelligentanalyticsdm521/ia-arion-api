// lib/contentPlan/modelCall.js — one metered model call that must answer JSON,
// for the setup read and the month plan. The SAME call the drafting makes
// (lib/contentAgent/drafting.js callClaude, the model constants in
// lib/contentAgent/config.js) through the SAME meter (meterAndAudit: the
// balance, the outlier cap, the audit row, the debit), attributed to ARION
// and the role. Nothing here is a second way to call a model.
//
// THROWS PlanError with a plain sentence when the call fails or the answer is
// not JSON: a proposal built from a half-read answer is worse than none.

import { meterAndAudit } from '../argus/callWrapper.js';
import { callClaude, parseDraftJson, ACTION } from '../contentAgent/drafting.js';
import { MODELS } from '../contentAgent/config.js';

export class PlanError extends Error {
  constructor(words, code, status = 502) {
    super(words);
    this.name = 'PlanError';
    this.code = code;
    this.status = status;
  }
}

export const MODEL_WORDS = Object.freeze({
  credits: "There aren't enough AI credits left to do this. Add credits and try again.",
  failed: "ARION couldn't finish reading this just now. Nothing was saved. Try again in a minute.",
  unreadable: "ARION's answer couldn't be read this time. Nothing was saved. Try again.",
});

/**
 * @returns {Promise<{ json: object, credits: number }>}  credits: what the meter charged for the call
 */
export async function askForJson({
  pool, tenantId, userId = null, roleKey = 'arion.blog', purpose,
  systemPrefix, userTurn, maxTokens = 12000, timeoutMs = 180_000,
  // Reading and planning are careful copying, not puzzles: at the model's
  // default effort its thinking ate the whole answer (26 Oct 2026). Low effort
  // read IA's 41 KB process document in 90 s with ~1,300 thinking tokens.
  effort = 'low',
  // A JSON schema the answer must follow (null = free JSON, read by parseDraftJson).
  jsonSchema = null,
  callImpl = callClaude, meter = meterAndAudit,
}) {
  const metered = await meter({
    pool, tenantId, userId,
    actionType: roleKey === 'arion.social' ? ACTION.SOCIAL : ACTION.BLOG,
    provider: 'anthropic', model: MODELS.DRAFT,
    meta: { purpose },
    agentKey: 'arion', roleKey,
    runCall: () => callImpl({ systemPrefix, userTurn, maxTokens, timeoutMs, effort, ...(jsonSchema ? { jsonSchema } : {}) }),
  });
  if (!metered?.ok) {
    const code = metered?.error?.code || 'model_failed';
    console.warn(`[content-plan] ${purpose} for ${tenantId}: rule=model_call_failed reason=${code} detail=${metered?.error?.message || ''}`);
    throw new PlanError(code === 'insufficient_credits' ? MODEL_WORDS.credits : MODEL_WORDS.failed, code, code === 'insufficient_credits' ? 402 : 502);
  }
  let json;
  try {
    json = parseDraftJson(metered.result?.text);
  } catch (err) {
    console.warn(`[content-plan] ${purpose} for ${tenantId}: rule=unparseable detail=${err.detail || err.message}`);
    throw new PlanError(MODEL_WORDS.unreadable, 'unparseable_output');
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new PlanError(MODEL_WORDS.unreadable, 'not_an_object');
  return { json, credits: Number(metered.audit?.credits_charged) || 0 };
}

export default { PlanError, MODEL_WORDS, askForJson };

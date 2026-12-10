// ARGUS AI call wrapper — the single entry point for every metered AI call.
//
// Pattern (LOCKED 2026-06-20 per SCOPE_WORKING.md):
//   1. Validate tenant + action_type
//   2. Check current balance, refuse if insufficient
//   3. Load provider key from Key Vault
//   4. Call provider (OpenAI / Anthropic) — caller supplies the actual fetch
//   5. Measure cost_basis_usd from token counts / image counts
//   6. Apply outlier guard ($3 hard cap) — if exceeded, flag the audit row as
//      refunded (credit-neutral in the balance view; NO separate grant row)
//   7. Write lumen.ai_call_audit row
//   8. Debit credits from pool
//   9. Return provider result to caller
//
// Caller responsibilities:
//   - Compute input/output tokens + image_count for cost-basis math
//   - Make the actual provider HTTP call (we don't bind to provider SDKs here
//     so this module stays small + testable)
//
// API:
//   meterAndAudit({ pool, tenantId, userId, actionType, provider, model,
//                   meta, runCall }) → { ok, result, error, audit }
//
// Cost coefficients are conservative — adjust quarterly per scope.

import sql from "mssql";
import { randomUUID } from "node:crypto";
import { argusTables, isArgusSpendEnabled } from "./tables.js";
import { AGENTS, roleKeyOf, agentOf } from "../team/roles.js";
import { creditsForCall, creditsForCost, isFreeCall, isIntelligenceLayerAction, jobCategory } from "./usageModel.js";

// The one sentence an owner reads when a spend would go past the credits left
// (SCOPE_PLATFORM_AGENTS §2.4, §2.7). Nothing is spent: the check runs before
// the model call. Same words in LUMEN and oliver-api lib/argus/callWrapper.js.
export const OUT_OF_CREDITS = "This month's AI and agent usage is used up, so this waits until the month starts again. Nothing was charged. Add a boost or a bigger plan under Settings -> AI and agent usage.";
// Below Pro there is no usage pool (SCOPE_USAGE_POOL_AGENTS_SALES_ADDON_2026-10-21
// section 1: Lite and Standard have no AI features): a business with no plan
// grant this month and no boost is told so, not that its usage ran out.
export const NO_AI_IN_PLAN = "AI features come with a Pro plan, so this was not done and nothing was charged. Move up to Pro under Settings -> Plan & Pricing.";
/** The sentence for a spend refused at the balance: no pool at all, or a pool used up. Pure. */
export function refusalWords(bal) {
  const plan = Number(bal?.plan_credits);
  const carry = Number(bal?.carry_credits);
  return Number.isFinite(plan) && Number.isFinite(carry) && plan + carry <= 0 ? NO_AI_IN_PLAN : OUT_OF_CREDITS;
}


/**
 * Which agent and role a spend is for (the usage plan shows credits by agent
 * and by role). A role names its agent; an agent alone is kept when it is one
 * of the five; anything else is null (a spend no agent made). Never throws.
 */
export function spendAttribution({ agentKey = null, roleKey = null } = {}) {
  const role = roleKeyOf(roleKey);
  const agent = agentOf(role) || (Object.prototype.hasOwnProperty.call(AGENTS, String(agentKey || "")) ? String(agentKey) : null);
  return { agentKey: agent, roleKey: role };
}

// LUMEN migration 198 adds agent_key and role_key to the ledger. A database it
// has not reached yet still takes the debit, without the two columns: the
// spend is never refused for want of a label.
//
// WHAT IS REMEMBERED. "The columns are there" is kept for the life of the
// process (a column is never dropped under running code). "They are not there
// yet" is kept for ATTRIBUTION_RECHECK_MS only, so a process that started
// before migration 198 picks the columns up within minutes, not at the next
// restart. A probe that FAILED (the database did not answer) is not an answer
// and is never kept: the next spend asks again. Until then that one debit is
// written without the two labels, as before. The same rule as oliver-api
// lib/argus/creditLedger.js.
export const ATTRIBUTION_RECHECK_MS = 5 * 60 * 1000;
const _hasAttribution = new Map(); // table -> { has, at }
async function ledgerHasAttribution(pool, table, { now = Date.now } = {}) {
  const hit = _hasAttribution.get(table);
  if (hit && (hit.has === true || now() - hit.at < ATTRIBUTION_RECHECK_MS)) return hit.has;
  try {
    const r = await pool.request()
      .input("t", sql.NVarChar(200), table)
      .query("SELECT COL_LENGTH(@t, 'role_key') AS r, COL_LENGTH(@t, 'agent_key') AS a");
    const has = r?.recordset?.[0]?.r != null && r.recordset[0].a != null;
    _hasAttribution.set(table, { has, at: now() });
    return has;
  } catch {
    _hasAttribution.delete(table);
    return false;
  }
}
export { ledgerHasAttribution };
export function clearAttributionProbe() { _hasAttribution.clear(); }

export { isArgusSpendEnabled };

// Provider cost coefficients (USD per million tokens, USD per image).
// VERIFIED 2026-07-21 against OpenAI model docs + Anthropic pricing (the
// 2026-06-20 table carried stale rates: Haiku 4.5 was 4x UNDERstated at
// $0.25/$1.25 — that's Haiku-3.5 pricing — and Opus 4.7 was 3x OVERstated
// at $15/$75 — that's Opus-4.1-era pricing).
// VERIFIED 2026-08-16 against current Anthropic + OpenAI pricing. Kept in
// lockstep with arion-api/lib/argus/callWrapper.js — these two tables drifted
// once (this file was missing four models the other one priced) and a model
// absent from either records a null cost basis, which silently switches off
// outlier-refund protection.
//   gpt-image-1 medium: $0.042 sq / $0.063 rect - high: $0.167 sq / $0.250 rect
//   (image entries use the WORST size of the tier - conservative fallback;
//   callers that know the size pass costPerImageUsd and win.)
//   Haiku 4.5 $1/$5 - Sonnet 4.6 and Sonnet 5 $3/$15 - Opus 4.7 and 4.8 $5/$25.
//   Sonnet 5 carries promotional pricing of $2/$10 through 2026-08-31; the
//   full rate is used here deliberately so margin is never overstated.
export const PROVIDER_COSTS = {
  "gpt-image-1":       { mode: "image", per_image_usd: 0.063 },
  // gpt-image-2 (replaces gpt-image-1, 26 Oct 2026): billed at the gpt-image-1 medium rect estimate until its rate card is read.
  "gpt-image-2":       { mode: "image", per_image_usd: 0.063 },
  "gpt-image-1-high":  { mode: "image", per_image_usd: 0.250 },
  "gpt-4o-mini":       { mode: "token", per_million_input_usd: 0.150, per_million_output_usd: 0.600 },
  "gpt-4o":            { mode: "token", per_million_input_usd: 2.500, per_million_output_usd: 10.000 },
  "claude-haiku-4-5":  { mode: "token", per_million_input_usd: 1.000, per_million_output_usd: 5.000 },
  // The AI website interview's models (6 Nov 2026): Haiku 5.5 $0.10/$0.50 (prompts up to 100K tokens), Sonnet 5.5 $2/$10.
  "claude-haiku-5-5":  { mode: "token", per_million_input_usd: 0.100, per_million_output_usd: 0.500 },
  "claude-sonnet-5-5": { mode: "token", per_million_input_usd: 2.000, per_million_output_usd: 10.000 },
  "claude-sonnet-4-6": { mode: "token", per_million_input_usd: 3.000, per_million_output_usd: 15.000 },
  "claude-sonnet-5":   { mode: "token", per_million_input_usd: 3.000, per_million_output_usd: 15.000 },
  "claude-opus-4-7":   { mode: "token", per_million_input_usd: 5.000, per_million_output_usd: 25.000 },
  "claude-opus-4-8":   { mode: "token", per_million_input_usd: 5.000, per_million_output_usd: 25.000 },
};

const OUTLIER_DEFAULT_CAP_USD = 3.0;

/**
 * Compute cost basis from token / image counts.
 */
export function computeCostBasis({ model, inputTokens, outputTokens, imageCount }) {
  const cfg = PROVIDER_COSTS[model];
  if (!cfg) {
    // Loud on purpose. A null cost basis makes `costBasisUsd > outlierCap`
    // false for any spend, so the refund guard quietly stops protecting the
    // client. Silence here is how the drift went unnoticed.
    console.warn(`[argus] NO PRICE for model "${model}" - cost basis null, outlier-refund protection INACTIVE for this call. Add it to PROVIDER_COSTS in BOTH callWrappers.`);
    return null;
  }
  if (cfg.mode === "image") {
    return (imageCount || 0) * cfg.per_image_usd;
  }
  if (cfg.mode === "token") {
    const inUsd = ((inputTokens || 0) / 1_000_000) * cfg.per_million_input_usd;
    const outUsd = ((outputTokens || 0) / 1_000_000) * cfg.per_million_output_usd;
    return inUsd + outUsd;
  }
  return null;
}

/**
 * Load an action's row: whether it may run (is_active) and its outlier cap.
 * credits_per_call is read for the founder's margin page only; the charge is
 * the call's real cost (lib/argus/usageModel.js, 21 Oct 2026).
 */
export async function getActionPricing(pool, actionType) {
  const T = await argusTables(pool);
  const r = await pool.request()
    .input("at", sql.NVarChar(64), actionType)
    .query(`SELECT credits_per_call, outlier_cap_usd, is_active
              FROM ${T.ACTION_PRICING}
             WHERE action_type=@at`);
  return r.recordset[0] || null;
}

/**
 * Current balance for a tenant. Returns 0 if no grants/audit rows.
 * Consolidated: argus.sp_balance (grants − credit_use debits, the meter's
 * model). Legacy: lumen.sp_argus_balance (090 grants − audit rows).
 */
export async function getBalance(pool, tenantId) {
  const T = await argusTables(pool);
  const r = await pool.request()
    .input("tenant_id", sql.UniqueIdentifier, tenantId)
    .execute(T.BALANCE_PROC);
  return r.recordset[0] || { balance: 0, lifetime_granted: 0, lifetime_spent: 0, lifetime_refunded: 0 };
}

/**
 * Insert an audit row + (atomically with same tx ideally, but separate
 * statements are fine here since balance is recomputed as a view).
 */
// LUMEN migration 209 adds the model-refinement columns to argus.ai_call_audit
// (job_category, il_could_answer, person_rating). A database it has not
// reached yet still takes the audit row without them (the same remembered
// probe as the ledger's attribution columns).
const _hasRefinement = new Map(); // table -> { has, at }
export async function auditHasRefinement(pool, table, { now = Date.now } = {}) {
  const hit = _hasRefinement.get(table);
  if (hit && (hit.has === true || now() - hit.at < ATTRIBUTION_RECHECK_MS)) return hit.has;
  try {
    const r = await pool.request()
      .input("t", sql.NVarChar(200), table)
      .query("SELECT COL_LENGTH(@t, 'job_category') AS c, COL_LENGTH(@t, 'il_could_answer') AS i");
    const has = r?.recordset?.[0]?.c != null && r.recordset[0].i != null;
    _hasRefinement.set(table, { has, at: now() });
    return has;
  } catch {
    _hasRefinement.delete(table);
    return false;
  }
}
export function clearRefinementProbe() { _hasRefinement.clear(); }

/** The flag meta may carry: true / false, or null (not judged yet). Pure. */
export function ilFlag(meta) {
  const v = meta ? meta.il_could_answer : undefined;
  return v === true ? true : v === false ? false : null;
}

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The audit row's user_id: the id when it is a GUID, else null. PURE. */
export function auditUserId(userId) {
  const id = String(userId || '').trim();
  return GUID_RE.test(id) ? id : null;
}

async function writeAuditRow(pool, {
  callId = randomUUID(), tenantId, userId, actionType, provider, model,
  inputTokens, outputTokens, imageCount, costBasisUsd, creditsCharged,
  outlierRefunded, metaJson, meta = null,
}) {
  const T = await argusTables(pool);
  const refine = T.consolidated && await auditHasRefinement(pool, T.AI_CALL_AUDIT);
  const req = pool.request()
    .input("call_id",         sql.UniqueIdentifier, callId)
    .input("tenant_id",       sql.UniqueIdentifier, tenantId)
    // A person's id is a GUID; anything else (DEV sign-in "dev-<tenant>") is no person on record, never a failed
    // insert that throws away a call already made and paid for (D-ARION-PLAN-AUDIT-USER-ID-1210).
    .input("user_id",         sql.UniqueIdentifier, auditUserId(userId))
    .input("action_type",     sql.NVarChar(64),     actionType)
    .input("provider",        sql.NVarChar(32),     provider)
    .input("model",           sql.NVarChar(64),     model || null)
    .input("input_tokens",    sql.Int,              inputTokens || null)
    .input("output_tokens",   sql.Int,              outputTokens || null)
    .input("image_count",     sql.Int,              imageCount || null)
    .input("cost_basis_usd",  sql.Decimal(10, 6),   costBasisUsd)
    .input("credits_charged", sql.Int,              creditsCharged)
    .input("outlier_refunded", sql.Bit,             outlierRefunded ? 1 : 0)
    .input("meta_json",       sql.NVarChar(sql.MAX), metaJson || null);
  if (refine) {
    await req
      .input("job_category",    sql.NVarChar(40),     jobCategory(actionType, meta))
      .input("il_could_answer", sql.Bit,              ilFlag(meta))
      .query(`INSERT INTO ${T.AI_CALL_AUDIT}
              (call_id, tenant_id, user_id, action_type, provider, model,
               input_tokens, output_tokens, image_count, cost_basis_usd,
               credits_charged, outlier_refunded, meta_json, job_category, il_could_answer)
            VALUES
              (@call_id, @tenant_id, @user_id, @action_type, @provider, @model,
               @input_tokens, @output_tokens, @image_count, @cost_basis_usd,
               @credits_charged, @outlier_refunded, @meta_json, @job_category, @il_could_answer)`);
    return callId;
  }
  await req.query(`INSERT INTO ${T.AI_CALL_AUDIT}
              (call_id, tenant_id, user_id, action_type, provider, model,
               input_tokens, output_tokens, image_count, cost_basis_usd,
               credits_charged, outlier_refunded, meta_json)
            VALUES
              (@call_id, @tenant_id, @user_id, @action_type, @provider, @model,
               @input_tokens, @output_tokens, @image_count, @cost_basis_usd,
               @credits_charged, @outlier_refunded, @meta_json)`);
  return callId;
}

/**
 * The checks before any spend, in meterAndAudit's order: 1. the action is
 * known and active; 2. the global kill-switch and the balance: a chargeable
 * call needs the pool to have something left (balance >= 1); the real charge
 * is known only after the call (usageModel.creditsForCall). Skipped for a free
 * call: the Intelligence Layer, or a call to no outside model. With no
 * provider named (spendCheck) only an IL action is taken as free. The FAIL-CLOSED spend gate
 * applies only under the consolidated schema: it arrived with the 132
 * consolidation to bring this wrapper into line with the LUMEN/oliver ones
 * (pre-132 behaviour is preserved exactly so the legacy fallback mode changes
 * nothing). Spends nothing. Returns { error } or { pricing, credits, T }.
 */
async function spendPreflight(pool, tenantId, actionType, call = null, { alreadySpent = false } = {}) {
  const pricing = await getActionPricing(pool, actionType);
  if (!pricing || !pricing.is_active) {
    return { error: { code: "unknown_action", message: `Unknown or disabled action ${actionType}` } };
  }
  const free = call ? isFreeCall({ actionType, provider: call.provider, model: call.model }) : isIntelligenceLayerAction(actionType);
  const T = await argusTables(pool);
  // alreadySpent: the work has happened (a full site build is recorded at its
  // end). The money is gone either way, so the pause switch and the balance
  // never refuse the RECORD of it; the row still has to be priced and active.
  if (!free && !alreadySpent) {
    if (T.consolidated && !(await isArgusSpendEnabled(pool))) {
      return { error: { code: "argus_spend_disabled", message: "AI work is paused at the moment. Nothing was charged." } };
    }
    const bal = await getBalance(pool, tenantId);
    if (!(Number(bal.balance) >= 1)) {
      return { error: { code: "insufficient_credits", message: refusalWords(bal), balance: bal.balance, required: 1 } };
    }
  }
  return { pricing, free, T };
}

/**
 * Would a spend on this action stop right now (not priced, spend switched
 * off, or out of credits)? The same checks meterAndAudit makes first, with
 * nothing spent: { ok: true } or { ok: false, code, message }. Throws when the
 * database cannot be read.
 */
export async function spendCheck(pool, tenantId, actionType) {
  const pre = await spendPreflight(pool, tenantId, actionType);
  return pre.error ? { ok: false, code: pre.error.code, message: pre.error.message } : { ok: true };
}

/**
 * Main entry point. Caller supplies runCall() which performs the actual
 * provider HTTP call and returns { inputTokens, outputTokens, imageCount,
 * data }. We do the rest.
 */
export async function meterAndAudit({
  pool, tenantId, userId, actionType, provider, model, meta: callerMeta, runCall,
  agentKey = null, roleKey = null, alreadySpent = false,
}) {
  // The agent and role this spend is for, on the ledger row and the audit meta.
  const who = spendAttribution({ agentKey, roleKey });
  const meta = { ...(callerMeta || {}), ...(who.agentKey ? { agent_key: who.agentKey } : {}), ...(who.roleKey ? { role_key: who.roleKey } : {}) };
  // 1-2. The action's price, the kill-switch and the balance (spendPreflight).
  const pre = await spendPreflight(pool, tenantId, actionType, { provider, model }, { alreadySpent });
  if (pre.error) return { ok: false, error: pre.error };
  const { pricing, free, T } = pre;
  const outlierCap = Number(pricing.outlier_cap_usd || OUTLIER_DEFAULT_CAP_USD);

  // 3. Run the actual provider call (caller-supplied)
  const startMs = Date.now();
  let providerResult;
  try {
    providerResult = await runCall();
  } catch (err) {
    // Write audit even on failure — we want to track failed calls for debugging.
    // 22 Oct 2026: a call that reached the model and failed afterwards (an
    // answer we could not read, one cut off at max_tokens) was still paid for.
    // The caller puts the tokens on err.usage; the row records their REAL cost
    // (it used to say $0 and the money disappeared from every margin report).
    // The business is not charged for an answer it never got: credits stay 0.
    const failedIn = Number(err?.usage?.inputTokens) || 0;
    const failedOut = Number(err?.usage?.outputTokens) || 0;
    const failedImages = Number(err?.usage?.imageCount) || 0;
    const failedCost = (failedIn || failedOut || failedImages)
      ? (computeCostBasis({ model, inputTokens: failedIn, outputTokens: failedOut, imageCount: failedImages }) || 0)
      : 0;
    await writeAuditRow(pool, {
      callId: undefined, tenantId, userId, actionType, provider, model,
      inputTokens: failedIn, outputTokens: failedOut, imageCount: failedImages,
      costBasisUsd: failedCost, creditsCharged: 0, outlierRefunded: false,
      metaJson: JSON.stringify({ error: err?.message || "unknown", ...(err?.code ? { error_code: err.code } : {}), duration_ms: Date.now() - startMs, ...(meta || {}) }),
      meta,
    }).catch(() => {}); // never let audit fail the request
    return { ok: false, error: { code: "provider_error", message: err?.message || "Provider call failed" } };
  }
  const { inputTokens = 0, outputTokens = 0, imageCount = 0, data } = providerResult || {};

  // 4. Cost basis. A caller that already knows the real cost (a full site
  // build adds up the cost of its own calls, lib/websiteBuilder/siteBuildMeter.js)
  // states it as costUsd; otherwise it is priced from the tokens.
  const statedCost = providerResult && Number.isFinite(Number(providerResult.costUsd)) && providerResult.costUsd !== null;
  const costBasisUsd = statedCost
    ? Math.max(0, Number(providerResult.costUsd))
    : (computeCostBasis({ model, inputTokens, outputTokens, imageCount }) || 0);

  // 5. Outlier guard — if the provider cost blew past the cap, FLAG the call.
  //    The refund is expressed in the audit row ITSELF: we keep
  //    credits_charged = credits (so the founder margin dashboard still sees the
  //    spend) and set outlier_refunded = 1. The balance view nets the two — its
  //    refunded_credits term cancels the charge for flagged rows — so a refunded
  //    call is exactly credit-neutral.
  //
  //    Do NOT zero credits_charged here, and do NOT also mint a separate
  //    lumen.argus_credit_grant refund row: EITHER one turns this single, atomic
  //    reversal into a DOUBLE refund and mints credits (customer ends up richer
  //    for making an expensive call). See test/argus-outlier-refund.test.js.
  let outlierRefunded = false;
  // The charge is the real cost through the peg (lib/argus/usageModel.js).
  // A call to no outside model is free UNLESS it states a cost of its own (a render on our
  // render server, 20 Nov 2026: usageModel.isFreeCall "a paid outside service that is not a
  // model states its cost and is charged it"). The Intelligence Layer stays free either way.
  const credits = free && !statedCost ? 0 : creditsForCall({ actionType, provider, model, costUsd: costBasisUsd, statedCost });
  const actualCreditsCharged = credits;
  if (costBasisUsd > outlierCap) {
    outlierRefunded = true;
  }

  // 6. Write audit
  const callId = await writeAuditRow(pool, {
    tenantId, userId, actionType, provider, model,
    inputTokens, outputTokens, imageCount,
    costBasisUsd, creditsCharged: actualCreditsCharged,
    outlierRefunded,
    metaJson: JSON.stringify({ duration_ms: Date.now() - startMs, ...(meta || {}) }),
    meta,
  });

  // 7. Debit the unified ledger (consolidated schema only). Under the
  //    consolidated model balance = grants − argus.credit_use, so a metered
  //    call MUST write a debit row or it spends nothing; an outlier-refunded
  //    call SKIPS the debit — the skip IS the refund (LUMEN wrapper
  //    semantics; never also mint a refund grant, the double-refund trap).
  //    Legacy mode keeps the audit-only 090 model where the balance view
  //    nets refunded audit rows — no debit row exists to write.
  if (T.consolidated && credits > 0 && !outlierRefunded) {
    const req = pool.request()
      .input("tenantId", sql.UniqueIdentifier, tenantId)
      .input("featureKey", sql.NVarChar(100), actionType)
      .input("credits", sql.Int, credits)
      .input("model", sql.NVarChar(50), model || null)
      .input("costUsd", sql.Decimal(10, 4), costBasisUsd == null ? null : costBasisUsd);
    if (await ledgerHasAttribution(pool, T.CREDIT_USE)) {
      await req
        .input("agentKey", sql.NVarChar(20), who.agentKey)
        .input("roleKey", sql.NVarChar(80), who.roleKey)
        .query(`INSERT INTO ${T.CREDIT_USE} (tenant_id, feature_key, credits, model, cost_usd, agent_key, role_key)
                VALUES (@tenantId, @featureKey, @credits, @model, @costUsd, @agentKey, @roleKey)`);
    } else {
      await req.query(`INSERT INTO ${T.CREDIT_USE} (tenant_id, feature_key, credits, model, cost_usd)
              VALUES (@tenantId, @featureKey, @credits, @model, @costUsd)`);
    }
  }
  //    (No separate refund grant in either mode — a grant row would
  //    double-count the reversal. Refunds stay visible to the founder via the
  //    margin dashboard (outlier_count + credits_refunded) and the balance
  //    view's lifetime_refunded.)

  return {
    ok: true,
    result: data,
    audit: {
      call_id: callId,
      cost_basis_usd: Number(costBasisUsd.toFixed(6)),
      credits_charged: actualCreditsCharged,
      outlier_refunded: outlierRefunded,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      image_count: imageCount,
    },
  };
}

/**
 * What a kind of work typically uses, from its real cost (the usage model,
 * 21 Oct 2026): the average cost basis of the calls that cost something in
 * the last `days`, across every business, through the peg. An action with no
 * such call yet is left out (nothing is guessed); an Intelligence Layer
 * action is 0. -> Map<action_type, { calls, avg_usd, credits }>
 */
export async function typicalCredits(pool, actionTypes, { days = 90 } = {}) {
  const list = [...new Set((actionTypes || []).map(String).filter(Boolean))].slice(0, 100);
  const out = new Map();
  if (!list.length) return out;
  const T = await argusTables(pool);
  const req = pool.request().input("days", sql.Int, Math.max(1, Math.min(365, Number(days) || 90)));
  const names = list.map((a, i) => { req.input(`a${i}`, sql.NVarChar(64), a); return `@a${i}`; });
  const r = await req.query(`
    SELECT action_type, COUNT(*) AS calls, AVG(CAST(cost_basis_usd AS DECIMAL(18,6))) AS avg_usd
      FROM ${T.AI_CALL_AUDIT}
     WHERE action_type IN (${names.join(", ")})
       AND cost_basis_usd > 0
       AND created_at > DATEADD(day, -@days, SYSUTCDATETIME())
     GROUP BY action_type`);
  for (const row of r.recordset || []) {
    const avg = Number(row.avg_usd);
    out.set(row.action_type, {
      calls: Number(row.calls) || 0,
      avg_usd: Number.isFinite(avg) ? Number(avg.toFixed(6)) : null,
      credits: isIntelligenceLayerAction(row.action_type) ? 0 : creditsForCost(avg),
    });
  }
  return out;
}

/**
 * The share of this business's monthly AI usage one job of this kind
 * typically uses: { percent, basis } where basis is "history" (percent a
 * whole number, at least 1), "no_history" (no call of this kind has cost
 * anything yet: percent null), or "no_pool" (no monthly plan: percent null).
 * Pure over its two reads. Never a credit count.
 */
export function shareOfMonth(typical, monthlyCredits) {
  const month = Number(monthlyCredits);
  if (!Number.isFinite(month) || month <= 0) return { percent: null, basis: "no_pool" };
  if (!typical || !(Number(typical.credits) > 0)) return { percent: null, basis: "no_history" };
  return { percent: Math.max(1, Math.round((Number(typical.credits) / month) * 100)), basis: "history" };
}

export async function expectedShare(pool, tenantId, actionType) {
  const typical = (await typicalCredits(pool, [actionType])).get(actionType) || null;
  const bal = await getBalance(pool, tenantId);
  const month = Number(bal?.plan_credits);
  return { action_type: actionType, calls: typical?.calls || 0, ...shareOfMonth(typical, month) };
}

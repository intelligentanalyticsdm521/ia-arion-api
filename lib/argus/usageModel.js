// usageModel.js — THE AI usage model (Brandon, 21 Oct 2026; scope
// SCOPE_USAGE_POOL_AGENTS_SALES_ADDON_2026-10-21 section 2).
//
// Credits are internal only and pegged to REAL cost. Every AI call's actual
// model cost (the cost basis argus.ai_call_audit records) becomes credits at
// USD_PER_CREDIT, rounded up to a whole credit, at least 1 for any call to an
// outside model. There is no per-action price list any more: argus.action_
// pricing keeps only whether an action may run (is_active) and its outlier
// cap. The Intelligence Layer's calls and anything that calls no outside
// model (Ask ARGUS, the free bubble, answering from our own help index) cost 0.
//
// THE PEG LIVES HERE AND NOWHERE ELSE IN THIS REPO. The same number is in
// LUMEN-API src/lib/argus/usageModel.js and oliver-api lib/argus/usageModel.js;
// each suite pins it.

/** 1 credit = $0.004 of our real cost. */
export const USD_PER_CREDIT = 0.004;

/** Providers that are an outside model (a call to one costs at least 1 credit). */
export const OUTSIDE_MODEL_PROVIDERS = Object.freeze(["anthropic", "openai", "google"]);

/** The Intelligence Layer's own calls are free (Brandon, 21 Oct 2026: "IL free"). */
export function isIntelligenceLayerAction(actionType) {
  return /^il\./.test(String(actionType || ""));
}

/** Is this call to an outside model? A model provider, or a model name we were given. */
export function isOutsideModelCall({ provider, model } = {}) {
  const p = String(provider || "").toLowerCase();
  if (OUTSIDE_MODEL_PROVIDERS.includes(p)) return true;
  return /^(claude|gpt|gemini|o[0-9])/i.test(String(model || ""));
}

/**
 * Does this call cost nothing? Known before the call: an Intelligence Layer
 * call, or a call to no outside model that names no cost of its own (Ask
 * ARGUS from our own index, putting accepted sections on a page). A paid
 * outside service that is not a model (a web search) states its cost and is
 * charged it.
 */
export function isFreeCall({ actionType, provider, model, statedCost = false } = {}) {
  if (isIntelligenceLayerAction(actionType)) return true;
  return !isOutsideModelCall({ provider, model }) && !statedCost;
}

/** A real cost in credits: ceil(cost / USD_PER_CREDIT); 0 for no cost. Pure. */
export function creditsForCost(costUsd) {
  const usd = Number(costUsd);
  // Whole micro-dollars first, so 0.012 / 0.004 is 3, never 3.0000000001 -> 4.
  const micro = Number.isFinite(usd) && usd > 0 ? Math.round(usd * 1e6) : 0;
  if (micro <= 0) return 0;
  return Math.max(1, Math.ceil(micro / Math.round(USD_PER_CREDIT * 1e6)));
}

/**
 * Credits for one call from its real cost. Pure.
 *   free call (isFreeCall)             0
 *   cost > 0                           ceil(cost / USD_PER_CREDIT)
 *   outside model, cost 0 or unknown   1
 */
export function creditsForCall({ actionType, provider, model, costUsd, statedCost = false } = {}) {
  if (isFreeCall({ actionType, provider, model, statedCost })) return 0;
  const c = creditsForCost(costUsd);
  if (c > 0) return c;
  return isOutsideModelCall({ provider, model }) ? 1 : 0;
}

/**
 * The kind of job a call was, for the model-refinement loop (argus.ai_call_
 * audit.job_category, LUMEN migration 209). The caller's meta.job_category
 * wins; else the action's family. Pure.
 */
export const JOB_CATEGORY = Object.freeze([
  [/^il\./, "intelligence_layer"],
  [/^argus\.research/, "question"],
  [/^argus\.reply_voice_rewrite$/, "inquiry_reply"],
  [/^arion\.(content_draft|topic_selection|content_quality_scan)$/, "blog_post"],
  [/^arion\.social_copy$/, "social_post"],
  [/review_reply$/, "review_reply"],
  [/^(arion\.site_|site_initial_build$|page_add$|copy_refresh$|element_rewrite$|image_swap$|variant_explore$)/, "website"],
  [/^my_brand\.(image_generate|image_generate_hd|bg_remove)$/, "image"],
  [/^spark\.campaign_agent_/, "campaign"],
  [/^spark\.responder_/, "inquiry_reply"],
  [/^(my_brand\.write_assist|spark\.(improve_copy|subject_lines|subject_ab_autopilot|email_body_generate))$/, "writing"],
  [/^oliver\.(qtc_agent_draft|builder_draft)$/, "quote_proposal"],
  [/^oliver\.insight_report$/, "insight"],
]);
export function jobCategory(actionType, meta) {
  const given = meta && typeof meta.job_category === "string" ? meta.job_category.trim().slice(0, 40) : "";
  if (given) return given;
  const a = String(actionType || "");
  for (const [re, cat] of JOB_CATEGORY) if (re.test(a)) return cat;
  const fam = a.split(".")[0];
  return fam ? fam.slice(0, 40) : "other";
}

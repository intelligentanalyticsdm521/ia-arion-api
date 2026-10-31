/**
 * AI review-reply drafting for Google Business Profile.
 * --------------------------------------------------------------------------
 * Drafts a short, on-brand reply to a customer review with Claude Haiku,
 * metered on the tenant's ARGUS credit wallet (my_brand.review_reply,
 * 1 credit — migration 129). Powers two surfaces:
 *   • Reviews page "Draft with AI" button (per-review, on demand)
 *   • the Pro+ auto-reply worker (arion-func) for hands-off responses
 *
 * Anthropic key from KV (ANTHROPIC-API-KEY), same pattern as aiCopy.js.
 * Brand voice pulled from lumen.brand_voice_profile when present so replies
 * sound like the business, with a warm professional default otherwise.
 */

import sql from 'mssql';
import { SecretClient } from '@azure/keyvault-secrets';
import { DefaultAzureCredential } from '@azure/identity';
import { meterAndAudit } from './argus/callWrapper.js';
import { playbookLines } from './team/playbookPrompt.js';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const MODEL = 'claude-haiku-4-5';

const KV_URI = process.env.KEY_VAULT_URI || 'https://kv-iadm-prod.vault.azure.net/';
let _kv = null;
function kv() { if (!_kv) _kv = new SecretClient(KV_URI, new DefaultAzureCredential()); return _kv; }
let _keyCache = null;
/**
 * The provider key: the setting, or, ONLY on the live service, Key Vault.
 * Off the live service a missing setting fails closed (the same rule as
 * lib/contentAgent/drafting.js), so a dev machine whose .env says the
 * third-party APIs are disabled never spends real money by reaching the
 * production vault. (8 Oct 2026: four replies were drafted at real cost from
 * a dev machine this way.)
 */
export async function getApiKey({ env = process.env, live = !!process.env.WEBSITE_SITE_NAME, kvClient = null } = {}) {
  if (_keyCache) return _keyCache;
  const fromEnv = env.ANTHROPIC_API_KEY;
  if (fromEnv) { _keyCache = fromEnv; return fromEnv; }
  if (!live) {
    const e = new Error('ANTHROPIC_API_KEY is not set');
    e.code = 'no_api_key';
    throw e;
  }
  const secret = await (kvClient || kv()).getSecret('ANTHROPIC-API-KEY');
  _keyCache = secret.value;
  return _keyCache;
}
export function _resetApiKeyCache() { _keyCache = null; }

// Best-effort brand-voice read — a short tone descriptor from
// lumen.brand_voice_profile (tone_attributes / voice_traits_csv), plus the
// business name from core.tenants. Never throws; neutral fallback.
async function getBrandContext(pool, tenantId) {
  const ctx = { businessName: null, tone: null };
  try {
    const r = await pool.request()
      .input('tid', sql.UniqueIdentifier, tenantId)
      .query(`SELECT TOP 1 tone_attributes, voice_traits_csv FROM lumen.brand_voice_profile WHERE tenant_id = @tid`);
    if (r.recordset.length) {
      const raw = r.recordset[0].voice_traits_csv || r.recordset[0].tone_attributes || null;
      // Keep it short — a handful of trait words is plenty for tone steering.
      ctx.tone = raw ? String(raw).split(',').map(s => s.trim()).filter(Boolean).slice(0, 4).join(', ') : null;
    }
  } catch { /* neutral fallback */ }
  try {
    const r = await pool.request()
      .input('tid', sql.UniqueIdentifier, tenantId)
      .query(`SELECT TOP 1 business_name FROM core.tenants WHERE tenant_id = @tid`);
    ctx.businessName = r.recordset[0]?.business_name || null;
  } catch { /* neutral */ }
  return ctx;
}

/**
 * What the business told us, from its SAVED Brief answers (ARGUS employees
 * phase 1, §E.4): how it talks, words never to use, the offers it allows, the
 * names never to mention, its competitors and its name. Only answers that are
 * set are passed; nothing is guessed. Brand Identity's detailed voice
 * (lumen.brand_voice_profile) is still read underneath.
 */
export function briefLines(brief) {
  if (!brief) return [];
  const list = (v) => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? (x.words ?? x.name) : x)).filter(Boolean) : []);
  const lines = [];
  if (brief.brandVoice) lines.push(`How this business talks: ${brief.brandVoice}`);
  if (brief.doNotSay) lines.push(`Words never to use: ${brief.doNotSay}`);
  const offers = list(brief.offersAllowed);
  lines.push(offers.length
    ? `The only offers you may mention, word for word: ${offers.join(' | ')}`
    : 'Do not offer any discount or anything free.');
  // Customers are confidential by rule (the Brief's hard rule): the reply may
  // thank the reviewer by name, never anyone else. The retired never-mention
  // list, when a business still has one, is named on top.
  lines.push("Never name any other customer, where they live or what they paid. Thank only this reviewer by name.");
  const never = list(brief.namesNeverMention);
  if (never.length) lines.push(`Never name: ${never.join(', ')}`);
  lines.push('Never name a competitor and never put a price in the reply.');
  return lines;
}

/**
 * The reply prompt. `knowledge` is the Reviews role's written Playbook and
 * Learnings (lib/team/playbookPrompt.js readPlaybook): how the owner answers
 * reviews, after the rules and the Brief's lines, never a way to switch a rule
 * off (the checks and the guardrail library still run on every reply). None:
 * the prompt is as it always was. The owner's own "Draft a reply" button
 * passes none.
 */
export function buildPrompt(review, brand, brief = null, knowledge = null) {
  const name = brief?.businessName || brand.businessName;
  const who = name ? `You are the owner of "${name}".` : 'You are the owner of this local business.';
  const tone = brand.tone ? ` Write in a ${brand.tone} tone.` : ' Write warmly and professionally.';
  const extra = briefLines(brief);
  const playbook = playbookLines(knowledge, { rules: 'the rules above' });
  const stars = review.starRating ? `${review.starRating}-star` : 'a';
  const body = review.comment ? `They wrote: "${String(review.comment).slice(0, 800)}"` : 'They left no written comment.';
  return {
    system:
      who + tone +
      ' Reply to this customer review in 1-3 short sentences. Thank them by name if given, ' +
      'be specific and human, never robotic, never use hashtags or emoji spam, and never ' +
      'invent facts. For a negative review, acknowledge sincerely and invite them to make it ' +
      'right offline. Output ONLY the reply text — no quotes, no preamble.' +
      (extra.length ? `\n\n${extra.join('\n')}` : '') +
      (playbook.length ? `\n${playbook.join('\n')}` : ''),
    user: `A customer (${review.reviewerName || 'a customer'}) left ${stars} review. ${body}`,
  };
}

async function callHaiku(apiKey, prompt) {
  const res = await fetch(ANTHROPIC_URL, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 300,
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
    }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    const e = new Error(`Anthropic ${res.status}: ${t.slice(0, 200)}`);
    e.status = res.status;
    throw e;
  }
  const data = await res.json();
  return {
    text: (data.content?.[0]?.text || '').trim(),
    inputTokens: data.usage?.input_tokens || 0,
    outputTokens: data.usage?.output_tokens || 0,
  };
}

/**
 * Draft a review reply, metered on the tenant wallet.
 * @returns {Promise<{ ok:true, draft:string, creditsCharged:number|null }
 *                  | { ok:false, code:string, ...detail }>}
 */
export async function draftReviewReply({
  pool, tenantId, userId, review,
  // The saved Brief answers the job reads (ARGUS employees phase 1, §E.4).
  brief = null,
  // A provider stand-in for DEV EXERCISES ONLY, the same seam the content
  // agent's runner has: (prompt) => { text, inputTokens, outputTokens }. Null
  // in every real run, so the model is called and metered as always.
  callImpl = null,
  // The pre-flip "draft unmetered when the price row is missing or spend is
  // switched off" fallback. OFF by default: the review-reply JOB (timer and
  // Run it now) must stop when the platform's spend switch is off, never draft
  // for free (ARGUS employees phase 1, "spend limits respected"). Only the
  // owner's own "Draft a reply" button on the reviews page passes true.
  unmeteredFallback = false,
  // The priced action. The owner's button spends 'my_brand.review_reply' (an
  // assist tool, outside the agent suite's budget); the review-reply JOB
  // spends 'arion.review_reply', which IS agent spend: it counts towards, and
  // is held by, the business's suite spending limit (AGENT_ACTIONS).
  actionType = 'my_brand.review_reply',
  // The platform role this spend is for: ARION's Reviews role when the job
  // drafts (gbpReplyRunner passes it); null for the owner's own button.
  roleKey = null,
  // The Reviews role's written Playbook and Learnings (gbpReplyRunner reads
  // them for the role's run); null for the owner's own button.
  knowledge = null,
}) {
  const apiKey = callImpl ? 'dev-stand-in' : await getApiKey().catch(() => null);
  if (!apiKey) return { ok: false, code: 'not_configured' };
  const brand = await getBrandContext(pool, tenantId);
  const prompt = buildPrompt(review, brand, brief, knowledge);
  const call = callImpl ? async (p) => callImpl(p) : (p) => callHaiku(apiKey, p);

  const metered = await meterAndAudit({
    pool, tenantId, userId,
    actionType,
    provider: 'anthropic', model: MODEL,
    meta: { surface: 'arion.gbp_reviews', reviewId: review.reviewId, stars: review.starRating },
    roleKey,
    runCall: async () => {
      const out = await call(prompt);
      return { inputTokens: out.inputTokens, outputTokens: out.outputTokens, data: out.text };
    },
  });

  if (metered.ok) {
    return {
      ok: true, draft: metered.result,
      creditsCharged: metered.audit?.credits_charged ?? null,
      costUsd: Number(metered.audit?.cost_basis_usd) || 0,
    };
  }
  // Graceful pre-flip, for the owner's own button only: if the pricing row is
  // absent/disabled, still draft (unmetered). The job never takes this path.
  if (unmeteredFallback && (metered.error?.code === 'unknown_action' || metered.error?.code === 'argus_spend_disabled')) {
    const out = await call(prompt);
    return { ok: true, draft: out.text, creditsCharged: null, costUsd: 0 };
  }
  return { ok: false, code: metered.error?.code || 'draft_failed', ...metered.error };
}

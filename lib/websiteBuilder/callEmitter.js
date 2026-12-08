/**
 * Generic emitter call wrapper for the ARION IL website builder.
 * --------------------------------------------------------------------------
 *  1. Looks up the emitter from the registry by `kind`
 *  2. Builds the system + user prompts from brand + sectionContext
 *  3. Calls Anthropic via lib/websiteBuilder/anthropicClient.js
 *  4. Validates the JSON output against the emitter's schema
 *  5. Logs tokens + cost to lumen.ai_usage
 *  6. Optionally converts the block to an Elementor section
 *  7. Returns { ok, block, elementor, tokens, latencyMs, model, error }
 *
 * Persistence of the draft to arion.site_block_draft is the route handler's
 * job, NOT this module's — keeps callEmitter pure-ish + reusable from
 * scripts (verify, smoke tests) without needing a tenant.
 *
 * Logging policy:
 *   - Every call (success OR failure) writes one row to lumen.ai_usage,
 *     with ok=0 + error_code populated on failure. This is the canonical
 *     "did the IL fire?" audit trail.
 *   - We never let an audit write fail the request — wrap in try/catch.
 *
 * Surface name: 'arion.website_builder'  (memory: IL surfaces are per-platform)
 */

import sql from 'mssql';
import { getEmitter } from './emitterRegistry.js';
import { callAnthropic, DEFAULT_MODEL, estimateCostUsd } from './anthropicClient.js';
import { blockToElementorSection } from './elementorAdapter.js';
import { assertTenantUnderCap } from './costGuard.js';
import { pickAndPrepareSection } from './sectionLibrary.js';

export const SURFACE = 'arion.website_builder';

// Conservative estimate for one block emission against haiku-4-5. Real cost
// (computed after the call from token counts) typically lands $0.001-$0.05.
// We use a deliberately-too-high estimate as the cap-check headroom so the
// LAST call before the cap is hit still refuses — better to leave $0.50 on
// the table than charge $0.50 over.
const DEFAULT_ESTIMATED_COST_USD = 0.50;

/**
 * Write one row to lumen.ai_usage. Never throws — logs and swallows on
 * failure (we don't want audit-table issues to break the build flow).
 */
export async function logUsage(pool, {
  tenantId, surface, subKind, model, inputTokens, outputTokens,
  latencyMs, costUsd, ok, errorCode, meta,
}) {
  if (!pool) return;
  try {
    await pool.request()
      .input('tenant_id',     sql.UniqueIdentifier, tenantId)
      .input('surface',       sql.NVarChar(50),     surface)
      .input('sub_kind',      sql.NVarChar(50),     subKind || null)
      .input('provider',      sql.NVarChar(32),     'anthropic')
      .input('model_id',      sql.NVarChar(64),     model || null)
      .input('input_tokens',  sql.Int,              inputTokens || null)
      .input('output_tokens', sql.Int,              outputTokens || null)
      .input('latency_ms',    sql.Int,              latencyMs || null)
      .input('cost_usd',      sql.Decimal(10, 4),   costUsd == null ? null : Number(costUsd))
      .input('ok',            sql.Bit,              ok ? 1 : 0)
      .input('error_code',    sql.NVarChar(64),     errorCode || null)
      .input('meta_json',     sql.NVarChar(sql.MAX), meta ? JSON.stringify(meta) : null)
      .query(`
        INSERT INTO lumen.ai_usage
          (tenant_id, surface, sub_kind, provider, model_id,
           input_tokens, output_tokens, latency_ms, cost_usd,
           ok, error_code, meta_json)
        VALUES
          (@tenant_id, @surface, @sub_kind, @provider, @model_id,
           @input_tokens, @output_tokens, @latency_ms, @cost_usd,
           @ok, @error_code, @meta_json)
      `);
  } catch (e) {
    console.warn(`[callEmitter:logUsage] insert failed (non-fatal): ${e?.message?.slice(0, 200)}`);
  }
}

/**
 * Main entry. The route handler calls this once per generation request.
 *
 * @param {object} args
 * @param {string} args.kind                 — registered emitter kind ('hero', 'services', ...)
 * @param {object} args.brand                — loaded via brandContext.loadBrandContext()
 * @param {object} [args.sectionContext]     — optional per-call overrides
 * @param {string} args.tenantId             — for ai_usage logging
 * @param {string} [args.siteId]             — for ai_usage meta
 * @param {string} [args.userId]             — for ai_usage meta
 * @param {import('mssql').ConnectionPool} [args.pool] — services pool for ai_usage logging
 * @param {{
 *   model?: string,
 *   maxTokens?: number,
 *   skipElementor?: boolean,
 *   skipCapGuard?: boolean,    // verifier scripts only; never set from route handlers
 *   estimatedCostUsd?: number, // override the $0.50 default headroom estimate
 *   skipLibrary?: boolean,     // the Website Studio build needs the block JSON, never a library Elementor tree
 *   callModel?: Function,      // the dev seam (aiDevStub.maybeDevEmitterModel); absent = callAnthropic
 * }} [args.opts]
 *
 * @returns {Promise<{
 *   ok: boolean,
 *   block?: object,
 *   elementor?: object|null,
 *   tokens?: { input: number, output: number, total: number },
 *   latencyMs?: number,
 *   model?: string,
 *   costUsd?: number|null,
 *   raw?: string,                // raw text on validation failure (debug)
 *   error?: { code: string, message: string }
 * }>}
 */
/**
 * The rules every AI website build's writing call is held to (Brandon,
 * production walk 6 Nov 2026: invented reviews, an FAQ promising "2-3 weeks"
 * and nationwide shipping, a "Browse the shop" button with no shop; "If it
 * produces a shit site then I can't sell it"). Added after the emitter's own
 * prompt; they win over it. Pure.
 */
export function siteRulesText(rules = {}) {
  const lines = ['SITE RULES (these win over anything above):'];
  const toldAny = Array.isArray(rules.owner_told) && rules.owner_told.length > 0;
  lines.push(`- FACTS: use only the facts in the business context above${toldAny ? ' and in WHAT THE OWNER TOLD US below' : ''}.` + ' Never invent prices, price ranges, turnaround or lead times, schedules, shipping or delivery areas, guarantees, refund or cancellation policies, years in business, numbers of customers or projects, certifications, licenses, insurance, awards, partners, team members, customer names, or offers (a free quote, free estimate, free consultation or anything else free or discounted) the business did not make. When a line or an answer needs a fact you were not given, say how the customer finds out (for example "Ask us and we will tell you exactly") or leave it out.');
  if (rules.business_name) lines.push(`- The business is called "${rules.business_name}". Use that name exactly.`);
  if (Array.isArray(rules.links) && rules.links.length) {
    const reach = `${rules.phone ? ', the phone (tel:)' : ''}${rules.email ? ', the email (mailto:)' : ''}`;
    lines.push(rules.shop_href
      ? `- LINKS: every button and link goes to one of these pages: ${rules.links.join(', ')}${reach}. The business has an online shop at ${rules.shop_href}: a button to buy or order products goes there. Never link to or mention a cart, booking page, download page or any page not listed; a button to book or ask goes to /contact/.`
      : `- LINKS: every button and link goes to one of these pages: ${rules.links.join(', ')}${reach}. Never link to or mention a shop, cart, store, booking page, download page or any page not listed; a button to buy, order or book goes to /contact/.`);
  }
  // The interview (SCOPE_AI_WEBSITE_INTERVIEW 6 Nov 2026): what the owner said is a fact; nothing else is.
  const told = (Array.isArray(rules.owner_told) ? rules.owner_told : []).map((l) => String(l || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (told.length) {
    lines.push('- WHAT THE OWNER TOLD US (facts, in the owner\'s own words; use them where they fit, never add to them or stretch them):');
    for (const l of told) lines.push(`  * ${l}`);
    lines.push('- Where WHAT THE OWNER TOLD US disagrees with the business context above, the owner is right: use the owner\'s answer and never repeat what it corrected (for example a town, a service or a way to book).');
  }
  lines.push('- Never write a bare page address such as /contact/ or /about/ in a sentence. Say the page by name instead (for example "our Contact page").');
  if (rules.service_focus) lines.push(`- THIS PAGE IS ABOUT ONE SERVICE: "${rules.service_focus}". Write only about it: what it is, who it is for, how it works with this business and how to get started. Use the service name as given.`);
  if (rules.service_details) lines.push(`- WHAT THE OWNER SAID ABOUT "${rules.service_focus || 'this service'}" (facts; build the page on them): ${String(rules.service_details).replace(/\s+/g, ' ').trim()}`);
  lines.push('- Plain, specific words a customer would use. No filler, no placeholders, nothing the owner has to replace.');
  lines.push(NO_EM_DASH_RULE);
  return lines.join('\n');
}

/**
 * No em dashes in a website's words (series video 13 Nov 2026: Golden Hour's
 * new home page read "Pooler, and Richmond Hill<em dash>in studio or wherever
 * you're most comfortable"). Only the interview prompt said so (interview.js);
 * the page writer did not. Every writing call is told, and whatever comes back
 * is cleaned anyway (a model does not always listen).
 */
export const NO_EM_DASH_RULE = '- Never use an em dash. Join the words with a comma, a period, a colon or "and" instead.';

const EM = '—';

/** One string without em dashes: a dash between words becomes ", ", one at either end of a line goes. PURE. */
export function withoutEmDash(text) {
  if (typeof text !== 'string' || !text.includes(EM)) return text;
  return text
    .replace(/^[ \t]*—+[ \t]*/gm, '')
    .replace(/[ \t]*—+[ \t]*$/gm, '')
    .replace(/[ \t]*—+[ \t]*/g, ', ')
    .replace(/,[ \t]*,/g, ',')
    .replace(/,[ \t]*([.!?;:])/g, '$1');
}

/** Every string in a written block, without em dashes (keys and other values untouched). PURE. */
export function blockWithoutEmDashes(value) {
  if (typeof value === 'string') return withoutEmDash(value);
  if (Array.isArray(value)) return value.map(blockWithoutEmDashes);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = blockWithoutEmDashes(v);
    return out;
  }
  return value;
}

export async function callEmitter({
  kind,
  brand,
  sectionContext,
  tenantId,
  siteId,
  userId,
  pool,
  opts,
}) {
  const o = opts || {};
  const emitter = getEmitter(kind);
  if (!emitter) {
    return {
      ok: false,
      error: { code: 'unknown_kind', message: `No emitter registered for kind="${kind}"` },
    };
  }
  if (!brand || typeof brand !== 'object') {
    return { ok: false, error: { code: 'bad_brand', message: 'brand context required' } };
  }
  if (!tenantId) {
    return { ok: false, error: { code: 'bad_tenant', message: 'tenantId required' } };
  }

  const built = emitter.buildPrompts({ brand, sectionContext: sectionContext || {} });
  const system = built.system;
  const user = sectionContext?.site_rules ? `${built.user}\n\n${siteRulesText(sectionContext.site_rules)}` : `${built.user}\n\n${NO_EM_DASH_RULE}`;
  const model = o.model || emitter.model || DEFAULT_MODEL;
  const maxTokens = o.maxTokens || emitter.maxTokens || 1500;

  // ─── SECTION LIBRARY SHORT-CIRCUIT ───────────────────────────────────────
  // If the emitter declares an archetype mapping AND the curated library
  // (migration 029_arion_section_library + the iadm-template-lab blob upload)
  // has variants for it, skip the Anthropic call entirely and inject the
  // best-matching library section directly. Saves $ per onboarding and
  // ships a known-good Elementor structure the founder hand-authored.
  //
  // Tier gating: Lite tier sites do NOT have Elementor Pro installed (see
  // reference_arion_plugin_stack.md), so we exclude Pro-dependent variants
  // (the 11 form-widget sections). For Standard+ tier we allow Pro variants.
  //
  // Bypassed when:
  //   - emitter.archetype is null/missing (e.g. gallery — no library match)
  //   - opts.skipLibrary === true (verifier scripts that need the raw block JSON)
  //   - the library returns no matching variants for the tier (logs and falls through)
  const tier = String(brand?.tier || '').toLowerCase();
  const allowPro = tier !== 'lite';
  if (emitter.archetype && o.skipLibrary !== true) {
    try {
      const picked = await pickAndPrepareSection({
        archetype: emitter.archetype,
        brand,
        allowPro,
        requirePro: false,
      });
      if (picked && picked.sectionJson) {
        // Note: we DO NOT write to lumen.ai_usage on library hits — there was
        // no provider spend. The route handler / onboardingDriver tracks the
        // blueprint_id in provisioning_details_json.sections_used[] for
        // attribution.
        return {
          ok: true,
          // Library sections carry their own copy; there's no semantic block
          // JSON to expose. Set block to a minimal marker so downstream code
          // can detect "this came from the library" without crashing readers
          // that expect an object.
          block: { source: 'section_library', blueprint_id: picked.meta.blueprint_id },
          elementor: picked.sectionJson,
          tokens: { input: 0, output: 0, total: 0 },
          latencyMs: 0,
          model: 'section_library',
          costUsd: 0,
          source: 'section_library',
          blueprint_id: picked.meta.blueprint_id,
          libraryMeta: {
            archetype:    picked.meta.archetype,
            variant_key:  picked.meta.variant_key,
            blueprint_id: picked.meta.blueprint_id,
            version:      picked.meta.version,
            dependencies: picked.meta.dependencies,
          },
        };
      }
      // No variants matched → log and fall through to Anthropic.
      // (Verbose only on the gallery emitter would be noisy; pick the kind
      // here so this line is informative without spamming when archetype is null.)
      console.log(`[callEmitter:${kind}] section library returned no variants for archetype=${emitter.archetype} allowPro=${allowPro} — falling back to scratch-emit`);
    } catch (e) {
      console.warn(`[callEmitter:${kind}] section library lookup failed (non-fatal, falling back to scratch-emit): ${e?.message?.slice(0, 200)}`);
    }
  }

  // ─── COST GUARD ──────────────────────────────────────────────────────────
  // BEFORE the Anthropic call: refuse if this tenant has blown its monthly
  // (or daily) $ cap. Open-fails to ok=true on DB errors so a transient SQL
  // blip doesn't take the builder offline — see lib/websiteBuilder/costGuard.js.
  //
  // We DO NOT write a lumen.ai_usage row on cap-deny — there was no provider
  // spend. The route handler turns this into HTTP 402 (Payment Required).
  if (pool && o.skipCapGuard !== true) {
    const estimatedCostUsd = Number.isFinite(o.estimatedCostUsd) && o.estimatedCostUsd >= 0
      ? Number(o.estimatedCostUsd) : DEFAULT_ESTIMATED_COST_USD;
    const guard = await assertTenantUnderCap(pool, {
      tenantId,
      surface: SURFACE,
      estimatedCostUsd,
    });
    if (!guard.ok) {
      return {
        ok: false,
        error: {
          code: 'cap_exceeded',
          message: `${guard.scope === 'daily' ? 'Daily' : 'Monthly'} AI website builder spend cap reached for this business. Cap=$${guard.capUsd.toFixed(2)}, spent=$${Number(guard.spentUsd).toFixed(2)}, remaining=$${Number(guard.remainingUsd).toFixed(2)}.`,
          scope: guard.scope,
          reason: guard.reason,
          cap: guard.capUsd,
          spent: Number(guard.spentUsd),
          remaining: Number(guard.remainingUsd),
          source: guard.source,
        },
      };
    }
  }

  // opts.callModel: a callAnthropic-shaped stand-in (the dev seam, lib/websiteBuilder/aiDevStub.js
  // maybeDevEmitterModel). Absent = the real client.
  const aiRes = await (typeof o.callModel === 'function' ? o.callModel : callAnthropic)({
    model,
    system,
    user,
    maxTokens,
    responseFormat: 'json',
  });

  const costUsd = estimateCostUsd({
    model: aiRes.model || model,
    inputTokens: aiRes.inputTokens,
    outputTokens: aiRes.outputTokens,
  });

  if (!aiRes.ok) {
    await logUsage(pool, {
      tenantId, surface: SURFACE, subKind: kind, model: aiRes.model || model,
      inputTokens: aiRes.inputTokens, outputTokens: aiRes.outputTokens,
      latencyMs: aiRes.latencyMs, costUsd,
      ok: false, errorCode: aiRes.error?.code || 'unknown',
      meta: { site_id: siteId || null, user_id: userId || null, stage: 'anthropic_call', error: aiRes.error?.message?.slice(0, 200) },
    });
    return {
      ok: false,
      tokens: { input: aiRes.inputTokens, output: aiRes.outputTokens, total: aiRes.inputTokens + aiRes.outputTokens },
      latencyMs: aiRes.latencyMs,
      model: aiRes.model || model,
      costUsd,
      raw: aiRes.text || null,
      error: aiRes.error,
    };
  }

  // Validate the JSON shape against the emitter's schema.
  // The words come back without em dashes, whatever the model wrote (NO_EM_DASH_RULE).
  const v = emitter.validate(blockWithoutEmDashes(aiRes.data));
  if (!v.ok) {
    await logUsage(pool, {
      tenantId, surface: SURFACE, subKind: kind, model: aiRes.model || model,
      inputTokens: aiRes.inputTokens, outputTokens: aiRes.outputTokens,
      latencyMs: aiRes.latencyMs, costUsd,
      ok: false, errorCode: v.error?.code || 'validation_failed',
      meta: { site_id: siteId || null, user_id: userId || null, stage: 'validate', error: v.error?.message?.slice(0, 200) },
    });
    return {
      ok: false,
      tokens: { input: aiRes.inputTokens, output: aiRes.outputTokens, total: aiRes.inputTokens + aiRes.outputTokens },
      latencyMs: aiRes.latencyMs,
      model: aiRes.model || model,
      costUsd,
      raw: aiRes.text || null,
      error: v.error,
    };
  }

  // Success — convert to Elementor unless explicitly skipped.
  let elementor = null;
  let elementorError = null;
  if (!o.skipElementor) {
    try {
      elementor = blockToElementorSection({
        kind,
        block: v.data,
        brand,
        seedId: `${siteId || 'preview'}-${kind}-${Date.now()}`,
      });
    } catch (e) {
      // Non-fatal for the DRAFT (the block JSON is still worth keeping) but
      // never silent: the reason travels back to the caller so the portal can
      // say why the section has no Elementor tree instead of showing a green
      // tick over an unbuildable block.
      elementorError = {
        code: e?.code || 'adapter_error',
        message: String(e?.message || 'elementorAdapter failed').slice(0, 300),
      };
      console.warn(`[callEmitter:${kind}] elementorAdapter refused: ${elementorError.message}`);
    }
  }

  await logUsage(pool, {
    tenantId, surface: SURFACE, subKind: kind, model: aiRes.model || model,
    inputTokens: aiRes.inputTokens, outputTokens: aiRes.outputTokens,
    latencyMs: aiRes.latencyMs, costUsd,
    ok: true, errorCode: null,
    meta: { site_id: siteId || null, user_id: userId || null, stage: 'ok' },
  });

  return {
    ok: true,
    block: v.data,
    elementor,
    elementorError,
    tokens: { input: aiRes.inputTokens, output: aiRes.outputTokens, total: aiRes.inputTokens + aiRes.outputTokens },
    latencyMs: aiRes.latencyMs,
    model: aiRes.model || model,
    costUsd,
  };
}

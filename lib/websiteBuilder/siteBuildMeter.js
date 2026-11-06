// lib/websiteBuilder/siteBuildMeter.js — a full site build, metered at its
// real cost like every other AI call (SCOPE_ARION_REDESIGN step 1 defect,
// 22 Oct 2026: "Full site builds are not metered by any code path").
//
// A build (routes/onboarding/submit.js, the fresh-WordPress branch) makes many
// model calls: the site copy (lib/aiCopy.js), the pictures (lib/imageGen.js)
// and every page section (lib/websiteBuilder/callEmitter.js). Each already
// writes its real cost to lumen.ai_usage under surface 'arion.website_builder'.
// None of them reached argus.ai_call_audit, so "A full site build uses about
// N% of your monthly AI usage" (GET /argus/expected-share?action=
// site_initial_build) never had a history and the business was never charged.
//
// At the end of the build this adds up what those calls cost for this business
// since the build started and records it as ONE call, action
// 'site_initial_build', through lib/argus/callWrapper.js meterAndAudit: the
// same audit row, the same peg (1 credit = $0.004 of real cost, rounded up,
// lib/argus/usageModel.js) and the same debit as every other AI call. The work
// is already done, so the recording is never refused for a low balance
// (alreadySpent). Never throws: metering must not fail a build.

import sql from 'mssql';
import { meterAndAudit } from '../argus/callWrapper.js';

export const ACTION_SITE_BUILD = 'site_initial_build';
export const BUILD_SURFACE = 'arion.website_builder';

// Test seam: production never changes these.
export const siteBuildMeterDeps = { meterAndAudit };

/** What the build's own calls cost, from lumen.ai_usage. */
export async function buildCost(pool, { tenantId, since }) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('since', sql.DateTimeOffset, since)
    .input('surface', sql.NVarChar(50), BUILD_SURFACE)
    .query(`
      SELECT COUNT(*) AS calls,
             SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END) AS ok_calls,
             ISNULL(SUM(cost_usd), 0) AS cost_usd,
             ISNULL(SUM(input_tokens), 0) AS input_tokens,
             ISNULL(SUM(output_tokens), 0) AS output_tokens,
             SUM(CASE WHEN provider = 'openai' THEN 1 ELSE 0 END) AS images
        FROM lumen.ai_usage
       WHERE tenant_id = @tenantId AND surface = @surface AND occurred_at >= @since`);
  const row = r.recordset?.[0] || {};
  return {
    calls: Number(row.calls) || 0,
    okCalls: Number(row.ok_calls) || 0,
    costUsd: Math.round((Number(row.cost_usd) || 0) * 1_000_000) / 1_000_000,
    inputTokens: Number(row.input_tokens) || 0,
    outputTokens: Number(row.output_tokens) || 0,
    images: Number(row.images) || 0,
  };
}

/**
 * What the AI website interview of one website cost since `since` (its calls
 * are rows of the same surface, sub_kind 'interview', meta site_id), for the
 * build's $5 cap (SCOPE_AI_WEBSITE_INTERVIEW 6 Nov 2026). IA pays; nothing here
 * touches the client's AI usage.
 */
export async function interviewCost(pool, { tenantId, siteId, since }) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('since', sql.DateTimeOffset, since)
    .input('surface', sql.NVarChar(50), BUILD_SURFACE)
    .input('siteId', sql.NVarChar(64), String(siteId || ''))
    .query(`
      SELECT ISNULL(SUM(cost_usd), 0) AS cost_usd, COUNT(*) AS calls
        FROM lumen.ai_usage
       WHERE tenant_id = @tenantId AND surface = @surface AND sub_kind = N'interview' AND occurred_at >= @since
         AND UPPER(JSON_VALUE(meta_json, '$.site_id')) = UPPER(@siteId)`);
  const row = r.recordset?.[0] || {};
  return { costUsd: Math.round((Number(row.cost_usd) || 0) * 1_000_000) / 1_000_000, calls: Number(row.calls) || 0 };
}

/**
 * Where one website's interview is counted from: the last day, or since its
 * latest build began when that is later (a new build's interview, never the
 * one before it). Pure.
 */
export function interviewSince(latestBuild, now = Date.now()) {
  const day = now - 24 * 60 * 60 * 1000;
  const at = latestBuild?.created_at ? new Date(latestBuild.created_at).getTime() : NaN;
  return new Date(Number.isFinite(at) && at > day ? at : day);
}

/**
 * Record one full site build at its real cost.
 * @returns {Promise<{ ok: boolean, costUsd?: number, credits?: number, calls?: number, skipped?: string }>}
 */
export async function meterSiteBuild({ pool, tenantId, siteId, since, userId = null }) {
  try {
    const cost = await buildCost(pool, { tenantId, since });
    if (!cost.calls) return { ok: true, skipped: 'no_model_calls', calls: 0 };
    const metered = await siteBuildMeterDeps.meterAndAudit({
      pool, tenantId, userId,
      actionType: ACTION_SITE_BUILD,
      provider: 'anthropic',
      model: 'site_build',
      alreadySpent: true,
      meta: {
        surface: 'arion.site_build', site_id: siteId || null, job_category: 'website',
        calls: cost.calls, ok_calls: cost.okCalls, images: cost.images,
      },
      runCall: async () => ({
        inputTokens: cost.inputTokens,
        outputTokens: cost.outputTokens,
        imageCount: cost.images,
        costUsd: cost.costUsd, // the real cost, added up from the build's calls
        data: null,
      }),
    });
    if (!metered.ok) {
      console.warn(`[siteBuildMeter] site build for ${tenantId} not recorded: ${metered.error?.code} ${metered.error?.message}`);
      return { ok: false, costUsd: cost.costUsd, calls: cost.calls };
    }
    return { ok: true, costUsd: cost.costUsd, calls: cost.calls, credits: Number(metered.audit?.credits_charged ?? 0) };
  } catch (e) {
    console.warn(`[siteBuildMeter] site build metering failed (non-fatal): ${e?.message}`);
    return { ok: false };
  }
}

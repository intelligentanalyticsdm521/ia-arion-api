// lib/render/renderMeter.js - what a render counts as (Brandon's decision 1, 20 Nov 2026).
//
//   "An IDA-made reel or infographic counts on the business's AI usage meter as ONE IDA
//    job (writing + render as one usage line, priced from real cost incl. render time)."
//
// So the render is recorded on the SAME usage line as the words IDA wrote for that
// draft: the same action (arion.social_copy), the same agent and role (ARION, Social
// Media), through the one meter every AI call uses (lib/argus/callWrapper.js). Its price
// is our real cost of the render server's seconds (lib/render/renderServer.js
// renderCostUsd) through the peg (1 credit = $0.004, rounded up). The audit row's meta
// says purpose "social_render" and which draft, so the founder's margin page can still
// tell the writing from the render.
//
// The work is done before it is recorded (alreadySpent): a render is never refused or
// lost for a low balance, and a meter that cannot be reached never loses the reel.
// A render that failed, or one made by this machine's own browser (dev), costs nothing.
//
// A reel the owner makes himself in Canvas Studio is NOT this: it is counted against
// the plan's monthly reel allowance (lib/render/reelAllowance.js).

import { meterAndAudit } from '../argus/callWrapper.js';
import { ACTION } from '../contentAgent/drafting.js';

export const RENDER_PROVIDER = 'ida-render';
export const RENDER_MODEL = 'canvas-studio';

/**
 * Record one finished render on the business's AI usage. Never throws.
 * @returns {Promise<{ charged: boolean, credits: number, costUsd: number }>}
 */
export async function meterRender({ pool, tenantId, outputId, kind, costUsd, wallMs = null, renderMs = null, userId = null, deps = {} }) {
  const cost = Number(costUsd);
  if (!Number.isFinite(cost) || cost <= 0) return { charged: false, credits: 0, costUsd: 0 };
  try {
    const metered = await (deps.meter || meterAndAudit)({
      pool, tenantId, userId, actionType: ACTION.SOCIAL,
      provider: RENDER_PROVIDER, model: RENDER_MODEL,
      meta: { purpose: 'social_render', kind, output_id: String(outputId), wall_ms: wallMs, render_ms: renderMs },
      agentKey: 'arion', roleKey: 'arion.social', alreadySpent: true,
      runCall: async () => ({ inputTokens: 0, outputTokens: 0, imageCount: kind === 'reel' ? 0 : 1, costUsd: cost, data: null }),
    });
    if (!metered?.ok) {
      console.warn(`[render-meter] ${outputId}: not recorded: ${metered?.error?.code || 'meter_failed'}`);
      return { charged: false, credits: 0, costUsd: cost };
    }
    return { charged: true, credits: Number(metered.audit?.credits_charged) || 0, costUsd: cost };
  } catch (err) {
    console.warn(`[render-meter] ${outputId}: not recorded: ${err?.message}`);
    return { charged: false, credits: 0, costUsd: cost };
  }
}

export default { RENDER_PROVIDER, RENDER_MODEL, meterRender };

// lib/seoOwn/limits.js — how many competitors a site's SEO add-on rung may
// watch, from ONE place: lib/seoOnboarding.js TIER_CONFIG.competitor_limit
// (Starter 1, Essentials 3, Growth 5, Authority 10).
//
// The defect (scope section 6, item 12): the Portal's Competitors page held
// its own caps (Starter 2, Essentials 5, Growth 5, Authority 10), so Starter
// and Essentials were offered slots the plan does not have, and nothing on the
// server refused the extra one. The server now sends the limit with the
// competitor list and refuses an add past it; the page shows what it is sent.
import { TIER_CONFIG } from '../seoOnboarding.js';

/** The competitor limit for a rung; 0 for no add-on or a rung this code does not know. */
export function competitorLimitFor(rung) {
  const cfg = TIER_CONFIG[String(rung || '').trim().toLowerCase()];
  return cfg ? Number(cfg.competitor_limit) || 0 : 0;
}

/**
 * May one more competitor be added?
 * @returns {{ ok: true, limit: number } | { ok: false, status: number, code: string, message: string, limit: number }}
 */
export function competitorAddDecision({ rung, existing }) {
  const limit = competitorLimitFor(rung);
  if (limit <= 0) {
    return { ok: false, status: 403, code: 'NO_COMPETITOR_SLOTS', message: 'Watching competitors needs an SEO plan.', limit };
  }
  if (Number(existing) >= limit) {
    return {
      ok: false,
      status: 400,
      code: 'COMPETITOR_LIMIT_REACHED',
      message: `Your SEO plan watches up to ${limit} competitor${limit === 1 ? '' : 's'}, and ${limit === 1 ? 'that slot is' : 'all of them are'} in use. Remove one first, or move to a larger SEO plan.`,
      limit,
    };
  }
  return { ok: true, limit };
}

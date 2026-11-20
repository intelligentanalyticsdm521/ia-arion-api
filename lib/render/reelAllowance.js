// lib/render/reelAllowance.js - the monthly reel allowance (Brandon's decision 1, 20 Nov 2026):
//
//   "A reel the owner makes himself in Canvas counts against a monthly reel allowance per
//    plan (numbers are his pricing call: build the counter and the limit setting, default
//    unlimited until he sets numbers)."
//
// THE COUNTER: arion.canvas_reel_use, one row per reel an owner made himself in Canvas
// Studio (migration 179). The month is the calendar month in UTC.
//
// THE LIMIT SETTING: the app setting CANVAS_REEL_MONTHLY_LIMITS, JSON by plan name, e.g.
//   {"pro": 10, "business": 40, "ultra": null, "default": 5}
// A plan that is not named uses "default"; no setting, no "default", or null = UNLIMITED.
// No number is set today: every plan is unlimited and the counter only counts
// (pricing open list: the numbers per plan are Brandon's call).
//
// An IDA-made reel is NOT counted here: it is one IDA job on the business's AI usage
// (lib/render/renderMeter.js).
//
// Guarded on the migration: without the table nothing is counted and nothing is refused.

import sql from 'mssql';

export const ALLOWANCE_WORDS = Object.freeze({
  over: (limit) => `You've made this month's ${limit} reel${limit === 1 ? '' : 's'} on your plan. The count starts again on the 1st. A bigger plan includes more.`,
  left: (used, limit) => (limit == null
    ? `${used} reel${used === 1 ? '' : 's'} made this month.`
    : `${used} of ${limit} reel${limit === 1 ? '' : 's'} made this month.`),
});

/** The limits by plan from the setting. A bad setting is no limits (never a refusal from a typo). PURE. */
export function limitsFrom(env = process.env) {
  const raw = String(env.CANVAS_REEL_MONTHLY_LIMITS || '').trim();
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out = {};
    for (const [k, n] of Object.entries(v)) {
      if (n === null) out[String(k).toLowerCase()] = null;
      else if (Number.isInteger(n) && n >= 0) out[String(k).toLowerCase()] = n;
    }
    return out;
  } catch {
    console.warn('[reel-allowance] CANVAS_REEL_MONTHLY_LIMITS is not readable JSON: every plan is unlimited until it is fixed.');
    return {};
  }
}

/** This plan's monthly reel limit: a whole number, or null for unlimited. PURE. */
export function limitFor(planKey, env = process.env) {
  const limits = limitsFrom(env);
  const key = String(planKey || '').trim().toLowerCase();
  if (key && Object.prototype.hasOwnProperty.call(limits, key)) return limits[key];
  return Object.prototype.hasOwnProperty.call(limits, 'default') ? limits.default : null;
}

/** The plan's name from the entitlements answer (platform-api), read leniently. PURE. */
export function planKeyOf(entitlements) {
  const e = entitlements || {};
  return String(e.usage_plan?.plan_key || e.usage_plan?.plan || e.suite?.tier || e.plan_key || e.plan || e.tier || '').trim().toLowerCase() || null;
}

let _ready = null;
/** Is migration 179 on this database? Remembered once true. */
export async function allowanceReady(pool) {
  if (_ready === true) return true;
  try {
    const r = await pool.request().query("SELECT CASE WHEN OBJECT_ID('arion.canvas_reel_use', 'U') IS NOT NULL THEN 1 ELSE 0 END AS ready");
    _ready = Number(r.recordset?.[0]?.ready) === 1;
  } catch { _ready = false; }
  return _ready;
}
/** Tests. */
export function _setAllowanceReady(v) { _ready = v; }

/** Reels this business's people made in Canvas Studio this calendar month (UTC). 0 without the table. */
export async function usedThisMonth(pool, tenantId) {
  if (!(await allowanceReady(pool))) return 0;
  const r = await pool.request().input('t', sql.UniqueIdentifier, tenantId)
    .query(`SELECT COUNT(*) AS n FROM arion.canvas_reel_use
             WHERE tenant_id = @t AND made_at >= DATEFROMPARTS(YEAR(SYSUTCDATETIME()), MONTH(SYSUTCDATETIME()), 1)`);
  return Number(r.recordset?.[0]?.n) || 0;
}

/** Where the business stands: { used, limit (null = unlimited), left (null = unlimited), allowed, words }. */
export async function allowance(pool, { tenantId, planKey = null, env = process.env }) {
  const limit = limitFor(planKey, env);
  const used = await usedThisMonth(pool, tenantId);
  const allowed = limit == null || used < limit;
  return {
    used, limit, left: limit == null ? null : Math.max(0, limit - used), allowed,
    words: allowed ? ALLOWANCE_WORDS.left(used, limit) : ALLOWANCE_WORDS.over(limit),
  };
}

/**
 * Count one reel the owner is making in Canvas Studio. Refused (nothing counted) when the
 * month's allowance is used up. Without the table: allowed, not counted.
 * @returns {Promise<{ ok: boolean, counted: boolean, used, limit, left, words }>}
 */
export async function countReel(pool, { tenantId, userId = null, seconds = null, source = 'canvas_studio', planKey = null, env = process.env }) {
  const before = await allowance(pool, { tenantId, planKey, env });
  if (!before.allowed) return { ok: false, counted: false, ...before };
  if (!(await allowanceReady(pool))) return { ok: true, counted: false, ...before };
  const secs = Number.isFinite(Number(seconds)) && Number(seconds) > 0 ? Math.min(600, Math.round(Number(seconds))) : null;
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('u', sql.UniqueIdentifier, userId || null)
    .input('s', sql.Int, secs)
    .input('src', sql.NVarChar(40), String(source || 'canvas_studio').slice(0, 40))
    .query('INSERT INTO arion.canvas_reel_use (tenant_id, user_id, seconds, source) VALUES (@t, @u, @s, @src)');
  const used = before.used + 1;
  return {
    ok: true, counted: true, used, limit: before.limit,
    left: before.limit == null ? null : Math.max(0, before.limit - used), allowed: true,
    words: ALLOWANCE_WORDS.left(used, before.limit),
  };
}

export default { ALLOWANCE_WORDS, limitsFrom, limitFor, planKeyOf, allowanceReady, usedThisMonth, allowance, countReel };

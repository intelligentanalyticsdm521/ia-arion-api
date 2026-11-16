// lib/planCap.js: the plan caps' switch, near-limit note and log line (PLAN_IDA_WORK_2026-11-10
// item 3.9, 16 Nov 2026). The same small file is in oliver-api, LUMEN and arion-api, each with
// its own caps.
//
// One setting per cap. A NEW cap is DARK until the owner switches it on (default OFF); a cap that
// already refused on production before its setting existed is ON unless switched off (default ON,
// CAP_DEFAULT_ON: a release never changes what production does without the owner's go). With
// the setting OFF the cap still counts and logs what it would have done, and the add goes
// through exactly as before. With it ON the add that goes past the plan's number is refused with
// a plain sentence naming the number and the way up, and an add that brings the business to 80%
// or more of its number carries a 'near your limit' note. The numbers are the catalog's
// (core.features limit_by_tier, the entitlement answer's features[key].limit), never typed here.
//
//   CAP_ARION_STORAGE_ENFORCE        ARION storage (lib/arionStorage.js; LUMEN has the same setting
//                                    for the Media Library); default ON (refused on production
//                                    since 16 Nov 2026), 'off' turns it off

/** The one setting per cap in this app. */
export const CAP_SETTING = Object.freeze({ arion_storage: 'CAP_ARION_STORAGE_ENFORCE' });

/** The settings that are ON when not set: caps that already refused on production. */
export const CAP_DEFAULT_ON = Object.freeze(['CAP_ARION_STORAGE_ENFORCE']);

/** The share of the plan's number at which the 'near your limit' note shows. */
export const NEAR_SHARE = 0.8;

/**
 * Is this cap's setting ON? on / true / 1 / yes (any case) switch it on, off / false / 0 / no switch
 * it off; not set, or anything else, is the cap's default (CAP_DEFAULT_ON).
 */
export function capEnforced(setting, env = process.env) {
  const v = String(env?.[setting] ?? '').trim();
  if (/^(on|true|1|yes)$/i.test(v)) return true;
  if (/^(off|false|0|no)$/i.test(v)) return false;
  return CAP_DEFAULT_ON.includes(setting);
}

/**
 * Where an add leaves the business against its number. PURE.
 *   { limit, used, after, over, near }
 *   over  the add goes past the number (after > limit)
 *   near  the add leaves it at 80% or more of the number, and not past it
 * A limit that is not a number 0 or more is no limit: over and near are false.
 */
export function capStatus({ used, limit, adding = 1 } = {}) {
  const u = Math.max(0, Number(used) || 0);
  const a = Math.max(0, Number(adding) || 0);
  const after = u + a;
  if (!Number.isFinite(limit) || limit < 0) return { limit: null, used: u, after, over: false, near: false };
  const over = after > limit;
  const near = !over && limit > 0 && after >= limit * NEAR_SHARE;
  return { limit, used: u, after, over, near };
}

/** The log line for a cap that would refuse or is near, ON or OFF. Never throws. */
export function logCap(cap, tenantId, { used, after, limit, over, near, enforced }) {
  if (!over && !near) return;
  try {
    console.warn(`[planCap] ${cap} business=${tenantId} used=${used} after=${after} limit=${limit} ${over ? (enforced ? 'refused' : 'would refuse, setting off, allowed') : (enforced ? 'near limit, note sent' : 'near limit, setting off')}`);
  } catch { /* logging never breaks an add */ }
}

/** '1 GB' style counts: '1 website' / '2 websites'. PURE. */
export function countWords(n, one, many) {
  return `${Number(n).toLocaleString('en-US')} ${Number(n) === 1 ? one : many}`;
}

/** The ways up a cap's note and refusal name. */
export const WAY_UP_KINDS = Object.freeze(["addon", "volume", "upgrade"]);

/**
 * The ONE shape every cap's "near your limit" note and refusal carries (16 Nov 2026, so a limit
 * screen can draw a bar without more API work). PURE.
 *   { setting, limit, used, unit, wayUp: { kind, label, priceMonthly? }, sentence }
 *   setting   the cap's setting name (CAP_SETTING)
 *   limit     the plan's number, in `unit` (extras bought included)
 *   used      in use: AFTER the add for a note, NOW for a refusal
 *   unit      "users", "social networks", "social posts a month", "contacts", "GB"
 *   wayUp     kind "addon" (a bought extra), "volume" (a bigger contact volume) or "upgrade";
 *             label is a short button label; priceMonthly (USD) only where the catalog states it
 *   sentence  the same plain words as the note's or refusal's message
 */
export function capShape({ setting, limit, used, unit, wayUp, sentence }) {
  const w = wayUp && typeof wayUp === "object" ? wayUp : {};
  const way = { kind: WAY_UP_KINDS.includes(w.kind) ? w.kind : "upgrade", label: String(w.label || "") };
  if (typeof w.priceMonthly === "number" && Number.isFinite(w.priceMonthly) && w.priceMonthly >= 0) way.priceMonthly = w.priceMonthly;
  const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : null);
  return { setting: String(setting || ""), limit: num(limit), used: num(used), unit: String(unit || ""), wayUp: way, sentence: String(sentence || "") };
}

/** The `limit_note` a route's answer carries: the long-standing { kind, message } plus the shape. PURE. */
export function limitNoteOf(kind, shape) {
  return { kind, message: shape.sentence, ...shape };
}

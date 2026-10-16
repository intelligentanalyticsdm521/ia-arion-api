// lib/seoAi/cadence.js — how often the AI answer runner may ask, and which
// engines (Brandon, 11 Oct 2026: AI checks are WEEKLY at most, monthly where a
// prompt says so, none on Starter and Essentials; never daily). Pure.
//
// The weekly ceiling is enforced HERE, in code: whatever a prompt or a tier
// says, aiCadenceDays never answers fewer than AI_MIN_DAYS days, and a rung
// with no AI engines answers null (no checks at all). arion.seo_prompt's CHECK
// (migration 079) has no 'daily' value either; this is the second lock.

import { aiEnginesForRung, SEO_ADDON_RUNGS } from '../seoOwn/engines.js';
import { AI_PROMPTS_PER_ENGINE } from '../aiPromptPolicy.js';

/** The fewest days between two checks of one prompt on one engine. */
export const AI_MIN_DAYS = 7;
const MONTHLY_DAYS = 30;

/** The most prompts a site's answers are checked for (the add-on's prompt count). */
export const AI_PROMPT_CAP = AI_PROMPTS_PER_ENGINE;

/**
 * The AI engines our runner asks. Every AI engine in lib/seoOwn/engines.js
 * (Growth: the two Google ones; Authority: all five, Claude included, Brandon
 * 11 Oct 2026). Perplexity is not one and never will be (migration 079 CHECK).
 */
export function runnerEnginesFor(rung, promptEngines = null) {
  const allowed = aiEnginesForRung(rung);
  const wanted = String(promptEngines || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return wanted.length ? allowed.filter((e) => wanted.includes(e)) : allowed;
}

/**
 * Days between two checks for a prompt at a rung, or null when the rung has
 * no AI checks. 'tier' (the default) and 'weekly' are weekly; 'monthly' is
 * monthly. Never fewer than AI_MIN_DAYS.
 */
export function aiCadenceDays(rung, promptCadence = 'tier') {
  const r = String(rung || '').trim().toLowerCase();
  if (!SEO_ADDON_RUNGS.includes(r) || aiEnginesForRung(r).length === 0) return null;
  const c = String(promptCadence || 'tier').trim().toLowerCase();
  const days = c === 'monthly' ? MONTHLY_DAYS : AI_MIN_DAYS;
  return Math.max(AI_MIN_DAYS, days);
}

/** 'YYYY-MM-DD' of a Date or date-like value, in UTC. Pure. */
export function ymd(d) {
  if (!d) return null;
  if (d instanceof Date) return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  const s = String(d).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/** Whole days from `a` to `b` (both 'YYYY-MM-DD'). Pure. */
export function daysBetween(a, b) {
  const x = Date.parse(`${ymd(a)}T00:00:00Z`);
  const y = Date.parse(`${ymd(b)}T00:00:00Z`);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return Math.round((y - x) / 86400000);
}

/**
 * Is a prompt due on an engine today? Due when it was never bought, or the
 * last buy was `days` or more days ago. `days` null (no AI checks) is never due.
 */
export function isDue(lastBoughtFor, today, days) {
  if (days == null) return false;
  const d = Math.max(AI_MIN_DAYS, Number(days));
  if (!lastBoughtFor) return true;
  const gap = daysBetween(lastBoughtFor, today);
  return gap == null ? false : gap >= d;
}

/** The next day a prompt is due, from its last buy. Pure. */
export function nextDueDay(lastBoughtFor, today, days) {
  if (days == null) return null;
  if (!lastBoughtFor) return ymd(today);
  const t = Date.parse(`${ymd(lastBoughtFor)}T00:00:00Z`) + Math.max(AI_MIN_DAYS, Number(days)) * 86400000;
  const next = new Date(t).toISOString().slice(0, 10);
  return next < ymd(today) ? ymd(today) : next;
}

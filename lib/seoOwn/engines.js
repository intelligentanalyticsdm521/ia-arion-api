// lib/seoOwn/engines.js — the engines OUR SEO tables name, and which SEO
// add-on rung gets each (Brandon, 11 Oct 2026; migration 079 holds the same
// lists in its CHECKs).
//
// AI engines: Growth has the two Google ones; Authority has all five, Claude
// included. Perplexity stays consulting-only and is never an SEO engine, so it
// is not in this list on purpose.
//
// lib/seoOnboarding.js TIER_CONFIG.ai_engines is SE Ranking's provisioning list
// (four engines, no Claude) and keeps running untouched for the side by side
// month; this file is the list our own pages and runner read.

export const SEO_ADDON_RUNGS = ['starter', 'essentials', 'growth', 'authority'];

export const AI_ENGINES = Object.freeze([
  { key: 'google_ai_overview', label: 'Google AI Overviews', minRung: 'growth' },
  { key: 'google_ai_mode', label: 'Google AI Mode', minRung: 'growth' },
  { key: 'chatgpt', label: 'ChatGPT', minRung: 'authority' },
  { key: 'gemini', label: 'Gemini', minRung: 'authority' },
  { key: 'claude', label: 'Claude', minRung: 'authority' },
]);

export const CLASSIC_ENGINES = Object.freeze([
  { key: 'google_desktop', label: 'Google' },
  { key: 'google_mobile', label: 'Google Mobile' },
  { key: 'bing_desktop', label: 'Bing' },
  { key: 'bing_mobile', label: 'Bing Mobile' },
]);

const rungIndex = (r) => SEO_ADDON_RUNGS.indexOf(String(r || '').trim().toLowerCase());

/** Does a site's SEO add-on rung reach `minRung`? A missing rung never does. */
export function rungReaches(siteRung, minRung) {
  const have = rungIndex(siteRung);
  return have >= 0 && have >= rungIndex(minRung);
}

/** The AI engine keys a rung includes, in display order. */
export function aiEnginesForRung(rung) {
  return AI_ENGINES.filter((e) => rungReaches(rung, e.minRung)).map((e) => e.key);
}

/** 'available' | 'upgrade_growth' | 'upgrade_authority' for one AI engine at a rung. */
export function aiEngineGate(rung, engineKey) {
  const e = AI_ENGINES.find((x) => x.key === engineKey);
  if (!e) return 'not_an_engine';
  if (rungReaches(rung, e.minRung)) return 'available';
  return e.minRung === 'growth' ? 'upgrade_growth' : 'upgrade_authority';
}

// lib/arionCatalog.js - ARION's numbers from the catalog (Brandon, 10 Nov 2026,
// SCOPE_ARION_CATALOG_2026-11-10, approved). lib/arionCatalog.json is platform-api's ARION rows
// (My Brand's included: social and Creative Studio are ARION's), exported there by
// scripts/_export-product-catalog.mjs arion; test/arion-plans-catalog.test.js fails when the copy and
// the seed differ. Nothing here states a number of its own. PURE.
import fs from 'node:fs';

export const ARION_CATALOG = JSON.parse(fs.readFileSync(new URL('./arionCatalog.json', import.meta.url), 'utf8'));
export const ARION_TIERS = Object.freeze(['lite', 'standard', 'pro', 'business']);

/** One capability row of the copy, or null. */
export function arionCapability(key) {
  return (ARION_CATALOG.capabilities || []).find((c) => c.key === key) || null;
}

/**
 * A limit / usage row's number for a tier: the tier's own, else the nearest tier below it that the
 * row names (a tier above the highest one listed carries that one's number; null = no limit).
 * Enterprise reads Business. undefined when the row or the tier is unknown.
 */
export function arionLimit(key, tier) {
  const row = arionCapability(key);
  if (!row || !row.limit_by_tier) return undefined;
  const t = String(tier || '').toLowerCase() === 'enterprise' ? 'business' : String(tier || '').toLowerCase();
  const i = ARION_TIERS.indexOf(t);
  if (i < 0) return undefined;
  for (let j = i; j >= 0; j--) {
    if (Object.prototype.hasOwnProperty.call(row.limit_by_tier, ARION_TIERS[j])) return row.limit_by_tier[ARION_TIERS[j]];
  }
  return undefined;
}

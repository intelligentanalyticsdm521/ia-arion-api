// lib/seoFeedAuto.js — our own SEO checks come ON with the plan (Brandon,
// 23 Oct 2026: "should just be turned on automatically for whatever plan they
// are on").
//
// arion.site.seo_feed_on stays THE switch every runner reads (ranks, AI
// mentions, the map grid, keyword data, backlinks, the mention finder, the page
// fallback; arion-func's timers too). What changed is who sets it:
//
//   - a site with an SEO add-on tier (seo_addon_tier not null) is ON, at its
//     plan's schedule (lib/seoFeedPlan.js) and inside its plan's monthly cap
//     (lib/seoFeedCost.js TIER_MONTH_CAP_USD). Migration 097 turns existing
//     sites on; lib/purchaseTierSync.js turns a site on in the same write that
//     raises its SEO tier; migration 097 makes 1 the column's default.
//   - the agency's switch on SEO > Rankings (routes/arion/seoFeed.js) is a STOP
//     switch: "Pause checks for this website" / "Turn checks back on".
//   - a HAND-MADE OFF is seo_feed_on = 0 with seo_feed_switched_at set (the
//     agency's PUT is the only writer that sets seo_feed_switched_at to a time
//     while setting seo_feed_on to 0). Nothing automatic ever turns a
//     hand-made off back on. Turning checks back on by hand sets seo_feed_on
//     to 1, which ends the hand-made off.
//   - losing the SEO tier turns checks off (dropSiteSeoTier in
//     lib/purchaseTierSync.js). That write clears seo_feed_switched_* when it
//     turns a site off, so a system-made off is never read as a hand-made one;
//     a site already paused by hand keeps its pause.

const isOn = (v) => v === true || v === 1 || v === '1';

/** Does the site have an SEO add-on tier? */
export function hasSeoTier(site) {
  return !!String(site?.seo_addon_tier ?? '').trim();
}

/** Did the agency pause this site's checks by hand? (seo_feed_on 0, seo_feed_switched_at set) */
export function isHandMadeOff(site) {
  return !!site && !isOn(site.seo_feed_on) && site.seo_feed_switched_at !== null && site.seo_feed_switched_at !== undefined && site.seo_feed_switched_at !== '';
}

/** Are the checks on for this site: switched on AND an SEO tier to run them at. */
export function checksOn(site) {
  return !!site && isOn(site.seo_feed_on) && hasSeoTier(site);
}

/**
 * The SQL twin of "not a hand-made off", for a row alias. Every automatic
 * write that may turn checks ON carries it (purchaseTierSync, migration 097).
 * seo_feed_on is NOT NULL (migration 081), so the OR is never unknown.
 */
export const notHandMadeOffSql = (alias = 's') => `(${alias}.seo_feed_on = 1 OR ${alias}.seo_feed_switched_at IS NULL)`;

-- 097_seo_feed_on_with_plan.sql
-- TARGET DB: iadm_services.
--
-- Brandon, 23 Oct 2026: our own SEO checks (ranks, AI mentions, the map grid,
-- keyword data, backlinks, the mention finder, the page fallback) "should just
-- be turned on automatically for whatever plan they are on". Until now every
-- site started OFF (migration 081, DEFAULT 0) and the agency switched each one
-- on from SEO > Rankings.
--
--   arion.site.seo_feed_on   DEFAULT 1 from here on. A site with an SEO add-on
--                            tier is ON at its plan's schedule and inside its
--                            plan's monthly cap (lib/seoFeedPlan.js,
--                            lib/seoFeedCost.js TIER_MONTH_CAP_USD); the
--                            runners still need the tier, so a new row without
--                            one buys nothing.
--   existing sites           seo_feed_on = 1 for every site that has a
--                            seo_addon_tier and NO hand-made off.
--
-- A HAND-MADE OFF is seo_feed_on = 0 with seo_feed_switched_at set: the agency
-- switched the site off by hand (PUT /arion/seo/feed/switch, the only writer
-- of seo_feed_switched_at). It stays off; nothing here turns it on
-- (lib/seoFeedAuto.js notHandMadeOffSql is the same rule in the code).
-- A site whose switched_at is set and that is already on is left as it is.
--
-- Needs 081 (the columns). Re-run safe: the default is swapped only while it is
-- still 0, and the backfill only touches rows still off with no hand-made off.
-- Nothing is dropped. Nothing here belongs to one business.

PRINT '[097] seo_feed_on: on with the plan';
GO

-- ── The default: 1 for new rows ───────────────────────────────────────────
IF EXISTS (SELECT 1 FROM sys.default_constraints
            WHERE name = 'DF_site_seo_feed_on' AND parent_object_id = OBJECT_ID('arion.site')
              AND REPLACE(REPLACE(definition, '(', ''), ')', '') = '0')
  ALTER TABLE arion.site DROP CONSTRAINT DF_site_seo_feed_on;
GO
IF COL_LENGTH('arion.site', 'seo_feed_on') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = 'DF_site_seo_feed_on' AND parent_object_id = OBJECT_ID('arion.site'))
  ALTER TABLE arion.site ADD CONSTRAINT DF_site_seo_feed_on DEFAULT (1) FOR seo_feed_on;
GO

-- ── Existing sites with an SEO tier and no hand-made off: on ──────────────
UPDATE arion.site
   SET seo_feed_on = 1
 WHERE seo_feed_on = 0
   AND seo_feed_switched_at IS NULL
   AND seo_addon_tier IS NOT NULL AND LEN(LTRIM(RTRIM(seo_addon_tier))) > 0;
PRINT CONCAT('  sites turned on with their plan: ', @@ROWCOUNT);
GO

SELECT
  (SELECT definition FROM sys.default_constraints WHERE name = 'DF_site_seo_feed_on' AND parent_object_id = OBJECT_ID('arion.site')) AS seo_feed_on_default,
  (SELECT COUNT(*) FROM arion.site WHERE seo_feed_on = 1) AS sites_on,
  (SELECT COUNT(*) FROM arion.site WHERE seo_feed_on = 0 AND seo_feed_switched_at IS NOT NULL) AS sites_paused_by_hand,
  (SELECT COUNT(*) FROM arion.site WHERE seo_feed_on = 0 AND seo_feed_switched_at IS NULL
      AND seo_addon_tier IS NOT NULL AND LEN(LTRIM(RTRIM(seo_addon_tier))) > 0) AS sites_with_a_tier_still_off;

PRINT '[097] done';
GO

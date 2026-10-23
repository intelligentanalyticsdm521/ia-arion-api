-- 098_location_coords.sql
-- TARGET DB: iadm_services.
--
-- 23 Oct 2026: arion.business_location has a city and a place id but no
-- latitude or longitude for any business, so the map grid (lib/seoGrid) can
-- never run and the local rank checks never read from the business's spot.
-- lib/seoOwn/locationCoords.js now fills them from the place id through the
-- data feed we already pay for (DataForSEO Business Data, Google My Business
-- Info, live: $0.0054 a lookup), once per place id.
--
--   arion.business_location.coords_source    who set latitude/longitude:
--                                             'feed'    the lookup above
--                                             'by_hand' a person
--                                             'google'  the Business Profile
--                                             NULL with coordinates present is
--                                             treated as set by hand: the
--                                             lookup never overwrites it
--   arion.business_location.coords_place_id   the place id the feed's
--                                             coordinates were looked up for;
--                                             when place_id changes the lookup
--                                             runs again (feed rows only)
--   arion.business_location.coords_set_at     when they were set
--   CK_seo_feed_cost_purpose                  + location_coords (each lookup's
--                                             cost row)
--
-- Additive and re-run safe. Nothing is dropped except the purpose CHECK, which
-- is put back at once with the wider list. Nothing here belongs to one business.

PRINT '[098] business_location coordinates source; seo_feed_cost purpose location_coords';
GO

IF COL_LENGTH('arion.business_location', 'coords_source') IS NULL
  ALTER TABLE arion.business_location ADD coords_source NVARCHAR(10) NULL;
GO
IF COL_LENGTH('arion.business_location', 'coords_place_id') IS NULL
  ALTER TABLE arion.business_location ADD coords_place_id NVARCHAR(100) NULL;
GO
IF COL_LENGTH('arion.business_location', 'coords_set_at') IS NULL
  ALTER TABLE arion.business_location ADD coords_set_at DATETIMEOFFSET NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_business_location_coords_source' AND parent_object_id = OBJECT_ID('arion.business_location'))
  ALTER TABLE arion.business_location ADD CONSTRAINT CK_business_location_coords_source
    CHECK (coords_source IS NULL OR coords_source IN (N'feed', N'by_hand', N'google'));
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints
            WHERE name = 'CK_seo_feed_cost_purpose' AND parent_object_id = OBJECT_ID('arion.seo_feed_cost')
              AND definition NOT LIKE '%''location_coords''%')
  ALTER TABLE arion.seo_feed_cost DROP CONSTRAINT CK_seo_feed_cost_purpose;
GO
IF OBJECT_ID('arion.seo_feed_cost', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_seo_feed_cost_purpose' AND parent_object_id = OBJECT_ID('arion.seo_feed_cost'))
  ALTER TABLE arion.seo_feed_cost ADD CONSTRAINT CK_seo_feed_cost_purpose
    CHECK (purpose IS NULL OR purpose IN (N'rank', N'local_rank', N'ai', N'backlinks', N'keyword_data', N'mentions', N'page_read', N'location_coords',
                                          N'rank_check', N'ai_check', N'listing_finder', N'audit'));
GO

PRINT '[098] done';
GO

-- 091_site_design_staging.sql
--
-- Staging rebuilt on our own data (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22,
-- work step 5): a website's design (the Design Builder's site: pages, header,
-- footer, theme, as JSON) is kept on the platform per environment, so
-- staging is a second copy of OUR data, not a copy of a host's WordPress.
-- Create staging copies production; Sync copies production over staging;
-- Push copies staging over production (and the Portal publishes it).
-- lib/siteDesign/* and routes/arion/siteDesign.js do the work.
--
--   arion.site_design  one row per site and environment ('production' | 'staging'):
--                      the design JSON, its sha256, when and by whom it changed,
--                      and (staging) when it was last copied from production.
--   arion.site         + staging_created_at   when staging was created (NULL = none)
--
-- Additive, guarded, re-run safe. Safe before the code: nothing old reads these.
--
-- TARGET DB: iadm_services.

IF OBJECT_ID('arion.site', 'U') IS NULL
  RAISERROR('arion.site is missing: apply 001 first.', 16, 1);
GO

IF COL_LENGTH('arion.site', 'staging_created_at') IS NULL
BEGIN
  ALTER TABLE arion.site ADD staging_created_at DATETIMEOFFSET NULL;
  PRINT '  + arion.site.staging_created_at';
END
GO

IF OBJECT_ID('arion.site_design', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_design (
    site_id          UNIQUEIDENTIFIER NOT NULL,
    env              NVARCHAR(20) NOT NULL,
    design_json      NVARCHAR(MAX) NOT NULL,
    content_hash     CHAR(64) NOT NULL,
    updated_at       DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_design_updated DEFAULT SYSDATETIMEOFFSET(),
    updated_by       NVARCHAR(200) NULL,
    synced_from_at   DATETIMEOFFSET NULL,
    CONSTRAINT PK_site_design PRIMARY KEY (site_id, env),
    CONSTRAINT CK_site_design_env CHECK (env IN (N'production', N'staging'))
  );
  PRINT '  + arion.site_design';
END
GO

-- 122_meta_ads_data.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe. NOT APPLIED ANYWHERE YET.
-- Runs after 120_paid_ads.sql.
--
-- HH2 ARION paid ads, phase 2 (Meta): the nightly Facebook / Instagram ads results per campaign
-- per day (boosted posts included: a boost is a campaign), written by lib/ads/adsSync.js from the
-- Marketing API insights (lib/ads/metaAds.js) for each business's connected Meta ad account
-- (arion.ads_connection platform = 'meta'). Same shape as arion.google_ads_data so the Growth
-- scorecard (HL7) reads spend from both.

PRINT '[122] ARION paid ads: meta_ads_data';
GO

IF OBJECT_ID('arion.meta_ads_data', 'U') IS NULL
BEGIN
  CREATE TABLE arion.meta_ads_data (
    id                BIGINT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_arion_meta_ads_data PRIMARY KEY,
    tenant_id         UNIQUEIDENTIFIER NOT NULL,
    ad_account_id     NVARCHAR(20)     NOT NULL,
    report_date       DATE             NOT NULL,
    campaign_id       NVARCHAR(40)     NOT NULL,
    campaign_name     NVARCHAR(255)    NULL,
    impressions       BIGINT           NOT NULL CONSTRAINT DF_arion_mad_impr DEFAULT 0,
    clicks            BIGINT           NOT NULL CONSTRAINT DF_arion_mad_clicks DEFAULT 0,
    cost_cents        BIGINT           NOT NULL CONSTRAINT DF_arion_mad_cost DEFAULT 0,
    synced_at         DATETIME2        NOT NULL CONSTRAINT DF_arion_mad_synced DEFAULT SYSUTCDATETIME()
  );
  CREATE UNIQUE INDEX UX_arion_meta_ads_data_day ON arion.meta_ads_data (tenant_id, ad_account_id, campaign_id, report_date);
  CREATE INDEX IX_arion_meta_ads_data_tenant_date ON arion.meta_ads_data (tenant_id, report_date);
  PRINT '  + arion.meta_ads_data';
END
GO

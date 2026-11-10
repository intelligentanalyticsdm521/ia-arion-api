-- 120_paid_ads.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe. NOT APPLIED ANYWHERE YET.
--
-- HH2 ARION paid ads (SCOPE_ARION_PAID_ADS_2026-11-10). Builder A's reserved ARION numbers: 120-124.
--
--   arion.google_ads_data          DEFECT FIX: routes/arion/integrations.js GET /ads has read this
--                                  table since migration 001 but NO migration creates it (found
--                                  10 Nov 2026; logged on MASTER_DEFECT_REGISTER). On a clean
--                                  database GET /ads answers 500. Created here, in the shape the
--                                  nightly sync writes (lib/ads/adsSync.js). The GET keeps working
--                                  (tenant_id, site_id, report_date are the columns it filters on).
--                                  If a hand-made table exists on an environment, this migration
--                                  leaves it alone and PRINTs; compare its columns before the sync runs.
--   arion.ads_connection           one row per business per ad platform account: Google Ads accounts
--                                  linked to IA's manager account (link_status pending -> active),
--                                  Meta ad accounts; the daily cap the owner allowed; the conversion
--                                  action that receives won jobs; the last sync and its error.
--   arion.local_services_lead_daily Local Services leads counted per day and type (no consumer details).
--   arion.ads_conversion_upload    one row per won job sent back (transaction_id = OLIVER invoice id):
--                                  a job is sent once.
--   arion.ads_campaign             campaigns IA created for a business (Search, boosts), with the
--                                  daily budget, the cap at creation and who allowed it.

PRINT '[120] ARION paid ads: google_ads_data (missing table), ads_connection, local services, conversions, campaigns';
GO

IF OBJECT_ID('arion.google_ads_data', 'U') IS NULL
BEGIN
  CREATE TABLE arion.google_ads_data (
    id                      BIGINT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_arion_google_ads_data PRIMARY KEY,
    tenant_id               UNIQUEIDENTIFIER NOT NULL,
    site_id                 UNIQUEIDENTIFIER NULL,
    customer_id             NVARCHAR(10)     NOT NULL,
    report_date             DATE             NOT NULL,
    campaign_id             NVARCHAR(30)     NOT NULL,
    campaign_name           NVARCHAR(255)    NULL,
    campaign_status         NVARCHAR(20)     NULL,
    channel_type            NVARCHAR(40)     NULL,
    impressions             BIGINT           NOT NULL CONSTRAINT DF_arion_gad_impr DEFAULT 0,
    clicks                  BIGINT           NOT NULL CONSTRAINT DF_arion_gad_clicks DEFAULT 0,
    cost_cents              BIGINT           NOT NULL CONSTRAINT DF_arion_gad_cost DEFAULT 0,
    conversions             DECIMAL(18, 2)   NOT NULL CONSTRAINT DF_arion_gad_conv DEFAULT 0,
    conversion_value_cents  BIGINT           NOT NULL CONSTRAINT DF_arion_gad_convv DEFAULT 0,
    synced_at               DATETIME2        NOT NULL CONSTRAINT DF_arion_gad_synced DEFAULT SYSUTCDATETIME()
  );
  CREATE UNIQUE INDEX UX_arion_google_ads_data_day ON arion.google_ads_data (tenant_id, customer_id, campaign_id, report_date);
  CREATE INDEX IX_arion_google_ads_data_site ON arion.google_ads_data (tenant_id, site_id, report_date DESC);
  PRINT '  + arion.google_ads_data';
END
ELSE
  PRINT '  ! arion.google_ads_data already exists (made outside migrations): compare its columns with this file before the nightly sync runs.';
GO

IF OBJECT_ID('arion.ads_connection', 'U') IS NULL
BEGIN
  CREATE TABLE arion.ads_connection (
    id                     UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_arion_ads_connection PRIMARY KEY CONSTRAINT DF_arion_ads_connection_id DEFAULT NEWID(),
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NULL,
    platform               NVARCHAR(10)     NOT NULL,
    external_account_id    NVARCHAR(20)     NOT NULL,
    link_status            NVARCHAR(10)     NOT NULL CONSTRAINT DF_arion_ads_connection_status DEFAULT N'pending',
    manager_link_ref       NVARCHAR(200)    NULL,
    daily_cap_cents        BIGINT           NULL,
    conversion_action_id   NVARCHAR(30)     NULL,
    token_ref              NVARCHAR(400)    NULL,   -- Meta: a sealed token (enc:v1:, the GBP token pattern), never clear text
    linked_by              NVARCHAR(320)    NULL,
    linked_at              DATETIME2        NULL,
    removed_at             DATETIME2        NULL,
    last_sync_at           DATETIME2        NULL,
    last_error             NVARCHAR(400)    NULL,
    created_at             DATETIME2        NOT NULL CONSTRAINT DF_arion_ads_connection_created DEFAULT SYSUTCDATETIME(),
    updated_at             DATETIME2        NOT NULL CONSTRAINT DF_arion_ads_connection_updated DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_arion_ads_connection_platform CHECK (platform IN (N'google', N'meta')),
    CONSTRAINT CK_arion_ads_connection_status CHECK (link_status IN (N'pending', N'active', N'refused', N'removed'))
  );
  CREATE UNIQUE INDEX UX_arion_ads_connection_account ON arion.ads_connection (tenant_id, platform, external_account_id);
  PRINT '  + arion.ads_connection';
END
GO

IF OBJECT_ID('arion.local_services_lead_daily', 'U') IS NULL
BEGIN
  CREATE TABLE arion.local_services_lead_daily (
    tenant_id      UNIQUEIDENTIFIER NOT NULL,
    customer_id    NVARCHAR(10)     NOT NULL,
    report_date    DATE             NOT NULL,
    lead_type      NVARCHAR(30)     NOT NULL,
    leads          INT              NOT NULL,
    charged_leads  INT              NOT NULL,
    synced_at      DATETIME2        NOT NULL CONSTRAINT DF_arion_lsa_synced DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_arion_local_services_lead_daily PRIMARY KEY (tenant_id, customer_id, report_date, lead_type)
  );
  PRINT '  + arion.local_services_lead_daily';
END
GO

IF OBJECT_ID('arion.ads_conversion_upload', 'U') IS NULL
BEGIN
  CREATE TABLE arion.ads_conversion_upload (
    tenant_id       UNIQUEIDENTIFIER NOT NULL,
    platform        NVARCHAR(10)     NOT NULL,
    transaction_id  NVARCHAR(200)    NOT NULL,
    value_cents     BIGINT           NOT NULL,
    status          NVARCHAR(10)     NOT NULL,   -- sent | held | failed
    reason          NVARCHAR(200)    NULL,
    sent_at         DATETIME2        NOT NULL CONSTRAINT DF_arion_ads_conv_sent DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_arion_ads_conversion_upload PRIMARY KEY (tenant_id, platform, transaction_id),
    CONSTRAINT CK_arion_ads_conversion_upload_status CHECK (status IN (N'sent', N'held', N'failed'))
  );
  PRINT '  + arion.ads_conversion_upload';
END
GO

IF OBJECT_ID('arion.ads_campaign', 'U') IS NULL
BEGIN
  CREATE TABLE arion.ads_campaign (
    id                    UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_arion_ads_campaign PRIMARY KEY CONSTRAINT DF_arion_ads_campaign_id DEFAULT NEWID(),
    tenant_id             UNIQUEIDENTIFIER NOT NULL,
    platform              NVARCHAR(10)     NOT NULL,
    kind                  NVARCHAR(20)     NOT NULL,   -- search | boost
    external_account_id   NVARCHAR(20)     NOT NULL,
    external_campaign_id  NVARCHAR(40)     NULL,
    name                  NVARCHAR(255)    NOT NULL,
    daily_budget_cents    BIGINT           NOT NULL,
    cap_cents_at_create   BIGINT           NOT NULL,
    status                NVARCHAR(10)     NOT NULL CONSTRAINT DF_arion_ads_campaign_status DEFAULT N'paused',
    allowed_by            NVARCHAR(320)    NULL,
    created_at            DATETIME2        NOT NULL CONSTRAINT DF_arion_ads_campaign_created DEFAULT SYSUTCDATETIME(),
    updated_at            DATETIME2        NOT NULL CONSTRAINT DF_arion_ads_campaign_updated DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_arion_ads_campaign_status CHECK (status IN (N'paused', N'running', N'ended', N'failed')),
    CONSTRAINT CK_arion_ads_campaign_cap CHECK (daily_budget_cents <= cap_cents_at_create)
  );
  CREATE INDEX IX_arion_ads_campaign_tenant ON arion.ads_campaign (tenant_id, platform, created_at DESC);
  PRINT '  + arion.ads_campaign';
END
GO

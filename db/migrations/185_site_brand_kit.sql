-- 185_site_brand_kit.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
--
-- The Brand kit on the free website builder's Brand step (Brandon 8 Dec 2026: B1 "Free basics + $9.99 Brand kit",
-- B2 MOCKUP_BRAND_STEP_2026-12-08 approved): 3 picture logos in the business's colors and a one-page brand guide,
-- bought once through OLIVER (oliver-api POST /internal/brand-kit-checkout; its webhook tells arion
-- POST /internal/website-build/brand-kit-paid).
--
--   arion.site_brand_kit   one row a website: the paid Checkout (the session id is unique, so Stripe's retry and a
--                          second hand-off find the same row and the kit is made once), what was paid, the kit's
--                          state (making -> ready, or failed), what was made (kit_json: the three logos our own logo
--                          maker draws, design/logoKit.ts, and the guide), and the logo the owner picked from it.
--
-- Why a table: nothing kept a purchase on a website. arion.site_build is one build's answers (a new build starts a
-- new row), arion.site.feature_addons_json is the provisioning add-on list, and arion.site_domain_order is a domain's
-- order (its domain is required and unique). A plan that includes the kit (ARION Standard and up) needs no row.
--
-- Safe before the code: nothing old reads or writes it.

IF OBJECT_ID('arion.site_brand_kit', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_brand_kit (
    site_id            UNIQUEIDENTIFIER NOT NULL,
    tenant_id          UNIQUEIDENTIFIER NOT NULL,
    status             NVARCHAR(20)     NOT NULL CONSTRAINT DF_site_brand_kit_status DEFAULT N'making',
    stripe_session_id  NVARCHAR(200)    NOT NULL,
    paid_cents         INT              NULL,
    kit_json           NVARCHAR(MAX)    NULL,
    picked_logo        NVARCHAR(40)     NULL,
    error              NVARCHAR(1000)   NULL,
    paid_at            DATETIMEOFFSET   NOT NULL CONSTRAINT DF_site_brand_kit_paid DEFAULT SYSDATETIMEOFFSET(),
    ready_at           DATETIMEOFFSET   NULL,
    updated_at         DATETIMEOFFSET   NOT NULL CONSTRAINT DF_site_brand_kit_updated DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_site_brand_kit PRIMARY KEY (site_id),
    CONSTRAINT CK_site_brand_kit_status CHECK (status IN (N'making', N'ready', N'failed'))
  );
  CREATE UNIQUE INDEX UX_site_brand_kit_session ON arion.site_brand_kit (stripe_session_id);
  CREATE INDEX IX_site_brand_kit_tenant ON arion.site_brand_kit (tenant_id);
  PRINT '  + arion.site_brand_kit';
END
GO

SELECT CASE WHEN OBJECT_ID('arion.site_brand_kit', 'U') IS NOT NULL THEN 1 ELSE 0 END AS site_brand_kit_table;

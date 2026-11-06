-- 112_site_build.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
-- Numbered after 111_site_post_design (feat/website-pages-headers); 110 is the
-- leads line's (lc-arion-api).
--
-- AI website in minutes (Brandon's approved mockup, 6 Nov 2026). Both paths
-- (a business buying ARION, and IA building it for a client) run the same
-- steps and the same build:
--
--   arion.site_build         one build of a website: what was asked for
--                            (inputs_json: business, brand, look, pages,
--                            website type, address), the progress the
--                            Building screen shows (steps_json), the result
--                            (pages built, stand-ins to replace), the preview
--                            address and when it was published, when the
--                            client was sent it (consulting) and when the
--                            Website Tour was seen.
--   arion.site.free_address  the free address the site shows on until a
--                            domain is connected (the label before .ia-dm.com,
--                            "summitlawn"). Unique when set.
--   arion.site_domain_order  a domain bought for a site through IA's Hostinger
--                            account: the plan rule's answer at purchase
--                            (included, or the client's yearly total), what IA
--                            was charged (internal only, never shown to the
--                            client), the renewal date, and whether the call
--                            was the dev stand-in (stubbed = 1: no money moved).
--                            awaiting_payment: a domain the client pays for waits
--                            for their payment (OLIVER checkout) before it is bought.
--
-- Safe before the code: nothing old reads or writes these.

IF OBJECT_ID('arion.site_build', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_build (
    build_id              UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_site_build_id DEFAULT NEWID(),
    site_id               UNIQUEIDENTIFIER NOT NULL,
    tenant_id             UNIQUEIDENTIFIER NOT NULL,
    status                NVARCHAR(20)     NOT NULL CONSTRAINT DF_site_build_status DEFAULT N'queued',
    path                  NVARCHAR(20)     NOT NULL,
    site_type             NVARCHAR(20)     NOT NULL,
    look                  NVARCHAR(20)     NOT NULL,
    inputs_json           NVARCHAR(MAX)    NULL,
    steps_json            NVARCHAR(MAX)    NULL,
    result_json           NVARCHAR(MAX)    NULL,
    error                 NVARCHAR(1000)   NULL,
    preview_url           NVARCHAR(400)    NULL,
    preview_published_at  DATETIMEOFFSET   NULL,
    sent_to_client_at     DATETIMEOFFSET   NULL,
    tour_seen_at          DATETIMEOFFSET   NULL,
    created_by            NVARCHAR(200)    NULL,
    created_at            DATETIMEOFFSET   NOT NULL CONSTRAINT DF_site_build_created DEFAULT SYSDATETIMEOFFSET(),
    updated_at            DATETIMEOFFSET   NOT NULL CONSTRAINT DF_site_build_updated DEFAULT SYSDATETIMEOFFSET(),
    finished_at           DATETIMEOFFSET   NULL,
    CONSTRAINT PK_site_build PRIMARY KEY (build_id),
    CONSTRAINT CK_site_build_status CHECK (status IN (N'queued', N'running', N'ready', N'failed')),
    CONSTRAINT CK_site_build_path CHECK (path IN (N'self_serve', N'consulting')),
    CONSTRAINT CK_site_build_type CHECK (site_type IN (N'static', N'wordpress'))
  );
  CREATE INDEX IX_site_build_site ON arion.site_build (site_id, created_at DESC);
  PRINT '  + arion.site_build';
END
GO

IF COL_LENGTH('arion.site', 'free_address') IS NULL
BEGIN
  ALTER TABLE arion.site ADD free_address NVARCHAR(63) NULL;
  PRINT '  + arion.site.free_address';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_site_free_address' AND object_id = OBJECT_ID('arion.site'))
  CREATE UNIQUE INDEX UX_site_free_address ON arion.site (free_address) WHERE free_address IS NOT NULL;
GO

IF OBJECT_ID('arion.site_domain_order', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_domain_order (
    order_id            UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_site_domain_order_id DEFAULT NEWID(),
    site_id             UNIQUEIDENTIFIER NOT NULL,
    tenant_id           UNIQUEIDENTIFIER NOT NULL,
    domain              NVARCHAR(253)    NOT NULL,
    plan_tier           NVARCHAR(20)     NOT NULL,
    included            BIT              NOT NULL,
    -- What IA's Hostinger account is charged a year (cents). INTERNAL: never sent to the Portal.
    vendor_yearly_cents INT              NULL,
    -- What the client pays a year (cents): 0 when the plan includes it.
    client_yearly_cents INT              NOT NULL,
    status              NVARCHAR(20)     NOT NULL,
    vendor_ref          NVARCHAR(200)    NULL,
    billing_ref         NVARCHAR(200)    NULL,
    stubbed             BIT              NOT NULL CONSTRAINT DF_site_domain_order_stubbed DEFAULT 0,
    setup_json          NVARCHAR(MAX)    NULL,
    error               NVARCHAR(1000)   NULL,
    renews_at           DATETIMEOFFSET   NULL,
    created_by          NVARCHAR(200)    NULL,
    created_at          DATETIMEOFFSET   NOT NULL CONSTRAINT DF_site_domain_order_created DEFAULT SYSDATETIMEOFFSET(),
    updated_at          DATETIMEOFFSET   NOT NULL CONSTRAINT DF_site_domain_order_updated DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_site_domain_order PRIMARY KEY (order_id),
    CONSTRAINT CK_site_domain_order_status CHECK (status IN (N'awaiting_payment', N'pending', N'bought', N'set_up', N'failed'))
  );
  CREATE INDEX IX_site_domain_order_site ON arion.site_domain_order (site_id, created_at DESC);
  CREATE UNIQUE INDEX UX_site_domain_order_domain ON arion.site_domain_order (domain) WHERE status IN (N'awaiting_payment', N'pending', N'bought', N'set_up');
  PRINT '  + arion.site_domain_order';
END
GO

-- The registrant (Brandon, 6 Nov 2026: a client's domain is registered to the
-- CLIENT): the business's own WHOIS profile on IA's Hostinger account, per TLD,
-- reused for the business's next domain of that TLD.
IF COL_LENGTH('arion.site_domain_order', 'whois_profile_id') IS NULL
BEGIN
  ALTER TABLE arion.site_domain_order ADD whois_profile_id INT NULL, whois_tld NVARCHAR(40) NULL;
  PRINT '  + arion.site_domain_order.whois_profile_id, whois_tld';
END
GO

-- A copy of this migration from before awaiting_payment was added (dev only, 6 Nov 2026): widen the check.
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_site_domain_order_status' AND definition NOT LIKE N'%awaiting_payment%')
BEGIN
  ALTER TABLE arion.site_domain_order DROP CONSTRAINT CK_site_domain_order_status;
  ALTER TABLE arion.site_domain_order ADD CONSTRAINT CK_site_domain_order_status CHECK (status IN (N'awaiting_payment', N'pending', N'bought', N'set_up', N'failed'));
  PRINT '  ~ CK_site_domain_order_status widened';
END
GO
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_site_domain_order_domain' AND object_id = OBJECT_ID('arion.site_domain_order') AND filter_definition NOT LIKE N'%awaiting_payment%')
BEGIN
  DROP INDEX UX_site_domain_order_domain ON arion.site_domain_order;
  CREATE UNIQUE INDEX UX_site_domain_order_domain ON arion.site_domain_order (domain) WHERE status IN (N'awaiting_payment', N'pending', N'bought', N'set_up');
  PRINT '  ~ UX_site_domain_order_domain widened';
END
GO

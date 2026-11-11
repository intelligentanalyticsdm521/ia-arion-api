-- 130_business_mailboxes.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
-- Numbered above every arion-api branch in sight (rel/ida-candidate-1112 120,
-- gaps/hh 121-122, feat/free-sites 123), with room left for those lines.
--
-- Business mailboxes (PLAN_IDA_WORK_2026-11-10 item 7.7, DECIDED): a business's
-- own mailbox on its own domain (info@, sales@, admin@), made in IA's Hostinger
-- account (feedback_purchases_through_ia_hostinger: the business only ever sees
-- IDA's price). Hostinger Starter class; the limits shown are the mail order's
-- own (GET /api/mail/v1/orders/{id}/plan) when it has been read, else the
-- settings. Included by ARION tier (catalog arion_mailboxes), the first one with
-- the custom-domain add-on, more at $5 a month (arion_extra_mailbox).
--
--   arion.business_mailbox   one mailbox a business asked for, and where it is:
--     requested           asked for; nothing made yet
--     needs_mail_order    the domain has no Hostinger email order: IA buys the
--                         Starter email for the domain in hPanel (the API's
--                         billing order is never called by this code)
--     needs_domain_setup  the order exists but waits for its domain in hPanel
--                         (the API has no call that attaches a domain to email)
--     needs_more_seats    the order's seats are all used: IA adds a seat in hPanel
--     active / suspended  made at Hostinger (provider_mailbox_id), its status
--     removed             deleted at Hostinger, kept here for the record
--   The password is NEVER stored: it is shown to the person once when the
--   mailbox is made, and a new one can be set (the reset answers it once too).
--
-- Safe before the code: nothing old reads or writes this table.
PRINT '[130] arion.business_mailbox';
GO

IF OBJECT_ID('arion.business_mailbox', 'U') IS NULL
BEGIN
  CREATE TABLE arion.business_mailbox (
    business_mailbox_id   INT IDENTITY(1,1) NOT NULL,
    tenant_id             UNIQUEIDENTIFIER NOT NULL,
    domain                NVARCHAR(253) NOT NULL,
    local_part            NVARCHAR(50)  NOT NULL,
    address               NVARCHAR(320) NOT NULL,
    display_name          NVARCHAR(200) NULL,
    provider              NVARCHAR(20)  NOT NULL CONSTRAINT DF_arion_bm_provider DEFAULT 'hostinger',
    provider_order_id     NVARCHAR(60)  NULL,
    provider_mailbox_id   NVARCHAR(60)  NULL,
    status                NVARCHAR(30)  NOT NULL,
    status_detail         NVARCHAR(1000) NULL,
    paid_by               NVARCHAR(20)  NOT NULL CONSTRAINT DF_arion_bm_paid_by DEFAULT 'included',  -- included | custom_domain | extra
    storage_quota_mb      INT NULL,
    sends_per_day         INT NULL,
    stubbed               BIT NOT NULL CONSTRAINT DF_arion_bm_stubbed DEFAULT 0,  -- the dev stand-in made it: nothing exists at Hostinger
    created_by            NVARCHAR(320) NULL,
    created_at            DATETIME2 NOT NULL CONSTRAINT DF_arion_bm_created DEFAULT SYSUTCDATETIME(),
    updated_at            DATETIME2 NOT NULL CONSTRAINT DF_arion_bm_updated DEFAULT SYSUTCDATETIME(),
    removed_at            DATETIME2 NULL,
    removed_by            NVARCHAR(320) NULL,
    CONSTRAINT PK_arion_business_mailbox PRIMARY KEY (business_mailbox_id),
    CONSTRAINT CK_arion_bm_status CHECK (status IN ('requested','needs_mail_order','needs_domain_setup','needs_more_seats','active','suspended','removed')),
    CONSTRAINT CK_arion_bm_paid_by CHECK (paid_by IN ('included','custom_domain','extra')),
    CONSTRAINT CK_arion_bm_provider CHECK (provider IN ('hostinger','stub'))
  );
  -- One live row per address; a removed mailbox's address can be asked for again.
  CREATE UNIQUE INDEX UX_arion_bm_address_live ON arion.business_mailbox (address) WHERE status <> 'removed';
  CREATE INDEX IX_arion_bm_tenant ON arion.business_mailbox (tenant_id, status);
  PRINT '  + arion.business_mailbox';
END
GO

PRINT '[130] done';
GO

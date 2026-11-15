-- 171_site_add_choice.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
-- feat/add-a-website-1115 (15 Nov 2026). Numbered after 170 (comments off); no
-- other line holds 171.
--
-- Add a website (MOCKUP_ADD_A_WEBSITE_2026-11-11, approved 15 Nov 2026 "Approve
-- as shown"): what the business said a website it added is for, so the rest of
-- the platform can act on it:
--
--   who              location | brand | business   (step 1, "Who is it for")
--   setup            here | sister                   (a different business: kept
--                                                     inside this business, or its
--                                                     own business linked as a sister)
--   brand_choice     same | family | new             (step 2)
--   site_name        the name the website goes by (the brand or location name)
--   from_tenant_id   a sister business's website: the business it came from (the
--                    IDA Basic card offers to copy contacts from there)
--   domain_mode      new | own                       (step 3)
--   domain           the domain asked for
--   domain_state     set_up | waiting_nameservers | none
--   charged          1 = an extra website was bought for it (OLIVER add-on);
--                    0 = included in the plan (or Intelligent Analytics' own)
--   monthly_cents    what it added to the bill a month (0 when included)
--   billing_ref      the OLIVER answer's subscription id (or "dry_run")
--   signup_tag       the SPARK tag its form sign-ups get (the IDA Basic card's
--                    "Tag new website sign-ups automatically"); NULL = none
--   signup_list_id   the SPARK list its sign-ups join ("Create tag and a list")
--   followup_state   open | done | not_now | declined   (the IDA Basic card)
--   followup_answer  which button: tag_and_list | auto_tag | copy | empty | not_now
--
-- One row per website (site_id is the key). Nothing here changes a site or a
-- contact; the routes that read it do (routes/arion/addWebsite.js).

IF OBJECT_ID(N'arion.site_add_choice', N'U') IS NULL
BEGIN
  CREATE TABLE arion.site_add_choice (
    site_id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_site_add_choice PRIMARY KEY,
    tenant_id        UNIQUEIDENTIFIER NOT NULL,
    who              NVARCHAR(20)  NOT NULL,
    setup            NVARCHAR(20)  NOT NULL CONSTRAINT DF_site_add_choice_setup DEFAULT N'here',
    brand_choice     NVARCHAR(20)  NOT NULL,
    site_name        NVARCHAR(200) NOT NULL,
    from_tenant_id   UNIQUEIDENTIFIER NULL,
    domain_mode      NVARCHAR(10)  NOT NULL,
    domain           NVARCHAR(253) NULL,
    domain_state     NVARCHAR(30)  NOT NULL CONSTRAINT DF_site_add_choice_domain_state DEFAULT N'none',
    charged          BIT           NOT NULL CONSTRAINT DF_site_add_choice_charged DEFAULT 0,
    monthly_cents    INT           NOT NULL CONSTRAINT DF_site_add_choice_monthly DEFAULT 0,
    billing_ref      NVARCHAR(200) NULL,
    signup_tag       NVARCHAR(120) NULL,
    signup_list_id   INT           NULL,
    followup_state   NVARCHAR(20)  NOT NULL CONSTRAINT DF_site_add_choice_followup DEFAULT N'open',
    followup_answer  NVARCHAR(30)  NULL,
    followup_at      DATETIMEOFFSET NULL,
    followup_by      NVARCHAR(200) NULL,
    created_by       NVARCHAR(200) NULL,
    created_at       DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_add_choice_created DEFAULT SYSDATETIMEOFFSET(),
    updated_at       DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_add_choice_updated DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT CK_site_add_choice_who CHECK (who IN (N'location', N'brand', N'business')),
    CONSTRAINT CK_site_add_choice_setup CHECK (setup IN (N'here', N'sister')),
    CONSTRAINT CK_site_add_choice_brand CHECK (brand_choice IN (N'same', N'family', N'new')),
    CONSTRAINT CK_site_add_choice_domain_mode CHECK (domain_mode IN (N'new', N'own')),
    CONSTRAINT CK_site_add_choice_domain_state CHECK (domain_state IN (N'set_up', N'waiting_nameservers', N'none')),
    CONSTRAINT CK_site_add_choice_followup CHECK (followup_state IN (N'open', N'done', N'not_now', N'declined')),
    CONSTRAINT CK_site_add_choice_sister CHECK (setup = N'here' OR who = N'business')
  );
END;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_site_add_choice_tenant' AND object_id = OBJECT_ID(N'arion.site_add_choice'))
  CREATE INDEX IX_site_add_choice_tenant ON arion.site_add_choice (tenant_id, created_at);

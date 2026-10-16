-- 081_seo_feed_switch.sql
--
-- Our own rank checks: the per-site switch, the monthly cap, the checks in the
-- data feed's queue, and the History of what the rank-check timer did (scope
-- SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3, 4 and 5.2;
-- Brandon's decisions of 10 and 11 Oct 2026). Phase 2, run 2. Builds on 079.
--
--   arion.site.seo_feed_on              1 = the rank-check timer may buy checks
--                                       for this site. DEFAULT 0: every site,
--                                       production included, starts OFF and is
--                                       switched on one at a time from the
--                                       Portal (PUT /arion/seo/feed/switch).
--   arion.site.seo_feed_month_cap_usd   the most the site's data bill may reach
--                                       in a calendar month (UTC). NULL = the
--                                       tier's default (lib/seoFeedCost.js
--                                       TIER_MONTH_CAP_USD). A pull that would
--                                       pass it is skipped, never made.
--   arion.site.seo_feed_switched_at     when the switch was last flipped,
--   arion.site.seo_feed_switched_by     by whom (the person's name as shown,
--   arion.site.seo_feed_switched_by_user_id   with the agency's name first
--                                       when the agency flipped it for a client)
--   arion.seo_feed_task                 one check bought from the data feed and
--                                       not yet read back (the standard queue:
--                                       bought now, read back minutes later);
--                                       its cost row is written when it is bought
--   arion.seo_feed_history              the History: switched on / off, checks
--                                       bought, a pull skipped because it would
--                                       pass the month's cap, checks read back
--
-- Two CHECKs from 079 are WIDENED (nothing they allowed is taken away):
--   CK_seo_position_engine    + google_local (the local map results for a
--                               keyword in a place)
--   CK_seo_feed_cost_purpose  + rank, ai (the words the rank and AI runners
--                               record; 079's rank_check / ai_check stay allowed,
--                               nothing writes them)
--
-- SE Ranking keeps running untouched beside this for the side by side month:
-- nothing here drops, renames or rewrites an SE Ranking object or column.
--
-- NOTHING HERE BELONGS TO ONE BUSINESS. Additive, guarded, re-run safe. Safe to
-- pre-apply before the code push: every site starts OFF and nothing buys a
-- check until the data feed account is set up and a site is switched on.
-- Number 081 follows 080 (seo_audit_pages); 082 is the AI runner's.
--
-- TARGET DB: iadm_services.

-- ── arion.site: the switch, the cap, who flipped it ───────────────────────
IF COL_LENGTH('arion.site', 'seo_feed_on') IS NULL
  ALTER TABLE arion.site ADD seo_feed_on BIT NOT NULL CONSTRAINT DF_site_seo_feed_on DEFAULT (0);
GO
IF COL_LENGTH('arion.site', 'seo_feed_month_cap_usd') IS NULL
  ALTER TABLE arion.site ADD seo_feed_month_cap_usd DECIMAL(10,2) NULL;
GO
IF COL_LENGTH('arion.site', 'seo_feed_switched_at') IS NULL
  ALTER TABLE arion.site ADD seo_feed_switched_at DATETIMEOFFSET NULL;
GO
IF COL_LENGTH('arion.site', 'seo_feed_switched_by') IS NULL
  ALTER TABLE arion.site ADD seo_feed_switched_by NVARCHAR(400) NULL;
GO
IF COL_LENGTH('arion.site', 'seo_feed_switched_by_user_id') IS NULL
  ALTER TABLE arion.site ADD seo_feed_switched_by_user_id UNIQUEIDENTIFIER NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_site_seo_feed_month_cap' AND parent_object_id = OBJECT_ID('arion.site'))
  ALTER TABLE arion.site ADD CONSTRAINT CK_site_seo_feed_month_cap CHECK (seo_feed_month_cap_usd IS NULL OR seo_feed_month_cap_usd >= 0);
GO

-- ── CK_seo_position_engine: + google_local ────────────────────────────────
IF EXISTS (SELECT 1 FROM sys.check_constraints
            WHERE name = 'CK_seo_position_engine' AND parent_object_id = OBJECT_ID('arion.seo_position')
              AND definition NOT LIKE '%google[_]local%')
  ALTER TABLE arion.seo_position DROP CONSTRAINT CK_seo_position_engine;
GO
IF OBJECT_ID('arion.seo_position', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_seo_position_engine' AND parent_object_id = OBJECT_ID('arion.seo_position'))
  ALTER TABLE arion.seo_position ADD CONSTRAINT CK_seo_position_engine
    CHECK (engine IN (N'google_desktop', N'google_mobile', N'bing_desktop', N'bing_mobile', N'google_local'));
GO

-- ── CK_seo_feed_cost_purpose: + rank, ai ──────────────────────────────────
IF EXISTS (SELECT 1 FROM sys.check_constraints
            WHERE name = 'CK_seo_feed_cost_purpose' AND parent_object_id = OBJECT_ID('arion.seo_feed_cost')
              AND (definition NOT LIKE '%''rank''%' OR definition NOT LIKE '%''ai''%'))
  ALTER TABLE arion.seo_feed_cost DROP CONSTRAINT CK_seo_feed_cost_purpose;
GO
IF OBJECT_ID('arion.seo_feed_cost', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_seo_feed_cost_purpose' AND parent_object_id = OBJECT_ID('arion.seo_feed_cost'))
  ALTER TABLE arion.seo_feed_cost ADD CONSTRAINT CK_seo_feed_cost_purpose
    CHECK (purpose IS NULL OR purpose IN (N'rank', N'local_rank', N'ai', N'backlinks', N'keyword_data',
                                          N'rank_check', N'ai_check', N'listing_finder', N'audit'));
GO

-- ── arion.seo_feed_task: checks bought and not yet read back ──────────────
IF OBJECT_ID('arion.seo_feed_task', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_feed_task (
    feed_task_id           BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_feed_task PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    seo_keyword_id         BIGINT           NOT NULL CONSTRAINT FK_seo_feed_task_keyword REFERENCES arion.seo_keyword (seo_keyword_id),
    engine                 NVARCHAR(20)     NOT NULL,
    place_key              NVARCHAR(200)    NOT NULL CONSTRAINT DF_seo_feed_task_place DEFAULT (N''),
    depth                  SMALLINT         NOT NULL,
    provider               NVARCHAR(40)     NOT NULL,
    provider_task_id       NVARCHAR(64)     NOT NULL,
    cost_id                BIGINT           NULL CONSTRAINT FK_seo_feed_task_cost REFERENCES arion.seo_feed_cost (cost_id),
    state                  NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_feed_task_state DEFAULT (N'posted'),
    checked_for            DATE             NOT NULL,   -- the pull's day; the readings stand for it
    posted_at              DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_feed_task_posted DEFAULT (SYSDATETIMEOFFSET()),
    collected_at           DATETIMEOFFSET   NULL,
    error_plain            NVARCHAR(1000)   NULL,
    CONSTRAINT CK_seo_feed_task_state CHECK (state IN (N'posted', N'done', N'failed', N'expired')),
    CONSTRAINT CK_seo_feed_task_engine CHECK (engine IN (N'google_desktop', N'google_mobile', N'bing_desktop', N'bing_mobile', N'google_local')),
    CONSTRAINT CK_seo_feed_task_depth CHECK (depth > 0)
  );
  PRINT '  + arion.seo_feed_task';
END
ELSE
  PRINT '  = arion.seo_feed_task already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_feed_task_provider_task' AND object_id = OBJECT_ID('arion.seo_feed_task'))
  CREATE UNIQUE INDEX UX_seo_feed_task_provider_task ON arion.seo_feed_task (provider, provider_task_id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_feed_task_state_posted' AND object_id = OBJECT_ID('arion.seo_feed_task'))
  CREATE INDEX IX_seo_feed_task_state_posted ON arion.seo_feed_task (state, posted_at);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_feed_task_keyword_engine' AND object_id = OBJECT_ID('arion.seo_feed_task'))
  CREATE INDEX IX_seo_feed_task_keyword_engine ON arion.seo_feed_task (site_id, seo_keyword_id, engine, posted_at DESC);
GO

-- ── arion.seo_feed_history: the History ───────────────────────────────────
IF OBJECT_ID('arion.seo_feed_history', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_feed_history (
    history_id             BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_feed_history PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    kind                   NVARCHAR(20)     NOT NULL,
    detail_plain           NVARCHAR(1000)   NOT NULL,
    checks                 INT              NULL,
    usd                    DECIMAL(12,6)    NULL,
    by_user_id             UNIQUEIDENTIFIER NULL,
    by_label               NVARCHAR(400)    NULL,
    happened_at            DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_feed_history_at DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_feed_history_kind CHECK (kind IN (N'switched_on', N'switched_off', N'checks_bought', N'skipped_cap', N'checks_read', N'checks_failed'))
  );
  PRINT '  + arion.seo_feed_history';
END
ELSE
  PRINT '  = arion.seo_feed_history already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_feed_history_site_at' AND object_id = OBJECT_ID('arion.seo_feed_history'))
  CREATE INDEX IX_seo_feed_history_site_at ON arion.seo_feed_history (site_id, happened_at DESC) INCLUDE (kind);
GO

SELECT
  (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID('arion.site') AND name LIKE 'seo[_]feed[_]%') AS site_feed_columns,
  OBJECT_ID('arion.seo_feed_task', 'U')    AS seo_feed_task,
  OBJECT_ID('arion.seo_feed_history', 'U') AS seo_feed_history;

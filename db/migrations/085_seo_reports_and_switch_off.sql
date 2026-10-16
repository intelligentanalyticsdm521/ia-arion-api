-- 085_seo_reports_and_switch_off.sql
--
-- Our own SEO reports and the per-site switch-off from SE Ranking (scope
-- SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md section 3 rows "Reports" and
-- "Copy", section 5.7 and section 7 Phase 3; Brandon's decisions of 10 and 11
-- Oct 2026: one ship, the two systems side by side for a month, then the
-- switch-off site by site). Phase 3, run 3. Builds on 079 (our SEO tables).
--
--   arion.seo_report_schedule   one schedule per site: weekly or monthly, who
--                               it goes to (NULL = the business's own email
--                               from the business identity), on or off, the
--                               next day it is due, who set it
--   arion.seo_report            the report history: one report made from our
--                               tables (the model the page, the email and the
--                               PDF all paint, kept as it was sent), its period,
--                               scheduled or made by hand, and what happened to
--                               its email. A scheduled report is claimed once
--                               per schedule and period (UX_seo_report_schedule
--                               _period) BEFORE anything is built or sent, so
--                               two timer runs never send the same report twice.
--   arion.seo_switch_off        each recorded switch-off of a site from SE
--                               Ranking: the site, who asked, dry run or not,
--                               the checks that our tables serve every page
--                               (keywords, readings, audit, links, AI), the SE
--                               Ranking project id to delete by hand after the
--                               month, and switched_at (set only when the site
--                               was actually switched)
--   arion.site.seo_se_ranking_off_at   the flag the SEO routes read: set, the
--   arion.site.seo_se_ranking_off_by   site is answered from our tables only
--                               and never passes on to SE Ranking again. Set
--                               only by scripts/_seo_switch_off_site.mjs
--                               --apply, after every check passed.
--
-- se_ranking_project_id is NOT touched here. It is retired by a later
-- migration once every read is on our tables (onboarding, provisioning, the
-- Intelligence calculators, the LUMEN alert and OLIVER status).
--
-- NOTHING HERE BELONGS TO ONE BUSINESS. Additive, guarded, re-run safe. Safe to
-- pre-apply before the code push: no schedule exists until someone makes one,
-- and no site is switched off until the script is run with --apply.
-- Number 085 follows 084 (the wiring run's); 083 is the links run's.
--
-- TARGET DB: iadm_services.

-- ── arion.site: the switch-off flag ───────────────────────────────────────
IF COL_LENGTH('arion.site', 'seo_se_ranking_off_at') IS NULL
  ALTER TABLE arion.site ADD seo_se_ranking_off_at DATETIMEOFFSET NULL;
GO
IF COL_LENGTH('arion.site', 'seo_se_ranking_off_by') IS NULL
  ALTER TABLE arion.site ADD seo_se_ranking_off_by NVARCHAR(400) NULL;
GO

-- ── arion.seo_report_schedule ─────────────────────────────────────────────
IF OBJECT_ID('arion.seo_report_schedule', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_report_schedule (
    schedule_id            BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_report_schedule PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    cadence                NVARCHAR(10)     NOT NULL,
    enabled                BIT              NOT NULL CONSTRAINT DF_seo_report_schedule_enabled DEFAULT (1),
    recipients_json        NVARCHAR(2000)   NULL,      -- JSON array of addresses; NULL = the business's own email
    next_due_on            DATE             NOT NULL,  -- the first day the next report may be made and sent
    last_report_id         BIGINT           NULL,
    set_by_user_id         UNIQUEIDENTIFIER NULL,
    set_by_label           NVARCHAR(400)    NULL,
    created_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_report_schedule_created DEFAULT (SYSDATETIMEOFFSET()),
    updated_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_report_schedule_updated DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_report_schedule_cadence CHECK (cadence IN (N'weekly', N'monthly'))
  );
  PRINT '  + arion.seo_report_schedule';
END
ELSE
  PRINT '  = arion.seo_report_schedule already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_report_schedule_site' AND object_id = OBJECT_ID('arion.seo_report_schedule'))
  CREATE UNIQUE INDEX UX_seo_report_schedule_site ON arion.seo_report_schedule (site_id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_report_schedule_due' AND object_id = OBJECT_ID('arion.seo_report_schedule'))
  CREATE INDEX IX_seo_report_schedule_due ON arion.seo_report_schedule (enabled, next_due_on) INCLUDE (site_id, tenant_id, cadence);
GO

-- ── arion.seo_report: the history ─────────────────────────────────────────
IF OBJECT_ID('arion.seo_report', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_report (
    report_id              BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_report PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    schedule_id            BIGINT           NULL CONSTRAINT FK_seo_report_schedule REFERENCES arion.seo_report_schedule (schedule_id),
    kind                   NVARCHAR(12)     NOT NULL,
    period_start           DATE             NOT NULL,
    period_end             DATE             NOT NULL,
    state                  NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_report_state DEFAULT (N'claimed'),
    title                  NVARCHAR(400)    NULL,
    model_json             NVARCHAR(MAX)    NULL,      -- the report as made: the page, the email and the PDF paint this
    error_plain            NVARCHAR(1000)   NULL,
    email_status           NVARCHAR(80)     NULL,      -- sent | not_attempted:<why> | suppressed:<why> | failed:<why>
    emailed_to             NVARCHAR(1000)   NULL,
    email_sent_at          DATETIMEOFFSET   NULL,
    made_by_user_id        UNIQUEIDENTIFIER NULL,
    made_by_label          NVARCHAR(400)    NULL,
    created_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_report_created DEFAULT (SYSDATETIMEOFFSET()),
    built_at               DATETIMEOFFSET   NULL,
    CONSTRAINT CK_seo_report_kind CHECK (kind IN (N'scheduled', N'by_hand')),
    CONSTRAINT CK_seo_report_state CHECK (state IN (N'claimed', N'built', N'failed')),
    CONSTRAINT CK_seo_report_period CHECK (period_end >= period_start)
  );
  PRINT '  + arion.seo_report';
END
ELSE
  PRINT '  = arion.seo_report already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_report_schedule_period' AND object_id = OBJECT_ID('arion.seo_report'))
  CREATE UNIQUE INDEX UX_seo_report_schedule_period ON arion.seo_report (schedule_id, period_start) WHERE schedule_id IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_report_site_created' AND object_id = OBJECT_ID('arion.seo_report'))
  CREATE INDEX IX_seo_report_site_created ON arion.seo_report (site_id, created_at DESC) INCLUDE (kind, state, period_start, period_end, email_status);
GO

-- ── arion.seo_switch_off ──────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_switch_off', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_switch_off (
    switch_off_id          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_switch_off PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    requested_by           NVARCHAR(400)    NOT NULL,
    dry_run                BIT              NOT NULL,
    all_passed             BIT              NOT NULL,
    checks_json            NVARCHAR(MAX)    NOT NULL,
    se_ranking_project_id  NVARCHAR(50)     NULL,      -- what the lead deletes by hand in SE Ranking after the month
    switched_at            DATETIMEOFFSET   NULL,      -- set only when the site was switched (--apply, every check passed)
    created_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_switch_off_created DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_switch_off_switched CHECK (switched_at IS NULL OR (dry_run = 0 AND all_passed = 1))
  );
  PRINT '  + arion.seo_switch_off';
END
ELSE
  PRINT '  = arion.seo_switch_off already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_switch_off_site_created' AND object_id = OBJECT_ID('arion.seo_switch_off'))
  CREATE INDEX IX_seo_switch_off_site_created ON arion.seo_switch_off (site_id, created_at DESC);
GO

SELECT
  (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID('arion.site') AND name LIKE 'seo[_]se[_]ranking[_]off[_]%') AS site_switch_off_columns,
  OBJECT_ID('arion.seo_report_schedule', 'U') AS seo_report_schedule,
  OBJECT_ID('arion.seo_report', 'U')          AS seo_report,
  OBJECT_ID('arion.seo_switch_off', 'U')      AS seo_switch_off;

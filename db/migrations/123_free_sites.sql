-- 123_free_sites.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
-- Numbered after 122_meta_ads_data (gaps/hh, gA-arion); 120 is on the candidate.
-- WRITTEN, NOT APPLIED (feat/free-sites, 10 Nov 2026).
--
-- ARION Free on idasites.com and its anti-spam (PLAN_IDA_WORK 7.8 and 5.5;
-- SCOPE_ARION_CATALOG_2026-11-10 with its amendments):
--
--   arion.site.free_site        1 = made by the ARION Free sign-up. Only these
--                               sites get the Free rules (badge, 5 pages, no own
--                               code, no downloads, the scan, sleep); a business
--                               that paid for the old Lite plan never does.
--   arion.site.free_state       active | sleeping | taken_down, and since when.
--   arion.site.last_visit_at    the last visit a free site's page reported
--                               (one ping per visit; for the 90-day sleep).
--   arion.site.owner_seen_at    the last time somebody signed in to the business
--                               used ARION (for the 90-day sleep and the wake).
--   arion.free_site_event       the audit trail: slept, woke, taken down, put
--                               back, a publish the scan held or flagged, a
--                               report. Who, when, why. Never deleted.
--   arion.free_site_report      "Report this site": what a visitor said, a hash
--                               of where it came from (never the address itself),
--                               and what IDA did about it.
--   arion.free_site_bad_host    hosts a free website may not link to, kept by IDA
--                               staff (the scan blocks a page that links to one).
--   arion.free_site_signup      every ARION Free sign-up attempt that passed the
--                               robot check: email, a hash of where it came from,
--                               when, and the signup session it made (one free
--                               website per email; the hourly limits).
--
-- Safe before the code: nothing old reads or writes these. Every site that exists
-- today reads free_site = 0 (not a free website) and free_state = 'active'.

IF COL_LENGTH('arion.site', 'free_site') IS NULL
BEGIN
  ALTER TABLE arion.site ADD free_site BIT NOT NULL CONSTRAINT DF_site_free_site DEFAULT 0;
  PRINT '  + arion.site.free_site';
END
GO

IF COL_LENGTH('arion.site', 'free_state') IS NULL
BEGIN
  ALTER TABLE arion.site ADD free_state NVARCHAR(20) NOT NULL CONSTRAINT DF_site_free_state DEFAULT N'active';
  PRINT '  + arion.site.free_state';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_site_free_state' AND parent_object_id = OBJECT_ID('arion.site'))
  ALTER TABLE arion.site ADD CONSTRAINT CK_site_free_state CHECK (free_state IN (N'active', N'sleeping', N'taken_down'));
GO

IF COL_LENGTH('arion.site', 'free_state_at') IS NULL
BEGIN
  ALTER TABLE arion.site ADD free_state_at DATETIMEOFFSET NULL;
  PRINT '  + arion.site.free_state_at';
END
GO

IF COL_LENGTH('arion.site', 'last_visit_at') IS NULL
BEGIN
  ALTER TABLE arion.site ADD last_visit_at DATETIMEOFFSET NULL;
  PRINT '  + arion.site.last_visit_at';
END
GO

IF COL_LENGTH('arion.site', 'owner_seen_at') IS NULL
BEGIN
  ALTER TABLE arion.site ADD owner_seen_at DATETIMEOFFSET NULL;
  PRINT '  + arion.site.owner_seen_at';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_site_free' AND object_id = OBJECT_ID('arion.site'))
  CREATE INDEX IX_site_free ON arion.site (free_state, free_site) INCLUDE (last_visit_at, owner_seen_at, free_state_at) WHERE free_site = 1;
GO

IF OBJECT_ID('arion.free_site_event', 'U') IS NULL
BEGIN
  CREATE TABLE arion.free_site_event (
    event_id     BIGINT IDENTITY(1,1) NOT NULL,
    site_id      UNIQUEIDENTIFIER NOT NULL,
    tenant_id    UNIQUEIDENTIFIER NULL,
    kind         NVARCHAR(30)     NOT NULL,
    reason       NVARCHAR(1000)   NULL,
    by_who       NVARCHAR(200)    NULL,
    detail_json  NVARCHAR(MAX)    NULL,
    created_at   DATETIMEOFFSET   NOT NULL CONSTRAINT DF_free_site_event_created DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_free_site_event PRIMARY KEY (event_id),
    CONSTRAINT CK_free_site_event_kind CHECK (kind IN (N'slept', N'woke', N'taken_down', N'restored', N'scan_blocked', N'scan_review', N'reported', N'report_closed', N'signup'))
  );
  CREATE INDEX IX_free_site_event_site ON arion.free_site_event (site_id, created_at DESC);
  CREATE INDEX IX_free_site_event_kind ON arion.free_site_event (kind, created_at DESC);
  PRINT '  + arion.free_site_event';
END
GO

IF OBJECT_ID('arion.free_site_report', 'U') IS NULL
BEGIN
  CREATE TABLE arion.free_site_report (
    report_id       UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_free_site_report_id DEFAULT NEWID(),
    site_id         UNIQUEIDENTIFIER NULL,
    label           NVARCHAR(63)     NOT NULL,
    reason          NVARCHAR(30)     NOT NULL,
    details         NVARCHAR(2000)   NULL,
    reporter_email  NVARCHAR(320)    NULL,
    reporter_hash   NVARCHAR(64)     NULL,
    status          NVARCHAR(20)     NOT NULL CONSTRAINT DF_free_site_report_status DEFAULT N'open',
    handled_by      NVARCHAR(200)    NULL,
    handled_at      DATETIMEOFFSET   NULL,
    handled_note    NVARCHAR(1000)   NULL,
    created_at      DATETIMEOFFSET   NOT NULL CONSTRAINT DF_free_site_report_created DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_free_site_report PRIMARY KEY (report_id),
    CONSTRAINT CK_free_site_report_reason CHECK (reason IN (N'phishing', N'scam', N'malware', N'spam', N'impersonation', N'illegal', N'adult', N'hate', N'other')),
    CONSTRAINT CK_free_site_report_status CHECK (status IN (N'open', N'actioned', N'dismissed'))
  );
  CREATE INDEX IX_free_site_report_status ON arion.free_site_report (status, created_at DESC);
  CREATE INDEX IX_free_site_report_site ON arion.free_site_report (site_id, created_at DESC);
  PRINT '  + arion.free_site_report';
END
GO

IF OBJECT_ID('arion.free_site_bad_host', 'U') IS NULL
BEGIN
  CREATE TABLE arion.free_site_bad_host (
    host        NVARCHAR(253)  NOT NULL,
    reason      NVARCHAR(400)  NULL,
    added_by    NVARCHAR(200)  NULL,
    added_at    DATETIMEOFFSET NOT NULL CONSTRAINT DF_free_site_bad_host_added DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_free_site_bad_host PRIMARY KEY (host)
  );
  PRINT '  + arion.free_site_bad_host';
END
GO

IF OBJECT_ID('arion.free_site_signup', 'U') IS NULL
BEGIN
  CREATE TABLE arion.free_site_signup (
    signup_id     BIGINT IDENTITY(1,1) NOT NULL,
    email         NVARCHAR(320)    NOT NULL,
    source_hash   NVARCHAR(64)     NULL,
    session_id    NVARCHAR(200)    NULL,
    tenant_id     UNIQUEIDENTIFIER NULL,
    site_id       UNIQUEIDENTIFIER NULL,
    outcome       NVARCHAR(20)     NOT NULL,
    created_at    DATETIMEOFFSET   NOT NULL CONSTRAINT DF_free_site_signup_created DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_free_site_signup PRIMARY KEY (signup_id),
    CONSTRAINT CK_free_site_signup_outcome CHECK (outcome IN (N'created', N'refused'))
  );
  CREATE INDEX IX_free_site_signup_email ON arion.free_site_signup (email, created_at DESC);
  CREATE INDEX IX_free_site_signup_source ON arion.free_site_signup (source_hash, created_at DESC);
  PRINT '  + arion.free_site_signup';
END
GO

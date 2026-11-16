-- 174_ida_site_change.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
-- Numbered 174: on 16 Nov 2026 the highest arion migration on any branch is 173
-- (173_free_site_event_kinds.sql). WRITTEN, NOT APPLIED (feat/website-changes-by-ida-1116).
--
-- PLAN_IDA_WORK 7.6, website changes by asking IDA (walks/MOCKUP_WEBSITE_CHANGES_BY_ARGUS_2026-11-10.html):
-- one row per change IDA proposed for a Website Studio site. The words IDA wrote (never the
-- design: lib/websiteBuilder/studioWords.js puts them in by code), the diff the owner approved,
-- and the two Website Studio versions around the approve (version_before, version_after in
-- arion.site_design_version) so Undo and the Versions list both reach it.
--
--   kind      change = new words on a page (changes_json: [{ slot, before, after }])
--             page   = a new page (changes_json: { doc, menu: { label, href } })
--   status    proposed  -> applied (Approve) -> undone (Undo)
--             proposed  -> discarded (No)
--             proposed stays proposed for "Keep as a draft"
--
-- DRY RUN: creates one empty table; 0 rows change. Rollback: DROP TABLE arion.ida_site_change
-- (only while the feature switch IDA_WEBSITE_CHANGES is off).

IF OBJECT_ID('arion.ida_site_change', 'U') IS NULL
BEGIN
  CREATE TABLE arion.ida_site_change (
    proposal_id     UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_arion_ida_site_change PRIMARY KEY,
    tenant_id       UNIQUEIDENTIFIER NOT NULL,
    site_id         UNIQUEIDENTIFIER NOT NULL,
    kind            NVARCHAR(10)     NOT NULL,
    page_key        NVARCHAR(64)     NOT NULL,
    page_title      NVARCHAR(200)    NULL,
    instruction     NVARCHAR(2000)   NULL,
    changes_json    NVARCHAR(MAX)    NOT NULL,
    diff_json       NVARCHAR(MAX)    NOT NULL,
    status          NVARCHAR(12)     NOT NULL CONSTRAINT DF_arion_ida_site_change_status DEFAULT N'proposed',
    version_before  BIGINT           NULL,
    version_after   BIGINT           NULL,
    model           NVARCHAR(64)     NULL,
    actor_email     NVARCHAR(320)    NULL,
    created_at      DATETIMEOFFSET   NOT NULL CONSTRAINT DF_arion_ida_site_change_created DEFAULT SYSDATETIMEOFFSET(),
    applied_at      DATETIMEOFFSET   NULL,
    applied_by      NVARCHAR(320)    NULL,
    undone_at       DATETIMEOFFSET   NULL,
    CONSTRAINT CK_arion_ida_site_change_kind CHECK (kind IN (N'change', N'page')),
    CONSTRAINT CK_arion_ida_site_change_status CHECK (status IN (N'proposed', N'applied', N'discarded', N'undone'))
  );
  CREATE INDEX IX_arion_ida_site_change_site ON arion.ida_site_change (tenant_id, site_id, status, created_at DESC);
END
GO

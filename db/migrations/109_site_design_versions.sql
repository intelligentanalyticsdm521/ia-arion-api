-- 109_site_design_versions.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
-- Numbered after 108_cold_sender_reply_watch (feat/cold-reply-watch, pending).
--
-- The Website Design Builder saves to the ACCOUNT (2 Nov 2026, D-WEBSITE-
-- DESIGN-BROWSER-ONLY). The design itself already lives on the platform per
-- site and environment, where Publish, Staging and Website > Pages read it
-- (arion.site_design, migration 091); until now the builder only wrote it
-- there at Publish / Sync / Push, and kept the working copy in the browser.
-- The builder now autosaves to arion.site_design, so a bad save must be
-- undoable: this keeps the last saves of each site and environment.
--
--   arion.site_design_version   one row per kept save: the design JSON, its
--                               sha256, what made it (autosave | save |
--                               restore | browser | sync | push | create),
--                               when and by whom, and its size and page count.
--                               lib/siteDesign/store.js recordVersion keeps the
--                               newest KEEP_VERSIONS (30) per site and env; an
--                               autosave by the same person within 5 minutes of
--                               the newest autosave updates that row instead of
--                               adding one, so 30 covers hours of editing.
--
-- Backfill: every existing arion.site_design row becomes its site's first
-- version (kind 'save'), so the design on the account today can be restored
-- after the first autosave changes it. Only where that site and env has no
-- version yet, so a re-run adds nothing.
--
-- Safe before the code: nothing old reads or writes this table.

IF OBJECT_ID('arion.site_design', 'U') IS NULL
  RAISERROR('arion.site_design is missing: apply 091 first.', 16, 1);
GO

IF OBJECT_ID('arion.site_design_version', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_design_version (
    version_id    BIGINT IDENTITY(1,1) NOT NULL,
    site_id       UNIQUEIDENTIFIER NOT NULL,
    env           NVARCHAR(20) NOT NULL,
    design_json   NVARCHAR(MAX) NOT NULL,
    content_hash  CHAR(64) NOT NULL,
    kind          NVARCHAR(20) NOT NULL,
    saved_at      DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_design_version_saved DEFAULT SYSDATETIMEOFFSET(),
    saved_by      NVARCHAR(200) NULL,
    page_count    INT NULL,
    bytes         INT NULL,
    CONSTRAINT PK_site_design_version PRIMARY KEY (version_id),
    CONSTRAINT CK_site_design_version_env CHECK (env IN (N'production', N'staging')),
    CONSTRAINT CK_site_design_version_kind CHECK (kind IN (N'autosave', N'save', N'restore', N'browser', N'sync', N'push', N'create'))
  );
  PRINT '  + arion.site_design_version';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_site_design_version_site' AND object_id = OBJECT_ID('arion.site_design_version'))
BEGIN
  CREATE INDEX IX_site_design_version_site ON arion.site_design_version (site_id, env, version_id DESC);
  PRINT '  + IX_site_design_version_site';
END
GO

INSERT INTO arion.site_design_version (site_id, env, design_json, content_hash, kind, saved_at, saved_by, page_count, bytes)
SELECT d.site_id, d.env, d.design_json, d.content_hash, N'save', d.updated_at, d.updated_by,
       CASE WHEN ISJSON(d.design_json) = 1 THEN (SELECT COUNT(*) FROM OPENJSON(d.design_json, '$.pages')) ELSE NULL END,
       DATALENGTH(d.design_json) / 2
  FROM arion.site_design d
 WHERE NOT EXISTS (SELECT 1 FROM arion.site_design_version v WHERE v.site_id = d.site_id AND v.env = d.env);
PRINT CONCAT('  backfilled ', @@ROWCOUNT, ' site design(s) as their first version');
GO

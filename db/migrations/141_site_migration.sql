-- 141_site_migration.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
-- Numbered after 140_site_post_landing_look (feat/blog-page-flow-1112) and
-- clear of 170_site_allow_comments (feat/comments-off-default); reserved in
-- WORK_REGISTRY_2026-09-04.md on 12 Nov 2026.
--
-- Bring your current site over (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES
-- 2026-10-22: "move the existing sites, keeping every URL"; Brandon 12 Nov
-- 2026: "Get it built and yes our site will be the first to migrate"). The
-- importer (lib/siteMigration/) reads a website (through the IA plugin, the
-- public WordPress pages list, or its sitemap and links), turns every page,
-- the header, footer and menus into Website Studio pages and writes them into
-- the site's STAGING design (arion.site_design, env 'staging'), never
-- production. These keep what a re-run needs to be safe:
--
--   arion.site_migration         one row per run: the address read, how it was
--                                read, running / done / failed, the progress
--                                the screen shows, and the report (every page:
--                                imported, imported with parts kept as HTML,
--                                not imported and why; pictures, forms, menus,
--                                redirects). One running run per site.
--   arion.site_migration_page    one row per old page address (and the header
--                                and footer): the Website Studio page id it
--                                became and the fingerprint of the page as
--                                imported. The next run replaces a page only
--                                while it is still as imported; a page the
--                                owner changed since is kept unless the owner
--                                says to replace it.
--   arion.site_migration_media   one row per picture copied into the Media
--                                Library, so a re-run never copies it twice.
--
--   CK_site_design_version_kind  widened with 'import': the import keeps the
--                                staging design it replaces as a version (the
--                                builder's Versions list can put it back).
--
-- Safe before the code: nothing old reads or writes these tables, and the
-- widened CHECK only allows one more value.

IF OBJECT_ID('arion.site', 'U') IS NULL
  RAISERROR('arion.site is missing.', 16, 1);
GO

IF OBJECT_ID('arion.site_migration', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_migration (
    migration_id   UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_site_migration_id DEFAULT NEWID(),
    site_id        UNIQUEIDENTIFIER NOT NULL,
    tenant_id      UNIQUEIDENTIFIER NOT NULL,
    source_url     NVARCHAR(400) NOT NULL,
    source_kind    NVARCHAR(20) NULL,
    status         NVARCHAR(20) NOT NULL CONSTRAINT DF_site_migration_status DEFAULT N'running',
    started_at     DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_migration_started DEFAULT SYSDATETIMEOFFSET(),
    updated_at     DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_migration_updated DEFAULT SYSDATETIMEOFFSET(),
    finished_at    DATETIMEOFFSET NULL,
    started_by     NVARCHAR(200) NULL,
    progress_json  NVARCHAR(4000) NULL,
    report_json    NVARCHAR(MAX) NULL,
    error          NVARCHAR(1000) NULL,
    CONSTRAINT PK_site_migration PRIMARY KEY (migration_id),
    CONSTRAINT CK_site_migration_status CHECK (status IN (N'running', N'done', N'failed')),
    CONSTRAINT CK_site_migration_kind CHECK (source_kind IS NULL OR source_kind IN (N'plugin', N'wordpress', N'html'))
  );
  PRINT '  + arion.site_migration';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_site_migration_site' AND object_id = OBJECT_ID('arion.site_migration'))
BEGIN
  CREATE INDEX IX_site_migration_site ON arion.site_migration (site_id, started_at DESC);
  PRINT '  + IX_site_migration_site';
END
GO

IF OBJECT_ID('arion.site_migration_page', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_migration_page (
    site_id           UNIQUEIDENTIFIER NOT NULL,
    source_key        NVARCHAR(400) NOT NULL,
    page_id           NVARCHAR(64) NOT NULL,
    imported_hash     CHAR(64) NOT NULL,
    new_path          NVARCHAR(400) NULL,
    last_migration_id UNIQUEIDENTIFIER NULL,
    imported_at       DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_migration_page_at DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_site_migration_page PRIMARY KEY (site_id, source_key)
  );
  PRINT '  + arion.site_migration_page';
END
GO

IF OBJECT_ID('arion.site_migration_media', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_migration_media (
    site_id      UNIQUEIDENTIFIER NOT NULL,
    source_hash  CHAR(64) NOT NULL,
    source_url   NVARCHAR(1000) NOT NULL,
    asset_id     NVARCHAR(100) NULL,
    url          NVARCHAR(1000) NOT NULL,
    copied_at    DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_migration_media_at DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_site_migration_media PRIMARY KEY (site_id, source_hash)
  );
  PRINT '  + arion.site_migration_media';
END
GO

-- The import's design versions ('import'), beside the builder's own kinds.
IF OBJECT_ID('arion.site_design_version', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_site_design_version_kind' AND definition LIKE N'%import%')
BEGIN
  IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_site_design_version_kind')
    ALTER TABLE arion.site_design_version DROP CONSTRAINT CK_site_design_version_kind;
  ALTER TABLE arion.site_design_version ADD CONSTRAINT CK_site_design_version_kind
    CHECK (kind IN (N'autosave', N'save', N'restore', N'browser', N'sync', N'push', N'create', N'import'));
  PRINT '  ~ CK_site_design_version_kind (+ import)';
END
GO

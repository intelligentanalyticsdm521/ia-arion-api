-- 090_site_publishing.sql
--
-- Publishing ARION sites (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22,
-- work step 5): one publish interface, three targets (static files over SFTP,
-- WordPress through the IA plugin with no Elementor, a local folder on dev),
-- every publish kept as a release so any one of them can be put back.
-- lib/sitePublish/* does the work; routes/arion/publish.js is the door.
--
--   arion.site                  + publish_mode  'static' | 'wordpress' (NULL = wordpress,
--                                                 which every site was before this)
--                               + tracking_json  Settings > ARION > Tracking & scripts:
--                                                 { ga4, metaPixel, headHtml, bodyHtml }
--   arion.site_publish_target   where an environment publishes: per site and per
--                               environment ('production' | 'staging'), the kind
--                               ('sftp' | 'wordpress' | 'folder'), host, port, user,
--                               root path, the public address, how the switch is
--                               made ('swap' | 'folder'), and the credential as a
--                               Key Vault REFERENCE (secret_ref, 'kv:<name>'), never
--                               the credential itself.
--   arion.site_publish_blob     the files, once each, by their sha256 (a release names
--                               them; a restore reads them back).
--   arion.site_publish_release  one row per publish: the version, the manifest
--                               (path -> sha256, size), what changed, who, when,
--                               the outcome; restored_from when it put an older
--                               release back.
--
-- Additive, guarded, re-run safe. Safe before the code: nothing old reads these.
--
-- TARGET DB: iadm_services.

IF OBJECT_ID('arion.site', 'U') IS NULL
  RAISERROR('arion.site is missing: apply 001 first.', 16, 1);
GO

IF COL_LENGTH('arion.site', 'publish_mode') IS NULL
BEGIN
  ALTER TABLE arion.site ADD publish_mode NVARCHAR(20) NULL;
  PRINT '  + arion.site.publish_mode';
END
IF COL_LENGTH('arion.site', 'tracking_json') IS NULL
BEGIN
  ALTER TABLE arion.site ADD tracking_json NVARCHAR(MAX) NULL;
  PRINT '  + arion.site.tracking_json';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_site_publish_mode')
  ALTER TABLE arion.site ADD CONSTRAINT CK_site_publish_mode CHECK (publish_mode IS NULL OR publish_mode IN (N'static', N'wordpress'));
GO

IF OBJECT_ID('arion.site_publish_target', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_publish_target (
    site_id      UNIQUEIDENTIFIER NOT NULL,
    env          NVARCHAR(20) NOT NULL,
    kind         NVARCHAR(20) NOT NULL,
    host         NVARCHAR(255) NULL,
    port         INT NULL,
    username     NVARCHAR(128) NULL,
    secret_ref   NVARCHAR(200) NULL,
    root_path    NVARCHAR(400) NULL,
    public_url   NVARCHAR(400) NULL,
    switch_mode  NVARCHAR(20) NOT NULL CONSTRAINT DF_site_publish_target_switch DEFAULT N'swap',
    updated_at   DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_publish_target_updated DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_site_publish_target PRIMARY KEY (site_id, env),
    CONSTRAINT CK_site_publish_target_env CHECK (env IN (N'production', N'staging')),
    CONSTRAINT CK_site_publish_target_kind CHECK (kind IN (N'sftp', N'wordpress', N'folder')),
    CONSTRAINT CK_site_publish_target_switch CHECK (switch_mode IN (N'swap', N'folder')),
    -- A credential is a reference, never a value.
    CONSTRAINT CK_site_publish_target_secret_ref CHECK (secret_ref IS NULL OR secret_ref LIKE N'kv:%' OR secret_ref LIKE N'env:%')
  );
  PRINT '  + arion.site_publish_target';
END
GO

IF OBJECT_ID('arion.site_publish_blob', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_publish_blob (
    sha256      CHAR(64) NOT NULL CONSTRAINT PK_site_publish_blob PRIMARY KEY,
    size_bytes  INT NOT NULL,
    content     VARBINARY(MAX) NOT NULL,
    created_at  DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_publish_blob_created DEFAULT SYSDATETIMEOFFSET()
  );
  PRINT '  + arion.site_publish_blob';
END
GO

IF OBJECT_ID('arion.site_publish_release', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_publish_release (
    release_id     UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_site_publish_release PRIMARY KEY,
    site_id        UNIQUEIDENTIFIER NOT NULL,
    tenant_id      UNIQUEIDENTIFIER NOT NULL,
    env            NVARCHAR(20) NOT NULL,
    target_kind    NVARCHAR(20) NOT NULL,
    version        INT NOT NULL,
    status         NVARCHAR(20) NOT NULL,
    manifest_json  NVARCHAR(MAX) NOT NULL,
    file_count     INT NOT NULL CONSTRAINT DF_site_publish_release_files DEFAULT 0,
    total_bytes    BIGINT NOT NULL CONSTRAINT DF_site_publish_release_bytes DEFAULT 0,
    uploaded       INT NULL,
    removed        INT NULL,
    note           NVARCHAR(400) NULL,
    error          NVARCHAR(1000) NULL,
    restored_from  UNIQUEIDENTIFIER NULL,
    published_by   NVARCHAR(200) NULL,
    started_at     DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_publish_release_started DEFAULT SYSDATETIMEOFFSET(),
    finished_at    DATETIMEOFFSET NULL,
    CONSTRAINT CK_site_publish_release_env CHECK (env IN (N'production', N'staging')),
    CONSTRAINT CK_site_publish_release_status CHECK (status IN (N'publishing', N'live', N'failed', N'replaced'))
  );
  CREATE UNIQUE INDEX UX_site_publish_release_version ON arion.site_publish_release (site_id, env, version);
  CREATE INDEX IX_site_publish_release_site ON arion.site_publish_release (site_id, env, started_at DESC);
  PRINT '  + arion.site_publish_release';
END
GO

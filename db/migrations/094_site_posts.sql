-- 094_site_posts.sql
--
-- Posts live on the platform (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22,
-- work step 5, piece 5): IA Posts becomes the source of a website's posts, so
-- leaving WordPress needs no rebuild. The same model as IA Posts in the plugin:
-- a LANDING PAGE is a section of the website where posts live (a blog, a
-- newsletter, a portfolio) at its own address; every post belongs to one;
-- categories and tags are shared across the site. The Portal compiles them
-- into pages like any other (landing list, each post, each category and tag).
-- lib/sitePosts/* and routes/arion/sitePosts.js do the work.
--
--   arion.site_post_landing  a landing page: name, address, kind, intro
--   arion.site_post          a post: title, address, summary, body (cleaned HTML),
--                            picture, draft/published, date, author, search fields,
--                            where it came from (platform | wordpress import), trash
--   arion.site_term          a category or a tag
--   arion.site_post_term     which categories and tags a post has
--   arion.site_media         pictures kept for the website (a WordPress import's), added to every publish
--
-- Additive, guarded, re-run safe. Safe before the code: nothing old reads these.
--
-- TARGET DB: iadm_services.

IF OBJECT_ID('arion.site', 'U') IS NULL
  RAISERROR('arion.site is missing: apply 001 first.', 16, 1);
GO

IF OBJECT_ID('arion.site_post_landing', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_post_landing (
    landing_id   UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_site_post_landing_id DEFAULT NEWID(),
    site_id      UNIQUEIDENTIFIER NOT NULL,
    name         NVARCHAR(200) NOT NULL,
    slug         NVARCHAR(120) NOT NULL,
    kind         NVARCHAR(20) NOT NULL CONSTRAINT DF_site_post_landing_kind DEFAULT N'blog',
    intro        NVARCHAR(2000) NULL,
    created_at   DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_post_landing_created DEFAULT SYSDATETIMEOFFSET(),
    created_by   NVARCHAR(200) NULL,
    updated_at   DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_post_landing_updated DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_site_post_landing PRIMARY KEY (landing_id),
    CONSTRAINT CK_site_post_landing_kind CHECK (kind IN (N'blog', N'newsletter', N'portfolio')),
    CONSTRAINT UQ_site_post_landing_slug UNIQUE (site_id, slug)
  );
  PRINT '  + arion.site_post_landing';
END
GO

IF OBJECT_ID('arion.site_post', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_post (
    post_id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_site_post_id DEFAULT NEWID(),
    site_id          UNIQUEIDENTIFIER NOT NULL,
    landing_id       UNIQUEIDENTIFIER NOT NULL,
    title            NVARCHAR(300) NOT NULL,
    slug             NVARCHAR(160) NOT NULL,
    excerpt          NVARCHAR(1000) NULL,
    body_html        NVARCHAR(MAX) NOT NULL CONSTRAINT DF_site_post_body DEFAULT N'',
    image_json       NVARCHAR(4000) NULL,
    status           NVARCHAR(12) NOT NULL CONSTRAINT DF_site_post_status DEFAULT N'draft',
    published_at     DATETIMEOFFSET NULL,
    author_name      NVARCHAR(200) NULL,
    seo_title        NVARCHAR(300) NULL,
    seo_description  NVARCHAR(500) NULL,
    focus_keyword    NVARCHAR(200) NULL,
    noindex          BIT NOT NULL CONSTRAINT DF_site_post_noindex DEFAULT 0,
    source           NVARCHAR(20) NOT NULL CONSTRAINT DF_site_post_source DEFAULT N'platform',
    source_ref       NVARCHAR(100) NULL,
    created_at       DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_post_created DEFAULT SYSDATETIMEOFFSET(),
    created_by       NVARCHAR(200) NULL,
    updated_at       DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_post_updated DEFAULT SYSDATETIMEOFFSET(),
    updated_by       NVARCHAR(200) NULL,
    trashed_at       DATETIMEOFFSET NULL,
    CONSTRAINT PK_site_post PRIMARY KEY (post_id),
    CONSTRAINT FK_site_post_landing FOREIGN KEY (landing_id) REFERENCES arion.site_post_landing (landing_id),
    CONSTRAINT CK_site_post_status CHECK (status IN (N'draft', N'published')),
    CONSTRAINT CK_site_post_source CHECK (source IN (N'platform', N'wordpress'))
  );
  PRINT '  + arion.site_post';
END
GO

-- One address per landing page among posts not in the trash.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_site_post_slug' AND object_id = OBJECT_ID('arion.site_post'))
  CREATE UNIQUE INDEX UX_site_post_slug ON arion.site_post (landing_id, slug) WHERE trashed_at IS NULL;
GO
-- An import never brings the same WordPress post twice.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_site_post_source' AND object_id = OBJECT_ID('arion.site_post'))
  CREATE UNIQUE INDEX UX_site_post_source ON arion.site_post (site_id, source, source_ref) WHERE source_ref IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_site_post_site' AND object_id = OBJECT_ID('arion.site_post'))
  CREATE INDEX IX_site_post_site ON arion.site_post (site_id, status, published_at);
GO

IF OBJECT_ID('arion.site_term', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_term (
    term_id      UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_site_term_id DEFAULT NEWID(),
    site_id      UNIQUEIDENTIFIER NOT NULL,
    kind         NVARCHAR(10) NOT NULL,
    name         NVARCHAR(120) NOT NULL,
    slug         NVARCHAR(120) NOT NULL,
    description  NVARCHAR(1000) NULL,
    created_at   DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_term_created DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_site_term PRIMARY KEY (term_id),
    CONSTRAINT CK_site_term_kind CHECK (kind IN (N'category', N'tag')),
    CONSTRAINT UQ_site_term_slug UNIQUE (site_id, kind, slug)
  );
  PRINT '  + arion.site_term';
END
GO

IF OBJECT_ID('arion.site_post_term', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_post_term (
    post_id  UNIQUEIDENTIFIER NOT NULL,
    term_id  UNIQUEIDENTIFIER NOT NULL,
    CONSTRAINT PK_site_post_term PRIMARY KEY (post_id, term_id),
    CONSTRAINT FK_site_post_term_post FOREIGN KEY (post_id) REFERENCES arion.site_post (post_id) ON DELETE CASCADE,
    CONSTRAINT FK_site_post_term_term FOREIGN KEY (term_id) REFERENCES arion.site_term (term_id) ON DELETE CASCADE
  );
  PRINT '  + arion.site_post_term';
END
GO

-- Pictures the platform keeps for a website (a WordPress import's pictures,
-- copied while WordPress still answers), added to every publish at their path
-- (media/<hash>.<ext>). The bytes are in arion.site_publish_blob (090) by sha256.
IF OBJECT_ID('arion.site_publish_blob', 'U') IS NULL
  RAISERROR('arion.site_publish_blob is missing: apply 090 first.', 16, 1);
GO
IF OBJECT_ID('arion.site_media', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_media (
    site_id       UNIQUEIDENTIFIER NOT NULL,
    path          NVARCHAR(300) NOT NULL,
    sha256        CHAR(64) NOT NULL,
    content_type  NVARCHAR(100) NOT NULL,
    size_bytes    INT NOT NULL,
    source_url    NVARCHAR(1000) NULL,
    created_at    DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_media_created DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_site_media PRIMARY KEY (site_id, path)
  );
  PRINT '  + arion.site_media';
END
GO

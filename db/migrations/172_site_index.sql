-- 172_site_index.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe. NOT applied to
-- production by the build (15 Nov 2026); apply with the Ask your business release.
-- Numbered after 171 (site_add_choice); no other line holds 172 on 15 Nov 2026.
--
-- "Ask your business" (SCOPE_ASK_YOUR_BUSINESS_2026-11-15, Phase 1). Brandon, 15 Nov 2026:
-- "Their website has all of their information. IDA Intake is just like the list of the products
-- and services. Some generic answers and then push to CTA." and "IDA basic could even answer yes
-- we offer SEO services here's the breakdown and create button links that go to anchored sections
-- (if they have them)".
--
-- arion.site_index is what a published website says, read from its Website Studio design at
-- publish time (lib/siteIndex), one row per page, post, video or topic. ARION owns the website, so
-- it owns this index; LUMEN's website chat READS it (services/chat/intake.js), the way it reads
-- arion.site. Phase 1 (IDA Intake) uses the topic rows: the products and services found in the
-- menu and the pages. Phase 2 (IDA Basic for websites, text matching, no model) reuses every row:
-- titles, headings, descriptions and each page's sections with their anchors.
--
--   kind          page | post | video | topic
--   item_key      the row's own key inside the site: a page or post path, a video address, or
--                 'topic:' + the topic's link (what the chat's hide / rename is keyed on)
--   url           the full link (https://domain/path/), a video's own address for a video
--   page_url      a video: the page it is on; a topic: the page it links to (no #anchor)
--   title         page or post title, a video's caption, a topic's menu words
--   description   the page's search description, a post's excerpt
--   headings_json ["..."]  the page's headings, in order (h1 to h3)
--   sections_json [{"heading":"...","text":"...","anchor":"seo-for-llms"}]  each section with a
--                 heading: its words (cut to 600 characters) and its anchor when it has one (the
--                 section's anchor, else its CSS id); null anchor = link to the page itself
--   rank          a topic's order (1 = first button); a page's order in the design
--   group_title   a topic's group in the site's menu ("Digital Presence"); null = no group
--   group_url     that group's own link (/services/#digital-presence)
--   source_hash   the design's content hash at publish; every row of one build carries the same
--   built_at      when the publish built it
--
-- The rows of a site are replaced as a whole on every production publish (one transaction).

IF OBJECT_ID(N'arion.site_index', N'U') IS NULL
BEGIN
  CREATE TABLE arion.site_index (
    id             BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_site_index PRIMARY KEY,
    site_id        UNIQUEIDENTIFIER NOT NULL,
    tenant_id      UNIQUEIDENTIFIER NOT NULL,
    kind           NVARCHAR(10)   NOT NULL,
    item_key       NVARCHAR(450)  NOT NULL,
    url            NVARCHAR(1000) NULL,
    page_url       NVARCHAR(1000) NULL,
    title          NVARCHAR(300)  NULL,
    description    NVARCHAR(1000) NULL,
    headings_json  NVARCHAR(MAX)  NULL,
    sections_json  NVARCHAR(MAX)  NULL,
    rank           INT            NULL,
    group_title    NVARCHAR(200)  NULL,
    group_url      NVARCHAR(1000) NULL,
    source_hash    NVARCHAR(64)   NULL,
    built_at       DATETIME2      NOT NULL CONSTRAINT DF_site_index_built DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_site_index_kind CHECK (kind IN (N'page', N'post', N'video', N'topic'))
  );
  PRINT '  + arion.site_index';
END
GO

-- Added the same day (Brandon's walk, 15 Nov 2026: topics grouped as the menu groups them), for a
-- database that already ran the first cut of this file.
IF COL_LENGTH(N'arion.site_index', N'group_title') IS NULL ALTER TABLE arion.site_index ADD group_title NVARCHAR(200) NULL;
IF COL_LENGTH(N'arion.site_index', N'group_url') IS NULL ALTER TABLE arion.site_index ADD group_url NVARCHAR(1000) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_site_index_site_kind' AND object_id = OBJECT_ID(N'arion.site_index'))
  CREATE INDEX IX_site_index_site_kind ON arion.site_index (site_id, kind, rank);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_site_index_site_key' AND object_id = OBJECT_ID(N'arion.site_index'))
  CREATE UNIQUE INDEX UX_site_index_site_key ON arion.site_index (site_id, kind, item_key);
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_site_index_headings_json')
  ALTER TABLE arion.site_index ADD CONSTRAINT CK_site_index_headings_json CHECK (headings_json IS NULL OR ISJSON(headings_json) = 1);
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_site_index_sections_json')
  ALTER TABLE arion.site_index ADD CONSTRAINT CK_site_index_sections_json CHECK (sections_json IS NULL OR ISJSON(sections_json) = 1);
GO

PRINT 'Migration 172: arion.site_index (what a published website says, for its chat) applied';
GO

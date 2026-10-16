-- 080_seo_audit_pages.sql
--
-- Our own site audit, the crawler's working rows (scope
-- SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 "Website audit"
-- and 5.4). Phase 1, run 1. Builds on 079 (arion.seo_audit_run and
-- arion.seo_audit_issue), which stays as it is.
--
--   arion.seo_audit_page     one address the crawler met in one run:
--                            kind 'page'     a page of the site (status,
--                                            redirect chain, canonical, noindex
--                                            from the meta tag and from the
--                                            X-Robots-Tag header, title,
--                                            description, headings, words,
--                                            size, time to answer, links out
--                                            and in, images, styles, scripts,
--                                            the speed test of a key page);
--                            kind 'external' a link to another website, checked
--                                            once per run (broken links out);
--                            kind 'asset'    an image, style sheet or script,
--                                            asked for its size once per run.
--                            fetch_state 'queued' rows are the crawl still to
--                            do, so a run carries on across timer ticks (a big
--                            site is crawled politely over several ticks and a
--                            worker that stops mid-run is picked up again).
--   arion.seo_audit_run      gains phase, state_json, lease_until, ticks and
--                            pages_cap: where a run is (start, crawl, checks,
--                            speed, finish), what it needs to carry on (the
--                            robots.txt it read, the sitemaps), and the lease
--                            that keeps two workers off one run.
--
-- Our score (seo_audit_run.score) is our own formula, labelled ours; no other
-- company's score or name is stored here.
--
-- SE Ranking keeps running untouched beside this for the side by side month:
-- nothing here drops, renames or rewrites an SE Ranking object.
--
-- NOTHING HERE BELONGS TO ONE BUSINESS. Additive, guarded, re-run safe. Safe to
-- pre-apply before the code push: only the new crawler (arion-func) and the
-- new Site Audit routes (arion-api routes/arion/seoAudit.js) read these.
-- Number 080 follows 079 (seo_own_tables).
--
-- TARGET DB: iadm_services.

-- ── arion.seo_audit_run: where a run is, and its lease ────────────────────
IF COL_LENGTH('arion.seo_audit_run', 'phase') IS NULL
  ALTER TABLE arion.seo_audit_run ADD phase NVARCHAR(10) NULL;
GO
IF COL_LENGTH('arion.seo_audit_run', 'state_json') IS NULL
  ALTER TABLE arion.seo_audit_run ADD state_json NVARCHAR(MAX) NULL;
GO
IF COL_LENGTH('arion.seo_audit_run', 'lease_until') IS NULL
  ALTER TABLE arion.seo_audit_run ADD lease_until DATETIMEOFFSET NULL;
GO
IF COL_LENGTH('arion.seo_audit_run', 'ticks') IS NULL
  ALTER TABLE arion.seo_audit_run ADD ticks INT NOT NULL CONSTRAINT DF_seo_audit_run_ticks DEFAULT (0);
GO
IF COL_LENGTH('arion.seo_audit_run', 'pages_cap') IS NULL
  ALTER TABLE arion.seo_audit_run ADD pages_cap INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_seo_audit_run_phase' AND parent_object_id = OBJECT_ID('arion.seo_audit_run'))
BEGIN
  ALTER TABLE arion.seo_audit_run ADD CONSTRAINT CK_seo_audit_run_phase
    CHECK (phase IS NULL OR phase IN (N'start', N'crawl', N'checks', N'speed', N'finish'));
  PRINT '  + seo_audit_run.phase, state_json, lease_until, ticks, pages_cap';
END
ELSE
  PRINT '  = seo_audit_run already has its phase columns';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_audit_run_status_lease' AND object_id = OBJECT_ID('arion.seo_audit_run'))
  CREATE INDEX IX_seo_audit_run_status_lease ON arion.seo_audit_run (status, lease_until) INCLUDE (queued_at, site_id);
GO

-- ── arion.seo_audit_page ──────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_audit_page', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_audit_page (
    audit_page_id          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_audit_page PRIMARY KEY,
    audit_run_id           BIGINT           NOT NULL CONSTRAINT FK_seo_audit_page_run REFERENCES arion.seo_audit_run (audit_run_id),
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    kind                   NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_audit_page_kind DEFAULT (N'page'),
    url                    NVARCHAR(2000)   NOT NULL,
    url_key                NVARCHAR(450)    NOT NULL,   -- scheme, host (lower case), path and query; one row per run
    fetch_state            NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_audit_page_state DEFAULT (N'queued'),
    found_via              NVARCHAR(10)     NULL,
    depth                  SMALLINT         NULL,       -- clicks from the home page; NULL: reached only from the sitemap
    in_sitemap             BIT              NOT NULL CONSTRAINT DF_seo_audit_page_sitemap DEFAULT (0),
    http_status            SMALLINT         NULL,       -- the first answer for this address
    final_url              NVARCHAR(2000)   NULL,       -- where its redirects end
    final_status           SMALLINT         NULL,
    redirect_count         SMALLINT         NULL,
    redirect_loop          BIT              NOT NULL CONSTRAINT DF_seo_audit_page_loop DEFAULT (0),
    redirect_chain_json    NVARCHAR(MAX)    NULL,
    content_type           NVARCHAR(100)    NULL,
    size_bytes             INT              NULL,
    load_ms                INT              NULL,       -- time to answer, not a speed test
    title                  NVARCHAR(1000)   NULL,
    title_count            SMALLINT         NULL,
    description            NVARCHAR(2000)   NULL,
    description_count      SMALLINT         NULL,
    h1_count               SMALLINT         NULL,
    headings_json          NVARCHAR(MAX)    NULL,
    word_count             INT              NULL,
    text_hash              CHAR(40)         NULL,       -- the page's words, hashed, for duplicate pages
    canonical_url          NVARCHAR(2000)   NULL,
    meta_robots            NVARCHAR(200)    NULL,
    x_robots               NVARCHAR(200)    NULL,
    noindex                BIT              NOT NULL CONSTRAINT DF_seo_audit_page_noindex DEFAULT (0),
    nofollow               BIT              NOT NULL CONSTRAINT DF_seo_audit_page_nofollow DEFAULT (0),
    blocked_robots         BIT              NOT NULL CONSTRAINT DF_seo_audit_page_blocked DEFAULT (0),
    indexable              BIT              NULL,
    lang                   NVARCHAR(20)     NULL,
    hreflang_json          NVARCHAR(MAX)    NULL,
    schema_types           NVARCHAR(1000)   NULL,
    facts_json             NVARCHAR(MAX)    NULL,
    assets_json            NVARCHAR(MAX)    NULL,
    outlinks_json          NVARCHAR(MAX)    NULL,
    links_internal         INT              NULL,
    links_external         INT              NULL,
    links_nofollow         INT              NULL,
    inlinks                INT              NULL,
    inlinks_follow         INT              NULL,
    inlinks_nofollow       INT              NULL,
    inlinks_json           NVARCHAR(MAX)    NULL,
    broken_links_json      NVARCHAR(MAX)    NULL,
    img_count              INT              NULL,
    img_no_alt             INT              NULL,
    img_size               INT              NULL,
    css_count              INT              NULL,
    css_size               INT              NULL,
    js_count               INT              NULL,
    js_size                INT              NULL,
    duplicate_content      BIT              NULL,
    errors_found           INT              NULL,
    warnings_found         INT              NULL,
    notices_found          INT              NULL,
    psi_json               NVARCHAR(MAX)    NULL,       -- the speed test of a key page
    fetch_error            NVARCHAR(300)    NULL,
    fetched_at             DATETIMEOFFSET   NULL,
    created_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_audit_page_created DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_audit_page_kind  CHECK (kind IN (N'page', N'external', N'asset')),
    CONSTRAINT CK_seo_audit_page_state CHECK (fetch_state IN (N'queued', N'fetched', N'blocked', N'skipped', N'failed')),
    CONSTRAINT CK_seo_audit_page_via   CHECK (found_via IS NULL OR found_via IN (N'start', N'link', N'sitemap', N'redirect', N'canonical', N'asset')),
    CONSTRAINT CK_seo_audit_page_key   CHECK (LEN(url_key) > 0)
  );
  PRINT '  + arion.seo_audit_page';
END
ELSE
  PRINT '  = arion.seo_audit_page already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_audit_page_run_key' AND object_id = OBJECT_ID('arion.seo_audit_page'))
  CREATE UNIQUE INDEX UX_seo_audit_page_run_key ON arion.seo_audit_page (audit_run_id, url_key);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_audit_page_run_kind_state' AND object_id = OBJECT_ID('arion.seo_audit_page'))
  CREATE INDEX IX_seo_audit_page_run_kind_state ON arion.seo_audit_page (audit_run_id, kind, fetch_state) INCLUDE (depth, http_status);
GO

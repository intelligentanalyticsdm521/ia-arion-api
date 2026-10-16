-- 083_seo_links_and_keyword_data.sql
--
-- Link strength and keyword data, ours (scope
-- SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 and 5.6; Brandon's
-- decisions of 10 and 11 Oct 2026). Phase 3, run 3. Builds on 079 and 081.
--
--   arion.seo_link_snapshot   one link check of one website for one SEO site:
--                             the site's own domain or one of its competitors,
--                             how many other websites link to it (referring
--                             domains) and how many links, the referring
--                             domains new and lost since the last check of the
--                             same domain from the same source, and the source:
--                               'bing' = Bing Webmaster's inbound links for a
--                                        connected site's own domain (free,
--                                        every rung, weekly)
--                               'feed' = the data feed's backlink summary and
--                                        referring domains (the site's own and
--                                        its competitors'; Growth quarterly,
--                                        Authority monthly; the cost row is
--                                        written before the answer is used)
--   arion.seo_link_strength   our link strength (0 to 100) for one domain on one
--                             day, from the formula in lib/seoLinks/strength.js,
--                             normalised across every domain our clients and
--                             their competitors were checked for. Labelled ours.
--   arion.seo_keyword_data    the keyword data cache: one keyword in one place
--                             and language (search volume, CPC, competition from
--                             the data feed, and our difficulty from the same
--                             pull). A row younger than thirty days is answered
--                             from here and never bought again.
--
-- Also WIDENED (nothing it allowed is taken away):
--   CK_ca_tenant_config_provider   + 'ours' (the Content Agent's keyword
--                                  source: our keyword data cache)
--
-- SE Ranking keeps running untouched beside this for the side by side month:
-- nothing here drops, renames or rewrites arion.se_ranking_backlink_snapshot,
-- arion.site.se_ranking_project_id or any other SE Ranking object.
--
-- NOTHING HERE BELONGS TO ONE BUSINESS. Additive, guarded, re-run safe. Safe to
-- pre-apply before the code push: nothing buys a check until the data feed
-- account is set up and a site's switch (081, seo_feed_on) is on.
-- Number 083 follows 082 (seo_ai_tasks).
--
-- TARGET DB: iadm_services.

-- -- arion.seo_link_snapshot -------------------------------------------------
IF OBJECT_ID('arion.seo_link_snapshot', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_link_snapshot (
    link_snapshot_id       BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_link_snapshot PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    domain                 NVARCHAR(253)    NOT NULL,   -- the website the links point at, bare host, lower case
    is_own                 BIT              NOT NULL,
    seo_competitor_id      BIGINT           NULL CONSTRAINT FK_seo_link_snapshot_competitor REFERENCES arion.seo_competitor (seo_competitor_id),
    source                 NVARCHAR(10)     NOT NULL,
    checked_for            DATE             NOT NULL,
    referring_domains      INT              NULL,
    links                  INT              NULL,
    new_referring_domains  INT              NULL,       -- NULL = no earlier check of this domain from this source
    lost_referring_domains INT              NULL,       -- NULL = not knowable (no earlier check, or a list cut short)
    domains_complete       BIT              NOT NULL CONSTRAINT DF_seo_link_snapshot_complete DEFAULT (0),
    referring_domains_json NVARCHAR(MAX)    NULL,       -- [{ domain, links, firstSeen }] as read, at most 1,000
    new_domains_json       NVARCHAR(MAX)    NULL,       -- [{ domain, links, firstSeen }]
    lost_domains_json      NVARCHAR(MAX)    NULL,       -- [{ domain, links }]
    checked_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_link_snapshot_checked DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_link_snapshot_source CHECK (source IN (N'bing', N'feed')),
    CONSTRAINT CK_seo_link_snapshot_counts CHECK (
      (referring_domains IS NULL OR referring_domains >= 0) AND (links IS NULL OR links >= 0)
      AND (new_referring_domains IS NULL OR new_referring_domains >= 0)
      AND (lost_referring_domains IS NULL OR lost_referring_domains >= 0)),
    CONSTRAINT CK_seo_link_snapshot_domain CHECK (LEN(domain) > 0)
  );
  PRINT '  + arion.seo_link_snapshot';
END
ELSE
  PRINT '  = arion.seo_link_snapshot already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_link_snapshot_site_domain_day' AND object_id = OBJECT_ID('arion.seo_link_snapshot'))
  CREATE UNIQUE INDEX UX_seo_link_snapshot_site_domain_day ON arion.seo_link_snapshot (site_id, domain, source, checked_for);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_link_snapshot_domain_day' AND object_id = OBJECT_ID('arion.seo_link_snapshot'))
  CREATE INDEX IX_seo_link_snapshot_domain_day ON arion.seo_link_snapshot (domain, source, checked_for DESC)
    INCLUDE (referring_domains, links);
GO

-- -- arion.seo_link_strength -------------------------------------------------
IF OBJECT_ID('arion.seo_link_strength', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_link_strength (
    domain                 NVARCHAR(253)    NOT NULL,
    checked_for            DATE             NOT NULL,
    strength               TINYINT          NOT NULL,
    referring_domains      INT              NOT NULL,
    links                  INT              NOT NULL,
    source                 NVARCHAR(10)     NOT NULL,   -- the snapshot source the numbers came from
    formula                NVARCHAR(20)     NOT NULL,   -- lib/seoLinks/strength.js STRENGTH_FORMULA_VERSION
    domains_compared       INT              NOT NULL,   -- how many domains the day's normalisation read
    computed_at            DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_link_strength_computed DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT PK_seo_link_strength PRIMARY KEY (domain, checked_for),
    CONSTRAINT CK_seo_link_strength_range CHECK (strength BETWEEN 0 AND 100),
    CONSTRAINT CK_seo_link_strength_source CHECK (source IN (N'bing', N'feed'))
  );
  PRINT '  + arion.seo_link_strength';
END
ELSE
  PRINT '  = arion.seo_link_strength already here';
GO

-- -- arion.seo_keyword_data --------------------------------------------------
IF OBJECT_ID('arion.seo_keyword_data', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_keyword_data (
    keyword_data_id        BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_keyword_data PRIMARY KEY,
    keyword_norm           NVARCHAR(400)    NOT NULL,   -- lower case, single spaces (lib/seoKeywordData/cache.js normKeyword)
    keyword                NVARCHAR(400)    NOT NULL,
    place_key              NVARCHAR(200)    NOT NULL CONSTRAINT DF_seo_keyword_data_place DEFAULT (N''),  -- N'' = the United States
    language_code          NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_keyword_data_lang DEFAULT (N'en'),
    search_volume          INT              NULL,       -- average monthly searches
    cpc                    DECIMAL(10,2)    NULL,
    competition            DECIMAL(6,4)     NULL,       -- 0 to 1 (the feed's competition index / 100)
    competition_level      NVARCHAR(10)     NULL,       -- LOW | MEDIUM | HIGH as the feed says it
    difficulty             TINYINT          NULL,       -- ours, lib/seoKeywordData/difficulty.js
    difficulty_formula     NVARCHAR(20)     NULL,
    monthly_json           NVARCHAR(MAX)    NULL,       -- [{ ym: 'YYYY-MM', searches }]
    fetched_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_keyword_data_fetched DEFAULT (SYSDATETIMEOFFSET()),
    cost_id                BIGINT           NULL CONSTRAINT FK_seo_keyword_data_cost REFERENCES arion.seo_feed_cost (cost_id),
    fetched_for_site_id    UNIQUEIDENTIFIER NULL,
    CONSTRAINT CK_seo_keyword_data_volume CHECK (search_volume IS NULL OR search_volume >= 0),
    CONSTRAINT CK_seo_keyword_data_competition CHECK (competition IS NULL OR (competition >= 0 AND competition <= 1)),
    CONSTRAINT CK_seo_keyword_data_difficulty CHECK (difficulty IS NULL OR difficulty <= 100),
    CONSTRAINT CK_seo_keyword_data_keyword CHECK (LEN(keyword_norm) > 0)
  );
  PRINT '  + arion.seo_keyword_data';
END
ELSE
  PRINT '  = arion.seo_keyword_data already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_keyword_data_keyword_place_lang' AND object_id = OBJECT_ID('arion.seo_keyword_data'))
  CREATE UNIQUE INDEX UX_seo_keyword_data_keyword_place_lang ON arion.seo_keyword_data (keyword_norm, place_key, language_code);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_keyword_data_fetched' AND object_id = OBJECT_ID('arion.seo_keyword_data'))
  CREATE INDEX IX_seo_keyword_data_fetched ON arion.seo_keyword_data (fetched_at);
GO

-- -- CK_ca_tenant_config_provider: + ours ------------------------------------
IF EXISTS (SELECT 1 FROM sys.check_constraints
            WHERE name = 'CK_ca_tenant_config_provider' AND parent_object_id = OBJECT_ID('arion.content_agent_tenant_config')
              AND definition NOT LIKE '%''ours''%')
  ALTER TABLE arion.content_agent_tenant_config DROP CONSTRAINT CK_ca_tenant_config_provider;
GO
IF OBJECT_ID('arion.content_agent_tenant_config', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_ca_tenant_config_provider' AND parent_object_id = OBJECT_ID('arion.content_agent_tenant_config'))
  ALTER TABLE arion.content_agent_tenant_config ADD CONSTRAINT CK_ca_tenant_config_provider
    CHECK (keyword_provider IN ('auto', 'ours', 'se_ranking', 'rankmath', 'none'));
GO

SELECT
  OBJECT_ID('arion.seo_link_snapshot', 'U') AS seo_link_snapshot,
  OBJECT_ID('arion.seo_link_strength', 'U') AS seo_link_strength,
  OBJECT_ID('arion.seo_keyword_data', 'U')  AS seo_keyword_data;

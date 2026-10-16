-- 079_seo_own_tables.sql
--
-- Our own SEO tables (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md
-- section 5.1; Brandon's decisions of 10 and 11 Oct 2026). Phase 1, run 1.
-- SE Ranking keeps running untouched beside these for the side by side month:
-- nothing here drops, renames or rewrites arion.se_ranking_position_history,
-- arion.site.se_ranking_project_id or any other SE Ranking object. The old
-- history table is only READ, once, by scripts/_map_seranking_history.mjs.
--
--   arion.seo_keyword            the keywords a site tracks: group, tags, engines,
--                                place, cadence, and the SE Ranking keyword id it
--                                was created from where there was one
--   arion.seo_competitor         the competitor domains a site watches
--   arion.seo_prompt             the AI prompts a site asks the AI engines
--   arion.seo_position           one reading: keyword, engine, place, day,
--                                position, landing page, volume, CPC,
--                                competition, depth; source 'se_ranking_history'
--                                (the twelve months moved from SE Ranking, the
--                                "before" line) or 'feed' (our own checks)
--   arion.seo_ai_answer          one AI engine's answer to one prompt on one day
--   arion.seo_audit_run          one crawl of a site by our crawler, our score
--   arion.seo_audit_issue        one issue on one page in one crawl
--   arion.seo_feed_cost          the data bill: what one call to a data provider
--                                cost, per site (carried in the tier price, never
--                                charged to a client; recorded per site only so
--                                the agency usage page can show margin)
--   arion.seo_se_ranking_engine  how one SE Ranking engine id maps to our engine
--   arion.seo_se_ranking_keyword how one SE Ranking keyword id maps to our keyword
--
-- ENGINES. Classic search engines, the only ones a seo_position row may name:
--   google_desktop, google_mobile, bing_desktop, bing_mobile.
-- AI engines, the only ones a seo_prompt / seo_ai_answer may name (Authority
-- has all five; Growth the two Google ones; Perplexity is consulting-only and
-- is never an SEO engine, so the CHECK leaves it out on purpose):
--   google_ai_overview, google_ai_mode, chatgpt, gemini, claude.
--
-- CADENCE. A keyword or prompt is checked weekly at most (Brandon, 11 Oct):
-- 'tier' (the default) follows arion.site.seo_addon_tier through
-- lib/seoOnboarding.js TIER_CONFIG: monthly on Starter and Essentials, weekly on
-- Growth and Authority. 'weekly' and 'monthly' are per-keyword settings inside
-- that ceiling. There is no 'daily' value: the CHECK is the weekly ceiling.
--
-- PLACE. place_key is the place a check runs for, as plain text in the form the
-- data provider takes ("Des Moines, Iowa, United States"); N'' means the site's
-- own place from its business identity. location_id names an
-- arion.business_location row for a multi-location business's own keyword set.
--
-- ── HOW THE TWELVE MONTHS OF SE RANKING HISTORY ARE MAPPED ─────────────────
-- (scripts/_map_seranking_history.mjs; dry run by default, --apply writes.)
-- The Insights aggregation (lib/insightsSnapshot.js aggregateSeRankingMonthly)
-- averages a month per KEYWORD ID on ONE ENGINE (the site's engine with the
-- most own-site rows). So the history must land on the same keyword id and the
-- same engine our own checks write, or the switch month splits in two.
--
--  1. Engine. A history row's site_engine_id is SE Ranking's id for one engine
--     in one project. It maps through arion.seo_se_ranking_engine, written:
--       a. from SE Ranking's engine list for the project, only when the script
--          is run with --engine-list: search engine 200 -> google_desktop,
--          1540 -> google_mobile, 415 -> bing_desktop (the ids
--          lib/seoOnboarding.js ENGINES created every project with; place_key
--          from the engine's region_name). Any other id is left unmapped.
--          mapped_by = 'se_ranking_engine_list'.
--       b. otherwise, the site's engine with the most own-site rows (ties: the
--          lowest id) -> google_desktop, the rule the Insights aggregation uses
--          today ("Google desktop for every current project"), and only when
--          the site has no google_desktop map yet. mapped_by = 'most_rows_rule'.
--       c. by hand: INSERT a row with mapped_by = 'by_hand'.
--     A map row, once written, is never rewritten by the script. A history
--     row whose engine has no map is held and counted, never guessed; a
--     re-run after the map is filled moves it.
--  2. Keyword. keyword_id (SE Ranking's keyword id in the project) maps through
--     arion.seo_se_ranking_keyword to one seo_keyword:
--       a. already mapped: kept; or a seo_keyword on the site already carries
--          that SE Ranking id: used (mapped_by 'matched_by_id');
--       b. else a seo_keyword on the same site, place N'', with the same text
--          (the database collation: case does not matter) is used, and is
--          stamped with the SE Ranking id when it has none (mapped_by
--          'matched_by_text'); two SE Ranking ids with the same text (a
--          keyword deleted and added again) become ONE keyword, one line;
--       c. else a new seo_keyword is created from the id (source 'se_ranking',
--          text = the keyword text in history, place N'', cadence 'tier';
--          status 'active' when the keyword has a reading within 31 days of
--          the site's latest history day, otherwise 'removed', so the
--          scheduler never starts paying for a keyword SE Ranking stopped
--          tracking). mapped_by = 'created'.
--     A keyword whose text is empty in every history row, or longer than 400
--     characters, or whose rows are all on unmapped engines, is held.
--  3. Competitor. competitor_domain (trimmed, lower case) maps to the
--     seo_competitor with the same domain on the site, created when missing
--     (source 'se_ranking', status by the same 31-day rule). Own-site rows
--     (competitor_domain NULL) carry no competitor.
--  4. The reading. checked_for = recorded_for; checked_at = recorded_for at
--     00:00 UTC (recorded_at is when SE Ranking was read, which for the
--     backfill was months later); position 0 or below -> NULL (SE Ranking's
--     "not ranking"); landing_url, volume, cpc, competition, depth NULL (the
--     history never kept them); place_key = the engine map's place_key;
--     source = 'se_ranking_history'; source_row_id = history_id.
--  5. Re-runs insert nothing twice: every map is keyed by (site, SE Ranking
--     id), keywords and competitors by their natural keys, and a reading by
--     source_row_id, which UX_seo_position_history_row makes unique.
--  6. One line through the switch month: a monthly aggregation over
--     seo_position groups by seo_keyword_id and engine, never by source. While
--     both systems run, a day can hold a history row and a feed row for the
--     same keyword; the month's average takes both, as one keyword.
--
-- NOTHING HERE BELONGS TO ONE BUSINESS. Additive, guarded, re-run safe. Safe to
-- pre-apply before the code push: no code reads these tables until it ships.
-- Number 079 follows 078 (review_intake_rows).
--
-- TARGET DB: iadm_services.

-- ── arion.seo_keyword ─────────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_keyword', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_keyword (
    seo_keyword_id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_keyword PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    keyword                NVARCHAR(400)    NOT NULL,
    keyword_group          NVARCHAR(120)    NULL,
    tags_json              NVARCHAR(1000)   NULL,
    engines                NVARCHAR(200)    NULL,   -- comma list of classic engine keys; NULL = the tier's engines
    place_key              NVARCHAR(200)    NOT NULL CONSTRAINT DF_seo_keyword_place DEFAULT (N''),
    location_id            UNIQUEIDENTIFIER NULL,   -- arion.business_location, multi-location sets
    country_code           CHAR(2)          NOT NULL CONSTRAINT DF_seo_keyword_country DEFAULT ('US'),
    language_code          NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_keyword_lang DEFAULT (N'en'),
    cadence                NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_keyword_cadence DEFAULT (N'tier'),
    intended_url           NVARCHAR(1000)   NULL,   -- the page meant to rank (cannibalization check)
    search_intent          NVARCHAR(20)     NULL,
    status                 NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_keyword_status DEFAULT (N'active'),
    source                 NVARCHAR(20)     NOT NULL,
    se_ranking_keyword_id  NVARCHAR(50)     NULL,   -- the SE Ranking keyword id it was created from, where known
    created_by_user_id     UNIQUEIDENTIFIER NULL,
    created_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_keyword_created DEFAULT (SYSDATETIMEOFFSET()),
    updated_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_keyword_updated DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_keyword_cadence CHECK (cadence IN (N'tier', N'weekly', N'monthly')),
    CONSTRAINT CK_seo_keyword_status  CHECK (status IN (N'active', N'paused', N'removed')),
    CONSTRAINT CK_seo_keyword_source  CHECK (source IN (N'se_ranking', N'onboarding', N'by_hand', N'search_console', N'suggested')),
    CONSTRAINT CK_seo_keyword_intent  CHECK (search_intent IS NULL OR search_intent IN (N'informational', N'navigational', N'commercial', N'transactional', N'local')),
    CONSTRAINT CK_seo_keyword_text    CHECK (LEN(keyword) > 0)
  );
  PRINT '  + arion.seo_keyword';
END
ELSE
  PRINT '  = arion.seo_keyword already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_keyword_site_place_text' AND object_id = OBJECT_ID('arion.seo_keyword'))
  CREATE UNIQUE INDEX UX_seo_keyword_site_place_text ON arion.seo_keyword (site_id, place_key, keyword);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_keyword_se_ranking_id' AND object_id = OBJECT_ID('arion.seo_keyword'))
  CREATE UNIQUE INDEX UX_seo_keyword_se_ranking_id ON arion.seo_keyword (site_id, se_ranking_keyword_id)
    WHERE se_ranking_keyword_id IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_keyword_site_status' AND object_id = OBJECT_ID('arion.seo_keyword'))
  CREATE INDEX IX_seo_keyword_site_status ON arion.seo_keyword (site_id, status) INCLUDE (keyword, keyword_group, cadence, engines);
GO

-- ── arion.seo_competitor ──────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_competitor', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_competitor (
    seo_competitor_id      BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_competitor PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    domain                 NVARCHAR(300)    NOT NULL,   -- trimmed, lower case, no scheme
    display_name           NVARCHAR(300)    NULL,
    status                 NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_competitor_status DEFAULT (N'active'),
    source                 NVARCHAR(20)     NOT NULL,
    se_ranking_competitor_id NVARCHAR(50)   NULL,
    created_by_user_id     UNIQUEIDENTIFIER NULL,
    created_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_competitor_created DEFAULT (SYSDATETIMEOFFSET()),
    updated_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_competitor_updated DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_competitor_status CHECK (status IN (N'active', N'paused', N'removed')),
    CONSTRAINT CK_seo_competitor_source CHECK (source IN (N'se_ranking', N'onboarding', N'by_hand', N'suggested')),
    CONSTRAINT CK_seo_competitor_domain CHECK (LEN(domain) > 0)
  );
  PRINT '  + arion.seo_competitor';
END
ELSE
  PRINT '  = arion.seo_competitor already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_competitor_site_domain' AND object_id = OBJECT_ID('arion.seo_competitor'))
  CREATE UNIQUE INDEX UX_seo_competitor_site_domain ON arion.seo_competitor (site_id, domain);
GO

-- ── arion.seo_prompt ──────────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_prompt', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_prompt (
    seo_prompt_id          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_prompt PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    prompt_text            NVARCHAR(800)    NOT NULL,
    prompt_group           NVARCHAR(120)    NULL,
    engines                NVARCHAR(200)    NULL,   -- comma list of AI engine keys; NULL = the tier's AI engines
    cadence                NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_prompt_cadence DEFAULT (N'tier'),
    status                 NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_prompt_status DEFAULT (N'active'),
    source                 NVARCHAR(20)     NOT NULL,
    se_ranking_prompt_id   NVARCHAR(50)     NULL,
    created_by_user_id     UNIQUEIDENTIFIER NULL,
    created_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_prompt_created DEFAULT (SYSDATETIMEOFFSET()),
    updated_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_prompt_updated DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_prompt_cadence CHECK (cadence IN (N'tier', N'weekly', N'monthly')),
    CONSTRAINT CK_seo_prompt_status  CHECK (status IN (N'active', N'paused', N'removed')),
    CONSTRAINT CK_seo_prompt_source  CHECK (source IN (N'se_ranking', N'onboarding', N'by_hand', N'suggested')),
    CONSTRAINT CK_seo_prompt_text    CHECK (LEN(prompt_text) > 0)
  );
  PRINT '  + arion.seo_prompt';
END
ELSE
  PRINT '  = arion.seo_prompt already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_prompt_site_text' AND object_id = OBJECT_ID('arion.seo_prompt'))
  CREATE UNIQUE INDEX UX_seo_prompt_site_text ON arion.seo_prompt (site_id, prompt_text);
GO

-- ── arion.seo_position ────────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_position', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_position (
    position_id            BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_position PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    seo_keyword_id         BIGINT           NOT NULL CONSTRAINT FK_seo_position_keyword REFERENCES arion.seo_keyword (seo_keyword_id),
    engine                 NVARCHAR(20)     NOT NULL,
    place_key              NVARCHAR(200)    NOT NULL CONSTRAINT DF_seo_position_place DEFAULT (N''),
    competitor_domain      NVARCHAR(300)    NULL,   -- NULL: the site's own reading
    seo_competitor_id      BIGINT           NULL CONSTRAINT FK_seo_position_competitor REFERENCES arion.seo_competitor (seo_competitor_id),
    checked_for            DATE             NOT NULL,   -- the day the reading stands for
    checked_at             DATETIMEOFFSET   NOT NULL,
    position               INT              NULL,       -- NULL: not found within the depth checked
    landing_url            NVARCHAR(1000)   NULL,
    volume                 INT              NULL,
    cpc                    DECIMAL(10,2)    NULL,
    competition            DECIMAL(6,4)     NULL,       -- 0 to 1
    depth                  SMALLINT         NULL,       -- how many results were read: 10, 30, 100
    serp_features          NVARCHAR(400)    NULL,       -- comma list: local_pack, featured_snippet, ai_overview ...
    source                 NVARCHAR(20)     NOT NULL,
    source_row_id          BIGINT           NULL,       -- se_ranking_position_history.history_id it came from
    recorded_at            DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_position_recorded DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_position_engine CHECK (engine IN (N'google_desktop', N'google_mobile', N'bing_desktop', N'bing_mobile')),
    CONSTRAINT CK_seo_position_source CHECK (source IN (N'se_ranking_history', N'feed')),
    CONSTRAINT CK_seo_position_source_row CHECK (
      (source = N'se_ranking_history' AND source_row_id IS NOT NULL)
      OR (source <> N'se_ranking_history' AND source_row_id IS NULL)),
    CONSTRAINT CK_seo_position_position CHECK (position IS NULL OR position > 0),
    CONSTRAINT CK_seo_position_competition CHECK (competition IS NULL OR (competition >= 0 AND competition <= 1)),
    CONSTRAINT CK_seo_position_depth CHECK (depth IS NULL OR depth > 0)
  );
  PRINT '  + arion.seo_position';
END
ELSE
  PRINT '  = arion.seo_position already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_position_history_row' AND object_id = OBJECT_ID('arion.seo_position'))
  CREATE UNIQUE INDEX UX_seo_position_history_row ON arion.seo_position (source_row_id)
    WHERE source_row_id IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_position_keyword_engine_day' AND object_id = OBJECT_ID('arion.seo_position'))
  CREATE INDEX IX_seo_position_keyword_engine_day ON arion.seo_position (site_id, seo_keyword_id, engine, checked_for DESC)
    INCLUDE (position, competitor_domain, landing_url);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_position_site_day' AND object_id = OBJECT_ID('arion.seo_position'))
  CREATE INDEX IX_seo_position_site_day ON arion.seo_position (site_id, checked_for DESC);
GO

-- ── arion.seo_ai_answer ───────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_ai_answer', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_ai_answer (
    answer_id              BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_ai_answer PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    seo_prompt_id          BIGINT           NOT NULL CONSTRAINT FK_seo_ai_answer_prompt REFERENCES arion.seo_prompt (seo_prompt_id),
    engine                 NVARCHAR(20)     NOT NULL,
    place_key              NVARCHAR(200)    NOT NULL CONSTRAINT DF_seo_ai_answer_place DEFAULT (N''),
    checked_for            DATE             NOT NULL,
    checked_at             DATETIMEOFFSET   NOT NULL,
    answer_text            NVARCHAR(MAX)    NULL,
    brand_mentioned        BIT              NOT NULL CONSTRAINT DF_seo_ai_answer_mentioned DEFAULT (0),
    brand_position         SMALLINT         NULL,   -- order of the first mention among the businesses named
    brand_linked           BIT              NOT NULL CONSTRAINT DF_seo_ai_answer_linked DEFAULT (0),
    sentiment              NVARCHAR(10)     NULL,
    cited_urls_json        NVARCHAR(MAX)    NULL,
    competitor_mentions_json NVARCHAR(MAX)  NULL,
    visibility_score       DECIMAL(5,2)     NULL,   -- our formula, 0 to 100, labelled ours
    source                 NVARCHAR(20)     NOT NULL,
    raw_ref                NVARCHAR(400)    NULL,   -- where the raw response is kept, when it is
    recorded_at            DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_ai_answer_recorded DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_ai_answer_engine CHECK (engine IN (N'google_ai_overview', N'google_ai_mode', N'chatgpt', N'gemini', N'claude')),
    CONSTRAINT CK_seo_ai_answer_source CHECK (source IN (N'se_ranking_history', N'feed', N'model_api')),
    CONSTRAINT CK_seo_ai_answer_sentiment CHECK (sentiment IS NULL OR sentiment IN (N'positive', N'neutral', N'negative')),
    CONSTRAINT CK_seo_ai_answer_score CHECK (visibility_score IS NULL OR (visibility_score >= 0 AND visibility_score <= 100))
  );
  PRINT '  + arion.seo_ai_answer';
END
ELSE
  PRINT '  = arion.seo_ai_answer already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_ai_answer_prompt_engine_day' AND object_id = OBJECT_ID('arion.seo_ai_answer'))
  CREATE INDEX IX_seo_ai_answer_prompt_engine_day ON arion.seo_ai_answer (site_id, seo_prompt_id, engine, checked_for DESC)
    INCLUDE (brand_mentioned, brand_position, brand_linked, visibility_score);
GO

-- ── arion.seo_audit_run ───────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_audit_run', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_audit_run (
    audit_run_id           BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_audit_run PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    status                 NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_audit_run_status DEFAULT (N'queued'),
    started_by             NVARCHAR(12)     NOT NULL,
    started_by_user_id     UNIQUEIDENTIFIER NULL,
    start_url              NVARCHAR(1000)   NULL,
    pages_found            INT              NULL,
    pages_crawled          INT              NULL,
    pages_ok               INT              NULL,
    pages_redirected       INT              NULL,
    pages_failed           INT              NULL,
    errors_found           INT              NULL,
    warnings_found         INT              NULL,
    notices_found          INT              NULL,
    score                  INT              NULL,   -- our score, 0 to 100, labelled ours
    score_formula          NVARCHAR(20)     NULL,   -- which version of our formula scored it
    summary_json           NVARCHAR(MAX)    NULL,
    error_plain            NVARCHAR(1000)   NULL,
    queued_at              DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_audit_run_queued DEFAULT (SYSDATETIMEOFFSET()),
    started_at             DATETIMEOFFSET   NULL,
    finished_at            DATETIMEOFFSET   NULL,
    CONSTRAINT CK_seo_audit_run_status CHECK (status IN (N'queued', N'running', N'finished', N'failed', N'stopped')),
    CONSTRAINT CK_seo_audit_run_started_by CHECK (started_by IN (N'schedule', N'by_hand', N'onboarding')),
    CONSTRAINT CK_seo_audit_run_score CHECK (score IS NULL OR (score >= 0 AND score <= 100))
  );
  PRINT '  + arion.seo_audit_run';
END
ELSE
  PRINT '  = arion.seo_audit_run already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_audit_run_site_queued' AND object_id = OBJECT_ID('arion.seo_audit_run'))
  CREATE INDEX IX_seo_audit_run_site_queued ON arion.seo_audit_run (site_id, queued_at DESC) INCLUDE (status, score);
GO

-- ── arion.seo_audit_issue ─────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_audit_issue', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_audit_issue (
    issue_id               BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_audit_issue PRIMARY KEY,
    audit_run_id           BIGINT           NOT NULL CONSTRAINT FK_seo_audit_issue_run REFERENCES arion.seo_audit_run (audit_run_id),
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    url                    NVARCHAR(1000)   NOT NULL,
    issue_key              NVARCHAR(80)     NOT NULL,   -- e.g. title_missing, redirect_chain, noindex_header
    category               NVARCHAR(40)     NOT NULL,   -- as the Site Audit page groups them
    severity               NVARCHAR(10)     NOT NULL,
    http_status            SMALLINT         NULL,
    detail_plain           NVARCHAR(1000)   NULL,
    evidence_json          NVARCHAR(MAX)    NULL,
    first_seen_run_id      BIGINT           NULL,       -- the run this issue was first found in (new / still open)
    created_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_audit_issue_created DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_audit_issue_severity CHECK (severity IN (N'error', N'warning', N'notice'))
  );
  PRINT '  + arion.seo_audit_issue';
END
ELSE
  PRINT '  = arion.seo_audit_issue already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_audit_issue_run_severity' AND object_id = OBJECT_ID('arion.seo_audit_issue'))
  CREATE INDEX IX_seo_audit_issue_run_severity ON arion.seo_audit_issue (audit_run_id, severity, category) INCLUDE (issue_key);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_audit_issue_site_key' AND object_id = OBJECT_ID('arion.seo_audit_issue'))
  CREATE INDEX IX_seo_audit_issue_site_key ON arion.seo_audit_issue (site_id, issue_key, audit_run_id DESC);
GO

-- ── arion.seo_feed_cost (the data bill) ───────────────────────────────────
IF OBJECT_ID('arion.seo_feed_cost', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_feed_cost (
    cost_id                BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_feed_cost PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    provider               NVARCHAR(40)     NOT NULL,   -- e.g. dataforseo, bing_webmaster, anthropic
    endpoint               NVARCHAR(200)    NOT NULL,
    purpose                NVARCHAR(20)     NULL,
    units                  INT              NOT NULL CONSTRAINT DF_seo_feed_cost_units DEFAULT (1),
    usd                    DECIMAL(12,6)    NOT NULL,
    request_ref            NVARCHAR(100)    NULL,       -- the provider's task id, when it gives one
    checked_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_feed_cost_checked DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT CK_seo_feed_cost_purpose CHECK (purpose IS NULL OR purpose IN (N'rank_check', N'ai_check', N'backlinks', N'keyword_data', N'listing_finder', N'audit', N'local_rank')),
    CONSTRAINT CK_seo_feed_cost_units CHECK (units >= 0),
    CONSTRAINT CK_seo_feed_cost_usd CHECK (usd >= 0)
  );
  PRINT '  + arion.seo_feed_cost';
END
ELSE
  PRINT '  = arion.seo_feed_cost already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_feed_cost_site_checked' AND object_id = OBJECT_ID('arion.seo_feed_cost'))
  CREATE INDEX IX_seo_feed_cost_site_checked ON arion.seo_feed_cost (site_id, checked_at DESC) INCLUDE (usd, provider, purpose);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_feed_cost_tenant_checked' AND object_id = OBJECT_ID('arion.seo_feed_cost'))
  CREATE INDEX IX_seo_feed_cost_tenant_checked ON arion.seo_feed_cost (tenant_id, checked_at DESC) INCLUDE (usd);
GO

-- ── arion.seo_se_ranking_engine (history mapping, rule 1) ─────────────────
IF OBJECT_ID('arion.seo_se_ranking_engine', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_se_ranking_engine (
    site_id                UNIQUEIDENTIFIER NOT NULL,
    site_engine_id         NVARCHAR(50)     NOT NULL,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    se_project_id          NVARCHAR(50)     NOT NULL,
    engine                 NVARCHAR(20)     NOT NULL,
    place_key              NVARCHAR(200)    NOT NULL CONSTRAINT DF_seo_se_ranking_engine_place DEFAULT (N''),
    search_engine_id       INT              NULL,       -- SE Ranking's catalog id, when read from its engine list
    mapped_by              NVARCHAR(30)     NOT NULL,
    mapped_at              DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_se_ranking_engine_mapped DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT PK_seo_se_ranking_engine PRIMARY KEY (site_id, site_engine_id),
    CONSTRAINT CK_seo_se_ranking_engine_engine CHECK (engine IN (N'google_desktop', N'google_mobile', N'bing_desktop', N'bing_mobile')),
    CONSTRAINT CK_seo_se_ranking_engine_by CHECK (mapped_by IN (N'se_ranking_engine_list', N'most_rows_rule', N'by_hand'))
  );
  PRINT '  + arion.seo_se_ranking_engine';
END
ELSE
  PRINT '  = arion.seo_se_ranking_engine already here';
GO

-- ── arion.seo_se_ranking_keyword (history mapping, rule 2) ────────────────
IF OBJECT_ID('arion.seo_se_ranking_keyword', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_se_ranking_keyword (
    site_id                UNIQUEIDENTIFIER NOT NULL,
    se_keyword_id          NVARCHAR(50)     NOT NULL,
    seo_keyword_id         BIGINT           NOT NULL CONSTRAINT FK_seo_se_ranking_keyword_keyword REFERENCES arion.seo_keyword (seo_keyword_id),
    mapped_by              NVARCHAR(20)     NOT NULL,
    mapped_at              DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_se_ranking_keyword_mapped DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT PK_seo_se_ranking_keyword PRIMARY KEY (site_id, se_keyword_id),
    CONSTRAINT CK_seo_se_ranking_keyword_by CHECK (mapped_by IN (N'created', N'matched_by_id', N'matched_by_text', N'by_hand'))
  );
  PRINT '  + arion.seo_se_ranking_keyword';
END
ELSE
  PRINT '  = arion.seo_se_ranking_keyword already here';
GO

SELECT t.name AS seo_table
  FROM sys.tables t
 WHERE t.schema_id = SCHEMA_ID('arion') AND t.name LIKE 'seo[_]%'
 ORDER BY t.name;

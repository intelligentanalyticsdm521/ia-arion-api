-- 093_seo_extras.sql
--
-- The SEO pages in the new shape (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES
-- _2026-10-22 step 3; SERANKING_REPLACEMENT_READTHROUGH_2026-10-10 section 3.2,
-- the extras). Builds on 079, 081 and 083.
--
--   arion.seo_grid_point     Keywords & Rankings > Map grid: one point of the
--                            local rank grid for one keyword on one day (a
--                            Google Maps pull at the point's coordinates).
--                            The row is CLAIMED before the pull is bought (the
--                            unique site/keyword/day/point index), carries the
--                            pull's cost row once bought, and holds what the
--                            pull found: our place on the map and the
--                            listings above and around us WITH their rating,
--                            reviews, photos, hours and whether they are
--                            claimed (the competitors' ratings come in the
--                            same pull; nothing more is bought for them).
--                            Growth monthly (5 keywords x 25 points), Authority
--                            weekly (10 x 49), inside the month's cap.
--   arion.seo_mention        Links & Mentions > the mention finder: one page on
--                            the web, in one of five lists: named_not_linked,
--                            wrong_place (links to a dead page or the old
--                            address), wrong_details (links to us, prints the
--                            wrong phone), mention_gap (names competitors, not
--                            us), ai_source_skip (an AI answer cites it and it
--                            does not name us). Each has an "ask for the link"
--                            that the OWNER sends; nothing is sent by itself.
--   arion.seo_mention_check  one run of the mention finder for one site and
--                            scope ('own' = pages naming the business; 'gap' =
--                            pages naming competitors) on one day: claimed
--                            before anything is bought, so a cadence holds.
--   arion.seo_content_gap    Site Audit > Competitor content gap: a topic
--                            competitors have a page for, that the business
--                            sells, and the business's site has no page for.
--   arion.seo_content_gap_run one check of the content gap (free: competitors'
--                            sitemaps and our own crawl).
--   arion.seo_fix            Site Audit > Fix it / Approve: one change to one
--                            page's search title, description or picture text,
--                            the value before and after (so it can be undone),
--                            whether it was applied and read back.
--   arion.seo_next_step      SEO > Overview > What to do next: the day's three
--                            to five actions for a site (chosen by our own
--                            rules; a model only words them), kept so a model
--                            is asked at most once while the facts stay the same.
--
-- WIDENED (nothing it allowed is taken away):
--   CK_seo_feed_cost_purpose   + 'mentions' (the mention finder's web search)
--
-- PRICED ACTIONS (written into whichever ARGUS pricing home exists, as 065):
--   arion.seo_wording      the words of "What to do next" (Haiku; the actions
--                          themselves are chosen by our own rules, free)
--   arion.seo_link_ask     a short, polite email asking a website for a link
--                          (Haiku; the owner sends it)
--   arion.seo_fix_draft    a new search title or description proposed for a
--                          page, for the owner to approve (Haiku)
--
-- NOTHING HERE BELONGS TO ONE BUSINESS. Additive, guarded, re-run safe. Safe to
-- pre-apply before the code push: nothing buys a pull until the data feed
-- account is set up and a site's switch (081, seo_feed_on) is on.
-- Number 093 follows 092 (form_robot_check_altcha); 089 was this file's first number on dev (applied there as 089, re-run safe under either name).
--
-- TARGET DB: iadm_services.

PRINT '[093] SEO extras: map grid, mention finder, content gap, fixes, what to do next';
GO

-- ── CK_seo_feed_cost_purpose: + mentions ──────────────────────────────────
IF EXISTS (SELECT 1 FROM sys.check_constraints
            WHERE name = 'CK_seo_feed_cost_purpose' AND parent_object_id = OBJECT_ID('arion.seo_feed_cost')
              AND definition NOT LIKE '%''mentions''%')
  ALTER TABLE arion.seo_feed_cost DROP CONSTRAINT CK_seo_feed_cost_purpose;
GO
IF OBJECT_ID('arion.seo_feed_cost', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_seo_feed_cost_purpose' AND parent_object_id = OBJECT_ID('arion.seo_feed_cost'))
  ALTER TABLE arion.seo_feed_cost ADD CONSTRAINT CK_seo_feed_cost_purpose
    CHECK (purpose IS NULL OR purpose IN (N'rank', N'local_rank', N'ai', N'backlinks', N'keyword_data', N'mentions',
                                          N'rank_check', N'ai_check', N'listing_finder', N'audit'));
GO

-- ── arion.seo_grid_point ──────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_grid_point', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_grid_point (
    grid_point_id          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_grid_point PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    seo_keyword_id         BIGINT           NOT NULL CONSTRAINT FK_seo_grid_point_keyword REFERENCES arion.seo_keyword (seo_keyword_id),
    checked_for            DATE             NOT NULL,   -- the grid's day; every point of one grid shares it
    grid_size              TINYINT          NOT NULL,   -- points per side: 5 (Growth) or 7 (Authority)
    point_index            SMALLINT         NOT NULL,   -- 0 .. size*size-1, row by row from the north-west corner
    lat                    DECIMAL(9,6)     NOT NULL,
    lng                    DECIMAL(9,6)     NOT NULL,
    spacing_km             DECIMAL(6,2)     NOT NULL,
    provider               NVARCHAR(40)     NULL,
    provider_task_id       NVARCHAR(64)     NULL,
    cost_id                BIGINT           NULL CONSTRAINT FK_seo_grid_point_cost REFERENCES arion.seo_feed_cost (cost_id),
    state                  NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_grid_point_state DEFAULT (N'claimed'),
    position               SMALLINT         NULL,       -- our place on the map at this point; NULL = not in the 20 read
    found_json             NVARCHAR(MAX)    NULL,       -- the listings read: rank, name, domain, rating, reviews, photos, claimed, category, hours
    error_plain            NVARCHAR(1000)   NULL,
    claimed_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_grid_point_claimed DEFAULT (SYSDATETIMEOFFSET()),
    posted_at              DATETIMEOFFSET   NULL,
    collected_at           DATETIMEOFFSET   NULL,
    CONSTRAINT CK_seo_grid_point_state CHECK (state IN (N'claimed', N'posted', N'done', N'failed', N'expired')),
    CONSTRAINT CK_seo_grid_point_size CHECK (grid_size BETWEEN 3 AND 9),
    CONSTRAINT CK_seo_grid_point_index CHECK (point_index >= 0 AND point_index < grid_size * grid_size),
    CONSTRAINT CK_seo_grid_point_position CHECK (position IS NULL OR position > 0)
  );
  PRINT '  + arion.seo_grid_point';
END
ELSE
  PRINT '  = arion.seo_grid_point already here';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_grid_point_claim' AND object_id = OBJECT_ID('arion.seo_grid_point'))
  CREATE UNIQUE INDEX UX_seo_grid_point_claim ON arion.seo_grid_point (site_id, seo_keyword_id, checked_for, point_index);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_grid_point_state' AND object_id = OBJECT_ID('arion.seo_grid_point'))
  CREATE INDEX IX_seo_grid_point_state ON arion.seo_grid_point (state, posted_at);
GO

-- ── arion.seo_mention ─────────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_mention', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_mention (
    mention_id             BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_mention PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    kind                   NVARCHAR(20)     NOT NULL,
    url                    NVARCHAR(1000)   NOT NULL,
    url_key                NVARCHAR(400)    NOT NULL,   -- the page's address without scheme, www or trailing slash, lower case (unique per list)
    domain                 NVARCHAR(253)    NOT NULL,
    title                  NVARCHAR(400)    NULL,
    snippet                NVARCHAR(1000)   NULL,
    detail_plain           NVARCHAR(1000)   NOT NULL,   -- what is wrong, in plain words
    link_target            NVARCHAR(1000)   NULL,       -- where its link to us goes, when it has one
    contact_email          NVARCHAR(320)    NULL,
    contact_url            NVARCHAR(1000)   NULL,
    names_json             NVARCHAR(1000)   NULL,       -- the competitors (or AI engines and prompts) behind this row
    found_via              NVARCHAR(20)     NOT NULL,
    status                 NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_mention_status DEFAULT (N'open'),
    first_seen_at          DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_mention_first DEFAULT (SYSDATETIMEOFFSET()),
    last_seen_at           DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_mention_last DEFAULT (SYSDATETIMEOFFSET()),
    asked_at               DATETIMEOFFSET   NULL,
    status_changed_at      DATETIMEOFFSET   NULL,
    status_changed_by      NVARCHAR(400)    NULL,
    CONSTRAINT CK_seo_mention_kind CHECK (kind IN (N'named_not_linked', N'wrong_place', N'wrong_details', N'mention_gap', N'ai_source_skip')),
    CONSTRAINT CK_seo_mention_status CHECK (status IN (N'open', N'asked', N'fixed', N'dismissed')),
    CONSTRAINT CK_seo_mention_via CHECK (found_via IN (N'web_search', N'links', N'ai_citation'))
  );
  PRINT '  + arion.seo_mention';
END
ELSE
  PRINT '  = arion.seo_mention already here';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_mention_site_kind_url' AND object_id = OBJECT_ID('arion.seo_mention'))
  CREATE UNIQUE INDEX UX_seo_mention_site_kind_url ON arion.seo_mention (site_id, kind, url_key);
GO

-- ── arion.seo_mention_check ───────────────────────────────────────────────
IF OBJECT_ID('arion.seo_mention_check', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_mention_check (
    mention_check_id       BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_mention_check PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    scope                  NVARCHAR(10)     NOT NULL,
    checked_for            DATE             NOT NULL,
    state                  NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_mention_check_state DEFAULT (N'claimed'),
    usd                    DECIMAL(12,6)    NULL,
    pages_read             INT              NULL,
    found                  INT              NULL,
    note_plain             NVARCHAR(1000)   NULL,
    claimed_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_mention_check_claimed DEFAULT (SYSDATETIMEOFFSET()),
    finished_at            DATETIMEOFFSET   NULL,
    CONSTRAINT CK_seo_mention_check_scope CHECK (scope IN (N'own', N'gap', N'ai')),
    CONSTRAINT CK_seo_mention_check_state CHECK (state IN (N'claimed', N'done', N'failed'))
  );
  PRINT '  + arion.seo_mention_check';
END
ELSE
  PRINT '  = arion.seo_mention_check already here';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_mention_check_claim' AND object_id = OBJECT_ID('arion.seo_mention_check'))
  CREATE UNIQUE INDEX UX_seo_mention_check_claim ON arion.seo_mention_check (site_id, scope, checked_for);
GO

-- ── arion.seo_content_gap_run / seo_content_gap ───────────────────────────
IF OBJECT_ID('arion.seo_content_gap_run', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_content_gap_run (
    gap_run_id             BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_content_gap_run PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    checked_for            DATE             NOT NULL,
    state                  NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_content_gap_run_state DEFAULT (N'claimed'),
    competitors_read       INT              NULL,
    competitor_pages       INT              NULL,
    own_pages              INT              NULL,
    gaps_found             INT              NULL,
    note_plain             NVARCHAR(1000)   NULL,
    started_by             NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_content_gap_run_by DEFAULT (N'schedule'),
    claimed_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_content_gap_run_claimed DEFAULT (SYSDATETIMEOFFSET()),
    finished_at            DATETIMEOFFSET   NULL,
    CONSTRAINT CK_seo_content_gap_run_state CHECK (state IN (N'claimed', N'done', N'failed')),
    CONSTRAINT CK_seo_content_gap_run_by CHECK (started_by IN (N'schedule', N'by_hand'))
  );
  PRINT '  + arion.seo_content_gap_run';
END
ELSE
  PRINT '  = arion.seo_content_gap_run already here';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_content_gap_run_claim' AND object_id = OBJECT_ID('arion.seo_content_gap_run'))
  CREATE UNIQUE INDEX UX_seo_content_gap_run_claim ON arion.seo_content_gap_run (site_id, checked_for);
GO

IF OBJECT_ID('arion.seo_content_gap', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_content_gap (
    content_gap_id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_content_gap PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    topic                  NVARCHAR(200)    NOT NULL,   -- as a person would say it: "gutter guards"
    topic_key              NVARCHAR(200)    NOT NULL,   -- the matching key (lower case, stems)
    service_match          NVARCHAR(200)    NOT NULL,   -- the service the business sells that it matched
    competitors_json       NVARCHAR(2000)   NOT NULL,   -- [{ domain, url, title }]
    status                 NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_content_gap_status DEFAULT (N'open'),
    first_seen_at          DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_content_gap_first DEFAULT (SYSDATETIMEOFFSET()),
    last_seen_at           DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_content_gap_last DEFAULT (SYSDATETIMEOFFSET()),
    status_changed_at      DATETIMEOFFSET   NULL,
    status_changed_by      NVARCHAR(400)    NULL,
    CONSTRAINT CK_seo_content_gap_status CHECK (status IN (N'open', N'planned', N'covered', N'dismissed'))
  );
  PRINT '  + arion.seo_content_gap';
END
ELSE
  PRINT '  = arion.seo_content_gap already here';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_content_gap_site_topic' AND object_id = OBJECT_ID('arion.seo_content_gap'))
  CREATE UNIQUE INDEX UX_seo_content_gap_site_topic ON arion.seo_content_gap (site_id, topic_key);
GO

-- ── arion.seo_fix ─────────────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_fix', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_fix (
    seo_fix_id             BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_fix PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    issue_key              NVARCHAR(80)     NOT NULL,
    url                    NVARCHAR(1000)   NOT NULL,
    wp_page_id             INT              NULL,
    field                  NVARCHAR(20)     NOT NULL,
    value_before           NVARCHAR(2000)   NULL,
    value_after            NVARCHAR(2000)   NOT NULL,
    fix_class              CHAR(1)          NOT NULL,   -- A = applied by Fix it; B = proposed, the owner approves
    state                  NVARCHAR(10)     NOT NULL,
    read_back_ok           BIT              NULL,
    error_plain            NVARCHAR(1000)   NULL,
    proposed_at            DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_fix_proposed DEFAULT (SYSDATETIMEOFFSET()),
    decided_at             DATETIMEOFFSET   NULL,
    decided_by             NVARCHAR(400)    NULL,
    decided_by_user_id     UNIQUEIDENTIFIER NULL,
    undone_at              DATETIMEOFFSET   NULL,
    CONSTRAINT CK_seo_fix_field CHECK (field IN (N'title', N'description', N'alt_text')),
    CONSTRAINT CK_seo_fix_class CHECK (fix_class IN ('A', 'B')),
    CONSTRAINT CK_seo_fix_state CHECK (state IN (N'proposed', N'applied', N'rejected', N'undone', N'failed'))
  );
  PRINT '  + arion.seo_fix';
END
ELSE
  PRINT '  = arion.seo_fix already here';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_fix_site' AND object_id = OBJECT_ID('arion.seo_fix'))
  CREATE INDEX IX_seo_fix_site ON arion.seo_fix (site_id, proposed_at DESC) INCLUDE (field, state, issue_key);
GO

-- ── arion.seo_next_step ───────────────────────────────────────────────────
IF OBJECT_ID('arion.seo_next_step', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_next_step (
    site_id                UNIQUEIDENTIFIER NOT NULL,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    facts_hash             CHAR(64)         NOT NULL,   -- the chosen actions' facts; new facts = new words
    steps_json             NVARCHAR(MAX)    NOT NULL,
    worded_by              NVARCHAR(10)     NOT NULL,   -- 'rules' (our own sentences) or 'model'
    made_at                DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_next_step_made DEFAULT (SYSDATETIMEOFFSET()),
    CONSTRAINT PK_seo_next_step PRIMARY KEY (site_id, facts_hash),
    CONSTRAINT CK_seo_next_step_by CHECK (worded_by IN (N'rules', N'model'))
  );
  PRINT '  + arion.seo_next_step';
END
ELSE
  PRINT '  = arion.seo_next_step already here';
GO

-- ── Priced actions (both ARGUS pricing homes, as 065) ─────────────────────
DECLARE @homes TABLE (name SYSNAME);
IF OBJECT_ID('argus.action_pricing', 'U') IS NOT NULL INSERT INTO @homes (name) VALUES (N'argus.action_pricing');
IF OBJECT_ID('lumen.argus_action_pricing', 'U') IS NOT NULL INSERT INTO @homes (name) VALUES (N'lumen.argus_action_pricing');
IF NOT EXISTS (SELECT 1 FROM @homes)
  PRINT '[093]   !! no action-pricing table found: the SEO wording, link asks and title drafts fall back to our own words';
ELSE
BEGIN
  DECLARE @home SYSNAME, @sql NVARCHAR(MAX);
  DECLARE home_cur CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM @homes;
  OPEN home_cur;
  FETCH NEXT FROM home_cur INTO @home;
  WHILE @@FETCH_STATUS = 0
  BEGIN
    SET @sql = N'
      IF NOT EXISTS (SELECT 1 FROM ' + @home + N' WHERE action_type = N''arion.seo_wording'')
        INSERT INTO ' + @home + N' (action_type, credits_per_call, description, outlier_cap_usd, is_active)
        VALUES (N''arion.seo_wording'', 1, N''SEO Overview: the words of What to do next. The actions are chosen by our own rules; the model only writes them in plain words, at most once while the facts stay the same.'', 0.05, 1);
      IF NOT EXISTS (SELECT 1 FROM ' + @home + N' WHERE action_type = N''arion.seo_link_ask'')
        INSERT INTO ' + @home + N' (action_type, credits_per_call, description, outlier_cap_usd, is_active)
        VALUES (N''arion.seo_link_ask'', 1, N''SEO Links & Mentions: a short, polite email asking a website for a link. The owner reads it and sends it from their own mailbox.'', 0.05, 1);
      IF NOT EXISTS (SELECT 1 FROM ' + @home + N' WHERE action_type = N''arion.seo_fix_draft'')
        INSERT INTO ' + @home + N' (action_type, credits_per_call, description, outlier_cap_usd, is_active)
        VALUES (N''arion.seo_fix_draft'', 1, N''SEO Site Audit: a new search title or description for one page, for the owner to approve before anything changes on the website.'', 0.05, 1);';
    EXEC sp_executesql @sql;
    PRINT '[093]   priced actions present in ' + @home;
    FETCH NEXT FROM home_cur INTO @home;
  END
  CLOSE home_cur;
  DEALLOCATE home_cur;
END
GO

PRINT '[093] DONE.';
GO

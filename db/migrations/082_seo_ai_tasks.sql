-- 082_seo_ai_tasks.sql
--
-- Our own AI answer checks: the checks the AI answer runner has bought or is
-- about to buy (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections
-- 3 "LLM mentions / AI search", 4 and 5.5; Brandon's decisions of 10 and 11
-- Oct 2026: weekly at most, none on Starter and Essentials, never daily).
-- Phase 2, run 2. Builds on 079 (arion.seo_prompt, arion.seo_ai_answer,
-- arion.seo_feed_cost) and 081 (arion.site.seo_feed_on, the History).
--
-- WHY A TABLE, NOT A COLUMN. Every column the answers need is already on
-- arion.seo_ai_answer (engine, answer text, named, where, linked, sentiment,
-- sources, competitors, our visibility score). What is missing is a place for
-- a check between buying it and reading it back: Google AI Overviews and AI
-- Mode are bought in the data feed's standard queue and read back minutes
-- later, and 081's arion.seo_feed_task is for keywords only (seo_keyword_id is
-- required, its engine CHECK is the four classic engines and the local map).
-- The same row is the CLAIM written BEFORE any call, so two runs never buy the
-- same check: one prompt on one engine on one day is one row
-- (UX_seo_ai_task_prompt_engine_day).
--
--   arion.seo_ai_task   one AI answer check of one prompt on one engine:
--     state 'claimed'   written before the call; nothing bought yet
--           'posted'    bought in the queue (cost_id set), not read back yet
--           'done'      the answer is stored (answer_id set)
--           'failed'    the feed refused it (cost_id NULL: nothing bought) or
--                       it was bought and could not be read (cost_id set)
--           'expired'   bought and never finished at the feed
--
-- Engines: the AI engines of 079's CHECK on arion.seo_ai_answer. Perplexity is
-- consulting-only and is never an SEO engine, so it is left out on purpose.
--
-- SE Ranking keeps running untouched beside this for the side by side month:
-- nothing here drops, renames or rewrites an SE Ranking object or column.
--
-- NOTHING HERE BELONGS TO ONE BUSINESS. Additive, guarded, re-run safe. Safe to
-- pre-apply before the code push: nothing buys a check until the data feed
-- account is set up and a site's switch (081) is on.
-- Number 082 follows 081 (seo_feed_switch).
--
-- TARGET DB: iadm_services.

IF OBJECT_ID('arion.seo_ai_task', 'U') IS NULL
BEGIN
  CREATE TABLE arion.seo_ai_task (
    ai_task_id             BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_seo_ai_task PRIMARY KEY,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    site_id                UNIQUEIDENTIFIER NOT NULL,
    seo_prompt_id          BIGINT           NOT NULL CONSTRAINT FK_seo_ai_task_prompt REFERENCES arion.seo_prompt (seo_prompt_id),
    engine                 NVARCHAR(20)     NOT NULL,
    checked_for            DATE             NOT NULL,   -- the day the check was bought for; the answer stands for it
    state                  NVARCHAR(10)     NOT NULL CONSTRAINT DF_seo_ai_task_state DEFAULT (N'claimed'),
    provider               NVARCHAR(40)     NULL,
    provider_task_id       NVARCHAR(64)     NULL,
    cost_id                BIGINT           NULL CONSTRAINT FK_seo_ai_task_cost REFERENCES arion.seo_feed_cost (cost_id),
    answer_id              BIGINT           NULL CONSTRAINT FK_seo_ai_task_answer REFERENCES arion.seo_ai_answer (answer_id),
    error_plain            NVARCHAR(1000)   NULL,
    claimed_at             DATETIMEOFFSET   NOT NULL CONSTRAINT DF_seo_ai_task_claimed DEFAULT (SYSDATETIMEOFFSET()),
    posted_at              DATETIMEOFFSET   NULL,
    finished_at            DATETIMEOFFSET   NULL,
    CONSTRAINT CK_seo_ai_task_state  CHECK (state IN (N'claimed', N'posted', N'done', N'failed', N'expired')),
    CONSTRAINT CK_seo_ai_task_engine CHECK (engine IN (N'google_ai_overview', N'google_ai_mode', N'chatgpt', N'gemini', N'claude'))
  );
  PRINT '  + arion.seo_ai_task';
END
ELSE
  PRINT '  = arion.seo_ai_task already here';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_seo_ai_task_prompt_engine_day' AND object_id = OBJECT_ID('arion.seo_ai_task'))
  CREATE UNIQUE INDEX UX_seo_ai_task_prompt_engine_day ON arion.seo_ai_task (seo_prompt_id, engine, checked_for);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_ai_task_state_claimed' AND object_id = OBJECT_ID('arion.seo_ai_task'))
  CREATE INDEX IX_seo_ai_task_state_claimed ON arion.seo_ai_task (state, claimed_at);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_seo_ai_task_site_prompt' AND object_id = OBJECT_ID('arion.seo_ai_task'))
  CREATE INDEX IX_seo_ai_task_site_prompt ON arion.seo_ai_task (site_id, seo_prompt_id, engine, checked_for DESC) INCLUDE (state, cost_id);
GO

SELECT OBJECT_ID('arion.seo_ai_task', 'U') AS seo_ai_task;

-- 177_content_plan_take_topics.sql
-- TARGET DB: iadm_services. Run AFTER the content plan (arion.content_plan_item).
--
-- An owner's Take topics for a month (D-IDA-CONTENT-PLAN-NOT-IN-CHAT, 20 Nov 2026;
-- IA's Blog Playbook v2: "Brandon's Take = 3 to 5 topics -> picks 2 to 3 -> articles
-- -> 5 to 8 questions -> re-write"). ARION offers 3 to 5 topics once per month
-- (one model call, kept here so it is never paid twice); the owner picks 2 or 3 in
-- Ask IDA's chat or on the Plan tab, and the picks fill the month's Take rows
-- (lib/contentPlan/takeTopics.js).
--
--   arion.content_plan_take_topics
--     tenant_id, plan_month   one row per business and month
--     options_json            [{ title, keyword, angle }] (3 to 5)
--     picked_json             [index] the owner picked (NULL: not picked yet)
--
-- Additive, guarded, re-run safe. Safe before the code: the code checks the table
-- is there (takeTopicsReady) and, without it, offers nothing and blocks nothing.

PRINT '[177] arion.content_plan_take_topics';
GO

IF OBJECT_ID('arion.content_plan_take_topics', 'U') IS NULL
BEGIN
  CREATE TABLE arion.content_plan_take_topics (
    tenant_id     UNIQUEIDENTIFIER   NOT NULL,
    plan_month    CHAR(7)            NOT NULL,
    options_json  NVARCHAR(MAX)      NOT NULL,
    picked_json   NVARCHAR(400)      NULL,
    created_at    DATETIMEOFFSET     NOT NULL CONSTRAINT DF_content_plan_take_topics_created DEFAULT SYSDATETIMEOFFSET(),
    updated_at    DATETIMEOFFSET     NOT NULL CONSTRAINT DF_content_plan_take_topics_updated DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_content_plan_take_topics PRIMARY KEY (tenant_id, plan_month)
  );
END
GO

-- 102_chat_draft_extras.sql
-- TARGET DB: iadm_services.
--
-- Content work in an ARGUS AI project chat (27 Oct 2026): the owner asks for a
-- piece in the chat, the agent's draft comes back there, the owner says what to
-- change and the SAME draft is revised, then their yes schedules it. A draft now
-- also keeps:
--
--   arion.content_agent_output gains:
--     owner_questions_json  ["..."]  the agent's questions for the owner, when the
--                                    Playbook says this piece needs the owner's own
--                                    words (e.g. a Brandon's Take's 5 to 8 questions)
--     publish_at            when the owner said it should go out (their words in the
--                           chat, read on the business's clock, stored UTC); NULL = not said
--     website_json          {category, tags[]} the Playbook gives a blog post, by name
--     revised_count         how many times the owner had it changed in the chat
--
-- Additive, guarded, re-run safe. Safe before the code: nothing old reads these.

PRINT '[102] arion.content_agent_output chat draft extras';
GO

IF COL_LENGTH('arion.content_agent_output', 'owner_questions_json') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD owner_questions_json NVARCHAR(MAX) NULL;
  PRINT '  + owner_questions_json';
END
GO

IF COL_LENGTH('arion.content_agent_output', 'publish_at') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD publish_at DATETIMEOFFSET NULL;
  PRINT '  + publish_at';
END
GO

IF COL_LENGTH('arion.content_agent_output', 'website_json') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD website_json NVARCHAR(4000) NULL;
  PRINT '  + website_json';
END
GO

IF COL_LENGTH('arion.content_agent_output', 'revised_count') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD revised_count INT NOT NULL CONSTRAINT DF_content_agent_output_revised DEFAULT 0;
  PRINT '  + revised_count';
END
GO

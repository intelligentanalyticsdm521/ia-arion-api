-- 076_platform_agents_role_keys.sql
--
-- Platform agents, phase A (SCOPE_PLATFORM_AGENTS_2026-10-15 §2.1). ARION's
-- roles take over the web person's jobs one-for-one; platform-api renames
-- core.team_* in its own migration, and this file carries the rows that live
-- here to the new keys:
--   arion.content_agent_output.job_key   arion.blog_posts -> arion.blog, arion.social_posts -> arion.social
--   arion.content_agent_run_log.job_key  the same
--
-- Guarded and repeatable: it only touches rows still on an old key. The code
-- reads an old key as its role for the deploy window (lib/team/roles.js), so
-- running this before or after the code push is safe; rows the old code writes
-- between this and the push are caught by running it again.

IF COL_LENGTH('arion.content_agent_output', 'job_key') IS NOT NULL
BEGIN
  UPDATE arion.content_agent_output SET job_key = N'arion.blog'   WHERE job_key = N'arion.blog_posts';
  UPDATE arion.content_agent_output SET job_key = N'arion.social' WHERE job_key = N'arion.social_posts';
  PRINT '  ~ arion.content_agent_output.job_key -> arion.blog / arion.social';
END
GO
IF COL_LENGTH('arion.content_agent_run_log', 'job_key') IS NOT NULL
BEGIN
  UPDATE arion.content_agent_run_log SET job_key = N'arion.blog'   WHERE job_key = N'arion.blog_posts';
  UPDATE arion.content_agent_run_log SET job_key = N'arion.social' WHERE job_key = N'arion.social_posts';
  PRINT '  ~ arion.content_agent_run_log.job_key -> arion.blog / arion.social';
END
GO

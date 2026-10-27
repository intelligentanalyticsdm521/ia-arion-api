-- 103_draft_captions_preview.sql
-- TARGET DB: iadm_services.
--
-- Every draft previews as it will look, and the owner edits it before approving
-- (SCOPE_DRAFT_PREVIEW_AND_BUILDER_EDIT_2026-10-27). A draft now also keeps:
--
--   arion.content_agent_output gains:
--     captions_json     {"facebook","instagram","linkedin"} a social post's caption per
--                       channel, written by the agent with the post (body_markdown stays
--                       the default caption); changed by the owner in Needs you
--     body_html         a blog post as the owner edited it in the post editor; when set
--                       it is what previews and what publishes
--     wp_draft_post_id  the WordPress draft post the preview was built on; the publisher
--                       publishes THAT post instead of making a second one
--
-- Additive, guarded, re-run safe. Safe before the code: nothing old reads these.

PRINT '[103] arion.content_agent_output captions, edited body, preview post';
GO

IF COL_LENGTH('arion.content_agent_output', 'captions_json') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD captions_json NVARCHAR(MAX) NULL;
  PRINT '  + captions_json';
END
GO

IF COL_LENGTH('arion.content_agent_output', 'body_html') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD body_html NVARCHAR(MAX) NULL;
  PRINT '  + body_html';
END
GO

IF COL_LENGTH('arion.content_agent_output', 'wp_draft_post_id') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD wp_draft_post_id BIGINT NULL;
  PRINT '  + wp_draft_post_id';
END
GO

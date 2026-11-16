-- 175_social_reel_and_visual.sql
-- TARGET DB: iadm_services.
--
-- IDA runs your social media (approved by Brandon 16 Nov 2026: "yeah that mockup looks great ...
-- But yes this is approved." = walks/MOCKUP_IDA_RUNS_YOUR_SOCIALS_2026-11-16, all 13 Recommended
-- answers). A social draft can be a REEL: IDA writes the words of each screen, Canvas Studio makes
-- the 10-second silent MP4 by code (question 5 and 6). Pictures and reels are made by code from
-- the business's Canvas templates and brand kit; an AI picture only when the plan says yes.
--
--   arion.content_agent_output gains:
--     reel_json     {"screens": [string]} the words of each screen (never the end screen)
--     video_uri     the reel's MP4, stored like the featured image (content-agent blob)
--     visual_by     'canvas' | 'ai': what made the draft's picture or reel
--     visual_note   a plain sentence when the reel or picture could not be made (shown on the card)
--
-- content_type 'social_reel' needs no change: the column is NVARCHAR(40) with no CHECK.
-- Additive, guarded, re-run safe. Safe before the code (nothing old reads these) and the code is
-- safe before it (lib/socialPlan/reelStore.js reelReady guards every read and write).
-- WRITTEN, NOT APPLIED (agent build, 16 Nov 2026).

PRINT '[175] arion.content_agent_output reel and visual columns';
GO

IF COL_LENGTH('arion.content_agent_output', 'reel_json') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD reel_json NVARCHAR(MAX) NULL;
  PRINT '  + reel_json';
END
GO

IF COL_LENGTH('arion.content_agent_output', 'video_uri') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD video_uri NVARCHAR(1000) NULL;
  PRINT '  + video_uri';
END
GO

IF COL_LENGTH('arion.content_agent_output', 'visual_by') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD visual_by NVARCHAR(20) NULL;
  PRINT '  + visual_by';
END
GO

IF COL_LENGTH('arion.content_agent_output', 'visual_note') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD visual_note NVARCHAR(400) NULL;
  PRINT '  + visual_note';
END
GO

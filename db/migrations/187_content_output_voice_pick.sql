-- 187_content_output_voice_pick.sql
-- TARGET DB: iadm_services (arion schema). ADDITIVE ONLY: one nullable column. Guarded, re-run safe.
--
-- IDA voice phase 2 (10 Dec 2026). Brandon, after IA's own visual round: "I don't really want to get pigeon holed into
-- a style". Each draft picks its text style, picture type and design from the owner's ranking by weight, and a share
-- of drafts tries one outside the top two ("Trying something new"). This column keeps what THIS draft picked:
--   voice_pick_json  { v, runId, text: { channel, key, name, exploring }, picture: {...}, design: {...}, exploring }
-- The approval card says "Trying something new" from it, and approve / edit / send back move the weights in
-- lumen.voice_calibration.learned_json (LUMEN migration 376) through lib/voice/voicePicks.js.
-- Applied on the local dev SQL only with C:\dev\iadm\_tools\apply-migration-dev.mjs (refuses any non-loopback server).

PRINT '[187] arion.content_agent_output.voice_pick_json';
GO

IF COL_LENGTH('arion.content_agent_output', 'voice_pick_json') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD voice_pick_json NVARCHAR(MAX) NULL;
  PRINT '  + voice_pick_json';
END
GO

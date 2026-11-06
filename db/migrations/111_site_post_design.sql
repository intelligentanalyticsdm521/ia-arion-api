-- 111_site_post_design.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
-- Numbered after 109_site_design_versions (feat/site-design-account) and
-- 110_cold_sender_health (the leads line, lc-arion-api); both pending.
--
-- Posts use the same flow as pages (Brandon, 6 Nov 2026, approving the
-- website mockup: "posts use the same flow"): + New post sets the post up,
-- then a post template, then Website Studio builds the post's body. The body
-- built there is kept on the post:
--
--   arion.site_post.design_json   NULL: the post's words are body_html (the
--                                 words editor), as every post before this.
--                                 Otherwise { "sections": [...], "parts":
--                                 { "header"?, "footer"? } }: the Design
--                                 Builder sections the Portal compiles in place
--                                 of body_html at publish, and the post's own
--                                 header and footer (a part id or "none").
--
-- Safe before the code: nothing old reads or writes the column, and every
-- existing post keeps NULL (its words, as today).

IF OBJECT_ID('arion.site_post', 'U') IS NULL
  RAISERROR('arion.site_post is missing: apply 094 first.', 16, 1);
GO

IF COL_LENGTH('arion.site_post', 'design_json') IS NULL
BEGIN
  ALTER TABLE arion.site_post ADD design_json NVARCHAR(MAX) NULL;
  PRINT '  + arion.site_post.design_json';
END
GO

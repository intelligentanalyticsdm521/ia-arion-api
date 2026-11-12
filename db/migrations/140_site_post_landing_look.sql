-- 140_site_post_landing_look.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
-- Numbered after 130_business_mailboxes (on the release line) and clear of
-- 170_site_allow_comments (feat/comments-off-default); reserved in
-- WORK_REGISTRY_2026-09-04.md for feat/blog-page-flow-1112.
--
-- The blog page keeps its look (approved mockups MOCKUP_POSTS_LANDING_FLOW
-- 11 Nov 2026 and MOCKUP_BLOG_PAGE_GUIDED 12 Nov 2026; Brandon, walk 11 Nov:
-- "pick your blog theme style and it automatically creates the landing page
-- style"). The look is the Website Studio Posts widget's own settings, set
-- with IDA or in All settings, kept on the landing page:
--
--   arion.site_post_landing.look_json   NULL: no look chosen (every landing
--                                       page before this; it publishes as
--                                       before). Otherwise { "options": {...},
--                                       "content"?: {...} }: the Posts widget's
--                                       options under the plugin's own keys
--                                       (post_skin, post_theme, show_hero...).
--                                       The Portal draws the blog's page 2,
--                                       its category pages and each post's
--                                       page in this skin at publish.
--
-- Safe before the code: nothing old reads or writes the column, and every
-- existing landing page keeps NULL.

IF OBJECT_ID('arion.site_post_landing', 'U') IS NULL
  RAISERROR('arion.site_post_landing is missing: apply 094 first.', 16, 1);
GO

IF COL_LENGTH('arion.site_post_landing', 'look_json') IS NULL
BEGIN
  ALTER TABLE arion.site_post_landing ADD look_json NVARCHAR(MAX) NULL;
  PRINT '  + arion.site_post_landing.look_json';
END
GO

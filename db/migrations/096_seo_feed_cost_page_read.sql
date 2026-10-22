-- 096_seo_feed_cost_page_read.sql
-- TARGET DB: iadm_services.
--
-- Brandon, 22 Oct 2026: the SEO features that read OTHER websites (the mention
-- finder's page reads, the competitor content gap) fall back to a paid page
-- reader (You.com Contents, $1 per 1,000 pages; lib/youContents.js) only when
-- our own reader fails. Each fallback request is a cost row like every other
-- paid pull: provider 'you.com', purpose 'page_read', units = pages sent,
-- inside the site's month cap (lib/seoPageFallback.js).
--
-- CK_seo_feed_cost_purpose: + page_read. Additive and re-run safe.

PRINT '[096] seo_feed_cost purpose page_read (the fallback page reader)';
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints
            WHERE name = 'CK_seo_feed_cost_purpose' AND parent_object_id = OBJECT_ID('arion.seo_feed_cost')
              AND definition NOT LIKE '%''page_read''%')
  ALTER TABLE arion.seo_feed_cost DROP CONSTRAINT CK_seo_feed_cost_purpose;
GO
IF OBJECT_ID('arion.seo_feed_cost', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_seo_feed_cost_purpose' AND parent_object_id = OBJECT_ID('arion.seo_feed_cost'))
  ALTER TABLE arion.seo_feed_cost ADD CONSTRAINT CK_seo_feed_cost_purpose
    CHECK (purpose IS NULL OR purpose IN (N'rank', N'local_rank', N'ai', N'backlinks', N'keyword_data', N'mentions', N'page_read',
                                          N'rank_check', N'ai_check', N'listing_finder', N'audit'));
GO

PRINT '[096] done';
GO

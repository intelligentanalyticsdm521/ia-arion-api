-- 084_seo_history_sync_kind.sql
--
-- The nightly copy of the earlier tracker's daily readings during the side by
-- side month (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3
-- "Copy" and 5.7; Phase 3, run 3). Builds on 079 and 081.
--
-- Each night arion-func's timer (src/functions/seoHistorySync.js, 03:40 UTC)
-- rings arion-api's POST /internal/seo-history-sync/tick, which runs the run-1
-- history mapping (lib/seoHistoryMap.js, the logic scripts/_map_seranking_history.mjs
-- used to hold) as an apply, ONLY for sites whose history was already moved by
-- the lead session's hand run. It never makes a site's first mapping. Each run
-- writes one History row per site it copied for, so the Rankings page's History
-- says what the night did.
--
-- No column is needed. The History's kind CHECK (081, CK_seo_feed_history_kind)
-- is WIDENED by one word, history_synced; nothing it allowed is taken away.
--
-- HOW IT IS WIDENED. Another migration of the same run may widen the same
-- CHECK. So this one does not re-create the CHECK from a fixed list: it reads
-- the CHECK as it stands and adds " OR [kind] = N'history_synced'" to it, so
-- whatever the CHECK already allows stays allowed. When the word is already
-- there, nothing is done (re-run safe).
--
-- NOTHING HERE BELONGS TO ONE BUSINESS. Additive, guarded, re-run safe. Safe to
-- pre-apply before the code push. Number 084 follows 083 (the link and keyword
-- data tables); 085 is the reports run's.
--
-- TARGET DB: iadm_services.

IF OBJECT_ID('arion.seo_feed_history', 'U') IS NULL
BEGIN
  RAISERROR('arion.seo_feed_history is missing: apply 081_seo_feed_switch.sql first.', 16, 1);
END
GO

DECLARE @def NVARCHAR(MAX) = (
  SELECT definition FROM sys.check_constraints
   WHERE name = 'CK_seo_feed_history_kind' AND parent_object_id = OBJECT_ID('arion.seo_feed_history'));

IF OBJECT_ID('arion.seo_feed_history', 'U') IS NOT NULL
BEGIN
  IF @def IS NULL
  BEGIN
    -- No CHECK at all (should not happen after 081): add 081's list plus the new word.
    ALTER TABLE arion.seo_feed_history ADD CONSTRAINT CK_seo_feed_history_kind
      CHECK (kind IN (N'switched_on', N'switched_off', N'checks_bought', N'skipped_cap', N'checks_read', N'checks_failed', N'history_synced'));
    PRINT '  + CK_seo_feed_history_kind (with history_synced)';
  END
  ELSE IF @def NOT LIKE '%history[_]synced%'
  BEGIN
    DECLARE @sql NVARCHAR(MAX) =
      N'ALTER TABLE arion.seo_feed_history DROP CONSTRAINT CK_seo_feed_history_kind; ' +
      N'ALTER TABLE arion.seo_feed_history ADD CONSTRAINT CK_seo_feed_history_kind CHECK (' + @def + N' OR [kind] = N''history_synced'');';
    EXEC sys.sp_executesql @sql;
    PRINT '  ~ CK_seo_feed_history_kind widened: + history_synced';
  END
  ELSE
    PRINT '  = CK_seo_feed_history_kind already allows history_synced';
END
GO

SELECT definition AS ck_seo_feed_history_kind
  FROM sys.check_constraints
 WHERE name = 'CK_seo_feed_history_kind' AND parent_object_id = OBJECT_ID('arion.seo_feed_history');

-- 086_form_spam_guard.sql
--
-- Spam lockdown on website forms (scope
-- SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22.md, work step 1;
-- Brandon, 22 Oct 2026). The verdict is stored WITH the submission, and a spam
-- submission is kept, never deleted; lib/formSpamGuard.js and
-- lib/formSpamRules.mjs make the verdict.
--
--   arion.site_form_submission  + spam_verdict  'clean' | 'spam' (NULL = taken
--                                                before this migration, never judged)
--                               + spam_score    the points (5 or more is spam)
--                               + spam_reasons  JSON list of { code, points, text }
--                               + spam_by       'auto' (the checks) | 'owner' (a mark)
--                               + spam_marked_by, spam_marked_at  who marked it, when
--                               + content_hash  sha256 of email|phone|words, for
--                                               "same message within 24 hours"
--                               + client_ip     the visitor's address
--                               + delivered_at  when it was sent on (SPARK, flows,
--                                               notifications); NULL for spam. A
--                                               "Not spam" mark sends it on then.
--   arion.site_booking_request  the same columns (bookings take the same checks)
--   arion.form_spam_pattern     what an owner's "Mark as spam" / "Not spam" taught,
--                               per business: an email domain, a link's domain or
--                               a known phrase, with the count of each mark.
--                               formSpamRules.learnedPoints: +2 per spam mark,
--                               -2 per not-spam, between -6 and +6. LUMEN's
--                               SPARK-hosted forms read it too (same database).
--
-- Additive, guarded, re-run safe. Safe to pre-apply before the code push: the
-- old code never reads or writes these columns.
--
-- TARGET DB: iadm_services.

IF OBJECT_ID('arion.site_form_submission', 'U') IS NULL
  RAISERROR('arion.site_form_submission is missing: apply 001 first.', 16, 1);
GO

DECLARE @t NVARCHAR(128);
DECLARE @tables TABLE (name NVARCHAR(128));
INSERT INTO @tables VALUES (N'arion.site_form_submission'), (N'arion.site_booking_request');
DECLARE c CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM @tables;
OPEN c;
FETCH NEXT FROM c INTO @t;
WHILE @@FETCH_STATUS = 0
BEGIN
  IF OBJECT_ID(@t, 'U') IS NOT NULL
  BEGIN
    DECLARE @cols TABLE (col NVARCHAR(128), def NVARCHAR(200));
    DELETE FROM @cols;
    INSERT INTO @cols VALUES
      (N'spam_verdict',   N'NVARCHAR(10) NULL'),
      (N'spam_score',     N'INT NULL'),
      (N'spam_reasons',   N'NVARCHAR(MAX) NULL'),
      (N'spam_by',        N'NVARCHAR(10) NULL'),
      (N'spam_marked_by', N'NVARCHAR(200) NULL'),
      (N'spam_marked_at', N'DATETIMEOFFSET NULL'),
      (N'content_hash',   N'CHAR(64) NULL'),
      (N'client_ip',      N'NVARCHAR(45) NULL'),
      (N'delivered_at',   N'DATETIMEOFFSET NULL');
    DECLARE @col NVARCHAR(128), @def NVARCHAR(200), @sql NVARCHAR(MAX);
    DECLARE k CURSOR LOCAL FAST_FORWARD FOR SELECT col, def FROM @cols;
    OPEN k;
    FETCH NEXT FROM k INTO @col, @def;
    WHILE @@FETCH_STATUS = 0
    BEGIN
      IF COL_LENGTH(@t, @col) IS NULL
      BEGIN
        SET @sql = N'ALTER TABLE ' + @t + N' ADD ' + QUOTENAME(@col) + N' ' + @def + N';';
        EXEC sys.sp_executesql @sql;
        PRINT '  + ' + @t + '.' + @col;
      END
      ELSE PRINT '  = ' + @t + '.' + @col;
      FETCH NEXT FROM k INTO @col, @def;
    END
    CLOSE k; DEALLOCATE k;
  END
  ELSE PRINT '  ! ' + @t + ' missing; skipped';
  FETCH NEXT FROM c INTO @t;
END
CLOSE c; DEALLOCATE c;
GO

IF OBJECT_ID('arion.site_form_submission', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_site_form_submission_spam_verdict')
  EXEC (N'ALTER TABLE arion.site_form_submission ADD CONSTRAINT CK_site_form_submission_spam_verdict
          CHECK (spam_verdict IS NULL OR spam_verdict IN (N''clean'', N''spam''))');
IF OBJECT_ID('arion.site_form_submission', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_site_form_submission_spam_by')
  EXEC (N'ALTER TABLE arion.site_form_submission ADD CONSTRAINT CK_site_form_submission_spam_by
          CHECK (spam_by IS NULL OR spam_by IN (N''auto'', N''owner''))');
IF OBJECT_ID('arion.site_booking_request', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_site_booking_request_spam_verdict')
  EXEC (N'ALTER TABLE arion.site_booking_request ADD CONSTRAINT CK_site_booking_request_spam_verdict
          CHECK (spam_verdict IS NULL OR spam_verdict IN (N''clean'', N''spam''))');
GO

IF OBJECT_ID('arion.site_form_submission', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_site_form_submission_content_hash'
                   AND object_id = OBJECT_ID('arion.site_form_submission'))
  EXEC (N'CREATE INDEX IX_site_form_submission_content_hash
          ON arion.site_form_submission (tenant_id, site_id, content_hash, created_at)
          WHERE content_hash IS NOT NULL');
IF OBJECT_ID('arion.site_booking_request', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_site_booking_request_content_hash'
                   AND object_id = OBJECT_ID('arion.site_booking_request'))
  EXEC (N'CREATE INDEX IX_site_booking_request_content_hash
          ON arion.site_booking_request (tenant_id, site_id, content_hash, created_at)
          WHERE content_hash IS NOT NULL');
GO

IF OBJECT_ID('arion.form_spam_pattern', 'U') IS NULL
BEGIN
  CREATE TABLE arion.form_spam_pattern (
    tenant_id       UNIQUEIDENTIFIER NOT NULL,
    kind            NVARCHAR(20)     NOT NULL,
    pattern         NVARCHAR(200)    NOT NULL,
    spam_marks      INT              NOT NULL CONSTRAINT DF_form_spam_pattern_spam DEFAULT 0,
    ham_marks       INT              NOT NULL CONSTRAINT DF_form_spam_pattern_ham DEFAULT 0,
    created_at      DATETIMEOFFSET   NOT NULL CONSTRAINT DF_form_spam_pattern_created DEFAULT SYSDATETIMEOFFSET(),
    last_marked_at  DATETIMEOFFSET   NULL,
    CONSTRAINT PK_form_spam_pattern PRIMARY KEY (tenant_id, kind, pattern),
    CONSTRAINT CK_form_spam_pattern_kind CHECK (kind IN (N'email_domain', N'link_domain', N'phrase')),
    CONSTRAINT CK_form_spam_pattern_counts CHECK (spam_marks >= 0 AND ham_marks >= 0),
    CONSTRAINT CK_form_spam_pattern_tenant CHECK (tenant_id <> CAST(0x00000000000000000000000000000000 AS UNIQUEIDENTIFIER))
  );
  PRINT '  + arion.form_spam_pattern';
END
ELSE PRINT '  = arion.form_spam_pattern';
GO

SELECT
  (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID('arion.site_form_submission')
     AND name IN ('spam_verdict','spam_score','spam_reasons','spam_by','spam_marked_by','spam_marked_at','content_hash','client_ip','delivered_at')) AS form_cols_9,
  (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID('arion.site_booking_request')
     AND name IN ('spam_verdict','spam_score','spam_reasons','spam_by','spam_marked_by','spam_marked_at','content_hash','client_ip','delivered_at')) AS booking_cols_9,
  CASE WHEN OBJECT_ID('arion.form_spam_pattern', 'U') IS NULL THEN 0 ELSE 1 END AS pattern_table;

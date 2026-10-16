-- 078_review_intake_rows.sql
--
-- Platform agents, phase B fix round (16 Oct 2026; the skeptic's verdict M3:
-- the Reviews role flow's decision step must control posting). The Google
-- review intake (lib/gbpReplyRunner.js runReviewReplyTick, the arion-func
-- timer through POST /internal/gbp-auto-reply-tick) now ONLY fetches the new
-- reviews and puts each on the platform bus; the reply is written and decided
-- by ARION's Reviews role (run-role, lib/roles/reviewsRole.js).
--
--   arion.gbp_reply_draft.status gains 'new': the intake's row for a review
--   that came in and has no reply written yet (reply_text is ''). It is the
--   record the event "A Google review comes in" carries (record review =
--   draft_id), so the review is still on the row once, ever (the UNIQUE
--   (site_id, gbp_review_id) stands). The Reviews role claims the row from
--   'new' when it writes the reply (held, or posting in Automatic).
--
-- Additive and guarded: the CHECK is dropped and added back longer in one
-- batch, only when the stored list lacks 'new'. NOTHING HERE BELONGS TO ONE
-- BUSINESS. Safe to pre-apply before the code push (the older code never
-- writes 'new').
--
-- TARGET DB: iadm_services.

IF OBJECT_ID('arion.gbp_reply_draft','U') IS NOT NULL
   AND EXISTS (SELECT 1 FROM sys.check_constraints
                WHERE name = 'CK_gbp_reply_draft_status'
                  AND parent_object_id = OBJECT_ID('arion.gbp_reply_draft')
                  AND definition NOT LIKE '%''new''%')
BEGIN
  ALTER TABLE arion.gbp_reply_draft DROP CONSTRAINT CK_gbp_reply_draft_status;
  ALTER TABLE arion.gbp_reply_draft ADD CONSTRAINT CK_gbp_reply_draft_status
    CHECK (status IN ('new','held','posting','posted','skipped','stood_down','failed'));
  PRINT '  + gbp_reply_draft.status may be new';
END
ELSE
  PRINT '  = gbp_reply_draft.status already allows new (or the table is not here)';
GO

IF OBJECT_ID('arion.gbp_reply_draft','U') IS NOT NULL
  SELECT COUNT(*) AS gbp_reply_draft_new_rows FROM arion.gbp_reply_draft WHERE status = 'new';

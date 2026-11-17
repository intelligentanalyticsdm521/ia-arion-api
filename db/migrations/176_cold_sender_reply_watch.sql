-- 176_cold_sender_reply_watch.sql
-- TARGET DB: iadm_services. Run AFTER 104_cold_sender, 105_cold_sender_send_day
-- and 107_cold_sender_mailbox_names.
-- (Written 28 Oct 2026 as 108 on feat/cold-reply-watch, never released; renumbered
-- 176 on 17 Nov 2026 for the 19 Nov release line.)
--
-- The reply watch (28 Oct 2026, SCOPE_DEFAULT_COLD_LEAD_JOURNEY_2026-10-28,
-- decision D4: "A reply stops the sequence"). Each cold mailbox gets a second
-- Hostinger forwarder (keep copy) to the business's reply watch address
-- (coldreply+<token>@<inbound domain>, minted by LUMEN), so a lead's reply
-- reaches LUMEN through the inbound mail door and ends that lead's Lead Journey
-- (lib/coldSender.js addReplyWatch; POST /internal/cold-sender/reply-watch).
--
--   arion.cold_sender_mailbox gains
--     reply_watch_forwarder_id   the Hostinger forwarder to the reply watch
--                                address (NULL: none yet)
--   arion.cold_sender_domain gains
--     reply_watch_to             the business's reply watch address, kept so the
--                                mailboxes the carry-on job makes LATER (a
--                                payment still processing, a mail order not
--                                claimed yet: lib/coldSenderCarryOn.js) get the
--                                forwarder too (NULL: not known yet)
--
-- Additive, guarded, re-run safe. Safe before the code: the code reads these in
-- guarded calls and writes them in separate guarded writes.

PRINT '[176] arion.cold_sender_mailbox.reply_watch_forwarder_id';
GO

IF COL_LENGTH('arion.cold_sender_mailbox', 'reply_watch_forwarder_id') IS NULL
BEGIN
  ALTER TABLE arion.cold_sender_mailbox ADD reply_watch_forwarder_id NVARCHAR(60) NULL;
END
GO

PRINT '[176] arion.cold_sender_domain.reply_watch_to';
GO

IF COL_LENGTH('arion.cold_sender_domain', 'reply_watch_to') IS NULL
BEGIN
  ALTER TABLE arion.cold_sender_domain ADD reply_watch_to NVARCHAR(320) NULL;
END
GO

PRINT '[176] done';
GO

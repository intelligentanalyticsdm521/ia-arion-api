-- 107_cold_sender_mailbox_names.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
--
-- The sending mailbox names the owner chose on the "Sending domain for Cold
-- Emails" card (Brandon 28 Oct 2026: we suggest names from the owner's name,
-- they can change them). JSON array of local parts, e.g. ["brandon","brandon.s","b.sheriff"].
-- NULL = the suggested names (lib/coldSender.js mailboxLocalParts).
PRINT '[107] arion.cold_sender_domain.mailbox_names';
GO
IF COL_LENGTH('arion.cold_sender_domain', 'mailbox_names') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD mailbox_names NVARCHAR(400) NULL;
GO

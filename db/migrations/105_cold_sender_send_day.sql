-- 105_cold_sender_send_day.sql
-- TARGET DB: iadm_services. Run AFTER 104_cold_sender (applied 27 Oct 2026).
--
-- The cold mailboxes' daily count, so the cap (50 a mailbox) and the ramp (a
-- new domain's mailbox sends 20 on its first sending day, +5 each sending day
-- after, to 50) are counted from what was really sent (Brandon, 27 Oct 2026;
-- scope SCOPE_LEADGEN_SENDING_DOMAINS_AND_MAILBOXES_2026-10-27; rules
-- reference_cold_email_rules).
--
--   arion.cold_sender_send_day   one row per mailbox per sending day
--     send_day   the day in Central time (SYSDATETIMEOFFSET() AT TIME ZONE
--                'Central Standard Time'), the same day the webhooks sender and
--                arion-api's GET /internal/cold-sender/:tenantId count in
--     sent       sends reserved that day; the webhooks app adds one BEFORE the
--                send (only while sent < today's cap) and takes it back when the
--                send fails, so two sends at once never pass the cap
--   A mailbox's sending days before today = its rows with send_day < today and
--   sent > 0.
--
--   arion.cold_sender_domain gains
--     mail_free_until  the day the domain's Hostinger Free Business Email stops
--                      being free (the mail order's expires_at)
--     postal_address   the business's postal address, on every cold email (CAN-SPAM)
--
-- Additive, guarded, re-run safe. Safe before the code: nothing old reads these.

PRINT '[105] arion.cold_sender_send_day; cold_sender_domain.mail_free_until, postal_address';
GO

IF OBJECT_ID('arion.cold_sender_send_day', 'U') IS NULL
BEGIN
  CREATE TABLE arion.cold_sender_send_day (
    cold_sender_mailbox_id INT NOT NULL,
    send_day               DATE NOT NULL,
    sent                   INT NOT NULL CONSTRAINT DF_arion_cssd_sent DEFAULT 0,
    updated_at             DATETIME2 NOT NULL CONSTRAINT DF_arion_cssd_updated DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_arion_cold_sender_send_day PRIMARY KEY (cold_sender_mailbox_id, send_day),
    CONSTRAINT FK_arion_cssd_mailbox FOREIGN KEY (cold_sender_mailbox_id) REFERENCES arion.cold_sender_mailbox (cold_sender_mailbox_id),
    CONSTRAINT CK_arion_cssd_sent CHECK (sent BETWEEN 0 AND 50)
  );
  PRINT '  + arion.cold_sender_send_day';
END
GO

IF COL_LENGTH('arion.cold_sender_domain', 'mail_free_until') IS NULL
BEGIN
  ALTER TABLE arion.cold_sender_domain ADD mail_free_until DATE NULL;
  PRINT '  + arion.cold_sender_domain.mail_free_until';
END
GO

IF COL_LENGTH('arion.cold_sender_domain', 'postal_address') IS NULL
BEGIN
  ALTER TABLE arion.cold_sender_domain ADD postal_address NVARCHAR(400) NULL;
  PRINT '  + arion.cold_sender_domain.postal_address';
END
GO

-- 177_cold_sender_status_and_ticket.sql
-- TARGET DB: iadm_services. Run AFTER 104_cold_sender, 105, 107 and
-- 176_cold_sender_reply_watch.
--
-- The cold sender card says the truth (Brandon 17 Nov 2026: "unacceptable. I
-- need to be able to do the process"; scope
-- SCOPE_COLD_SENDER_DO_IT_IN_THE_PORTAL_2026-11-17, mockup
-- walks/MOCKUP_COLD_SENDER_CARD_2026-11-17.html, approved 17 Nov with "as long
-- as you can keep it as the select the mailbox names").
--
--   arion.cold_sender_domain gains
--     registered_at        step 1 done: the domain is registered
--     dns_set_at           step 2 done: the email records are written
--     mail_on_at           step 3 done: email is on for the domain
--     active_at            step 4 done: the mailboxes are made
--     step_since           when the step it is on now started (the card's
--                          "since"; the stuck limits count from it)
--     step_tries           runs spent on the step it is on now ("Tried n times")
--     last_checked_at      the last run of the carry-on on this row (the timer
--                          or Check again now / Done, check now)
--     stuck_ticket_ref     the support ticket opened when the step went past
--                          its limit (consulting.service_request id), else NULL
--     stuck_ticket_at      when that ticket was opened
--     stuck_ticket_step    the step (1-5) the ticket is for: one ticket per
--                          row per step
--     auto_setup           1 = started by buying Leads (no "OK, set up" click)
--     names_confirmed_at   when the owner confirmed the mailbox names. An
--                          auto_setup row makes NO mailbox until this is set;
--                          a row bought by the owner's OK confirmed them there
--     confirmation_sent_at the last time the reply confirmation emails were sent
--     owner_reminded_at    the one reminder about the confirmation click
--   arion.cold_sender_mailbox gains
--     forwarder_confirmed  1 = the owner clicked the confirmation email for
--                          this mailbox's reply forwarder; 0 = not yet; NULL =
--                          not read yet
--
--   UX_arion_csd_tenant_live   one live row (any status but 'retired') per
--                          business, so two triggers can never buy two domains.
--                          A 'failed' row is live: the card never offers a
--                          second domain while one exists. Skipped (and said)
--                          when a business already has two live rows.
--
-- Additive, guarded, re-run safe. Safe before the code: the old code neither
-- reads nor writes these.

PRINT '[177] arion.cold_sender_domain: step times, last check, ticket, names';
GO

IF COL_LENGTH('arion.cold_sender_domain', 'registered_at') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD registered_at DATETIME2 NULL;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'dns_set_at') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD dns_set_at DATETIME2 NULL;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'mail_on_at') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD mail_on_at DATETIME2 NULL;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'active_at') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD active_at DATETIME2 NULL;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'step_since') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD step_since DATETIME2 NULL;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'step_tries') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD step_tries INT NOT NULL CONSTRAINT DF_arion_csd_step_tries DEFAULT 0;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'last_checked_at') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD last_checked_at DATETIME2 NULL;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'stuck_ticket_ref') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD stuck_ticket_ref NVARCHAR(60) NULL;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'stuck_ticket_at') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD stuck_ticket_at DATETIME2 NULL;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'stuck_ticket_step') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD stuck_ticket_step TINYINT NULL;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'auto_setup') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD auto_setup BIT NOT NULL CONSTRAINT DF_arion_csd_auto_setup DEFAULT 0;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'names_confirmed_at') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD names_confirmed_at DATETIME2 NULL;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'confirmation_sent_at') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD confirmation_sent_at DATETIME2 NULL;
GO
IF COL_LENGTH('arion.cold_sender_domain', 'owner_reminded_at') IS NULL
  ALTER TABLE arion.cold_sender_domain ADD owner_reminded_at DATETIME2 NULL;
GO

PRINT '[177] arion.cold_sender_mailbox.forwarder_confirmed';
GO
IF COL_LENGTH('arion.cold_sender_mailbox', 'forwarder_confirmed') IS NULL
  ALTER TABLE arion.cold_sender_mailbox ADD forwarder_confirmed BIT NULL;
GO

PRINT '[177] UX_arion_csd_tenant_live: one live sending domain per business';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_arion_csd_tenant_live' AND object_id = OBJECT_ID('arion.cold_sender_domain'))
BEGIN
  IF EXISTS (SELECT tenant_id FROM arion.cold_sender_domain WHERE status <> 'retired' GROUP BY tenant_id HAVING COUNT(*) > 1)
    PRINT '  ! NOT created: a business has two live sending-domain rows. Retire one, then run 177 again.';
  ELSE
  BEGIN
    EXEC('CREATE UNIQUE INDEX UX_arion_csd_tenant_live ON arion.cold_sender_domain (tenant_id) WHERE status <> ''retired''');
    PRINT '  + UX_arion_csd_tenant_live';
  END
END
GO

PRINT '[177] done';
GO

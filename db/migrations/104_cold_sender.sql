-- 104_cold_sender.sql
-- TARGET DB: iadm_services.
--
-- Every Lead Gen business gets its own cold-email sending domain and sending
-- mailboxes, bought and set up by our software (Brandon, 27 Oct 2026; scope
-- SCOPE_LEADGEN_SENDING_DOMAINS_AND_MAILBOXES_2026-10-27; rules
-- reference_cold_email_rules). lib/coldSender.js writes these rows; the send
-- path (webhooks mailbox-sender) reads them later instead of the
-- OUTREACH_MAILBOX_ROUTES setting.
--
--   arion.cold_sender_domain   one row per business per sending domain
--     status   (a dry run writes nothing)
--              'payment_pending'  Hostinger answered 202: payment still processing,
--                                 the domain is NOT registered yet
--              'purchased'        registered; DNS / email not finished
--              'dns_set'          MX, SPF, DKIM, DMARC written
--              'needs_mail_order' the domain has no email service yet: the Hostinger
--                                 API cannot attach a domain to email, see the scope
--              'active'           mailboxes made; ready to send
--              'failed'           last_error says why
--              'retired'          no longer used
--     first_year_cents / renewal_cents   from the Hostinger catalog at purchase
--                                 (both capped at 1999 in code: $19.99/yr, Brandon 27 Oct)
--     owner_name / reply_to   the mailboxes' display name and the client's real inbox
--                             (replies are forwarded there)
--     chosen_by_owner         1 = the owner picked it ("Pick your own sending domain",
--                             the $5/mo add-on); 0 = the software's pick the owner OK'd
--
--   arion.cold_sender_mailbox  the sending mailboxes on that domain
--     password_enc           the password, AES-256-GCM with COLD_SENDER_MAILBOX_KEY
--                            ("v1:<iv>:<tag>:<data>"); never the password itself
--     display_name           the owner's name, the From name
--     forwarder_id           the Hostinger forwarder to the client's real inbox
--     daily_cap              50 (cold sends a day, the rules)
--     ramp_started_on        the first sending day; NULL until the first send.
--                            New domain: 20 on day one, +5 a sending day, to 50
--
-- Additive, guarded, re-run safe. Safe before the code: nothing old reads these.

PRINT '[104] arion.cold_sender_domain, arion.cold_sender_mailbox';
GO

IF OBJECT_ID('arion.cold_sender_domain', 'U') IS NULL
BEGIN
  CREATE TABLE arion.cold_sender_domain (
    cold_sender_domain_id INT IDENTITY(1,1) NOT NULL,
    tenant_id             UNIQUEIDENTIFIER NOT NULL,
    domain                NVARCHAR(253) NOT NULL,
    registrar             NVARCHAR(30)  NOT NULL CONSTRAINT DF_arion_csd_registrar DEFAULT 'hostinger',
    business_domain       NVARCHAR(253) NULL,
    plan_key              NVARCHAR(20)  NULL,
    status                NVARCHAR(30)  NOT NULL,
    catalog_item_id       NVARCHAR(120) NULL,
    first_year_cents      INT NULL,
    renewal_cents         INT NULL,
    order_id              NVARCHAR(60)  NULL,
    subscription_id       NVARCHAR(60)  NULL,
    mail_order_id         NVARCHAR(60)  NULL,
    whois_profile_id      INT NULL,
    owner_name            NVARCHAR(200) NULL,
    reply_to              NVARCHAR(320) NULL,
    chosen_by_owner       BIT NOT NULL CONSTRAINT DF_arion_csd_chosen DEFAULT 0,
    purchased_at          DATETIME2 NULL,
    last_error            NVARCHAR(1000) NULL,
    created_at            DATETIME2 NOT NULL CONSTRAINT DF_arion_csd_created DEFAULT SYSUTCDATETIME(),
    updated_at            DATETIME2 NOT NULL CONSTRAINT DF_arion_csd_updated DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_arion_cold_sender_domain PRIMARY KEY (cold_sender_domain_id),
    CONSTRAINT CK_arion_csd_status CHECK (status IN ('payment_pending','purchased','dns_set','needs_mail_order','active','failed','retired'))
  );
  CREATE UNIQUE INDEX UX_arion_csd_domain ON arion.cold_sender_domain (domain);
  CREATE INDEX IX_arion_csd_tenant ON arion.cold_sender_domain (tenant_id, status);
  PRINT '  + arion.cold_sender_domain';
END
GO

IF OBJECT_ID('arion.cold_sender_mailbox', 'U') IS NULL
BEGIN
  CREATE TABLE arion.cold_sender_mailbox (
    cold_sender_mailbox_id INT IDENTITY(1,1) NOT NULL,
    cold_sender_domain_id  INT NOT NULL,
    tenant_id              UNIQUEIDENTIFIER NOT NULL,
    address                NVARCHAR(320) NOT NULL,
    display_name           NVARCHAR(200) NULL,
    provider               NVARCHAR(30)  NOT NULL CONSTRAINT DF_arion_csm_provider DEFAULT 'hostinger',
    provider_mailbox_id    NVARCHAR(60)  NULL,
    smtp_host              NVARCHAR(120) NULL,
    smtp_port              INT NULL,
    imap_host              NVARCHAR(120) NULL,
    imap_port              INT NULL,
    password_enc           NVARCHAR(400) NULL,
    forwarder_id           NVARCHAR(60)  NULL,
    daily_cap              INT NOT NULL CONSTRAINT DF_arion_csm_cap DEFAULT 50,
    ramp_started_on        DATE NULL,
    status                 NVARCHAR(20) NOT NULL CONSTRAINT DF_arion_csm_status DEFAULT 'active',
    created_at             DATETIME2 NOT NULL CONSTRAINT DF_arion_csm_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_arion_cold_sender_mailbox PRIMARY KEY (cold_sender_mailbox_id),
    CONSTRAINT FK_arion_csm_domain FOREIGN KEY (cold_sender_domain_id) REFERENCES arion.cold_sender_domain (cold_sender_domain_id),
    CONSTRAINT CK_arion_csm_cap CHECK (daily_cap BETWEEN 1 AND 50),
    CONSTRAINT CK_arion_csm_status CHECK (status IN ('active','paused','retired'))
  );
  CREATE UNIQUE INDEX UX_arion_csm_address ON arion.cold_sender_mailbox (address);
  CREATE INDEX IX_arion_csm_tenant ON arion.cold_sender_mailbox (tenant_id, status);
  PRINT '  + arion.cold_sender_mailbox';
END
GO
